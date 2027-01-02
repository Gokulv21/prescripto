import { useState, useEffect, useRef, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth';
import { sanitizeText } from '@/lib/security-sanitize';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Medicine } from '@/types/consultation';
import { uploadPrescriptionImage } from '@/lib/prescriptionStorage';
import { learnVoiceVocabulary } from '@/lib/voiceRecognition';
import {
  saveDraftIDB,
  loadDraftIDB,
  deleteDraftIDB,
  pruneExpiredDraftsIDB,
  DRAFT_TTL_MS,
} from '@/lib/draftStorage';

export type SyncStatus = 'synced' | 'syncing' | 'offline_saved' | 'error';

const DEFAULT_QUICK_DIAGNOSES = [
  'FEVER',
  'URI',
  'VIRAL FEVER',
  'ACUTE GASTRITIS',
  'HTN',
  'T2DM',
  'COUGH',
  'MYALGIA',
];

function cleanDiagnosisTerm(raw: string): string {
  return raw
    .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9)]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export function useConsultation(clinic: any) {
  const queryClient = useQueryClient();
  const { user, hasRole, profile } = useAuth();

  // Synchronously resolve cached active consultation so switching tabs never flashes the Queue for 1 second
  const getInitialActiveVisit = () => {
    try {
      const activeId = localStorage.getItem('active_consultation_id');
      if (!activeId || !clinic?.id) return null;
      const queries = queryClient.getQueriesData<any[]>({ queryKey: ['visitQueue', clinic.id] });
      for (const [, data] of queries) {
        if (Array.isArray(data)) {
          const hit = data.find((v: any) => v.id === activeId && v.patients);
          if (hit) return hit;
        }
      }
    } catch { /* ignore */ }
    return null;
  };
  const initialActiveVisit = getInitialActiveVisit();

  const [selectedVisit, setSelectedVisit] = useState<any>(initialActiveVisit);
  const [patient, setPatient] = useState<any>(initialActiveVisit?.patients || null);
  const [history, setHistory] = useState<any[]>([]);
  const [diagnosis, setDiagnosis] = useState('');
  const [diagnoses, setDiagnoses] = useState<string[]>([]);
  const [clinicalNotes, setClinicalNotes] = useState('');
  const [medicines, setMedicines] = useState<Medicine[]>([{ type: 'Tab.', name: '', dosage: '', frequency: '', duration: '', route: '' }]);
  const [advice, setAdvice] = useState('');
  const [saving, setSaving] = useState(false);
  const [prescriptionImage, setPrescriptionImage] = useState<string | null>(null);
  const [prescriptionPaths, setPrescriptionPaths] = useState<any[]>([]);
  const [isWritingMode, setIsWritingMode] = useState(false);
  const [lastInputWay, setLastInputWay] = useState<'typing' | 'writing'>('typing');
  const [saveError, setSaveError] = useState<{ step: 'prescription' | 'visit', message: string } | null>(null);
  const [protocols, setProtocols] = useState<any[]>([]);
  const [diagnosisHistory, setDiagnosisHistory] = useState<string[]>(DEFAULT_QUICK_DIAGNOSES);
  const [recentDiagnoses, setRecentDiagnoses] = useState<string[]>(() => {
    try {
      if (!clinic?.id) return [];
      const saved = JSON.parse(localStorage.getItem(`prescripto_recent_dx_${clinic.id}`) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });

  const markRecentDiagnoses = useCallback((tags: string[]) => {
    const cleaned = tags
      .map((t) => cleanDiagnosisTerm(t))
      .filter((t) => t.length >= 1 && /[A-Z0-9]/.test(t));
    if (cleaned.length === 0) return;

    setRecentDiagnoses((prev) => {
      const merged = Array.from(new Set([...cleaned, ...prev])).slice(0, 500);
      if (clinic?.id) {
        try {
          localStorage.setItem(`prescripto_recent_dx_${clinic.id}`, JSON.stringify(merged));
        } catch { /* ignore */ }
      }
      return merged;
    });
  }, [clinic?.id]);
  const [isDraftRestored, setIsDraftRestored] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('synced');
  
  const lastLoadedVisitId = useRef<string | null>(null);
  const hydratedVisitIdRef = useRef<string | null>(null);
  const hadDraftRef = useRef<boolean>(false);
  const visitLoadTokenRef = useRef(0);
  const latestDraftPayloadRef = useRef<{ visitId: string; data: any } | null>(null);

  // Fetch my profile info
  const { data: myProfile } = useQuery({
    queryKey: ['myProfile', user?.id],
    queryFn: async () => {
       const { data } = await supabase.from('profiles').select('*').eq('user_id', user?.id).maybeSingle();
       return data;
    },
    enabled: !!user?.id
  });

  // Fetch Queue with dynamic cache isolation
  const { data: queue = [], isLoading: isLoadingQueue, refetch: refetchQueue } = useQuery({
    queryKey: ['visitQueue', clinic?.id, user?.id, profile?.id || myProfile?.id],
    queryFn: async () => {
      const activeProfile = profile || myProfile;
      if (!hasRole('superadmin') && activeProfile?.clinic_id && activeProfile.clinic_id !== clinic?.id) {
        return [];
      }

      let query = supabase
        .from('visits')
        .select('*, patients(*), prescriptions(id, visit_id, diagnosis, clinical_notes, medicines, is_printed, is_writing_mode, created_at)')
        .eq('clinic_id', clinic?.id)
        .in('status', ['waiting', 'in_consultation']);
      
      const doctorScopes = ['assigned_doctor_id.is.null'];
      if (user?.id) doctorScopes.push(`assigned_doctor_id.eq.${user.id}`);
      if (profile?.id) doctorScopes.push(`assigned_doctor_id.eq.${profile.id}`);
      if (myProfile?.id) doctorScopes.push(`assigned_doctor_id.eq.${myProfile.id}`);
      query = query.or(doctorScopes.join(','));
      
      const { data, error } = await query.order('token_number', { ascending: true });
      if (error) throw error;
      return (data || []).filter(v => v.patients);
    },
    enabled: !!clinic?.id,
    staleTime: 10000,
    refetchInterval: 15000, // Lightweight 15s fallback (auto-pauses when tab is hidden) in case Realtime WebSocket sleeps
    refetchOnWindowFocus: true,
  });

  // Realtime sync: new/updated patient entries from Nurse Entry / other devices appear automatically
  useEffect(() => {
    if (!clinic?.id) return;
    let rtTimer: ReturnType<typeof setTimeout> | null = null;
    let missedWhileHidden = false;

    const triggerRefetch = () => {
      if (rtTimer) clearTimeout(rtTimer);
      rtTimer = setTimeout(() => {
        if (!document.hidden) {
          missedWhileHidden = false;
          queryClient.invalidateQueries({ queryKey: ['visitQueue', clinic.id] });
        } else {
          missedWhileHidden = true;
        }
      }, 600);
    };

    const onVisibility = () => {
      if (!document.hidden && missedWhileHidden) {
        missedWhileHidden = false;
        queryClient.invalidateQueries({ queryKey: ['visitQueue', clinic.id] });
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const channel = supabase
      .channel(`consult-queue-rt-${clinic.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'visits', filter: `clinic_id=eq.${clinic.id}` },
        triggerRefetch
      )
      .subscribe();

    return () => {
      if (rtTimer) clearTimeout(rtTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      supabase.removeChannel(channel);
    };
  }, [clinic?.id, queryClient]);

  // Protocols & Diagnosis Suggestion list loading
  const fetchProtocols = useCallback(async () => {
    if (!clinic?.id) return;
    const { data } = await supabase
      .from('medicine_protocols')
      .select('*')
      .eq('clinic_id', clinic?.id)
      .order('name');
    setProtocols(data || []);
  }, [clinic?.id]);

  const fetchDiagnosisHistory = useCallback(async () => {
    if (!clinic?.id) return;
    try {
      const [rxRes, visitRes] = await Promise.all([
        supabase
          .from('prescriptions')
          .select('diagnosis, created_at')
          .eq('clinic_id', clinic.id)
          .not('diagnosis', 'is', null)
          .not('diagnosis', 'eq', '')
          .order('created_at', { ascending: false })
          .limit(1000),
        supabase
          .from('visits')
          .select('diagnosis, created_at')
          .eq('clinic_id', clinic.id)
          .not('diagnosis', 'is', null)
          .not('diagnosis', 'eq', '')
          .order('created_at', { ascending: false })
          .limit(1000),
      ]);

      // Merge prescriptions & visits newest-first so recency index matches true clinical timeline
      const combinedRows = [
        ...(rxRes.data || []).map((r) => ({ diagnosis: r.diagnosis, ts: new Date(r.created_at || 0).getTime() })),
        ...(visitRes.data || []).map((v) => ({ diagnosis: v.diagnosis, ts: new Date(v.created_at || 0).getTime() })),
      ]
        .filter((r) => typeof r.diagnosis === 'string' && r.diagnosis.trim().length > 0)
        .sort((a, b) => b.ts - a.ts);

      const freqMap = new Map<string, number>();
      const recencyOrder: string[] = [];
      const seenRecent = new Set<string>();

      for (const row of combinedRows) {
        // Split using exact same delimiter family as Analytics (/[,/\\|;\n]+/)
        const parts = row.diagnosis!.split(/[,/\\|;\n]+/);
        for (const p of parts) {
          const term = cleanDiagnosisTerm(p);
          if (!term || !/[A-Z0-9]/.test(term)) continue;

          // Keep EVERY valid saved diagnosis in recency list (exact parity with Analytics filter list!)
          if (!seenRecent.has(term)) {
            seenRecent.add(term);
            recencyOrder.push(term);
          }

          // Quick Add chips stay crisp & clean (2..42 chars with at least 2 letters)
          if (term.length >= 2 && term.length <= 42 && /[A-Z]{2,}/.test(term)) {
            freqMap.set(term, (freqMap.get(term) || 0) + 1);
          }
        }
      }

      // Merge local recently-selected tags at top of recencyOrder so immediate last selection always wins
      let localRecent: string[] = [];
      try {
        const saved = JSON.parse(localStorage.getItem(`prescripto_recent_dx_${clinic.id}`) || '[]');
        if (Array.isArray(saved)) localRecent = saved;
      } catch { /* ignore */ }

      const mergedRecent = Array.from(new Set([...localRecent, ...recencyOrder]));
      setRecentDiagnoses(mergedRecent);

      if (freqMap.size > 0) {
        const ranked = Array.from(freqMap.entries())
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([term]) => term);
        const merged = ranked.length < 6
          ? Array.from(new Set([...ranked, ...DEFAULT_QUICK_DIAGNOSES]))
          : ranked;
        setDiagnosisHistory(merged);
      } else {
        setDiagnosisHistory(DEFAULT_QUICK_DIAGNOSES);
      }
    } catch (e) {
      console.error("Error loading diagnosis suggestion library", e);
    }
  }, [clinic?.id]);

  useEffect(() => {
    if (clinic?.id) {
      fetchProtocols();
      fetchDiagnosisHistory();
    }
  }, [clinic?.id, fetchProtocols, fetchDiagnosisHistory]);

  // Prune expired IndexedDB drafts lazily once on mount
  useEffect(() => {
    void pruneExpiredDraftsIDB(DRAFT_TTL_MS);
  }, []);

  // Clear a visit's local + cached draft (called when user clears the prescription)
  // NOTE: Keeps active_consultation_id intact so switching tabs before typing stays in the patient view!
  const clearLocalDraft = useCallback((visitId: string) => {
    void deleteDraftIDB(`draft_${visitId}`);
    try {
      localStorage.removeItem(`draft_${visitId}`);
      localStorage.removeItem(`draft_meta_${visitId}`);
    } catch { /* ignore */ }
    if (latestDraftPayloadRef.current?.visitId === visitId) {
      latestDraftPayloadRef.current = null;
    }
    queryClient.setQueryData(['visitQueue', clinic?.id, user?.id, profile?.id || myProfile?.id], (oldQueue: any[] | undefined) => {
      if (!Array.isArray(oldQueue)) return oldQueue;
      return oldQueue.map((v) => (v.id === visitId ? { ...v, draft_data: null } : v));
    });
  }, [clinic?.id, user?.id, profile?.id, myProfile?.id, queryClient]);

  // Immediate Local Draft Backup Helper (IndexedDB primary + tiny text-only localStorage fallback)
  // Guarantees the very last stroke is never lost even when drafts exceed 5MB localStorage quota!
  const persistLocalDraft = useCallback((visitId: string) => {
    if (!visitId || visitId !== lastLoadedVisitId.current || hydratedVisitIdRef.current !== visitId) return null;

    const draftData = {
      diagnosis: diagnosis.trim().toUpperCase(),
      diagnoses,
      clinicalNotes,
      medicines,
      advice,
      prescriptionImage,
      prescriptionPaths,
      isWritingMode,
      lastInputWay,
      userId: user?.id || null,
      timestamp: Date.now()
    };

    const hasPaths = Array.isArray(prescriptionPaths) && prescriptionPaths.some(pg => Array.isArray(pg) && pg.length > 0);
    const hasContent = Boolean(
      diagnosis.trim() ||
      (diagnoses && diagnoses.length > 0) ||
      clinicalNotes.trim() ||
      medicines.some(m => m.name.trim()) ||
      advice.trim() ||
      prescriptionImage ||
      hasPaths
    );
    if (!hasContent) {
      // User cleared the entire prescription: wipe any previously stored draft so it never resurrects!
      if (hadDraftRef.current) {
        clearLocalDraft(visitId);
        setIsDraftRestored(false);
      }
      return null;
    }

    hadDraftRef.current = true;
    latestDraftPayloadRef.current = { visitId, data: draftData };

    // 1. Primary durable store: IndexedDB (handles large base64 images & thousands of vector points safely)
    void saveDraftIDB(`draft_${visitId}`, draftData);

    // 2. Tiny lightweight metadata backup in localStorage (no heavy paths/images so quota never overflows)
    try {
      const metaBackup = {
        diagnosis: draftData.diagnosis,
        diagnoses: draftData.diagnoses,
        clinicalNotes: draftData.clinicalNotes,
        medicines: draftData.medicines,
        advice: draftData.advice,
        isWritingMode: draftData.isWritingMode,
        lastInputWay: draftData.lastInputWay,
        userId: draftData.userId,
        timestamp: draftData.timestamp,
      };
      localStorage.setItem(`draft_meta_${visitId}`, JSON.stringify(metaBackup));
      localStorage.setItem('active_consultation_id', visitId);
      // Remove legacy oversized key if present to reclaim 5MB quota
      localStorage.removeItem(`draft_${visitId}`);
    } catch {
      // IndexedDB still safely holds the full draft
    }
    return draftData;
  }, [diagnosis, diagnoses, clinicalNotes, medicines, advice, prescriptionImage, prescriptionPaths, isWritingMode, lastInputWay, user?.id, clearLocalDraft]);

  // Draft Saving Helper
  const saveCurrentToDraft = useCallback(async (visitId: string) => {
    if (!visitId || hydratedVisitIdRef.current !== visitId) return;
    const draftData = persistLocalDraft(visitId);
    if (!draftData) {
      // If user previously had a draft and cleared it, also clear cloud draft_data
      if (hadDraftRef.current) {
        hadDraftRef.current = false;
        clearLocalDraft(visitId);
        setIsDraftRestored(false);
        if (navigator.onLine) {
          try {
            await supabase.from('visits').update({ draft_data: null }).eq('id', visitId);
            setSyncStatus('synced');
          } catch (err) {
            console.error("Cloud draft clear failed", err);
          }
        }
      }
      return;
    }

    // Sync lightweight text metadata to Cloud (excluding heavy base64 images and paths)
    if (navigator.onLine) {
      setSyncStatus('syncing');
      try {
        const cloudDraftData = {
          ...draftData,
          prescriptionImage: null,
          prescriptionPaths: []
        };
        const { error } = await supabase
          .from('visits')
          .update({ draft_data: cloudDraftData as any })
          .eq('id', visitId);
        
        if (error) throw error;
        setSyncStatus('synced');
      } catch (err) {
        console.error("Cloud draft sync failed", err);
        setSyncStatus('offline_saved');
      }
    } else {
      setSyncStatus('offline_saved');
    }
  }, [persistLocalDraft, clearLocalDraft]);

  // Persist local draft IMMEDIATELY on every change (zero debounce) so closing/reloading never drops the last stroke
  useEffect(() => {
    if (selectedVisit?.id && selectedVisit.id === lastLoadedVisitId.current) {
      persistLocalDraft(selectedVisit.id);
    }
  }, [selectedVisit?.id, persistLocalDraft]);

  // Debounced Cloud Auto-save (text metadata only)
  useEffect(() => {
    if (selectedVisit?.id && selectedVisit.id === lastLoadedVisitId.current) {
      const timer = setTimeout(() => {
        saveCurrentToDraft(selectedVisit.id);
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [selectedVisit?.id, diagnosis, diagnoses, clinicalNotes, medicines, advice, prescriptionImage, prescriptionPaths, isWritingMode, lastInputWay, saveCurrentToDraft]);

  // App / tab closed / iPadOS backgrounded backup (visibilitychange + pagehide + beforeunload + unmount)
  useEffect(() => {
    const flushLatest = () => {
      const payload = latestDraftPayloadRef.current;
      if (payload?.visitId && payload.visitId === lastLoadedVisitId.current) {
        void saveDraftIDB(`draft_${payload.visitId}`, { ...payload.data, timestamp: Date.now() });
      }
      if (selectedVisit?.id) {
        persistLocalDraft(selectedVisit.id);
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushLatest();
      }
    };
    window.addEventListener('beforeunload', flushLatest);
    window.addEventListener('pagehide', flushLatest);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      flushLatest();
      window.removeEventListener('beforeunload', flushLatest);
      window.removeEventListener('pagehide', flushLatest);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [selectedVisit?.id, persistLocalDraft]);

  const validateDraft = (parsed: any, visitId: string) => {
    if (!parsed || typeof parsed !== 'object') return null;
    const isExpired = !parsed.timestamp || (Date.now() - parsed.timestamp > DRAFT_TTL_MS);
    const isDifferentUser = Boolean(parsed.userId && user?.id && parsed.userId !== user.id);
    if (isExpired || isDifferentUser) {
      void deleteDraftIDB(`draft_${visitId}`);
      try {
        localStorage.removeItem(`draft_${visitId}`);
        localStorage.removeItem(`draft_meta_${visitId}`);
      } catch { /* ignore */ }
      return null;
    }
    return parsed;
  };

  // Select patient & load draft
  const selectVisit = async (visit: any, checkForDrafts = true) => {
    if (lastLoadedVisitId.current && lastLoadedVisitId.current !== visit.id) {
      await saveCurrentToDraft(lastLoadedVisitId.current);
    }

    const loadToken = ++visitLoadTokenRef.current;
    hydratedVisitIdRef.current = null;
    hadDraftRef.current = false;
    latestDraftPayloadRef.current = null;
    setSelectedVisit(visit);
    setPatient(visit.patients);
    lastLoadedVisitId.current = visit.id;
    try {
      localStorage.setItem('active_consultation_id', visit.id);
    } catch { /* ignore */ }

    if (visit.patients?.id) {
      supabase.from('patients').update({ last_opened_at: new Date().toISOString() }).eq('id', visit.patients.id).then();
    }

    // Load History asynchronously WITHOUT pulling heavy raw_paths/base64 images for all 10 past visits
    supabase
      .from('visits')
      .select('id, token_number, created_at, status, weight, blood_pressure, pulse_rate, spo2, temperature, cbg, diagnosis, assigned_doctor_id, prescriptions(id, visit_id, diagnosis, created_at, is_writing_mode)')
      .eq('patient_id', visit.patient_id)
      .neq('id', visit.id)
      .order('created_at', { ascending: false })
      .limit(10)
      .then(({ data: historyRes, error: historyErr }) => {
        if (historyErr) {
          console.error('[useConsultation] Visit history fetch error:', historyErr);
          return;
        }
        if (visitLoadTokenRef.current === loadToken) {
          setHistory(historyRes || []);
        }
      });

    // Load draft immediately: IndexedDB (full drawings) -> legacy localStorage -> lightweight meta backup
    let localDraft: any = null;
    if (checkForDrafts) {
      const idbDraft = await loadDraftIDB(`draft_${visit.id}`);
      if (visitLoadTokenRef.current !== loadToken) return;
      localDraft = validateDraft(idbDraft, visit.id);

      if (!localDraft) {
        try {
          const legacyRaw = localStorage.getItem(`draft_${visit.id}`);
          if (legacyRaw) {
            localDraft = validateDraft(JSON.parse(legacyRaw), visit.id);
          }
        } catch {
          localStorage.removeItem(`draft_${visit.id}`);
        }
      }

      if (!localDraft) {
        try {
          const metaRaw = localStorage.getItem(`draft_meta_${visit.id}`);
          if (metaRaw) {
            localDraft = validateDraft(JSON.parse(metaRaw), visit.id);
          }
        } catch {
          localStorage.removeItem(`draft_meta_${visit.id}`);
        }
      }
    }

    let restoredDraft: any = null;
    if (visit.draft_data && localDraft) {
      // Prefer the newest draft between local & cloud, always preserving local drawings
      const cloudNewer = (visit.draft_data.timestamp || 0) > (localDraft.timestamp || 0);
      restoredDraft = cloudNewer
        ? {
            ...visit.draft_data,
            prescriptionImage: localDraft.prescriptionImage || visit.draft_data.prescriptionImage || null,
            prescriptionPaths:
              (Array.isArray(localDraft.prescriptionPaths) && localDraft.prescriptionPaths.length > 0)
                ? localDraft.prescriptionPaths
                : (visit.draft_data.prescriptionPaths || []),
          }
        : {
            ...visit.draft_data,
            ...localDraft,
            prescriptionImage: localDraft.prescriptionImage || visit.draft_data.prescriptionImage || null,
            prescriptionPaths:
              (Array.isArray(localDraft.prescriptionPaths) && localDraft.prescriptionPaths.length > 0)
                ? localDraft.prescriptionPaths
                : (visit.draft_data.prescriptionPaths || []),
          };
    } else if (visit.draft_data) {
      restoredDraft = visit.draft_data;
    } else if (localDraft) {
      restoredDraft = localDraft;
    }

    // Always update active status & timestamp in DB so TV Display immediately reflects this patient as "last active"
    const markVisitAsActive = async () => {
      const nowIso = new Date().toISOString();
      const previousQueue = queryClient.getQueryData<any[]>(['visitQueue', clinic?.id, user?.id, profile?.id || myProfile?.id]);
      queryClient.setQueryData(['visitQueue', clinic?.id, user?.id, profile?.id || myProfile?.id], (oldQueue: any[]) =>
        (oldQueue || []).map(v => v.id === visit.id ? { ...v, status: 'in_consultation', updated_at: nowIso } : v)
      );
      try {
        const { error } = await supabase
          .from('visits')
          .update({ status: 'in_consultation', updated_at: nowIso })
          .eq('id', visit.id);
        if (error) throw error;
      } catch {
        if (visit.status === 'waiting') {
          queryClient.setQueryData(['visitQueue', clinic?.id, user?.id, profile?.id || myProfile?.id], previousQueue);
          toast.error("Network issue. Status sync failed.");
        }
      }
    };
    void markVisitAsActive();

    if (checkForDrafts && restoredDraft) {
      setDiagnosis('');
      setDiagnoses(
        Array.isArray(restoredDraft.diagnoses)
          ? restoredDraft.diagnoses
          : typeof restoredDraft.diagnosis === 'string' && restoredDraft.diagnosis.trim()
          ? restoredDraft.diagnosis.split(' / ')
          : []
      );
      setClinicalNotes(restoredDraft.clinicalNotes || '');
      setMedicines(restoredDraft.medicines || [{ type: 'Tab.', name: '', dosage: '', frequency: '', duration: '' }]);
      setAdvice(restoredDraft.advice || '');
      setPrescriptionImage(restoredDraft.prescriptionImage || null);
      setPrescriptionPaths(restoredDraft.prescriptionPaths || []);
      setIsWritingMode(restoredDraft.isWritingMode ?? false);
      setLastInputWay(restoredDraft.lastInputWay || (restoredDraft.isWritingMode ? 'writing' : 'typing'));
      setIsDraftRestored(true);
      hadDraftRef.current = true;
      setTimeout(() => {
        if (visitLoadTokenRef.current === loadToken) {
          hydratedVisitIdRef.current = visit.id;
        }
      }, 0);
      toast.info(`Restored draft for ${visit.patients?.name || 'patient'}`, { duration: 3000 });
      return;
    }

    setIsDraftRestored(false);

    // If no draft, load existing prescription (supports array or single-object FK response)
    const rxData = Array.isArray(visit.prescriptions) ? visit.prescriptions[0] : visit.prescriptions;
    if (rxData && typeof rxData === 'object') {
      setDiagnosis('');
      setDiagnoses(typeof rxData.diagnosis === 'string' && rxData.diagnosis.trim() ? rxData.diagnosis.split(' / ') : []);
      setClinicalNotes(typeof rxData.clinical_notes === 'string' ? rxData.clinical_notes : '');
      setMedicines(Array.isArray(rxData.medicines) && rxData.medicines.length > 0 ? rxData.medicines : [{ type: 'Tab.', name: '', dosage: '', frequency: '', duration: '' }]);
      
      const rxImage = rxData.advice_image;
      if (rxImage && rxImage.startsWith('data:image')) {
        setPrescriptionImage(rxImage);
        setAdvice('');
      } else if (rxImage && rxImage.startsWith('[')) {
        try {
          setPrescriptionImage(JSON.parse(rxImage));
          setAdvice('');
        } catch {
          setPrescriptionImage(rxImage);
        }
      } else {
        setPrescriptionImage(null);
        setAdvice(rxImage || '');
      }
      setIsWritingMode(rxData.is_writing_mode);
      setLastInputWay(rxData.is_writing_mode ? 'writing' : 'typing');
      setPrescriptionPaths(rxData.raw_paths || []);
    } else {
      setDiagnosis('');
      setDiagnoses([]);
      setClinicalNotes('');
      setMedicines([{ type: 'Tab.', name: '', dosage: '', frequency: '', duration: '' }]);
      setAdvice('');
      setPrescriptionImage(null);
      setPrescriptionPaths([]);
      setIsWritingMode(false);
      setLastInputWay('typing');
    }

    setTimeout(() => {
      if (visitLoadTokenRef.current === loadToken) {
        hydratedVisitIdRef.current = visit.id;
      }
    }, 0);
  };

  // Exit consultation cleanly back to queue list (saves/clears draft, stops auto-reopen on tab switch)
  const exitConsultation = useCallback(() => {
    const activeId = lastLoadedVisitId.current;
    if (activeId && hydratedVisitIdRef.current === activeId) {
      void saveCurrentToDraft(activeId);
    }
    try {
      localStorage.removeItem('active_consultation_id');
    } catch { /* ignore */ }
    lastLoadedVisitId.current = null;
    hydratedVisitIdRef.current = null;
    hadDraftRef.current = false;
    latestDraftPayloadRef.current = null;
    setIsDraftRestored(false);
    setSelectedVisit(null);
    setPatient(null);
  }, [saveCurrentToDraft]);

  // Auto-restore & hydrate in-progress consultation draft without flashing Queue on tab switch
  const hasHydratedInitialRef = useRef(false);
  const [savedActiveIdState] = useState<string | null>(() => {
    try { return localStorage.getItem('active_consultation_id'); } catch { return null; }
  });

  useEffect(() => {
    if (hasHydratedInitialRef.current) return;

    // Case 1: Selected visit was pre-hydrated synchronously from React Query cache -> load draft & history silently
    if (selectedVisit && hydratedVisitIdRef.current !== selectedVisit.id) {
      hasHydratedInitialRef.current = true;
      selectVisit(selectedVisit, true);
      return;
    }

    if (isLoadingQueue) return;

    hasHydratedInitialRef.current = true;
    try {
      const activeId = localStorage.getItem('active_consultation_id');
      if (!activeId) return;
      const matchingVisit = (queue || []).find((v: any) => v.id === activeId);
      if (matchingVisit) {
        selectVisit(matchingVisit, true);
      } else {
        localStorage.removeItem('active_consultation_id');
      }
    } catch { /* ignore */ }
  }, [queue, isLoadingQueue, selectedVisit]);

  const isRestoringActiveVisit = Boolean(
    savedActiveIdState && !selectedVisit && (isLoadingQueue || queue.some((v: any) => v.id === savedActiveIdState))
  );

  // Medicine details manipulation helpers
  const addMedicine = () => setMedicines(m => [...m, { type: 'Tab.', name: '', dosage: '', frequency: '', duration: '', route: '' }]);
  const removeMedicine = (i: number) => setMedicines(m => m.filter((_, idx) => idx !== i));
  const updateMedicine = (i: number, field: keyof Medicine, value: string) =>
    setMedicines(m => m.map((med, idx) => idx === i ? { ...med, [field]: value } : med));

  const handleMedicineKeyDown = (e: React.KeyboardEvent, index: number, fieldName: string) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const form = (e.target as HTMLElement).closest('.medicine-row');
      if (!form) return;
      const inputs = Array.from(form.querySelectorAll('input, select')) as HTMLElement[];
      const currentIndex = inputs.indexOf(e.target as HTMLElement);
      if (currentIndex < inputs.length - 1) {
        inputs[currentIndex + 1].focus();
      } else if (index === medicines.length - 1) {
        addMedicine();
        setTimeout(() => {
          const nextRow = form.parentElement?.lastElementChild?.querySelector('input');
          if (nextRow) nextRow.focus();
        }, 0);
      }
    }
  };

  // Diagnosis tag manipulation
  const addDiagnosisTag = (tag: string) => {
    const tags = [tag.trim().toUpperCase()].filter(Boolean);
    if (tags.length > 0) {
      const newDiagnoses = [...diagnoses];
      tags.forEach(t => {
        if (!newDiagnoses.includes(t)) {
          newDiagnoses.push(t);
        }
      });
      setDiagnoses(newDiagnoses);
      markRecentDiagnoses(tags);
    }
    setDiagnosis('');
  };

  const removeDiagnosisTag = (index: number) => {
    setDiagnoses(diagnoses.filter((_, i) => i !== index));
  };

  const applyProtocol = (protocol: any) => {
    const newMedicines = protocol.medicines.map((m: any) => ({
      type: m.type || 'Tab.',
      name: m.name,
      dosage: m.dosage || '',
      frequency: m.frequency || '',
      duration: m.duration || '',
      route: m.route || '',
      notes: m.instructions || m.notes || ''
    }));
    const currentMedicines = medicines.length === 1 && !medicines[0].name ? [] : medicines;
    setMedicines([...currentMedicines, ...newMedicines]);
    setLastInputWay('typing');
    toast.success(`Applied ${protocol.name} protocol`);
  };

  // Call patient notify staff + broadcast live voice call to TV Display
  const handleCallPatient = async (visit: any) => {
    try {
      const patientName = (visit.patients?.title ? visit.patients.title + ' ' : '') + (visit.patients?.name || 'Patient');

      // Broadcast instant call event to Waiting Room TV Display (plays chime + Tamil/English voice)
      if (clinic?.id) {
        try {
          const tvChannel = supabase.channel(`tv_display_${clinic.id}`);
          tvChannel.subscribe((status) => {
            if (status === 'SUBSCRIBED') {
              void tvChannel
                .send({
                  type: 'broadcast',
                  event: 'call_patient',
                  payload: {
                    visitId: visit.id,
                    tokenNumber: visit.token_number,
                    patientName,
                    calledAt: Date.now(),
                  },
                })
                .finally(() => {
                  window.setTimeout(() => supabase.removeChannel(tvChannel), 1200);
                });
            }
          });
        } catch { /* ignore */ }
      }

      if (visit.created_by) {
        const { error } = await supabase.from('notifications').insert({
          user_id: visit.created_by,
          clinic_id: clinic?.id,
          title: 'CALLING PATIENT',
          message: `Please send Patient: ${patientName} (Token #${visit.token_number}) to the doctor's room immediately.`,
          type: 'info',
          is_read: false
        });
        if (error) throw error;
        toast.success(`Calling patient ${patientName} (Staff notified)`);
      } else {
        const { data: staffProfiles } = await supabase
          .from('profiles')
          .select('user_id')
          .eq('clinic_id', clinic?.id)
          .neq('role', 'doctor')
          .neq('is_superadmin', true);
          
        if (staffProfiles && staffProfiles.length > 0) {
          const notifs = staffProfiles.map(staff => ({
            user_id: staff.user_id,
            clinic_id: clinic?.id,
            title: 'CALLING PATIENT',
            message: `Please send Patient: ${patientName} (Token #${visit.token_number}) to the doctor's room immediately.`,
            type: 'info',
            is_read: false
          }));
          const { error } = await supabase.from('notifications').insert(notifs);
          if (error) throw error;
          toast.success(`Calling patient ${patientName} (Clinic staff notified)`);
        } else {
          toast.success(`Calling patient ${patientName}`);
        }
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to notify staff, but calling patient...");
    }
  };

  // Save Prescription
  const savePrescription = async () => {
    if (!selectedVisit || !patient) return;

    // Mandatory Clinical Identity Guardrail: Check clinic & doctor details
    const docName = (myProfile?.full_name || profile?.full_name || '').trim();
    const docReg = (myProfile?.registration_id || profile?.registration_id || '').trim();
    const cachedAddress = clinic?.id ? (localStorage.getItem(`prescripto_clinic_address_${clinic.id}`) || '') : '';
    const clinicName = (clinic?.name || myProfile?.clinic_name || (profile as any)?.clinic_name || '').trim();
    const clinicAddress = (clinic?.address || myProfile?.clinic_address || (profile as any)?.clinic_address || cachedAddress || '').trim();

    if (!docName || !docReg || !clinicName || !clinicAddress) {
      toast.error('Cannot issue prescription: Clinic Name, Address, Doctor Name, and Registration ID are mandatory before consulting.', { duration: 5000 });
      return;
    }

    const isWriting = lastInputWay === 'writing';

    const pendingDiagnosis = diagnosis.trim().toUpperCase();
    const allDiagnoses = [...diagnoses];
    if (pendingDiagnosis && !allDiagnoses.includes(pendingDiagnosis)) {
      allDiagnoses.push(pendingDiagnosis);
    }
    const diagnosisStr = allDiagnoses.join(' / ').trim();
    const finalDiagnosis = diagnosisStr ? sanitizeText(diagnosisStr, 500) : null;
    const finalClinicalNotes = clinicalNotes ? sanitizeText(clinicalNotes, 2000) : null;
    const finalMedicines = medicines
        .filter(m => m.name.trim())
        .map(m => ({
            ...m,
            name: sanitizeText(m.name, 200),
            dosage: m.dosage ? sanitizeText(m.dosage, 100) : undefined,
            duration: m.duration ? sanitizeText(m.duration, 100) : undefined,
            instructions: m.notes ? sanitizeText(m.notes, 500) : undefined
        }));
    const finalAdviceImage = isWriting ? prescriptionImage : (advice ? sanitizeText(advice, 1000) : null);
    const finalPaths = isWriting ? prescriptionPaths : [];

    if (!isWriting && !finalDiagnosis && finalMedicines.length === 0 && !advice && !finalClinicalNotes) {
      toast.error('Please add diagnosis, notes, medicines or advice');
      return;
    }
    
    if (isWriting && !prescriptionImage) {
      toast.error('Please add handwriting using the template');
      return;
    }

    setSaving(true);
    setSaveError(null);

    if (!navigator.onLine) {
      toast.warning("Network connection lost. Saving prescription details locally.");
      setSyncStatus('offline_saved');
      setSaving(false);
      return;
    }

    try {
      // 1. Upload heavy canvas/handwriting drawing to Supabase Storage Bucket
      let storedAdviceImage = finalAdviceImage;
      if (isWriting && prescriptionImage) {
        storedAdviceImage = await uploadPrescriptionImage(
          prescriptionImage,
          clinic?.id || 'global',
          selectedVisit.id
        );
      }

      // 2. Insert lightweight URL & details into DB
      const { error: rxError } = await supabase.from('prescriptions').upsert({
        visit_id: selectedVisit.id,
        patient_id: patient.id,
        diagnosis: finalDiagnosis,
        clinical_notes: finalClinicalNotes,
        medicines: finalMedicines as any,
        advice_image: storedAdviceImage,
        raw_paths: finalPaths as any,
        is_writing_mode: isWritingMode,
        doctor_id: user?.id,
        clinic_id: clinic?.id,
        created_at: selectedVisit.created_at || new Date().toISOString()
      }, { onConflict: 'visit_id' });
      
      if (rxError) {
        setSaveError({ step: 'prescription', message: rxError.message });
        throw rxError;
      }

      const { error: visitError } = await supabase.from('visits').update({ 
        status: 'completed', 
        diagnosis: finalDiagnosis,
        draft_data: null
      }).eq('id', selectedVisit.id);

      if (visitError) {
        setSaveError({ step: 'visit', message: visitError.message });
        throw visitError;
      }

      void deleteDraftIDB(`draft_${selectedVisit.id}`);
      const collectedOrders = [
        ...finalMedicines.map((m) => m.notes).filter((s): s is string => Boolean(s && s.trim())),
        advice.trim(),
      ].filter(Boolean);
      void learnVoiceVocabulary({
        medicines: finalMedicines.map((m) => m.name),
        diagnoses: allDiagnoses,
        orders: collectedOrders,
      });
      if (allDiagnoses.length > 0) {
        markRecentDiagnoses(allDiagnoses);
      }
      localStorage.removeItem(`draft_${selectedVisit.id}`);
      localStorage.removeItem(`draft_meta_${selectedVisit.id}`);
      localStorage.removeItem('active_consultation_id');
      latestDraftPayloadRef.current = null;

      toast.success('Prescription saved & sent to Checkout Desk');
      
      setAdvice('');
      setSelectedVisit(null);
      setPatient(null);
      setHistory([]);
      setPrescriptionImage(null);
      setPrescriptionPaths([]);
      setDiagnosis('');
      setDiagnoses([]);
      setClinicalNotes('');
      setMedicines([{ type: 'Tab.', name: '', dosage: '', frequency: '', duration: '' }]);
      setSaveError(null);
      setSyncStatus('synced');

      queryClient.invalidateQueries({ queryKey: ['visitQueue'] });
      queryClient.invalidateQueries({ queryKey: ['prescriptionsToPrint', clinic?.id] });
      queryClient.invalidateQueries({ queryKey: ['printedPrescriptionsToday', clinic?.id] });
      fetchDiagnosisHistory();
    } catch (err: any) {
      toast.error(`Save Failed: ${err.message || 'Unknown error'}`);
    } finally {
      setSaving(false);
    }
  };

  const markAsNoShow = async (targetVisit?: any) => {
    const isVisitObj = targetVisit && typeof targetVisit === 'object' && 'id' in targetVisit && 'patient_id' in targetVisit;
    const visitToDelete = isVisitObj ? targetVisit : selectedVisit;
    if (!visitToDelete) return;

    setSaving(true);
    try {
      const patientId = visitToDelete.patient_id;
      const { error: rxDelErr } = await supabase.from('prescriptions').delete().eq('visit_id', visitToDelete.id);
      if (rxDelErr) throw rxDelErr;

      const { error: visitDelErr } = await supabase.from('visits').delete().eq('id', visitToDelete.id);
      if (visitDelErr) throw visitDelErr;
      
      const { data: otherVisits } = await supabase.from('visits').select('id').eq('patient_id', patientId).limit(1);
      if (!otherVisits || otherVisits.length === 0) {
        const { error: ptDelErr } = await supabase.from('patients').delete().eq('id', patientId);
        if (ptDelErr) console.warn('[useConsultation] Patient cleanup notice:', ptDelErr);
      }

      toast.success('Patient visit removed');
      void deleteDraftIDB(`draft_${visitToDelete.id}`);
      localStorage.removeItem(`draft_${visitToDelete.id}`);
      localStorage.removeItem(`draft_meta_${visitToDelete.id}`);
      if (selectedVisit?.id === visitToDelete.id) {
        localStorage.removeItem('active_consultation_id');
        latestDraftPayloadRef.current = null;
        setSelectedVisit(null);
        setPatient(null);
        setHistory([]);
        setPrescriptionImage(null);
        setPrescriptionPaths([]);
        setDiagnosis('');
        setDiagnoses([]);
        setClinicalNotes('');
        setMedicines([{ type: 'Tab.', name: '', dosage: '', frequency: '', duration: '' }]);
      }
      
      queryClient.invalidateQueries({ queryKey: ['visitQueue'] });
      await refetchQueue();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to remove patient visit');
    } finally {
      setSaving(false);
    }
  };

  return {
    queue,
    isLoadingQueue,
    isRestoringActiveVisit,
    refetchQueue,
    selectedVisit,
    setSelectedVisit,
    selectVisit,
    exitConsultation,
    patient,
    setPatient,
    history,
    setHistory,
    diagnosis,
    setDiagnosis,
    diagnoses,
    setDiagnoses,
    clinicalNotes,
    setClinicalNotes,
    medicines,
    setMedicines,
    advice,
    setAdvice,
    saving,
    prescriptionImage,
    setPrescriptionImage,
    prescriptionPaths,
    setPrescriptionPaths,
    isWritingMode,
    setIsWritingMode,
    lastInputWay,
    setLastInputWay,
    saveError,
    protocols,
    diagnosisHistory,
    recentDiagnoses,
    isDraftRestored,
    syncStatus,
    savePrescription,
    markAsNoShow,
    fetchDiagnosisHistory,
    addMedicine,
    removeMedicine,
    updateMedicine,
    handleMedicineKeyDown,
    addDiagnosisTag,
    removeDiagnosisTag,
    applyProtocol,
    handleCallPatient,
    myProfile,
  };
}
