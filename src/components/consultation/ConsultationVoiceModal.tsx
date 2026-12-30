import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence, LayoutGroup } from 'framer-motion';
import {
  Mic,
  MicOff,
  X,
  Volume2,
  VolumeX,
  ChevronRight,
  ChevronLeft,
  SkipForward,
  Check,
  Plus,
  Trash2,
  AlertCircle,
  History,
  Pencil,
  Bell,
  PenTool,
  Eye,
  ClipboardList,
  Activity,
  UserX,
  Printer,
  Loader2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { AgentState, Orb } from '@/components/ui/orb';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { HoldToDeleteButton } from '@/components/ui/HoldToDeleteButton';
import { cn, formatAge } from '@/lib/utils';
import { useModalBackHandler } from '@/lib/backNavigation';
import { printPrescription } from '@/lib/printPrescription';
import PrescriptionTemplate from '@/components/PrescriptionTemplate';
import type { Medicine } from '@/types/consultation';
import {
  applyTargetedDeleteCommand,
  createSpeechRecognitionInstance,
  detectPreviewFieldTarget,
  extractMedicineTypeSpeech,
  fetchGlobalVoiceVocabulary,
  isAppleMobileDevice,
  isMediaRecorderSupported,
  isSpeechRecognitionSupported,
  learnMedicineNames,
  learnVoiceVocabulary,
  pickSupportedAudioMimeType,
  requestMicrophonePermission,
  transcribeVoiceRxAudioWithAI,
  normalizeDurationSpeech,
  normalizeFrequencySpeech,
  normalizeRouteSpeech,
  normalizeTamilClinicalTranscript,
  parseDiagnosisSpeech,
  parseMedicineSpeech,
  parseVoiceRxWithAI,
  speakVoicePrompt,
  splitTrailingVoiceCommand,
  stopVoicePrompt,
  type StructuredVoiceRx,
  type StructuredVoiceVitals,
  type VoiceLang,
} from '@/lib/voiceRecognition';

type VoiceEditSection = 'diagnosis' | 'notes' | 'medicines' | 'advice';

type VoiceStepId =
  | 'diagnosis'
  | 'notes'
  | 'med_type'
  | 'med_name'
  | 'med_dosage'
  | 'med_route'
  | 'med_frequency'
  | 'med_duration'
  | 'med_notes'
  | 'med_more'
  | 'advice'
  | 'preview';

interface StepMeta {
  id: VoiceStepId;
  section: string;
  getQuestion: (medNum: number, med?: Medicine) => string;
  hint: string;
}

const MED_TYPES = ['Tab.', 'Cap.', 'Syp.', 'Inj.', 'Oin.', 'cr.', 'drops.', 'Supp.', 'Sac'];
const ROUTE_OPTIONS = ['Oral', 'I.M', 'I.V', 'I.M / I.V', 'S.C', 'External', 'Inhalation', 'Sublingual'];
const FREQUENCY_OPTIONS = [
  '1-0-1',
  '1-1-1',
  '0-0-1',
  '1-0-0',
  '0-1-0',
  '1-1-0',
  '0-1-1',
  'Stat',
  'SOS',
  'Twice daily',
  'Thrice daily',
  'Four times daily',
];
const DURATION_OPTIONS = ['1 Day', '2 Days', '3 Days', '5 Days', '7 Days', '10 Days', '2 Weeks', '1 Month'];
const REMARKS_OPTIONS = ['After food', 'Before food', 'Empty stomach', 'At bedtime', 'With warm water', 'External use'];

const STEPS: StepMeta[] = [
  {
    id: 'diagnosis',
    section: 'Diagnosis',
    getQuestion: () => 'What is the diagnosis?',
    hint: 'Say diagnosis (e.g. "Viral fever and URI"), or say "Next" / "Skip"',
  },
  {
    id: 'notes',
    section: 'Clinical Notes',
    getQuestion: () => 'Any clinical notes or symptoms?',
    hint: 'Speak clinical findings, or say "Skip" / "Previous"',
  },
  {
    id: 'med_type',
    section: 'Medicine Type',
    getQuestion: (n) => `Medicine ${n}: Which type?`,
    hint: 'Say Tablet, Capsule, Syrup, Injection, Ointment, or Drops — or choose below',
  },
  {
    id: 'med_name',
    section: 'Medicine Name',
    getQuestion: (n, m) => `Medicine ${n} (${m?.type || 'Tab.'}): Medicine name?`,
    hint: 'Say just the name (e.g. "Paracetamol") or full phrase ("Paracetamol 650mg 1-0-1 3 days")',
  },
  {
    id: 'med_dosage',
    section: 'Dosage / Count',
    getQuestion: (n, m) =>
      ['Oin.', 'cr.', 'drops.', 'Sac'].includes(m?.type || '')
        ? `Medicine ${n}: How many tubes or drops?`
        : `Medicine ${n}: What dosage?`,
    hint: 'Say e.g. "650 mg", "5 ml", or "1 tube" — say "Skip" or "Previous" anytime',
  },
  {
    id: 'med_route',
    section: 'Route',
    getQuestion: (n) => `Medicine ${n}: What route?`,
    hint: 'Say Oral, IV, IM, or External — or pick from the dropdown',
  },
  {
    id: 'med_frequency',
    section: 'Frequency',
    getQuestion: (n) => `Medicine ${n}: Frequency?`,
    hint: 'Say e.g. "1-0-1", "Twice daily", "Stat", or "SOS"',
  },
  {
    id: 'med_duration',
    section: 'Duration',
    getQuestion: (n) => `Medicine ${n}: How many days?`,
    hint: 'Say e.g. "5 days" or "1 week" — or pick from presets',
  },
  {
    id: 'med_notes',
    section: 'Remarks',
    getQuestion: (n) => `Medicine ${n}: Any remarks?`,
    hint: 'Say e.g. "After food", "Before food", or "Skip"',
  },
  {
    id: 'med_more',
    section: 'Another Medicine?',
    getQuestion: () => 'Add another medicine, or move to advice?',
    hint: 'Say "Yes" / "Add medicine" for next medicine, or "Next" / "Skip" for Advice',
  },
  {
    id: 'advice',
    section: 'Advice',
    getQuestion: () => 'Any advice for the patient?',
    hint: 'Say e.g. "Drink warm water, take rest" — say "Next" to view preview',
  },
  {
    id: 'preview',
    section: 'Prescription Preview',
    getQuestion: () => 'Here is your preview',
    hint: 'Say any field name to edit (e.g. "Diagnosis", "Medicine 1 dosage"), or say "Submit" / "Fill form"',
  },
];

interface VoicePayload {
  diagnoses: string[];
  clinicalNotes: string;
  medicines: Medicine[];
  advice: string;
}

interface ConsultationVoiceModalProps {
  open: boolean;
  onClose: () => void;
  patient?: any;
  visit?: any;
  patientName?: string;
  initialDiagnoses: string[];
  initialClinicalNotes: string;
  initialMedicines: Medicine[];
  initialAdvice: string;
  history?: any[];
  onOpenHistoryVisit?: (visit: any) => void;
  onOpenVitalsEdit?: () => void;
  onSaveVitals?: (vitals: StructuredVoiceVitals) => Promise<void> | void;
  onOpenPatientEdit?: () => void;
  onCallPatient?: () => void;
  onNoShow?: () => void;
  protocols?: any[];
  onApplyProtocol?: (protocol: any) => void;
  diagnosisHistory?: string[];
  recentDiagnoses?: string[];
  doctorName?: string;
  doctorQualifications?: string;
  doctorRegId?: string;
  doctorSignature?: string;
  clinicName?: string;
  clinicAddress?: string;
  clinicPhone?: string;
  onSwitchToWriting?: (payload: VoicePayload) => void;
  onSyncFields?: (payload: VoicePayload) => void;
  onApply: (payload: VoicePayload) => void;
  onSubmitPrescription?: (payload: VoicePayload) => void;
}

export default function ConsultationVoiceModal({
  open,
  onClose,
  patient,
  visit,
  patientName,
  initialDiagnoses,
  initialClinicalNotes,
  initialMedicines,
  initialAdvice,
  history = [],
  onOpenHistoryVisit,
  onOpenVitalsEdit,
  onSaveVitals,
  onOpenPatientEdit,
  onCallPatient,
  onNoShow,
  protocols = [],
  onApplyProtocol,
  diagnosisHistory = [],
  recentDiagnoses = [],
  doctorName,
  doctorQualifications,
  doctorRegId,
  doctorSignature,
  clinicName,
  clinicAddress,
  clinicPhone,
  onSwitchToWriting,
  onSyncFields,
  onApply,
  onSubmitPrescription,
}: ConsultationVoiceModalProps) {
  useModalBackHandler(open, onClose);

  const sessionKey = visit?.id ? `prescripto_voice_session_${visit.id}` : null;

  const [stepIndex, setStepIndex] = useState(0);
  const [diagnoses, setDiagnoses] = useState<string[]>([]);
  const [clinicalNotes, setClinicalNotes] = useState('');
  const [medicines, setMedicines] = useState<Medicine[]>([{ type: 'Tab.', name: '', route: 'Oral' }]);
  const [activeMedIdx, setActiveMedIdx] = useState(0);
  const [advice, setAdvice] = useState('');
  const [newDxInput, setNewDxInput] = useState('');
  const [liveVitals, setLiveVitals] = useState<StructuredVoiceVitals>({});
  const [showInlineVitals, setShowInlineVitals] = useState(false);
  const [vitalsDraft, setVitalsDraft] = useState<StructuredVoiceVitals>({});

  const [voiceLang, setVoiceLang] = useState<VoiceLang>('en-IN');
  const [freeSpeakMode, setFreeSpeakMode] = useState(true);
  const [aiStatus, setAiStatus] = useState<'idle' | 'mapping' | 'mapped' | 'fallback'>('idle');
  const [aiFallbackNote, setAiFallbackNote] = useState<string | null>(null);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const isAppleDevice = isAppleMobileDevice();
  const speechSupported = isSpeechRecognitionSupported();
  const canRecordAudio = isMediaRecorderSupported();
  const [voiceEngine, setVoiceEngine] = useState<'cloud' | 'live'>(() =>
    (isAppleDevice || !speechSupported) && canRecordAudio ? 'cloud' : 'live'
  );
  const [isCloudRecording, setIsCloudRecording] = useState(false);
  const [isTranscribingAudio, setIsTranscribingAudio] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [isMicOn, setIsMicOn] = useState(() => !((isAppleDevice || !speechSupported) && canRecordAudio) && !isAppleDevice);
  const [isListening, setIsListening] = useState(false);
  const [isSpeakingPrompt, setIsSpeakingPrompt] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [lastHeardText, setLastHeardText] = useState('');
  const [micError, setMicError] = useState<string | null>(null);
  const [promptTick, setPromptTick] = useState(0);
  const [cameFromPreview, setCameFromPreview] = useState(false);
  const [showHistoryDrawer, setShowHistoryDrawer] = useState(false);
  const [showProtocolMenu, setShowProtocolMenu] = useState(false);
  const [printOnStationery, setPrintOnStationery] = useState(false);
  const [activeEditSection, setActiveEditSection] = useState<VoiceEditSection | null>(null);
  const [activeEditMedIdx, setActiveEditMedIdx] = useState<number | null>(null);

  const workspaceScrollRef = useRef<HTMLDivElement | null>(null);
  const sectionRefs = useRef<Record<VoiceEditSection, HTMLDivElement | null>>({
    diagnosis: null,
    notes: null,
    medicines: null,
    advice: null,
  });
  const medRowRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const editHighlightTimerRef = useRef<number | null>(null);
  const [showNoShowConfirm, setShowNoShowConfirm] = useState(false);

  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(false);
  const startedFromGestureRef = useRef(false);
  const lastErrorWasFatalRef = useRef(false);
  const recStartedAtRef = useRef(0);
  const gotResultInSessionRef = useRef(false);
  const quickEndCountRef = useRef(0);
  const initializedVisitRef = useRef<string | null>(null);
  const stepIndexRef = useRef(stepIndex);
  stepIndexRef.current = stepIndex;
  const activeMedIdxRef = useRef(activeMedIdx);
  activeMedIdxRef.current = activeMedIdx;
  const isMicOnRef = useRef(isMicOn);
  isMicOnRef.current = isMicOn;
  const isSpeakingRef = useRef(isSpeakingPrompt);
  isSpeakingRef.current = isSpeakingPrompt;
  const freeSpeakModeRef = useRef(freeSpeakMode);
  freeSpeakModeRef.current = freeSpeakMode;
  const aiRequestSeqRef = useRef(0);
  const freeSpeakTranscriptRef = useRef('');
  const latestAltsRef = useRef<string[]>([]);
  const knownMedicinesRef = useRef<string[]>([]);
  const knownDiagnosesRef = useRef<string[]>([]);
  const knownOrdersRef = useRef<string[]>([]);
  const voiceLangRef = useRef(voiceLang);
  voiceLangRef.current = voiceLang;
  const aiFlushTimerRef = useRef<number | null>(null);
  const aiInFlightRef = useRef(false);
  const aiPendingFlushRef = useRef(false);
  const latestRxRef = useRef<StructuredVoiceRx>({
    diagnoses: [],
    clinicalNotes: '',
    vitals: {},
    medicines: [{ type: 'Tab.', name: '', route: 'Oral' }],
    advice: '',
  });
  latestRxRef.current = { diagnoses, clinicalNotes, vitals: liveVitals, medicines, advice };

  const onSaveVitalsRef = useRef(onSaveVitals);
  onSaveVitalsRef.current = onSaveVitals;

  useEffect(() => {
    if (!visit) return;
    setLiveVitals({
      weight: visit.weight != null ? String(visit.weight) : undefined,
      blood_pressure: visit.blood_pressure || undefined,
      pulse_rate: visit.pulse_rate != null ? String(visit.pulse_rate) : undefined,
      spo2: visit.spo2 != null ? String(visit.spo2) : undefined,
      temperature: visit.temperature != null ? String(visit.temperature) : undefined,
      cbg: visit.cbg != null ? String(visit.cbg) : undefined,
    });
  }, [visit?.id, visit?.weight, visit?.blood_pressure, visit?.pulse_rate, visit?.spo2, visit?.temperature, visit?.cbg]);

  const commitPendingDiagnosis = useCallback((rawInput?: string) => {
    const raw = (rawInput ?? newDxInput).trim();
    if (!raw) return;
    const tag = raw.toUpperCase();
    setDiagnoses((prev) => Array.from(new Set([...prev, tag])));
    void learnVoiceVocabulary({ diagnoses: [tag] });
    setNewDxInput('');
  }, [newDxInput]);

  const currentStep = STEPS[stepIndex];

  const clearVoiceSessionStorage = useCallback(() => {
    if (!sessionKey) return;
    try {
      sessionStorage.removeItem(sessionKey);
    } catch {}
  }, [sessionKey]);

  // Initialize state when modal opens (restoring saved voice session across tab switches)
  useEffect(() => {
    if (!open) {
      initializedVisitRef.current = null;
      return;
    }
    mountedRef.current = true;

    let restored: any = null;
    if (sessionKey) {
      try {
        const raw = sessionStorage.getItem(sessionKey);
        if (raw) restored = JSON.parse(raw);
      } catch {}
    }

    const restoredDx = Array.isArray(restored?.diagnoses) ? restored.diagnoses : [];
    const seededDx = Array.from(new Set([...(initialDiagnoses || []), ...restoredDx]));
    const seededNotes =
      typeof restored?.clinicalNotes === 'string' && restored.clinicalNotes
        ? restored.clinicalNotes
        : initialClinicalNotes || '';
    const seededMedsRaw =
      Array.isArray(restored?.medicines) && restored.medicines.length > 0
        ? restored.medicines
        : initialMedicines;
    const seededMeds =
      Array.isArray(seededMedsRaw) && seededMedsRaw.length > 0
        ? seededMedsRaw.map((m: Medicine) => ({ ...m }))
        : [{ type: 'Tab.', name: '', route: 'Oral' }];
    const seededAdvice =
      typeof restored?.advice === 'string' && restored.advice
        ? restored.advice
        : initialAdvice || '';

    setDiagnoses(seededDx);
    setClinicalNotes(seededNotes);
    setMedicines(seededMeds);
    setAdvice(seededAdvice);
    setStepIndex(typeof restored?.stepIndex === 'number' ? restored.stepIndex : 0);
    setActiveMedIdx(typeof restored?.activeMedIdx === 'number' ? restored.activeMedIdx : 0);
    if (typeof restored?.freeSpeakMode === 'boolean') setFreeSpeakMode(restored.freeSpeakMode);
    if (restored?.voiceLang) setVoiceLang(restored.voiceLang);
    freeSpeakTranscriptRef.current = typeof restored?.freeSpeakTranscript === 'string' ? restored.freeSpeakTranscript : '';

    setInterimText('');
    setLastHeardText('');
    setMicError(null);
    setCameFromPreview(false);
    setAiStatus('idle');
    setAiFallbackNote(null);
    aiInFlightRef.current = false;
    aiPendingFlushRef.current = false;
    if (aiFlushTimerRef.current) {
      window.clearTimeout(aiFlushTimerRef.current);
      aiFlushTimerRef.current = null;
    }
    lastErrorWasFatalRef.current = false;
    quickEndCountRef.current = 0;
    startedFromGestureRef.current = false;
    setIsCloudRecording(false);
    setIsTranscribingAudio(false);
    setRecordSeconds(0);
    setIsMicOn(!isAppleDevice && voiceEngine === 'live');
    initializedVisitRef.current = visit?.id || '__active__';
    void fetchGlobalVoiceVocabulary(visit?.clinic_id).then((vocab) => {
      if (!mountedRef.current) return;
      knownMedicinesRef.current = vocab.medicines;
      knownDiagnosesRef.current = vocab.diagnoses;
      knownOrdersRef.current = vocab.orders;
    });

    return () => {
      mountedRef.current = false;
      if (editHighlightTimerRef.current) {
        window.clearTimeout(editHighlightTimerRef.current);
        editHighlightTimerRef.current = null;
      }
      if (aiFlushTimerRef.current) {
        window.clearTimeout(aiFlushTimerRef.current);
        aiFlushTimerRef.current = null;
      }
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      if (mediaRecorderRef.current) {
        try {
          mediaRecorderRef.current.onstop = null;
          mediaRecorderRef.current.ondataavailable = null;
          if (mediaRecorderRef.current.state !== 'inactive') {
            mediaRecorderRef.current.stop();
          }
        } catch {}
        mediaRecorderRef.current = null;
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => {
          try { t.stop(); } catch {}
        });
        mediaStreamRef.current = null;
      }
      stopVoicePrompt();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.onend = null;
          recognitionRef.current.stop();
        } catch {}
        recognitionRef.current = null;
      }
      setIsListening(false);
      setIsCloudRecording(false);
    };
  }, [open, visit?.id]);

  // Persist voice session metadata & sync changes back to ConsultationForm IndexedDB draft
  useEffect(() => {
    if (!open || !initializedVisitRef.current) return;
    if (sessionKey) {
      try {
        sessionStorage.setItem(
          sessionKey,
          JSON.stringify({
            diagnoses,
            clinicalNotes,
            medicines,
            advice,
            stepIndex,
            activeMedIdx,
            freeSpeakMode,
            voiceLang,
            freeSpeakTranscript: freeSpeakTranscriptRef.current,
          })
        );
      } catch {}
    }
    const timer = window.setTimeout(() => {
      if (!mountedRef.current) return;
      onSyncFields?.({
        diagnoses,
        clinicalNotes,
        medicines,
        advice,
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [open, sessionKey, diagnoses, clinicalNotes, medicines, advice, stepIndex, activeMedIdx, freeSpeakMode, voiceLang]);

  const stopRecognition = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
    }
    setIsListening(false);
  }, []);

  const buildFinalPayload = useCallback((): VoicePayload => {
    const pendingTag = newDxInput.trim().toUpperCase();
    const finalDx = pendingTag ? Array.from(new Set([...diagnoses, pendingTag])) : diagnoses;
    const cleanedMeds = medicines.filter((m) => m.name.trim().length > 0);
    const medOrders = cleanedMeds
      .flatMap((m) => [m.notes, m.frequency && m.duration ? `${m.frequency} for ${m.duration}` : ''])
      .filter((s): s is string => Boolean(s && s.trim().length > 2));
    if (advice.trim()) medOrders.push(advice.trim());
    void learnVoiceVocabulary({
      medicines: cleanedMeds.map((m) => m.name),
      diagnoses: finalDx,
      orders: medOrders,
    });
    return {
      diagnoses: finalDx,
      clinicalNotes: clinicalNotes.trim(),
      medicines: cleanedMeds.length > 0 ? cleanedMeds : [{ type: 'Tab.', name: '' }],
      advice: advice.trim(),
    };
  }, [advice, clinicalNotes, diagnoses, medicines, newDxInput]);

  const handleCloseExplicit = useCallback(() => {
    stopVoicePrompt();
    stopRecognition();
    clearVoiceSessionStorage();
    onClose();
  }, [clearVoiceSessionStorage, onClose, stopRecognition]);

  const handleApplyAndClose = useCallback(() => {
    stopVoicePrompt();
    stopRecognition();
    clearVoiceSessionStorage();
    onApply(buildFinalPayload());
    onClose();
  }, [buildFinalPayload, clearVoiceSessionStorage, onApply, onClose, stopRecognition]);

  const handleSubmitAndClose = useCallback(() => {
    stopVoicePrompt();
    stopRecognition();
    clearVoiceSessionStorage();
    const payload = buildFinalPayload();
    if (onSubmitPrescription) {
      onSubmitPrescription(payload);
    } else {
      onApply(payload);
    }
    onClose();
  }, [buildFinalPayload, clearVoiceSessionStorage, onApply, onClose, onSubmitPrescription, stopRecognition]);

  const goNextStep = useCallback(() => {
    if (stepIndexRef.current < STEPS.length - 1) {
      setStepIndex((i) => Math.min(STEPS.length - 1, i + 1));
      setInterimText('');
    } else {
      handleApplyAndClose();
    }
  }, [handleApplyAndClose]);

  const goPrevStep = useCallback(() => {
    if (stepIndexRef.current > 0) {
      setStepIndex((i) => Math.max(0, i - 1));
      setInterimText('');
    }
  }, []);

  const jumpToStep = useCallback((id: VoiceStepId) => {
    const idx = STEPS.findIndex((s) => s.id === id);
    if (idx !== -1) {
      setStepIndex(idx);
      setInterimText('');
    }
  }, []);

  const handleAddMedicineRow = useCallback((stayInFreeSpeak = false) => {
    setMedicines((prev) => {
      const next = [...prev, { type: 'Tab.', name: '', route: 'Oral' }];
      setActiveMedIdx(next.length - 1);
      return next;
    });
    if (!stayInFreeSpeak) {
      const typeStepIdx = STEPS.findIndex((s) => s.id === 'med_type');
      setStepIndex(typeStepIdx !== -1 ? typeStepIdx : 2);
    }
    setInterimText('');
  }, []);

  const updateActiveMed = useCallback((patch: Partial<Medicine>, targetIndex?: number) => {
    const target = typeof targetIndex === 'number' ? targetIndex : activeMedIdxRef.current;
    setMedicines((prev) =>
      prev.map((m, idx) => (idx === target ? { ...m, ...patch } : m))
    );
  }, []);

  const triggerSectionEditHighlight = useCallback((section: VoiceEditSection, medIdx?: number) => {
    setActiveEditSection(section);
    setActiveEditMedIdx(typeof medIdx === 'number' ? medIdx : null);
    if (editHighlightTimerRef.current) {
      window.clearTimeout(editHighlightTimerRef.current);
    }
    editHighlightTimerRef.current = window.setTimeout(() => {
      if (!mountedRef.current) return;
      setActiveEditSection(null);
      setActiveEditMedIdx(null);
    }, 2400);

    // Scroll actively edited section into the clear upper area above the floating Live Orb
    window.setTimeout(() => {
      if (!mountedRef.current) return;
      const container = workspaceScrollRef.current;
      const target =
        section === 'medicines' && typeof medIdx === 'number' && medRowRefs.current[medIdx]
          ? medRowRefs.current[medIdx]
          : sectionRefs.current[section];
      if (!container || !target) return;
      const containerRect = container.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const nextTop = container.scrollTop + (targetRect.top - containerRect.top) - 10;
      container.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
    }, 60);
  }, []);

  const detectAndHighlightRxChanges = useCallback(
    (
      prevRx: StructuredVoiceRx,
      nextPartial: {
        diagnoses?: string[];
        clinicalNotes?: string;
        medicines?: Medicine[];
        advice?: string;
      },
      preferredMedIdx?: number
    ) => {
      const dxChanged =
        Array.isArray(nextPartial.diagnoses) &&
        JSON.stringify(nextPartial.diagnoses) !== JSON.stringify(prevRx.diagnoses || []);
      const notesChanged =
        typeof nextPartial.clinicalNotes === 'string' &&
        nextPartial.clinicalNotes.trim() !== (prevRx.clinicalNotes || '').trim();

      const validNextMeds = Array.isArray(nextPartial.medicines)
        ? nextPartial.medicines.filter((m) => (m.name || '').trim().length > 0)
        : [];
      const validPrevMeds = (prevRx.medicines || []).filter((m) => (m.name || '').trim().length > 0);
      let medsChanged = false;
      let changedMedIdx = preferredMedIdx ?? 0;
      if (validNextMeds.length > 0) {
        if (validNextMeds.length !== validPrevMeds.length) {
          medsChanged = true;
          changedMedIdx = Math.max(0, validNextMeds.length - 1);
        } else {
          for (let i = 0; i < validNextMeds.length; i++) {
            if (JSON.stringify(validNextMeds[i]) !== JSON.stringify(validPrevMeds[i])) {
              medsChanged = true;
              changedMedIdx = i;
              break;
            }
          }
        }
      }

      const adviceChanged =
        typeof nextPartial.advice === 'string' &&
        nextPartial.advice.trim() !== (prevRx.advice || '').trim();

      if (dxChanged && (prevRx.diagnoses || []).length === 0) {
        triggerSectionEditHighlight('diagnosis');
      } else if (dxChanged && !notesChanged && !medsChanged && !adviceChanged) {
        triggerSectionEditHighlight('diagnosis');
      } else if (adviceChanged) {
        triggerSectionEditHighlight('advice');
      } else if (medsChanged) {
        triggerSectionEditHighlight('medicines', changedMedIdx);
      } else if (notesChanged) {
        triggerSectionEditHighlight('notes');
      } else if (dxChanged) {
        triggerSectionEditHighlight('diagnosis');
      }
    },
    [triggerSectionEditHighlight]
  );

  const runAiClinicalMapping = useCallback(
    async (spokenText: string, stepId: string, medIdxSnapshot: number, isFreeMode: boolean) => {
      if (isFreeMode) {
        if (aiInFlightRef.current) {
          aiPendingFlushRef.current = true;
          return;
        }
        aiInFlightRef.current = true;
      }

      const seq = ++aiRequestSeqRef.current;
      const snapshotState = latestRxRef.current;
      setAiStatus('mapping');
      setAiFallbackNote(null);

      try {
        const invokeOpts = {
          transcript: spokenText,
          currentStep: isFreeMode ? 'free_dictation' : stepId,
          activeMedIndex: medIdxSnapshot,
          currentState: snapshotState,
          languageHint: voiceLangRef.current,
          alternatives: latestAltsRef.current,
          knownMedicines: knownMedicinesRef.current,
          knownDiagnoses: knownDiagnosesRef.current,
          knownOrders: knownOrdersRef.current,
        };

        let result = await parseVoiceRxWithAI(invokeOpts);

        // One silent automatic retry for transient network/model hiccups before showing fallback UI
        if (!result.rx && result.fallbackReason !== 'edge_fn_outdated' && mountedRef.current) {
          await new Promise((r) => window.setTimeout(r, 450));
          if (!mountedRef.current) return;
          result = await parseVoiceRxWithAI(invokeOpts);
        }

        if (!mountedRef.current) return;

        const aiParsed = result.rx;
        if (!aiParsed) {
          if (seq === aiRequestSeqRef.current) {
            setAiStatus('fallback');
            setAiFallbackNote(
              result.fallbackReason === 'edge_fn_outdated'
                ? 'Edge Function prescripto-piko needs redeploy for full AI Tamil→English translation'
                : result.detail || 'AI temporarily unavailable — please check internet connection.'
            );
          }

          if (isFreeMode) {
            const normalizedFull = normalizeTamilClinicalTranscript(spokenText)
              .replace(/\b(\w+)(?:\s+\1\b)+/gi, '$1')
              .replace(/^(?:this is(?: the)?|patient is)\s+/i, '')
              .replace(/\s+/g, ' ')
              .trim();
            if (!normalizedFull) return;

            const parsedMeds = parseMedicineSpeech(normalizedFull, { type: 'Tab.', route: 'Oral' });
            const hasMedCue = /\b(tab|tablet|cap|capsule|syp|syrup|inj|injection|oin|ointment|cream|drops|mg|ml|1-0-1|1-1-1|0-0-1|after food|before food|paracetamol|dolo|amoxicillin|azithromycin|cetirizine|pantop)\b/i.test(normalizedFull);
            if (hasMedCue && parsedMeds.name) {
              setMedicines([parsedMeds]);
            }

            const dxMatches: string[] = [];
            if (/\bfever\b/i.test(normalizedFull)) dxMatches.push('FEVER');
            if (/\b(?:uri|cold|coryza)\b/i.test(normalizedFull)) dxMatches.push('URI');
            if (/\bcough\b/i.test(normalizedFull)) dxMatches.push('COUGH');
            if (/\bafi\b/i.test(normalizedFull)) dxMatches.push('AFI');
            const nextDxList = dxMatches.length > 0
              ? Array.from(new Set([...(snapshotState.diagnoses || []), ...dxMatches]))
              : undefined;
            if (nextDxList) {
              setDiagnoses((prev) => Array.from(new Set([...prev, ...dxMatches])));
            }

            let nextAdvStr: string | undefined;
            if (/\b(rest|water|fluids|advice)\b/i.test(normalizedFull)) {
              const advParts: string[] = [];
              if (/\brest\b/i.test(normalizedFull)) advParts.push('Take adequate rest.');
              if (/\b(water|fluids)\b/i.test(normalizedFull)) advParts.push('Drink plenty of fluids.');
              if (advParts.length > 0) {
                nextAdvStr = advParts.join(' ');
                setAdvice(nextAdvStr);
              }
            }

            // Do not overwrite already-polished clinical notes with raw fallback dictation when AI is offline
            const noteClean = normalizedFull
              .replace(/\b(?:tablet|capsule|syrup|injection|paracetamol|dolo|amoxicillin|azithromycin|cetirizine|pantop|after food|before food|take adequate rest|drink plenty of water|advice)\b/gi, ' ')
              .replace(/\s+/g, ' ')
              .trim();
            const nextNotesStr =
              noteClean && !/[\u0B80-\u0BFF]/.test(noteClean) && !snapshotState.clinicalNotes
                ? noteClean.charAt(0).toUpperCase() + noteClean.slice(1)
                : undefined;
            if (nextNotesStr) {
              setClinicalNotes(nextNotesStr);
            }

            detectAndHighlightRxChanges(snapshotState, {
              diagnoses: nextDxList,
              clinicalNotes: nextNotesStr,
              medicines: hasMedCue && parsedMeds.name ? [parsedMeds] : undefined,
              advice: nextAdvStr,
            });
          }
          return;
        }

        if (seq === aiRequestSeqRef.current) {
          setAiStatus('mapped');
          setAiFallbackNote(null);
        }

        // Advance rolling buffer cleanly so deleted/edited diagnoses aren't resurrected on subsequent chunks
        if (isFreeMode && freeSpeakTranscriptRef.current.startsWith(spokenText)) {
          freeSpeakTranscriptRef.current = freeSpeakTranscriptRef.current.slice(spokenText.length).trim();
        }

        if (Array.isArray(aiParsed.diagnoses)) {
          setDiagnoses((prev) => {
            if (isFreeMode || stepId === 'preview_edit') return aiParsed.diagnoses;
            return aiParsed.diagnoses.length > 0
              ? Array.from(new Set([...prev, ...aiParsed.diagnoses]))
              : prev;
          });
        }

        if (aiParsed.vitals) {
          setLiveVitals((prev) => ({ ...prev, ...aiParsed.vitals }));
          void onSaveVitalsRef.current?.(aiParsed.vitals);
        }

        // Allow AI to replace, move, OR clear clinicalNotes in free/preview mode
        if (typeof aiParsed.clinicalNotes === 'string') {
          const nextNotes = aiParsed.clinicalNotes.trim();
          if (isFreeMode || stepId === 'preview_edit' || nextNotes) {
            setClinicalNotes(nextNotes);
          }
        }

        if (Array.isArray(aiParsed.medicines) && aiParsed.medicines.length > 0) {
          setMedicines((prev) => {
            const validAiMeds = aiParsed.medicines.filter((m) => (m.name || '').trim().length > 0);
            if (validAiMeds.length === 0) return prev;
            if (isFreeMode) return validAiMeds;

            const next = [...prev];
            validAiMeds.forEach((aiMed, idx) => {
              const targetIdx = idx === 0 && medIdxSnapshot < next.length ? medIdxSnapshot : idx;
              if (targetIdx < next.length) {
                const existing = next[targetIdx];
                next[targetIdx] = {
                  ...existing,
                  type: aiMed.type || existing.type,
                  name: aiMed.name || existing.name,
                  dosage: aiMed.dosage || existing.dosage,
                  count: aiMed.count || existing.count,
                  route: aiMed.route || existing.route,
                  frequency: aiMed.frequency || existing.frequency,
                  duration: aiMed.duration || existing.duration,
                  notes: aiMed.notes || existing.notes,
                };
              } else {
                next.push(aiMed);
              }
            });
            return next;
          });
        }

        // Allow AI to replace, move, OR clear advice in free/preview mode
        if (typeof aiParsed.advice === 'string') {
          const nextAdvice = aiParsed.advice.trim();
          if (isFreeMode || stepId === 'preview_edit' || nextAdvice) {
            setAdvice(nextAdvice);
          }
        }

        // Persist newly learned medicines, diagnoses & clinical orders across all clinics
        const learnedOrdersFromAi = [
          ...(Array.isArray(aiParsed.medicines)
            ? aiParsed.medicines.map((m) => m.notes).filter((s): s is string => Boolean(s && s.trim()))
            : []),
          typeof aiParsed.advice === 'string' && aiParsed.advice.trim().length > 3 ? aiParsed.advice.trim() : '',
        ].filter(Boolean);
        void learnVoiceVocabulary({
          medicines: Array.isArray(aiParsed.medicines) ? aiParsed.medicines.map((m) => m.name).filter(Boolean) : [],
          diagnoses: Array.isArray(aiParsed.diagnoses) ? aiParsed.diagnoses : [],
          orders: learnedOrdersFromAi,
        });

        detectAndHighlightRxChanges(
          snapshotState,
          {
            diagnoses: Array.isArray(aiParsed.diagnoses)
              ? isFreeMode || stepId === 'preview_edit'
                ? aiParsed.diagnoses
                : aiParsed.diagnoses.length > 0
                  ? Array.from(new Set([...(snapshotState.diagnoses || []), ...aiParsed.diagnoses]))
                  : snapshotState.diagnoses
              : undefined,
            clinicalNotes:
              typeof aiParsed.clinicalNotes === 'string' &&
              (isFreeMode || stepId === 'preview_edit' || aiParsed.clinicalNotes.trim())
                ? aiParsed.clinicalNotes.trim()
                : undefined,
            medicines:
              Array.isArray(aiParsed.medicines) && aiParsed.medicines.length > 0
                ? aiParsed.medicines
                : undefined,
            advice:
              typeof aiParsed.advice === 'string' &&
              (isFreeMode || stepId === 'preview_edit' || aiParsed.advice.trim())
                ? aiParsed.advice.trim()
                : undefined,
          },
          medIdxSnapshot
        );
      } finally {
        if (isFreeMode) {
          aiInFlightRef.current = false;
          if (aiPendingFlushRef.current && mountedRef.current) {
            aiPendingFlushRef.current = false;
            const latestBuffer = freeSpeakTranscriptRef.current.trim();
            if (latestBuffer) {
              void runAiClinicalMapping(latestBuffer, 'free_dictation', activeMedIdxRef.current, true);
            }
          }
        }
      }
    },
    []
  );

  // 850ms debounce coalesces pauses mid-sentence and cuts token usage ~40-50% per consultation
  const scheduleFreeSpeakFlush = useCallback(
    (immediate = false) => {
      if (aiFlushTimerRef.current) {
        window.clearTimeout(aiFlushTimerRef.current);
        aiFlushTimerRef.current = null;
      }
      const flushNow = () => {
        const fullText = freeSpeakTranscriptRef.current.trim();
        if (fullText) {
          void runAiClinicalMapping(fullText, 'free_dictation', activeMedIdxRef.current, true);
        }
      };
      if (immediate) {
        flushNow();
      } else {
        aiFlushTimerRef.current = window.setTimeout(flushNow, 850);
      }
    },
    [runAiClinicalMapping]
  );

  const processFinalTranscript = useCallback(
    (transcript: string) => {
      const raw = transcript.trim();
      if (!raw) return;
      setLastHeardText(raw);

      const { content, command } = splitTrailingVoiceCommand(raw);
      const activeStep = STEPS[stepIndexRef.current].id;
      const isFreeMode = freeSpeakModeRef.current && activeStep !== 'preview';

      if (command === 'repeat') {
        setPromptTick((t) => t + 1);
        return;
      }
      if (command === 'clear' && !content) {
        if (isFreeMode) {
          freeSpeakTranscriptRef.current = '';
          setDiagnoses([]);
          setClinicalNotes('');
          setMedicines([{ type: 'Tab.', name: '', route: 'Oral' }]);
          setActiveMedIdx(0);
          setAdvice('');
          return;
        }
        if (activeStep === 'diagnosis') setDiagnoses([]);
        else if (activeStep === 'notes') setClinicalNotes('');
        else if (activeStep === 'med_type') updateActiveMed({ type: 'Tab.' });
        else if (activeStep === 'med_name') updateActiveMed({ name: '' });
        else if (activeStep === 'med_dosage') updateActiveMed({ dosage: '', count: '' });
        else if (activeStep === 'med_route') updateActiveMed({ route: '' });
        else if (activeStep === 'med_frequency') updateActiveMed({ frequency: '' });
        else if (activeStep === 'med_duration') updateActiveMed({ duration: '' });
        else if (activeStep === 'med_notes') updateActiveMed({ notes: '' });
        else if (activeStep === 'advice') setAdvice('');
        return;
      }
      if (command === 'back' && !content) {
        goPrevStep();
        return;
      }
      if (command === 'preview' && !content) {
        if (isFreeMode) scheduleFreeSpeakFlush(true);
        setCameFromPreview(false);
        jumpToStep('preview');
        return;
      }
      if (command === 'fill_form' && !content) {
        handleApplyAndClose();
        return;
      }
      if ((command === 'submit' || command === 'done') && !content) {
        handleSubmitAndClose();
        return;
      }
      if (command === 'add_medicine' && !content) {
        handleAddMedicineRow(isFreeMode);
        return;
      }
      if ((command === 'next' || command === 'skip') && !content) {
        if (activeStep === 'preview') {
          handleSubmitAndClose();
        } else {
          goNextStep();
        }
        return;
      }

      // Preview & Free Speak: handle uniform targeted "remove" / "delete" / "clear" commands immediately across all clinics
      if ((isFreeMode || activeStep === 'preview') && content) {
        const delResult = applyTargetedDeleteCommand(content, latestRxRef.current);
        if (delResult.handled && delResult.nextState) {
          freeSpeakTranscriptRef.current = '';
          setDiagnoses(delResult.nextState.diagnoses);
          setClinicalNotes(delResult.nextState.clinicalNotes);
          setMedicines(delResult.nextState.medicines);
          setAdvice(delResult.nextState.advice);
          if (typeof delResult.changedMedIdx === 'number') {
            setActiveMedIdx(delResult.changedMedIdx);
          }
          if (delResult.changedSection) {
            triggerSectionEditHighlight(delResult.changedSection, delResult.changedMedIdx);
          }
          return;
        }
      }

      // Preview voice commands: bare field names navigate; rich instructions ("only URI", "pulse 86 BP 120/80") edit live with AI!
      if (activeStep === 'preview' && content) {
        const cleanPreviewSpeech = content.replace(/[.,!?]+$/g, '').trim();
        const wordCount = cleanPreviewSpeech.split(/\s+/).filter(Boolean).length;
        const target = detectPreviewFieldTarget(cleanPreviewSpeech);
        if (target && wordCount <= 3) {
          if (typeof target.medIndex === 'number' && target.medIndex < medicines.length) {
            setActiveMedIdx(target.medIndex);
          }
          setFreeSpeakMode(false);
          setCameFromPreview(true);
          jumpToStep(target.stepId);
          return;
        }
        if (cleanPreviewSpeech) {
          void runAiClinicalMapping(cleanPreviewSpeech, 'preview_edit', activeMedIdxRef.current, false);
          return;
        }
      }

      // Free Speak rolling AI dictation
      if (isFreeMode && content) {
        const cleanText = content.replace(/[.,!?]+$/g, '').trim();
        if (cleanText) {
          freeSpeakTranscriptRef.current = freeSpeakTranscriptRef.current
            ? `${freeSpeakTranscriptRef.current} ${cleanText}`
            : cleanText;
          scheduleFreeSpeakFlush(command === 'preview' || command === 'submit' || command === 'done' || command === 'fill_form');
        }
        if (command === 'preview') {
          setCameFromPreview(false);
          jumpToStep('preview');
        } else if (command === 'fill_form') {
          handleApplyAndClose();
        } else if (command === 'submit' || command === 'done') {
          handleSubmitAndClose();
        } else if (command === 'clear') {
          freeSpeakTranscriptRef.current = '';
          setDiagnoses([]);
          setClinicalNotes('');
          setMedicines([{ type: 'Tab.', name: '', route: 'Oral' }]);
          setActiveMedIdx(0);
          setAdvice('');
        }
        return;
      }

      // Guided field mode: instant local + background Gemini AI refinement
      if (content) {
        const cleanText = content.replace(/[.,!?]+$/g, '').trim();
        const wordCount = cleanText.split(/\s+/).filter(Boolean).length;
        const medIdxSnapshot = activeMedIdxRef.current;
        const shouldAiRefine =
          activeStep === 'med_name' ||
          activeStep === 'diagnosis' ||
          activeStep === 'notes' ||
          activeStep === 'advice' ||
          wordCount >= 2;

        if (activeStep === 'diagnosis') {
          const parsed = parseDiagnosisSpeech(cleanText);
          if (parsed.length > 0) {
            setDiagnoses((prev) => Array.from(new Set([...prev, ...parsed])));
            triggerSectionEditHighlight('diagnosis');
          }
          if (shouldAiRefine) void runAiClinicalMapping(cleanText, activeStep, medIdxSnapshot, false);
        } else if (activeStep === 'notes') {
          const formatted = cleanText.charAt(0).toUpperCase() + cleanText.slice(1);
          setClinicalNotes((prev) => (prev ? `${prev.trim()} ${formatted}` : formatted));
          triggerSectionEditHighlight('notes');
          if (shouldAiRefine) void runAiClinicalMapping(cleanText, activeStep, medIdxSnapshot, false);
        } else if (activeStep === 'med_type') {
          const { type: detectedType, stripped } = extractMedicineTypeSpeech(cleanText);
          if (detectedType) {
            const defaultRoute =
              detectedType === 'Inj.'
                ? 'I.M / I.V'
                : detectedType === 'Oin.' || detectedType === 'cr.'
                  ? 'External'
                  : 'Oral';
            updateActiveMed({ type: detectedType, route: defaultRoute });
            const leftover = stripped
              .replace(/\b(it'?s|this\s+is|ah|uh|um|an|a)\b/gi, ' ')
              .trim();
            if (leftover.length > 2) {
              setMedicines((prev) =>
                prev.map((m, idx) =>
                  idx === medIdxSnapshot ? parseMedicineSpeech(cleanText, m) : m
                )
              );
              void runAiClinicalMapping(cleanText, 'med_name', medIdxSnapshot, false);
            }
            if (!command) {
              goNextStep();
              return;
            }
          } else if (wordCount >= 2) {
            void runAiClinicalMapping(cleanText, activeStep, medIdxSnapshot, false);
          }
        } else if (activeStep === 'med_name') {
          setMedicines((prev) =>
            prev.map((m, idx) =>
              idx === medIdxSnapshot ? parseMedicineSpeech(cleanText, m) : m
            )
          );
          void runAiClinicalMapping(cleanText, activeStep, medIdxSnapshot, false);
          if (!command) {
            goNextStep();
            return;
          }
        } else if (activeStep === 'med_dosage') {
          const parsed = parseMedicineSpeech(cleanText, medicines[medIdxSnapshot]);
          const val = parsed.dosage || parsed.count || cleanText;
          const isTopical = ['Oin.', 'cr.', 'drops.', 'Sac'].includes(
            medicines[medIdxSnapshot]?.type || ''
          );
          updateActiveMed(isTopical ? { count: val } : { dosage: val });
          if (wordCount >= 2) void runAiClinicalMapping(cleanText, activeStep, medIdxSnapshot, false);
          if (!command) {
            goNextStep();
            return;
          }
        } else if (activeStep === 'med_route') {
          updateActiveMed({ route: normalizeRouteSpeech(cleanText) });
          if (!command) {
            goNextStep();
            return;
          }
        } else if (activeStep === 'med_frequency') {
          updateActiveMed({ frequency: normalizeFrequencySpeech(cleanText) });
          if (!command) {
            goNextStep();
            return;
          }
        } else if (activeStep === 'med_duration') {
          updateActiveMed({ duration: normalizeDurationSpeech(cleanText) });
          if (!command) {
            goNextStep();
            return;
          }
        } else if (activeStep === 'med_notes') {
          const formatted = cleanText.charAt(0).toUpperCase() + cleanText.slice(1);
          updateActiveMed({ notes: formatted });
          if (wordCount >= 2) void runAiClinicalMapping(cleanText, activeStep, medIdxSnapshot, false);
          if (!command) {
            goNextStep();
            return;
          }
        } else if (activeStep === 'med_more') {
          if (/\b(advice|no\s+more|move\s+to\s+advice)\b/i.test(cleanText)) {
            goNextStep();
            return;
          }
          const newMed = parseMedicineSpeech(cleanText, { type: 'Tab.', route: 'Oral' });
          if (newMed.name) {
            const nextIdx = medicines.length;
            setMedicines((prev) => {
              const next = [...prev, newMed];
              setActiveMedIdx(next.length - 1);
              return next;
            });
            void runAiClinicalMapping(cleanText, 'med_name', nextIdx, false);
            jumpToStep('med_dosage');
            return;
          }
        } else if (activeStep === 'advice') {
          const formatted = cleanText.charAt(0).toUpperCase() + cleanText.slice(1);
          setAdvice((prev) => (prev ? `${prev.trim()}. ${formatted}` : formatted));
          triggerSectionEditHighlight('advice');
          if (wordCount >= 2) void runAiClinicalMapping(cleanText, activeStep, medIdxSnapshot, false);
        }
      }

      if (command === 'next' || command === 'skip') {
        goNextStep();
      } else if (command === 'back') {
        goPrevStep();
      } else if (command === 'preview') {
        setCameFromPreview(false);
        jumpToStep('preview');
      } else if (command === 'fill_form') {
        handleApplyAndClose();
      } else if (command === 'submit' || command === 'done') {
        handleSubmitAndClose();
      }
    },
    [
      goNextStep,
      goPrevStep,
      handleAddMedicineRow,
      handleApplyAndClose,
      handleSubmitAndClose,
      jumpToStep,
      medicines,
      runAiClinicalMapping,
      scheduleFreeSpeakFlush,
      triggerSectionEditHighlight,
      updateActiveMed,
    ]
  );

  const startRecognition = useCallback(() => {
    if (!open || !mountedRef.current || !speechSupported || !isMicOnRef.current || isSpeakingRef.current || document.hidden) {
      return;
    }
    if (recognitionRef.current) return;

    const rec = createSpeechRecognitionInstance(voiceLang);
    if (!rec) return;

    lastErrorWasFatalRef.current = false;
    gotResultInSessionRef.current = false;
    recStartedAtRef.current = Date.now();

    rec.onstart = () => {
      if (!mountedRef.current) return;
      setIsListening(true);
      setMicError(null);
    };

    rec.onresult = (event: any) => {
      if (!mountedRef.current) return;
      gotResultInSessionRef.current = true;
      quickEndCountRef.current = 0;
      setMicError(null);
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const txt = res[0]?.transcript || '';
        if (res.isFinal) {
          const alts: string[] = [];
          for (let j = 1; j < res.length && j < 3; j++) {
            const altTxt = res[j]?.transcript?.trim();
            if (altTxt && altTxt !== txt.trim()) alts.push(altTxt);
          }
          latestAltsRef.current = alts;
          setInterimText('');
          processFinalTranscript(txt);
        } else {
          interim += txt;
        }
      }
      if (interim) {
        setInterimText(interim.trim());
      }
    };

    rec.onerror = (event: any) => {
      if (!mountedRef.current) return;
      const errCode = event?.error;
      if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
        lastErrorWasFatalRef.current = true;
        setMicError(
          isAppleDevice
            ? 'Mic permission blocked on iPad/iPhone. Allow Microphone in Safari ("aA" → Website Settings → Microphone → Allow) and turn on Settings → General → Keyboard → Enable Dictation.'
            : 'Microphone permission denied. Please allow mic access in browser settings.'
        );
        setIsMicOn(false);
        stopRecognition();
      } else if (errCode === 'audio-capture') {
        lastErrorWasFatalRef.current = true;
        setMicError('No active microphone found or another app is using the mic.');
        setIsMicOn(false);
        stopRecognition();
      } else if (errCode === 'network') {
        setMicError('Speech recognition network unavailable. Check your internet connection.');
      }
    };

    rec.onend = () => {
      recognitionRef.current = null;
      setIsListening(false);
      if (lastErrorWasFatalRef.current) {
        lastErrorWasFatalRef.current = false;
        return;
      }
      const elapsed = Date.now() - recStartedAtRef.current;
      if (elapsed < 350 && !gotResultInSessionRef.current) {
        quickEndCountRef.current += 1;
      } else {
        quickEndCountRef.current = 0;
      }
      if (quickEndCountRef.current >= 2 && isAppleDevice) {
        setIsMicOn(false);
        isMicOnRef.current = false;
        setMicError(
          'Tap the Mic button to speak. If blocked, allow Microphone in Safari settings and turn on Settings → General → Keyboard → Enable Dictation.'
        );
        return;
      }
      if (mountedRef.current && open && isMicOnRef.current && !isSpeakingRef.current && !document.hidden) {
        window.setTimeout(() => {
          if (mountedRef.current && open && isMicOnRef.current && !isSpeakingRef.current && !document.hidden) {
            startRecognition();
          }
        }, isAppleDevice ? 220 : 160);
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch (err: any) {
      recognitionRef.current = null;
      setIsListening(false);
      lastErrorWasFatalRef.current = true;
      setIsMicOn(false);
      isMicOnRef.current = false;
      const msg = String(err?.name || err?.message || '');
      if (/notallowed|security/i.test(msg)) {
        setMicError(
          isAppleDevice
            ? 'Tap "Enable Mic" to grant access. On iPad/iPhone, check Safari → Website Settings → Microphone → Allow and Enable Dictation.'
            : 'Microphone permission denied. Please allow mic access in browser settings.'
        );
      } else {
        setMicError('Could not start voice recognition. Tap the Mic button to try again.');
      }
    }
  }, [isAppleDevice, open, processFinalTranscript, speechSupported, stopRecognition, voiceLang]);

  const releaseCloudStream = useCallback(() => {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
      mediaStreamRef.current = null;
    }
  }, []);

  const stopCloudRecordingAndTranscribe = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (!rec || rec.state === 'inactive') {
      releaseCloudStream();
      setIsCloudRecording(false);
      return;
    }
    try {
      rec.stop();
    } catch {
      releaseCloudStream();
      setIsCloudRecording(false);
    }
  }, [releaseCloudStream]);

  const startCloudRecording = useCallback(async () => {
    if (isTranscribingAudio || mediaRecorderRef.current?.state === 'recording') return;
    setMicError(null);
    setAiFallbackNote(null);
    stopVoicePrompt();
    stopRecognition();

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof (window as any).MediaRecorder !== 'function') {
      setMicError(
        isAppleDevice
          ? 'Audio recording is unavailable here. Open PreScripto in Safari over HTTPS.'
          : 'Audio recording is not supported in this browser.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current || !open) {
        stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
        return;
      }
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];

      const preferredMime = pickSupportedAudioMimeType();
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, {
          mimeType: preferredMime,
          audioBitsPerSecond: 64000,
        });
      } catch {
        recorder = new MediaRecorder(stream);
      }

      recorder.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const mime = recorder.mimeType || preferredMime || 'audio/mp4';
        const chunks = audioChunksRef.current;
        audioChunksRef.current = [];
        mediaRecorderRef.current = null;
        releaseCloudStream();

        if (!mountedRef.current) return;
        setIsCloudRecording(false);
        setRecordSeconds(0);

        if (chunks.length === 0) {
          setMicError('No audio captured. Tap the Mic button and speak clearly.');
          return;
        }

        const blob = new Blob(chunks, { type: mime });
        if (blob.size < 400) {
          setMicError('Recording was too short. Hold/talk for at least 1 second.');
          return;
        }

        setIsTranscribingAudio(true);
        setAiStatus('mapping');
        const step = STEPS[stepIndexRef.current];
        const snapshotState = latestRxRef.current;

        const result = await transcribeVoiceRxAudioWithAI({
          audioBlob: blob,
          mimeType: mime,
          currentStep: freeSpeakModeRef.current ? 'free_dictation' : step.id === 'preview' ? 'preview_edit' : step.id,
          activeMedIndex: activeMedIdxRef.current,
          currentState: snapshotState,
          languageHint: voiceLangRef.current,
          knownMedicines: knownMedicinesRef.current,
          knownDiagnoses: knownDiagnosesRef.current,
          knownOrders: knownOrdersRef.current,
        });

        if (!mountedRef.current) return;
        setIsTranscribingAudio(false);

        if (!result.rx) {
          setAiStatus('fallback');
          const msg = result.fallbackReason === 'edge_fn_outdated'
            ? 'Deploy the updated prescripto-piko Edge Function in Supabase to enable Cloud Voice Rx on iPad/iPhone.'
            : result.detail || 'Could not transcribe audio. Please try again.';
          setMicError(msg);
          setAiFallbackNote(msg);
          return;
        }

        setAiStatus('mapped');
        setAiFallbackNote(null);
        setMicError(null);
        if (result.transcript) {
          setLastHeardText(result.transcript);
        }
        const aiParsed = result.rx;
        if (Array.isArray(aiParsed.diagnoses)) {
          setDiagnoses(aiParsed.diagnoses);
        }
        if (aiParsed.vitals) {
          setLiveVitals((prev) => ({ ...prev, ...aiParsed.vitals }));
          void onSaveVitalsRef.current?.(aiParsed.vitals);
        }
        if (typeof aiParsed.clinicalNotes === 'string') {
          setClinicalNotes(aiParsed.clinicalNotes.trim());
        }
        if (Array.isArray(aiParsed.medicines) && aiParsed.medicines.length > 0) {
          const validMeds = aiParsed.medicines.filter((m) => (m.name || '').trim().length > 0);
          if (validMeds.length > 0) {
            setMedicines(validMeds);
          }
        }
        if (typeof aiParsed.advice === 'string') {
          setAdvice(aiParsed.advice.trim());
        }
        const cloudLearnedOrders = [
          ...(Array.isArray(aiParsed.medicines)
            ? aiParsed.medicines.map((m) => m.notes).filter((s): s is string => Boolean(s && s.trim()))
            : []),
          typeof aiParsed.advice === 'string' && aiParsed.advice.trim().length > 3 ? aiParsed.advice.trim() : '',
        ].filter(Boolean);
        void learnVoiceVocabulary({
          medicines: Array.isArray(aiParsed.medicines) ? aiParsed.medicines.map((m) => m.name).filter(Boolean) : [],
          diagnoses: Array.isArray(aiParsed.diagnoses) ? aiParsed.diagnoses : [],
          orders: cloudLearnedOrders,
        });
        detectAndHighlightRxChanges(snapshotState, {
          diagnoses: Array.isArray(aiParsed.diagnoses) ? aiParsed.diagnoses : undefined,
          clinicalNotes: typeof aiParsed.clinicalNotes === 'string' ? aiParsed.clinicalNotes.trim() : undefined,
          medicines: Array.isArray(aiParsed.medicines) ? aiParsed.medicines : undefined,
          advice: typeof aiParsed.advice === 'string' ? aiParsed.advice.trim() : undefined,
        });
      };

      mediaRecorderRef.current = recorder;
      setRecordSeconds(0);
      setIsCloudRecording(true);
      setInterimText('');
      recorder.start();

      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => {
          const next = s + 1;
          // Auto-stop at 120s so clips stay safely under the 6MB base64 limit
          if (next >= 120) {
            stopCloudRecordingAndTranscribe();
          }
          return next;
        });
      }, 1000);
    } catch (err: any) {
      releaseCloudStream();
      setIsCloudRecording(false);
      const name = String(err?.name || '');
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setMicError(
          isAppleDevice
            ? 'Microphone access blocked. Tap "aA" / Settings → Website Settings → Microphone → Allow, then tap Record again.'
            : 'Microphone permission denied. Please allow mic access in browser settings.'
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setMicError('No microphone detected on this device.');
      } else {
        setMicError('Could not start recording. Check microphone permissions and try again.');
      }
    }
  }, [isAppleDevice, isTranscribingAudio, open, releaseCloudStream, stopCloudRecordingAndTranscribe, stopRecognition]);

  const handleSwitchVoiceEngine = useCallback((next: 'cloud' | 'live') => {
    if (next === voiceEngine) return;
    setMicError(null);
    stopVoicePrompt();
    stopRecognition();
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.stop();
      } catch {}
    }
    releaseCloudStream();
    mediaRecorderRef.current = null;
    setIsCloudRecording(false);
    setRecordSeconds(0);
    setVoiceEngine(next);

    if (next === 'live' && speechSupported) {
      quickEndCountRef.current = 0;
      lastErrorWasFatalRef.current = false;
      isMicOnRef.current = true;
      const step = STEPS[stepIndexRef.current];
      const shouldSpeakPrompt = ttsEnabled && (!freeSpeakModeRef.current || step.id === 'preview');
      if (!shouldSpeakPrompt) {
        startedFromGestureRef.current = true;
        setIsSpeakingPrompt(false);
        isSpeakingRef.current = false;
        setIsMicOn(true);
        startRecognition();
      } else {
        setIsMicOn(true);
      }
    } else {
      setIsMicOn(false);
      isMicOnRef.current = false;
    }
  }, [releaseCloudStream, speechSupported, startRecognition, stopRecognition, ttsEnabled, voiceEngine]);

  const handleToggleMic = useCallback(() => {
    if (voiceEngine === 'cloud') {
      if (isTranscribingAudio) return;
      if (isCloudRecording) {
        stopCloudRecordingAndTranscribe();
      } else {
        void startCloudRecording();
      }
      return;
    }

    if (isMicOnRef.current) {
      startedFromGestureRef.current = false;
      isMicOnRef.current = false;
      setIsMicOn(false);
      stopVoicePrompt();
      stopRecognition();
      return;
    }

    setMicError(null);
    quickEndCountRef.current = 0;
    lastErrorWasFatalRef.current = false;
    isMicOnRef.current = true;
    const step = STEPS[stepIndexRef.current];
    const shouldSpeakPrompt = ttsEnabled && (!freeSpeakModeRef.current || step.id === 'preview');

    // Start speech recognition synchronously inside the tap gesture so iOS/iPadOS Safari
    // shows the native Microphone/Dictation prompt and doesn't reject the call.
    if (!shouldSpeakPrompt) {
      startedFromGestureRef.current = true;
      setIsSpeakingPrompt(false);
      isSpeakingRef.current = false;
      setIsMicOn(true);
      startRecognition();
    } else {
      setIsMicOn(true);
    }
  }, [isCloudRecording, isTranscribingAudio, startCloudRecording, startRecognition, stopCloudRecordingAndTranscribe, stopRecognition, ttsEnabled, voiceEngine]);

  const handleRetryMicPermission = useCallback(async () => {
    setMicError(null);
    quickEndCountRef.current = 0;
    lastErrorWasFatalRef.current = false;
    if (voiceEngine === 'cloud') {
      void startCloudRecording();
      return;
    }
    const perm = await requestMicrophonePermission();
    if (!mountedRef.current) return;
    if (!perm.granted) {
      setMicError(perm.error || 'Microphone permission denied.');
      setIsMicOn(false);
      isMicOnRef.current = false;
      return;
    }
    setMicError(null);
    isMicOnRef.current = true;
    setIsMicOn(true);
    startedFromGestureRef.current = true;
    startRecognition();
  }, [startCloudRecording, startRecognition, voiceEngine]);

  // Browser tab visibility recovery: pause mic cleanly when tab hides, resume seamlessly when visible again
  useEffect(() => {
    if (!open || voiceEngine === 'cloud') return;
    const onVisibilityChange = () => {
      if (!mountedRef.current) return;
      if (document.hidden) {
        stopRecognition();
      } else if (isMicOnRef.current && !isSpeakingRef.current) {
        window.setTimeout(() => startRecognition(), 180);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [open, startRecognition, stopRecognition, voiceEngine]);

  // Single unified effect for TTS prompts + clean delayed mic restart across language switches
  useEffect(() => {
    if (!open || !speechSupported || voiceEngine === 'cloud') return;
    const step = STEPS[stepIndex];
    const activeMed = medicines[activeMedIdx];
    const spokenLine = step.getQuestion(activeMedIdx + 1, activeMed);
    const shouldSpeakPrompt = ttsEnabled && (!freeSpeakMode || step.id === 'preview');

    // If recognition was just started synchronously inside a user tap gesture,
    // keep that live session running instead of stopping and restarting via setTimeout.
    if (isMicOn && startedFromGestureRef.current && !shouldSpeakPrompt) {
      startedFromGestureRef.current = false;
      return;
    }
    startedFromGestureRef.current = false;

    stopRecognition();

    let restartTimer: number | null = null;
    if (!isMicOn) {
      setIsSpeakingPrompt(false);
      isSpeakingRef.current = false;
      return;
    }

    if (shouldSpeakPrompt) {
      setIsSpeakingPrompt(true);
      isSpeakingRef.current = true;
      speakVoicePrompt(
        spokenLine,
        () => {
          if (!mountedRef.current) return;
          setIsSpeakingPrompt(false);
          isSpeakingRef.current = false;
          if (isMicOnRef.current) startRecognition();
        },
        voiceLang
      );
    } else {
      setIsSpeakingPrompt(false);
      isSpeakingRef.current = false;
      // Short 150ms yield allows Chrome's audio session to release cleanly when switching EN/Tanglish/JP languages
      restartTimer = window.setTimeout(() => {
        if (mountedRef.current && open && isMicOnRef.current && !isSpeakingRef.current) {
          startRecognition();
        }
      }, 150);
    }
    return () => {
      if (restartTimer) window.clearTimeout(restartTimer);
    };
  }, [open, isMicOn, stepIndex, activeMedIdx, ttsEnabled, freeSpeakMode, voiceLang, speechSupported, promptTick]);

  if (!open || typeof document === 'undefined') return null;

  const activeMed = medicines[activeMedIdx] || medicines[0] || { type: 'Tab.', name: '', route: 'Oral' };
  const isMedicineSection = currentStep.id.startsWith('med_');
  const isTopical = ['Oin.', 'cr.', 'drops.', 'Sac'].includes(activeMed.type);
  const isPreviewStep = currentStep.id === 'preview';
  const filledMedsCount = medicines.filter((m) => m.name.trim().length > 0).length;
  const voiceDxSuggestions = (() => {
    const q = newDxInput.trim().toLowerCase();
    if (!q) return [];
    const pool = Array.from(new Set([...recentDiagnoses, ...diagnosisHistory])).filter(
      (h) => !diagnoses.includes(h)
    );
    const prefixMatches: string[] = [];
    const substringMatches: string[] = [];
    for (const item of pool) {
      const lower = item.toLowerCase();
      if (lower.startsWith(q)) prefixMatches.push(item);
      else if (lower.includes(q)) substringMatches.push(item);
    }
    return [...prefixMatches, ...substringMatches].slice(0, 8);
  })();

  const handleApplyProtocolLocal = (p: any) => {
    const protoDx = Array.isArray(p?.diagnoses)
      ? p.diagnoses
      : p?.diagnosis
        ? [String(p.diagnosis)]
        : [];
    if (protoDx.length > 0) {
      setDiagnoses((prev) => Array.from(new Set([...prev, ...protoDx])));
    }
    if (Array.isArray(p?.medicines) && p.medicines.length > 0) {
      setMedicines((prev) => {
        const cleanExisting = prev.filter((m) => m.name.trim().length > 0);
        const mappedProto = p.medicines.map((m: any) => ({ ...m }));
        return cleanExisting.length > 0 ? [...cleanExisting, ...mappedProto] : mappedProto;
      });
    }
    if (p?.advice) setAdvice(String(p.advice));
    onApplyProtocol?.(p);
    setShowProtocolMenu(false);
  };

  return (
    <>
      {createPortal(
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[80] flex flex-col skynex-mesh-bg text-foreground p-2.5 sm:p-5 overflow-hidden"
      >
        {/* 1. Top Control Header */}
        <div className="w-full max-w-5xl mx-auto shrink-0 space-y-1.5 sm:space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2.5 px-3.5 py-2 rounded-[22px] bg-white/70 dark:bg-slate-900/60 backdrop-blur-2xl backdrop-saturate-150 border border-slate-900/[0.06] dark:border-white/[0.06] shadow-[0_10px_30px_-10px_rgba(15,23,42,0.14)] dark:shadow-[0_12px_34px_-10px_rgba(0,0,0,0.6)]">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[11px] sm:text-xs font-black uppercase tracking-wider text-foreground">
                      Voice Rx
                    </span>
                    <span className="text-[8px] sm:text-[9px] font-black px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 uppercase tracking-wider">
                      Beta
                    </span>
                    {patientName && (
                      <Badge variant="secondary" className="text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-normal break-words [overflow-wrap:anywhere] text-left leading-tight max-w-full">
                        {patientName}
                      </Badge>
                    )}
                    {visit?.token_number && (
                      <Badge variant="outline" className="text-[10px] font-mono font-bold px-1.5 py-0 rounded-full shrink-0">
                        #{visit.token_number}
                      </Badge>
                    )}
                  </div>

                  {(!freeSpeakMode || isPreviewStep) && (
                    <div className="flex items-center gap-1 mt-1">
                      {STEPS.map((s, idx) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setStepIndex(idx)}
                          className={cn(
                            'h-1.5 rounded-full transition-all duration-300',
                            idx === stepIndex
                              ? 'w-5 bg-primary'
                              : idx < stepIndex
                                ? 'w-2.5 bg-emerald-500/80'
                                : 'w-1.5 bg-muted-foreground/25 hover:bg-muted-foreground/45'
                          )}
                          title={s.section}
                        />
                      ))}
                      <span className="text-[10px] text-muted-foreground font-bold ml-1">
                        {stepIndex + 1}/{STEPS.length}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Mobile Mute + Close pinned right on Row 1 */}
              <div className="flex sm:hidden items-center gap-1 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => {
                    if (ttsEnabled) stopVoicePrompt();
                    setTtsEnabled((v) => !v);
                  }}
                  className="h-7 w-7 rounded-full"
                  title={ttsEnabled ? 'Mute voice prompts' : 'Enable voice prompts'}
                >
                  {ttsEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5 text-muted-foreground" />}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={handleCloseExplicit}
                  className="h-7 w-7 rounded-full hover:bg-destructive/15 hover:text-destructive"
                  title="Close Voice Mode"
                >
                  <X className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-1.5 sm:gap-2">
              {/* AI Free Speak vs Guided Segmented Toggle */}
              <div className="inline-flex p-0.5 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.05] dark:border-white/[0.08] backdrop-blur-md">
                <button
                  type="button"
                  onClick={() => {
                    setFreeSpeakMode(true);
                    if (isPreviewStep) setStepIndex(0);
                  }}
                  className={cn(
                    'px-2.5 py-1 rounded-full text-[11px] font-bold transition-all',
                    freeSpeakMode
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  AI Free Speak
                </button>
                <button
                  type="button"
                  onClick={() => setFreeSpeakMode(false)}
                  className={cn(
                    'px-2.5 py-1 rounded-full text-[11px] font-bold transition-all',
                    !freeSpeakMode
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  Guided
                </button>
              </div>

              <select
                value={voiceLang}
                onChange={(e) => setVoiceLang(e.target.value as VoiceLang)}
                aria-label="Voice recognition language"
                className="h-7 sm:h-8 px-2.5 sm:px-3 rounded-full bg-white/75 dark:bg-slate-800/75 backdrop-blur-xl border border-slate-900/[0.06] dark:border-white/[0.08] text-[11px] font-bold text-foreground outline-none cursor-pointer shadow-2xs"
              >
                <option value="en-IN">English (India)</option>
                <option value="en-US">English (US)</option>
                <option value="ta-IN">Tanglish</option>
                <option value="ja-JP">Japanese (日本語)</option>
              </select>

              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => {
                  if (ttsEnabled) stopVoicePrompt();
                  setTtsEnabled((v) => !v);
                }}
                className="hidden sm:inline-flex h-8 w-8 rounded-full"
                title={ttsEnabled ? 'Mute voice prompts' : 'Enable voice prompts'}
              >
                {ttsEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 text-muted-foreground" />}
              </Button>

              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={handleCloseExplicit}
                className="hidden sm:inline-flex h-8 w-8 rounded-full hover:bg-destructive/15 hover:text-destructive"
                title="Close Voice Mode"
              >
                <X className="w-4 h-4" />
              </Button>
            </div>
          </div>

          {/* 2. Clinical Parity Strip: Multi-line Wrapping (All Vitals & Actions visible in one view without horizontal scroll) */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-2 rounded-[22px] bg-white/70 dark:bg-slate-900/60 backdrop-blur-2xl backdrop-saturate-150 border border-slate-900/[0.06] dark:border-white/[0.06] shadow-[0_8px_24px_-8px_rgba(15,23,42,0.12)] dark:shadow-[0_12px_30px_-10px_rgba(0,0,0,0.6)]">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {patient && (
                <span className="font-bold text-muted-foreground mr-0.5 whitespace-nowrap">
                  {formatAge(patient)}/{patient?.sex?.charAt(0) ?? '—'}
                </span>
              )}
              {[
                { k: 'Wt', v: liveVitals.weight ? `${liveVitals.weight}kg` : null },
                { k: 'BP', v: liveVitals.blood_pressure || null },
                { k: 'Pulse', v: liveVitals.pulse_rate ? `${liveVitals.pulse_rate}` : null },
                { k: 'SpO2', v: liveVitals.spo2 ? `${liveVitals.spo2}%` : null },
                { k: 'Temp', v: liveVitals.temperature ? `${liveVitals.temperature}°F` : null },
                { k: 'CBG', v: liveVitals.cbg ? `${liveVitals.cbg}` : null },
              ].map((item) => (
                <span
                  key={item.k}
                  className={cn(
                    'px-1.5 py-0.5 rounded-md border font-semibold text-[10px] whitespace-nowrap',
                    item.v
                      ? 'bg-primary/5 border-primary/20 text-foreground'
                      : 'bg-muted/40 border-border/50 text-muted-foreground'
                  )}
                >
                  {item.k}: {item.v ?? '—'}
                </span>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {(onSaveVitals || onOpenVitalsEdit) && (
                <Button
                  type="button"
                  size="sm"
                  variant={showInlineVitals ? 'secondary' : 'ghost'}
                  onClick={() => {
                    if (onSaveVitals) {
                      setVitalsDraft({ ...liveVitals });
                      setShowInlineVitals((v) => !v);
                    } else {
                      onOpenVitalsEdit?.();
                    }
                  }}
                  className="h-7 px-2.5 text-[11px] font-bold rounded-xl gap-1 hover:bg-primary/10 hover:text-primary"
                >
                  <Activity className="w-3.5 h-3.5" /> Edit Vitals
                </Button>
              )}
              {onOpenPatientEdit && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={onOpenPatientEdit}
                  className="h-7 px-2.5 text-[11px] font-bold rounded-xl gap-1 hover:bg-primary/10 hover:text-primary"
                >
                  <Pencil className="w-3.5 h-3.5" /> Edit Patient
                </Button>
              )}
              {onCallPatient && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={onCallPatient}
                  className="h-7 px-2.5 text-[11px] font-bold rounded-xl gap-1 hover:bg-primary/10 hover:text-primary"
                  title="Call patient on Waiting Room TV"
                >
                  <Bell className="w-3.5 h-3.5" /> Call
                </Button>
              )}

              <Popover open={showProtocolMenu} onOpenChange={setShowProtocolMenu}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2.5 text-[11px] font-bold rounded-xl gap-1 hover:bg-primary/10 hover:text-primary"
                  >
                    <ClipboardList className="w-3.5 h-3.5" /> Protocols ({protocols.length})
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-72 p-2.5 rounded-2xl">
                  <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-2 px-1">
                    Insert Protocol
                  </p>
                  <div className="space-y-1.5 max-h-56 overflow-y-auto">
                    {protocols.length === 0 ? (
                      <p className="text-xs text-muted-foreground text-center py-4">No protocols created yet.</p>
                    ) : (
                      protocols.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleApplyProtocolLocal(p)}
                          className="w-full text-left p-2 rounded-xl hover:bg-muted/80 border border-transparent hover:border-border transition-all"
                        >
                          <p className="text-xs font-bold text-foreground truncate">{p.name}</p>
                          <p className="text-[10px] text-muted-foreground truncate">
                            {(p.medicines || []).map((m: any) => m.name).filter(Boolean).join(', ')}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </PopoverContent>
              </Popover>

              <Button
                type="button"
                size="sm"
                variant={showHistoryDrawer ? 'secondary' : 'ghost'}
                onClick={() => setShowHistoryDrawer((v) => !v)}
                className="h-7 px-2.5 text-[11px] font-bold rounded-xl gap-1"
              >
                <History className="w-3.5 h-3.5" /> History ({history.length})
              </Button>

              {onSwitchToWriting && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    stopVoicePrompt();
                    stopRecognition();
                    clearVoiceSessionStorage();
                    onSwitchToWriting(buildFinalPayload());
                  }}
                  className="h-7 px-2.5 text-[11px] font-bold rounded-xl gap-1 hover:bg-primary/10 hover:text-primary"
                >
                  <PenTool className="w-3.5 h-3.5" /> Pen Mode
                </Button>
              )}
              {onNoShow && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowNoShowConfirm(true)}
                  className="h-7 px-2 text-[11px] font-bold rounded-xl gap-1 text-destructive hover:bg-destructive/10"
                >
                  <UserX className="w-3.5 h-3.5" /> No Show
                </Button>
              )}
            </div>
          </div>

          {showInlineVitals && (
            <div className="p-3 rounded-2xl bg-card border border-primary/30 shadow-md grid grid-cols-2 sm:grid-cols-7 gap-2 items-end">
              <div>
                <label className="text-[9px] font-bold uppercase text-muted-foreground block mb-0.5">Wt (kg)</label>
                <Input
                  value={vitalsDraft.weight || ''}
                  onChange={(e) => setVitalsDraft((p) => ({ ...p, weight: e.target.value }))}
                  placeholder="65"
                  className="h-8 text-xs bg-background"
                />
              </div>
              <div>
                <label className="text-[9px] font-bold uppercase text-muted-foreground block mb-0.5">BP</label>
                <Input
                  value={vitalsDraft.blood_pressure || ''}
                  onChange={(e) => setVitalsDraft((p) => ({ ...p, blood_pressure: e.target.value }))}
                  placeholder="120/80"
                  className="h-8 text-xs bg-background"
                />
              </div>
              <div>
                <label className="text-[9px] font-bold uppercase text-muted-foreground block mb-0.5">Pulse</label>
                <Input
                  value={vitalsDraft.pulse_rate || ''}
                  onChange={(e) => setVitalsDraft((p) => ({ ...p, pulse_rate: e.target.value }))}
                  placeholder="78"
                  className="h-8 text-xs bg-background"
                />
              </div>
              <div>
                <label className="text-[9px] font-bold uppercase text-muted-foreground block mb-0.5">SpO2 (%)</label>
                <Input
                  value={vitalsDraft.spo2 || ''}
                  onChange={(e) => setVitalsDraft((p) => ({ ...p, spo2: e.target.value }))}
                  placeholder="98"
                  className="h-8 text-xs bg-background"
                />
              </div>
              <div>
                <label className="text-[9px] font-bold uppercase text-muted-foreground block mb-0.5">Temp (°F)</label>
                <Input
                  value={vitalsDraft.temperature || ''}
                  onChange={(e) => setVitalsDraft((p) => ({ ...p, temperature: e.target.value }))}
                  placeholder="98.6"
                  className="h-8 text-xs bg-background"
                />
              </div>
              <div>
                <label className="text-[9px] font-bold uppercase text-muted-foreground block mb-0.5">CBG</label>
                <Input
                  value={vitalsDraft.cbg || ''}
                  onChange={(e) => setVitalsDraft((p) => ({ ...p, cbg: e.target.value }))}
                  placeholder="110"
                  className="h-8 text-xs bg-background"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  onClick={async () => {
                    setLiveVitals(vitalsDraft);
                    await onSaveVitals?.(vitalsDraft);
                    setShowInlineVitals(false);
                  }}
                  className="h-8 px-3 text-xs font-bold flex-1"
                >
                  Save
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowInlineVitals(false)}
                  className="h-8 px-2 text-xs"
                >
                  <X className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* 3. Main Content + Collapsible Past Visit History Side Panel */}
        <div
          className={cn(
            'max-w-5xl w-full mx-auto flex-1 min-h-0 mt-3 grid gap-3 overflow-hidden',
            showHistoryDrawer ? 'grid-cols-1 lg:grid-cols-[1fr_290px]' : 'grid-cols-1'
          )}
        >
          {/* Left / Main Workspace */}
          <LayoutGroup id="voice-rx-mic">
            <div className="relative flex flex-col min-h-0 overflow-hidden gap-3">
            {!speechSupported && !canRecordAudio ? (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 max-w-md mx-auto my-auto text-center space-y-2">
                <AlertCircle className="w-7 h-7 text-amber-500 mx-auto" />
                <p className="text-sm font-bold text-foreground">Voice recognition is not supported in this browser.</p>
                <p className="text-xs text-muted-foreground">
                  Use Google Chrome, Microsoft Edge, or Safari on iPad/iPhone — or edit the ordered fields manually below.
                </p>
              </div>
            ) : isPreviewStep ? (
              /* Compact Slim Mic Header on Preview so 75%+ screen is devoted to Full Prescription */
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-[22px] bg-white/70 dark:bg-slate-900/60 backdrop-blur-2xl backdrop-saturate-150 border border-slate-900/[0.06] dark:border-white/[0.06] shadow-sm shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={handleToggleMic}
                    disabled={isTranscribingAudio}
                    className={cn(
                      'w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-all shadow-sm border',
                      voiceEngine === 'cloud' && isCloudRecording
                        ? 'bg-red-500 text-white border-red-400 animate-pulse'
                        : isTranscribingAudio
                          ? 'bg-primary/20 text-primary border-primary/40'
                          : isMicOn
                            ? 'bg-primary text-primary-foreground border-primary/50 animate-pulse'
                            : 'bg-muted text-muted-foreground border-border'
                    )}
                    title={
                      voiceEngine === 'cloud'
                        ? isCloudRecording
                          ? 'Tap to stop & transcribe'
                          : 'Tap to record voice edit'
                        : isMicOn
                          ? 'Pause mic'
                          : 'Tap to allow mic & start'
                    }
                  >
                    {isTranscribingAudio ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : voiceEngine === 'cloud' ? (
                      <Mic className="w-4 h-4" />
                    ) : isMicOn ? (
                      <Mic className="w-4 h-4" />
                    ) : (
                      <MicOff className="w-4 h-4" />
                    )}
                  </button>
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-foreground flex items-center gap-2">
                      Here is your full prescription preview
                    </p>
                    <p className="text-[11px] text-muted-foreground truncate">
                      {isTranscribingAudio
                        ? 'Transcribing your voice with AI...'
                        : voiceEngine === 'cloud' && isCloudRecording
                          ? `Recording ${Math.floor(recordSeconds / 60)}:${String(recordSeconds % 60).padStart(2, '0')} — tap mic to stop & update`
                          : interimText
                            ? `"${interimText}"`
                            : lastHeardText
                              ? `Heard: "${lastHeardText}"`
                              : voiceEngine === 'cloud'
                                ? 'Tap mic to record an edit ("Change Paracetamol to 500mg"), then tap again'
                                : isAppleDevice && !isMicOn
                                  ? 'Tap the mic button to start listening'
                                  : 'Say any field name to edit ("Diagnosis", "Medicine 1 dosage"), or say "Submit"'}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { label: 'Diagnosis', step: 'diagnosis' as VoiceStepId },
                    { label: 'Notes', step: 'notes' as VoiceStepId },
                    { label: 'Medicines', step: 'med_name' as VoiceStepId },
                    { label: 'Advice', step: 'advice' as VoiceStepId },
                  ].map((q) => (
                    <button
                      key={q.step}
                      type="button"
                      onClick={() => {
                        setFreeSpeakMode(false);
                        setCameFromPreview(true);
                        jumpToStep(q.step);
                      }}
                      className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-muted hover:bg-muted/80 text-foreground border border-border transition-colors"
                    >
                      Edit {q.label}
                    </button>
                  ))}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => printPrescription('#voice-full-preview .print-container')}
                    className="h-7 px-2.5 rounded-full text-[11px] font-bold gap-1"
                  >
                    <Printer className="w-3 h-3" /> Print PDF
                  </Button>
                  <label className="text-[11px] font-bold text-muted-foreground cursor-pointer select-none flex items-center gap-1 bg-muted/60 border border-border px-2.5 py-1 rounded-full">
                    <input
                      type="checkbox"
                      checked={printOnStationery}
                      onChange={(e) => setPrintOnStationery(e.target.checked)}
                      className="h-3 w-3 rounded cursor-pointer"
                    />
                    Letterhead
                  </label>
                </div>
              </div>
            ) : voiceEngine === 'live' ? null : (
              /* Compact Slim Mic Pill Bar (Normal Cloud / Record mode) */
              <motion.div
                layout
                transition={{ type: 'spring', stiffness: 260, damping: 26 }}
                className="flex items-center gap-2.5 px-3 py-1.5 rounded-[22px] bg-white/70 dark:bg-slate-900/60 backdrop-blur-2xl backdrop-saturate-150 border border-slate-900/[0.06] dark:border-white/[0.06] shadow-[0_8px_24px_-8px_rgba(15,23,42,0.12)] shrink-0"
              >
                <motion.button
                  layoutId="voice-mic-orb"
                  type="button"
                  onClick={handleToggleMic}
                  disabled={isTranscribingAudio}
                  transition={{ type: 'spring', stiffness: 260, damping: 24 }}
                  className="relative w-10 h-10 flex items-center justify-center focus:outline-none shrink-0"
                  title={
                    voiceEngine === 'cloud'
                      ? isCloudRecording
                        ? 'Tap to stop & transcribe'
                        : 'Tap to record voice prescription'
                      : isMicOn
                        ? 'Tap to pause mic'
                        : 'Tap to allow mic & start'
                  }
                >
                  <motion.div
                    animate={{
                      scale: isCloudRecording || isSpeakingPrompt || (isListening && interimText) ? [1, 1.2, 1] : 1,
                      opacity: isCloudRecording || isMicOn || isSpeakingPrompt ? [0.25, 0.6, 0.25] : 0,
                    }}
                    transition={{ repeat: Infinity, duration: 1.2, ease: 'easeInOut' }}
                    className={cn(
                      'absolute inset-0 rounded-full blur-md',
                      isCloudRecording ? 'bg-red-500/50' : 'bg-primary/40'
                    )}
                  />
                  <div
                    className={cn(
                      'relative w-9 h-9 rounded-full flex items-center justify-center border shadow-sm transition-all',
                      isCloudRecording
                        ? 'bg-red-500 text-white border-red-400'
                        : isTranscribingAudio
                          ? 'bg-primary/15 text-primary border-primary/40'
                          : isSpeakingPrompt
                            ? 'bg-primary/90 text-primary-foreground border-primary'
                            : isMicOn
                              ? 'bg-primary text-primary-foreground border-primary/40'
                              : 'bg-muted text-muted-foreground border-border'
                    )}
                  >
                    {isTranscribingAudio ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : voiceEngine === 'cloud' ? (
                      <Mic className="w-4 h-4" />
                    ) : isMicOn ? (
                      <Mic className="w-4 h-4" />
                    ) : (
                      <MicOff className="w-4 h-4" />
                    )}
                  </div>
                </motion.button>

                <div className="flex-1 min-w-0 text-left">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className={cn(
                      'text-[10px] font-black uppercase tracking-wider',
                      isCloudRecording ? 'text-red-500' : 'text-primary'
                    )}>
                      {voiceEngine === 'cloud'
                        ? isTranscribingAudio
                          ? 'Transcribing...'
                          : isCloudRecording
                            ? `Recording ${Math.floor(recordSeconds / 60)}:${String(recordSeconds % 60).padStart(2, '0')}`
                            : 'Tap to Record'
                        : isSpeakingPrompt
                          ? 'Asking'
                          : isListening
                            ? 'Listening'
                            : isMicOn
                              ? 'Ready'
                              : isAppleDevice
                                ? 'Tap Mic to Start'
                                : 'Paused'}
                    </span>
                    <span className="text-[10px] font-semibold text-muted-foreground">
                      · {freeSpeakMode ? 'AI Free Speak (1 → 4)' : currentStep.section}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-foreground truncate">
                    {isTranscribingAudio
                      ? 'Converting speech into English prescription fields...'
                      : voiceEngine === 'cloud' && isCloudRecording
                        ? 'Speak freely — tap the red mic button when done'
                        : interimText
                          ? `"${interimText}"`
                          : lastHeardText
                            ? `Heard: "${lastHeardText}"`
                            : voiceEngine === 'cloud'
                              ? 'Reliable iPad/iPhone mode: tap mic, speak English/Tanglish/Japanese, tap again'
                              : isAppleDevice && !isMicOn
                                ? 'Tap the microphone button to allow access and start dictating'
                                : freeSpeakMode
                                  ? 'Speak in English, Tanglish, or Japanese — auto-translated to English'
                                  : currentStep.getQuestion(activeMedIdx + 1, activeMed)}
                  </p>
                </div>

                {canRecordAudio && speechSupported && (
                  <div className="flex items-center p-0.5 rounded-full bg-muted/80 border border-border/70 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleSwitchVoiceEngine('cloud')}
                      className={cn(
                        'px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider transition-all',
                        voiceEngine === 'cloud'
                          ? 'bg-background text-primary shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                      title="Record audio and transcribe via AI (Best for iPad & iPhone)"
                    >
                      Cloud
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSwitchVoiceEngine('live')}
                      className={cn(
                        'px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider transition-all',
                        voiceEngine === 'live'
                          ? 'bg-background text-primary shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                      title="Browser live dictation (Best for Chrome / Android)"
                    >
                      Live
                    </button>
                  </div>
                )}
              </motion.div>
            )}

            {(speechSupported || canRecordAudio) && micError && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl border border-destructive/30 bg-destructive/10 text-destructive shrink-0">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <p className="text-[11px] font-semibold leading-snug break-words">{micError}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 self-start sm:self-center">
                  {voiceEngine === 'cloud' && speechSupported && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => handleSwitchVoiceEngine('live')}
                      className="h-7 px-3 rounded-full text-[11px] font-bold border-destructive/30 text-destructive hover:bg-destructive/15"
                    >
                      Use Live
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleRetryMicPermission()}
                    className="h-7 px-3 rounded-full text-[11px] font-bold border-destructive/40 text-destructive hover:bg-destructive/15 gap-1"
                  >
                    <Mic className="w-3 h-3" /> {voiceEngine === 'cloud' ? 'Try Again' : 'Enable Mic'}
                  </Button>
                </div>
              </div>
            )}

            {/* Main Ordered Workspace Card OR Full-Screen Prescription Preview */}
            {isPreviewStep ? (
              <div
                id="voice-full-preview"
                className="flex-1 min-h-0 overflow-y-auto rounded-2xl border border-border bg-muted/40 p-2 sm:p-4 flex justify-center items-start"
              >
                <div className="w-full max-w-[850px] bg-white text-slate-900 rounded-xl shadow-xl border border-slate-200 overflow-hidden">
                  <PrescriptionTemplate
                    patient={patient}
                    visit={visit ? { ...visit, ...liveVitals } : liveVitals}
                    doctorId={visit?.doctor_id || visit?.assigned_doctor_id}
                    diagnosis={diagnoses.join(' / ')}
                    clinicalNotes={clinicalNotes}
                    medicines={medicines.filter((m) => m.name.trim().length > 0)}
                    advice={advice}
                    isWritingMode={false}
                    isPrint={false}
                    hideShare
                    doctorName={doctorName}
                    doctorQualifications={doctorQualifications}
                    doctorRegId={doctorRegId}
                    doctorSignature={doctorSignature}
                    clinicName={clinicName}
                    clinicAddress={clinicAddress}
                    clinicPhone={clinicPhone}
                    hideBranding={printOnStationery}
                  />
                </div>
              </div>
            ) : (
              <div
                ref={workspaceScrollRef}
                className={cn(
                  'flex-1 min-h-0 overflow-y-auto rounded-[26px] bg-white/60 dark:bg-slate-900/55 backdrop-blur-2xl backdrop-saturate-150 border border-slate-900/[0.06] dark:border-white/[0.05] shadow-[0_14px_40px_-12px_rgba(15,23,42,0.16)] dark:shadow-[0_16px_44px_-12px_rgba(0,0,0,0.65)] p-4 sm:p-5 space-y-4',
                  voiceEngine === 'live' && 'pb-36 sm:pb-40'
                )}
              >
                {aiStatus === 'fallback' && aiFallbackNote && (
                  <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-xs font-medium text-amber-700 dark:text-amber-300 flex items-center justify-between gap-2">
                    <span>{aiFallbackNote}</span>
                    {freeSpeakTranscriptRef.current.trim() && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => scheduleFreeSpeakFlush(true)}
                        className="h-7 px-2.5 text-[11px] font-bold shrink-0"
                      >
                        Retry AI
                      </Button>
                    )}
                  </div>
                )}

                {freeSpeakMode ? (
                  /* Ordered Step-by-Step Line Checklist (Doctor always knows 1 → 4) */
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                        Ordered Consultation Checklist (Speak or Edit Any Field)
                      </span>
                      {(diagnoses.length > 0 || clinicalNotes || filledMedsCount > 0 || advice) && (
                        <button
                          type="button"
                          onClick={() => {
                            freeSpeakTranscriptRef.current = '';
                            setDiagnoses([]);
                            setClinicalNotes('');
                            setMedicines([{ type: 'Tab.', name: '', route: 'Oral' }]);
                            setActiveMedIdx(0);
                            setAdvice('');
                          }}
                          className="text-[11px] font-bold text-destructive hover:underline"
                        >
                          Clear All
                        </button>
                      )}
                    </div>

                    {/* Step 1: Diagnosis */}
                    <div
                      ref={(el) => {
                        sectionRefs.current.diagnosis = el;
                      }}
                      className={cn(
                        'rounded-[20px] border p-3.5 space-y-2 transition-all duration-300 backdrop-blur-xl',
                        activeEditSection === 'diagnosis'
                          ? 'border-primary/70 ring-2 ring-primary/35 bg-primary/[0.06] shadow-[0_0_24px_-6px_rgba(59,130,246,0.3)]'
                          : 'border-slate-900/[0.06] dark:border-white/[0.05] bg-white/75 dark:bg-slate-800/70 shadow-[0_4px_14px_-4px_rgba(15,23,42,0.08)]'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={cn(
                              'w-5 h-5 rounded-full text-[10px] font-black flex items-center justify-center',
                              diagnoses.length > 0
                                ? 'bg-emerald-500 text-white'
                                : 'bg-primary text-primary-foreground'
                            )}
                          >
                            {diagnoses.length > 0 ? <Check className="w-3 h-3" /> : '1'}
                          </span>
                          <span className="text-xs font-extrabold uppercase tracking-wider text-foreground">
                            1. Diagnosis
                          </span>
                          {activeEditSection === 'diagnosis' && (
                            <motion.span
                              initial={{ opacity: 0, scale: 0.85 }}
                              animate={{ opacity: [1, 0.3, 1] }}
                              transition={{ repeat: Infinity, duration: 0.75, ease: 'easeInOut' }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/15 text-primary text-[9px] font-black uppercase tracking-wider border border-primary/30"
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-primary" />
                              Updating
                            </motion.span>
                          )}
                        </div>
                        <span className="text-[10px] font-semibold text-muted-foreground">
                          {diagnoses.length > 0 ? `${diagnoses.length} added` : 'Say e.g. "Viral fever" or "URI"'}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1.5 items-center">
                        {diagnoses.map((d, idx) => (
                          <Badge key={idx} variant="secondary" className="pl-2.5 pr-1 py-0.5 gap-1 text-xs font-bold">
                            {d}
                            <button
                              type="button"
                              onClick={() => setDiagnoses((prev) => prev.filter((_, i) => i !== idx))}
                              className="hover:text-destructive"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </Badge>
                        ))}
                        <div className="flex items-center gap-1.5">
                          <Input
                            value={newDxInput}
                            onChange={(e) => setNewDxInput(e.target.value)}
                            onBlur={() => {
                              window.setTimeout(() => commitPendingDiagnosis(), 150);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && newDxInput.trim()) {
                                e.preventDefault();
                                commitPendingDiagnosis();
                              }
                            }}
                            placeholder="+ Type diagnosis..."
                            className="h-7 w-44 text-xs bg-background"
                          />
                          {newDxInput.trim() && (
                            <Button
                              type="button"
                              size="sm"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                commitPendingDiagnosis();
                              }}
                              className="h-7 px-2.5 text-[11px] font-bold"
                            >
                              Add
                            </Button>
                          )}
                        </div>
                      </div>

                      {voiceDxSuggestions.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {voiceDxSuggestions.map((dx) => (
                            <button
                              key={dx}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setDiagnoses((prev) => Array.from(new Set([...prev, dx])));
                                setNewDxInput('');
                              }}
                              className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-primary/15 text-primary border border-primary/30 hover:bg-primary/25 transition-colors"
                            >
                              {dx}
                            </button>
                          ))}
                        </div>
                      )}

                      {diagnosisHistory.filter((dx) => !diagnoses.includes(dx)).length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {diagnosisHistory
                            .filter((dx) => !diagnoses.includes(dx))
                            .slice(0, 6)
                            .map((dx) => (
                              <button
                                key={dx}
                                type="button"
                                onClick={() => setDiagnoses((prev) => Array.from(new Set([...prev, dx])))}
                                className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-muted hover:bg-primary/15 text-muted-foreground hover:text-primary border border-border/60 transition-colors"
                              >
                                + {dx}
                              </button>
                            ))}
                        </div>
                      )}
                    </div>

                    {/* Step 2: Clinical Notes */}
                    <div
                      ref={(el) => {
                        sectionRefs.current.notes = el;
                      }}
                      className={cn(
                        'rounded-[20px] border p-3.5 space-y-2 transition-all duration-300 backdrop-blur-xl',
                        activeEditSection === 'notes'
                          ? 'border-primary/70 ring-2 ring-primary/35 bg-primary/[0.06] shadow-[0_0_24px_-6px_rgba(59,130,246,0.3)]'
                          : 'border-slate-900/[0.06] dark:border-white/[0.05] bg-white/75 dark:bg-slate-800/70 shadow-[0_4px_14px_-4px_rgba(15,23,42,0.08)]'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={cn(
                              'w-5 h-5 rounded-full text-[10px] font-black flex items-center justify-center',
                              clinicalNotes.trim()
                                ? 'bg-emerald-500 text-white'
                                : 'bg-muted text-muted-foreground'
                            )}
                          >
                            {clinicalNotes.trim() ? <Check className="w-3 h-3" /> : '2'}
                          </span>
                          <span className="text-xs font-extrabold uppercase tracking-wider text-foreground">
                            2. Clinical Notes & Symptoms
                          </span>
                          {activeEditSection === 'notes' && (
                            <motion.span
                              initial={{ opacity: 0, scale: 0.85 }}
                              animate={{ opacity: [1, 0.3, 1] }}
                              transition={{ repeat: Infinity, duration: 0.75, ease: 'easeInOut' }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/15 text-primary text-[9px] font-black uppercase tracking-wider border border-primary/30"
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-primary" />
                              Updating
                            </motion.span>
                          )}
                        </div>
                        <span className="text-[10px] font-semibold text-muted-foreground">
                          Say duration, fever temp, cough, exam findings
                        </span>
                      </div>
                      <Textarea
                        value={clinicalNotes}
                        onChange={(e) => setClinicalNotes(e.target.value)}
                        placeholder="Symptoms, temperature, clinical examination notes..."
                        className="min-h-[54px] text-xs bg-background resize-none"
                      />
                    </div>

                    {/* Step 3: Medicines (ALL columns always visible in exact line) */}
                    <div
                      ref={(el) => {
                        sectionRefs.current.medicines = el;
                      }}
                      className={cn(
                        'rounded-[20px] border p-3.5 space-y-3 transition-all duration-300 backdrop-blur-xl',
                        activeEditSection === 'medicines'
                          ? 'border-primary/70 ring-2 ring-primary/35 bg-primary/[0.06] shadow-[0_0_24px_-6px_rgba(59,130,246,0.3)]'
                          : 'border-slate-900/[0.06] dark:border-white/[0.05] bg-white/75 dark:bg-slate-800/70 shadow-[0_4px_14px_-4px_rgba(15,23,42,0.08)]'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={cn(
                              'w-5 h-5 rounded-full text-[10px] font-black flex items-center justify-center',
                              filledMedsCount > 0
                                ? 'bg-emerald-500 text-white'
                                : 'bg-muted text-muted-foreground'
                            )}
                          >
                            {filledMedsCount > 0 ? <Check className="w-3 h-3" /> : '3'}
                          </span>
                          <span className="text-xs font-extrabold uppercase tracking-wider text-foreground">
                            3. Medicines ({filledMedsCount})
                          </span>
                          {activeEditSection === 'medicines' && (
                            <motion.span
                              initial={{ opacity: 0, scale: 0.85 }}
                              animate={{ opacity: [1, 0.3, 1] }}
                              transition={{ repeat: Infinity, duration: 0.75, ease: 'easeInOut' }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/15 text-primary text-[9px] font-black uppercase tracking-wider border border-primary/30"
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-primary" />
                              Updating
                            </motion.span>
                          )}
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => handleAddMedicineRow(true)}
                          className="h-7 px-2.5 rounded-full text-[11px] font-bold gap-1"
                        >
                          <Plus className="w-3 h-3" /> Add Medicine
                        </Button>
                      </div>

                      <div className="space-y-2.5">
                        {medicines.map((med, idx) => {
                          const medTopical = ['Oin.', 'cr.', 'drops.', 'Sac'].includes(med.type);
                          return (
                            <div
                              key={idx}
                              ref={(el) => {
                                medRowRefs.current[idx] = el;
                              }}
                              className={cn(
                                'rounded-2xl border p-2.5 space-y-2 transition-all duration-300',
                                activeEditSection === 'medicines' && activeEditMedIdx === idx
                                  ? 'border-primary ring-2 ring-primary/40 bg-primary/[0.06] animate-pulse'
                                  : 'border-slate-900/[0.06] dark:border-white/[0.06] bg-white/80 dark:bg-slate-900/60'
                              )}
                            >
                              <div className="grid grid-cols-2 sm:grid-cols-7 gap-2 items-end">
                                <div>
                                  <label className="text-[9px] font-bold uppercase text-muted-foreground block mb-0.5">
                                    #{idx + 1} Type
                                  </label>
                                  <select
                                    value={med.type}
                                    onChange={(e) => {
                                      const t = e.target.value;
                                      updateActiveMed(
                                        {
                                          type: t,
                                          route: t === 'Inj.' ? 'I.M / I.V' : t === 'Oin.' || t === 'cr.' ? 'External' : 'Oral',
                                        },
                                        idx
                                      );
                                    }}
                                    className="w-full h-8 rounded-lg bg-background border border-input px-2 text-xs font-bold text-foreground outline-none"
                                  >
                                    {MED_TYPES.map((t) => (
                                      <option key={t} value={t}>{t}</option>
                                    ))}
                                  </select>
                                </div>

                                <div className="col-span-1 sm:col-span-2">
                                  <label className="text-[9px] font-bold uppercase text-muted-foreground block mb-0.5">
                                    Medicine Name
                                  </label>
                                  <Input
                                    value={med.name}
                                    onChange={(e) => updateActiveMed({ name: e.target.value }, idx)}
                                    onBlur={() => {
                                      if (med.name.trim().length >= 3) {
                                        void learnMedicineNames([med.name]);
                                      }
                                    }}
                                    placeholder="e.g. Paracetamol"
                                    className="h-8 text-xs font-bold bg-background"
                                  />
                                </div>

                                <div>
                                  <label className="text-[9px] font-bold uppercase text-muted-foreground block mb-0.5">
                                    {medTopical ? 'Count' : 'Dosage'}
                                  </label>
                                  <Input
                                    value={medTopical ? med.count || '' : med.dosage || ''}
                                    onChange={(e) =>
                                      updateActiveMed(
                                        medTopical ? { count: e.target.value } : { dosage: e.target.value },
                                        idx
                                      )
                                    }
                                    placeholder={medTopical ? '1 Tube' : '500mg'}
                                    className="h-8 text-xs font-bold bg-background"
                                  />
                                </div>

                                <div>
                                  <label className="text-[9px] font-bold uppercase text-muted-foreground block mb-0.5">
                                    Route
                                  </label>
                                  <select
                                    value={med.route || 'Oral'}
                                    onChange={(e) => updateActiveMed({ route: e.target.value }, idx)}
                                    className="w-full h-8 rounded-lg bg-background border border-input px-2 text-xs font-bold text-foreground outline-none"
                                  >
                                    {ROUTE_OPTIONS.map((r) => (
                                      <option key={r} value={r}>{r}</option>
                                    ))}
                                  </select>
                                </div>

                                <div>
                                  <label className="text-[9px] font-bold uppercase text-muted-foreground block mb-0.5">
                                    Frequency
                                  </label>
                                  <select
                                    value={FREQUENCY_OPTIONS.includes(med.frequency || '') ? med.frequency : '__custom__'}
                                    onChange={(e) => {
                                      if (e.target.value !== '__custom__') updateActiveMed({ frequency: e.target.value }, idx);
                                    }}
                                    className="w-full h-8 rounded-lg bg-background border border-input px-2 text-xs font-bold text-foreground outline-none"
                                  >
                                    <option value="__custom__">{med.frequency || 'Select freq'}</option>
                                    {FREQUENCY_OPTIONS.map((f) => (
                                      <option key={f} value={f}>{f}</option>
                                    ))}
                                  </select>
                                </div>

                                <div>
                                  <label className="text-[9px] font-bold uppercase text-muted-foreground block mb-0.5">
                                    Duration
                                  </label>
                                  <select
                                    value={DURATION_OPTIONS.includes(med.duration || '') ? med.duration : '__custom__'}
                                    onChange={(e) => {
                                      if (e.target.value !== '__custom__') updateActiveMed({ duration: e.target.value }, idx);
                                    }}
                                    className="w-full h-8 rounded-lg bg-background border border-input px-2 text-xs font-bold text-foreground outline-none"
                                  >
                                    <option value="__custom__">{med.duration || 'Days'}</option>
                                    {DURATION_OPTIONS.map((d) => (
                                      <option key={d} value={d}>{d}</option>
                                    ))}
                                  </select>
                                </div>
                              </div>

                              <div className="flex items-center gap-2">
                                <select
                                  value={REMARKS_OPTIONS.includes(med.notes || '') ? med.notes : '__custom__'}
                                  onChange={(e) => {
                                    if (e.target.value !== '__custom__') updateActiveMed({ notes: e.target.value }, idx);
                                  }}
                                  className="flex-1 h-7 rounded-lg bg-background border border-input px-2 text-[11px] font-semibold text-foreground outline-none"
                                >
                                  <option value="__custom__">{med.notes || 'Remarks (Before / After food...)'}</option>
                                  {REMARKS_OPTIONS.map((rm) => (
                                    <option key={rm} value={rm}>{rm}</option>
                                  ))}
                                </select>
                                {medicines.length > 1 && (
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    onClick={() => {
                                      setMedicines((prev) => prev.filter((_, i) => i !== idx));
                                      setActiveMedIdx((i) => Math.max(0, i - 1));
                                    }}
                                    className="h-7 w-7 text-destructive hover:bg-destructive/10"
                                    title="Remove medicine"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </Button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Step 4: Advice */}
                    <div
                      ref={(el) => {
                        sectionRefs.current.advice = el;
                      }}
                      className={cn(
                        'rounded-[20px] border p-3.5 space-y-2 transition-all duration-300 backdrop-blur-xl',
                        activeEditSection === 'advice'
                          ? 'border-primary/70 ring-2 ring-primary/35 bg-primary/[0.06] shadow-[0_0_24px_-6px_rgba(59,130,246,0.3)]'
                          : 'border-slate-900/[0.06] dark:border-white/[0.05] bg-white/75 dark:bg-slate-800/70 shadow-[0_4px_14px_-4px_rgba(15,23,42,0.08)]'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={cn(
                              'w-5 h-5 rounded-full text-[10px] font-black flex items-center justify-center',
                              advice.trim()
                                ? 'bg-emerald-500 text-white'
                                : 'bg-muted text-muted-foreground'
                            )}
                          >
                            {advice.trim() ? <Check className="w-3 h-3" /> : '4'}
                          </span>
                          <span className="text-xs font-extrabold uppercase tracking-wider text-foreground">
                            4. Patient Advice & Follow-up
                          </span>
                          {activeEditSection === 'advice' && (
                            <motion.span
                              initial={{ opacity: 0, scale: 0.85 }}
                              animate={{ opacity: [1, 0.3, 1] }}
                              transition={{ repeat: Infinity, duration: 0.75, ease: 'easeInOut' }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/15 text-primary text-[9px] font-black uppercase tracking-wider border border-primary/30"
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-primary" />
                              Updating
                            </motion.span>
                          )}
                        </div>
                        <span className="text-[10px] font-semibold text-muted-foreground">
                          Say e.g. "Take adequate rest, drink plenty of water"
                        </span>
                      </div>
                      <Input
                        value={advice}
                        onChange={(e) => setAdvice(e.target.value)}
                        placeholder="Hydration, rest, diet precautions, review after..."
                        className="h-9 text-xs bg-background"
                      />
                    </div>
                  </div>
                ) : (
                  /* Guided Step Editors (Theme-Aware Light/Dark) */
                  <div className="space-y-3">
                    {currentStep.id === 'diagnosis' && (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                            Captured Diagnoses ({diagnoses.length})
                          </span>
                          {diagnoses.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setDiagnoses([])}
                              className="text-[11px] font-bold text-destructive hover:underline"
                            >
                              Clear all
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2 min-h-[36px] items-center">
                          {diagnoses.length === 0 ? (
                            <span className="text-xs text-muted-foreground italic">Speak or type diagnosis below...</span>
                          ) : (
                            diagnoses.map((d, idx) => (
                              <Badge key={idx} variant="secondary" className="pl-3 pr-1.5 py-1 gap-1.5 text-xs font-bold">
                                {d}
                                <button
                                  type="button"
                                  onClick={() => setDiagnoses((prev) => prev.filter((_, i) => i !== idx))}
                                  className="hover:text-destructive"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </Badge>
                            ))
                          )}
                          <div className="flex items-center gap-1.5">
                            <Input
                              value={newDxInput}
                              onChange={(e) => setNewDxInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && newDxInput.trim()) {
                                  e.preventDefault();
                                  commitPendingDiagnosis();
                                }
                              }}
                              placeholder="+ Add diagnosis..."
                              className="h-8 w-44 text-xs bg-background"
                            />
                            {newDxInput.trim() && (
                              <Button
                                type="button"
                                size="sm"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  commitPendingDiagnosis();
                                }}
                                className="h-8 px-2.5 text-xs font-bold"
                              >
                                Add
                              </Button>
                            )}
                          </div>
                        </div>
                        {voiceDxSuggestions.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {voiceDxSuggestions.map((dx) => (
                              <button
                                key={dx}
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  setDiagnoses((prev) => Array.from(new Set([...prev, dx])));
                                  setNewDxInput('');
                                }}
                                className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-primary/15 text-primary border border-primary/30 hover:bg-primary/25 transition-colors"
                              >
                                {dx}
                              </button>
                            ))}
                          </div>
                        )}
                        {diagnosisHistory.filter((dx) => !diagnoses.includes(dx)).length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-1">
                            {diagnosisHistory
                              .filter((dx) => !diagnoses.includes(dx))
                              .slice(0, 6)
                              .map((dx) => (
                                <button
                                  key={dx}
                                  type="button"
                                  onClick={() => setDiagnoses((prev) => Array.from(new Set([...prev, dx])))}
                                  className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-muted hover:bg-primary/15 text-muted-foreground hover:text-primary border border-border/60 transition-colors"
                                >
                                  + {dx}
                                </button>
                              ))}
                          </div>
                        )}
                      </>
                    )}

                    {currentStep.id === 'notes' && (
                      <>
                        <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground block">
                          Clinical Notes
                        </span>
                        <Textarea
                          value={clinicalNotes}
                          onChange={(e) => setClinicalNotes(e.target.value)}
                          placeholder="Dictate clinical notes or type manually..."
                          className="min-h-[90px] bg-background text-sm resize-none"
                        />
                      </>
                    )}

                    {isMedicineSection && (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {medicines.map((m, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => setActiveMedIdx(idx)}
                                className={cn(
                                  'px-2.5 py-1 rounded-full text-[11px] font-bold transition-all border',
                                  idx === activeMedIdx
                                    ? 'bg-primary text-primary-foreground border-primary'
                                    : 'bg-muted text-muted-foreground border-border hover:text-foreground'
                                )}
                              >
                                #{idx + 1} {m.name || m.type || 'New'}
                              </button>
                            ))}
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => handleAddMedicineRow(false)}
                            className="h-7 px-2.5 rounded-full text-[11px] font-bold gap-1"
                          >
                            <Plus className="w-3 h-3" /> Another Medicine
                          </Button>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                          <div
                            onClick={() => jumpToStep('med_type')}
                            className={cn('rounded-xl p-0.5', currentStep.id === 'med_type' && 'ring-2 ring-primary')}
                          >
                            <label className="text-[9px] font-bold uppercase text-muted-foreground ml-1 block mb-0.5">Type</label>
                            <select
                              value={activeMed.type}
                              onChange={(e) => {
                                const nextType = e.target.value;
                                updateActiveMed({
                                  type: nextType,
                                  route: nextType === 'Inj.' ? 'I.M / I.V' : nextType === 'Oin.' || nextType === 'cr.' ? 'External' : 'Oral',
                                });
                              }}
                              className="w-full h-9 rounded-xl bg-background border border-input px-2 text-xs font-bold text-foreground outline-none"
                            >
                              {MED_TYPES.map((t) => (
                                <option key={t} value={t}>{t}</option>
                              ))}
                            </select>
                          </div>

                          <div
                            onClick={() => jumpToStep('med_name')}
                            className={cn('col-span-1 sm:col-span-2 rounded-xl p-0.5', currentStep.id === 'med_name' && 'ring-2 ring-primary')}
                          >
                            <label className="text-[9px] font-bold uppercase text-muted-foreground ml-1 block mb-0.5">Medicine Name</label>
                            <Input
                              value={activeMed.name}
                              onChange={(e) => updateActiveMed({ name: e.target.value })}
                              onBlur={() => {
                                if (activeMed.name.trim().length >= 3) {
                                  void learnMedicineNames([activeMed.name]);
                                }
                              }}
                              placeholder="e.g. Paracetamol"
                              className="h-9 bg-background text-xs font-bold rounded-xl"
                            />
                          </div>

                          <div
                            onClick={() => jumpToStep('med_dosage')}
                            className={cn('rounded-xl p-0.5', currentStep.id === 'med_dosage' && 'ring-2 ring-primary')}
                          >
                            <label className="text-[9px] font-bold uppercase text-muted-foreground ml-1 block mb-0.5">
                              {isTopical ? 'Count' : 'Dosage'}
                            </label>
                            <Input
                              value={isTopical ? activeMed.count || '' : activeMed.dosage || ''}
                              onChange={(e) =>
                                updateActiveMed(isTopical ? { count: e.target.value } : { dosage: e.target.value })
                              }
                              placeholder={isTopical ? '1 Tube' : '650mg'}
                              className="h-9 bg-background text-xs font-bold rounded-xl"
                            />
                          </div>

                          <div
                            onClick={() => jumpToStep('med_route')}
                            className={cn('rounded-xl p-0.5', currentStep.id === 'med_route' && 'ring-2 ring-primary')}
                          >
                            <label className="text-[9px] font-bold uppercase text-muted-foreground ml-1 block mb-0.5">Route</label>
                            <select
                              value={activeMed.route || 'Oral'}
                              onChange={(e) => updateActiveMed({ route: e.target.value })}
                              className="w-full h-9 rounded-xl bg-background border border-input px-2 text-xs font-bold text-foreground outline-none"
                            >
                              {ROUTE_OPTIONS.map((r) => (
                                <option key={r} value={r}>{r}</option>
                              ))}
                            </select>
                          </div>

                          <div
                            onClick={() => jumpToStep('med_frequency')}
                            className={cn('rounded-xl p-0.5', currentStep.id === 'med_frequency' && 'ring-2 ring-primary')}
                          >
                            <label className="text-[9px] font-bold uppercase text-muted-foreground ml-1 block mb-0.5">Frequency</label>
                            <select
                              value={FREQUENCY_OPTIONS.includes(activeMed.frequency || '') ? activeMed.frequency : '__custom__'}
                              onChange={(e) => {
                                if (e.target.value !== '__custom__') updateActiveMed({ frequency: e.target.value });
                              }}
                              className="w-full h-9 rounded-xl bg-background border border-input px-2 text-xs font-bold text-foreground outline-none"
                            >
                              <option value="__custom__">{activeMed.frequency || 'Select freq'}</option>
                              {FREQUENCY_OPTIONS.map((f) => (
                                <option key={f} value={f}>{f}</option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div
                            onClick={() => jumpToStep('med_duration')}
                            className={cn('rounded-xl p-0.5', currentStep.id === 'med_duration' && 'ring-2 ring-primary')}
                          >
                            <label className="text-[9px] font-bold uppercase text-muted-foreground ml-1 block mb-0.5">Duration</label>
                            <select
                              value={DURATION_OPTIONS.includes(activeMed.duration || '') ? activeMed.duration : '__custom__'}
                              onChange={(e) => {
                                if (e.target.value !== '__custom__') updateActiveMed({ duration: e.target.value });
                              }}
                              className="w-full h-9 rounded-xl bg-background border border-input px-2 text-xs font-bold text-foreground outline-none"
                            >
                              <option value="__custom__">{activeMed.duration || 'Select duration'}</option>
                              {DURATION_OPTIONS.map((d) => (
                                <option key={d} value={d}>{d}</option>
                              ))}
                            </select>
                          </div>

                          <div
                            onClick={() => jumpToStep('med_notes')}
                            className={cn('rounded-xl p-0.5', currentStep.id === 'med_notes' && 'ring-2 ring-primary')}
                          >
                            <label className="text-[9px] font-bold uppercase text-muted-foreground ml-1 block mb-0.5">Remarks</label>
                            <div className="flex items-center gap-1.5">
                              <select
                                value={REMARKS_OPTIONS.includes(activeMed.notes || '') ? activeMed.notes : '__custom__'}
                                onChange={(e) => {
                                  if (e.target.value !== '__custom__') updateActiveMed({ notes: e.target.value });
                                }}
                                className="w-full h-9 rounded-xl bg-background border border-input px-2 text-xs font-bold text-foreground outline-none"
                              >
                                <option value="__custom__">{activeMed.notes || 'Select remarks'}</option>
                                {REMARKS_OPTIONS.map((rm) => (
                                  <option key={rm} value={rm}>{rm}</option>
                                ))}
                              </select>
                              {medicines.length > 1 && (
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  onClick={() => {
                                    setMedicines((prev) => prev.filter((_, idx) => idx !== activeMedIdx));
                                    setActiveMedIdx((idx) => Math.max(0, idx - 1));
                                  }}
                                  className="h-9 w-9 shrink-0 text-destructive hover:bg-destructive/10 rounded-xl"
                                  title="Remove medicine"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {currentStep.id === 'advice' && (
                      <>
                        <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground block">
                          Patient Advice
                        </span>
                        <Input
                          value={advice}
                          onChange={(e) => setAdvice(e.target.value)}
                          placeholder="Drink plenty of water, rest..."
                          className="h-10 bg-background text-sm rounded-xl"
                        />
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Floating Live Orb (No blocking middle container; background checklist fills full viewport and auto-scrolls) */}
            {!isPreviewStep && (speechSupported || canRecordAudio) && voiceEngine === 'live' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-2 z-20 flex flex-col items-center gap-1.5 px-3">
                <motion.button
                  layoutId="voice-mic-orb"
                  type="button"
                  onClick={handleToggleMic}
                  transition={{ type: 'spring', stiffness: 260, damping: 24 }}
                  className="pointer-events-auto group relative flex items-center justify-center rounded-full focus:outline-none"
                  title={isMicOn ? 'Tap Orb to pause mic' : 'Tap Orb to start listening'}
                >
                  <div className="bg-muted/95 relative h-20 w-20 sm:h-24 sm:w-24 rounded-full p-1 shadow-[0_14px_34px_-6px_rgba(59,130,246,0.45),0_6px_16px_rgba(0,0,0,0.22),inset_0_2px_8px_rgba(0,0,0,0.1)] dark:shadow-[0_14px_34px_-6px_rgba(96,165,250,0.38),0_6px_20px_rgba(0,0,0,0.55),inset_0_2px_8px_rgba(0,0,0,0.5)] transition-transform duration-200 group-hover:scale-[1.04] group-active:scale-95">
                    <div className="bg-background h-full w-full overflow-hidden rounded-full shadow-[inset_0_0_12px_rgba(0,0,0,0.05)] dark:shadow-[inset_0_0_12px_rgba(0,0,0,0.3)] relative">
                      <Orb
                        colors={['#CADCFC', '#A0B9D1']}
                        seed={1000}
                        agentState={
                          (isSpeakingPrompt
                            ? 'talking'
                            : aiStatus === 'mapping'
                              ? 'thinking'
                              : isMicOn || isListening
                                ? 'listening'
                                : null) as AgentState
                        }
                        volumeMode={isListening && interimText ? 'manual' : 'auto'}
                        manualInput={isListening && interimText ? 0.85 : 0.32}
                        manualOutput={isSpeakingPrompt ? 0.78 : 0.22}
                      />
                      {!isMicOn && !isSpeakingPrompt && (
                        <div className="absolute inset-0 flex items-center justify-center bg-background/40 backdrop-blur-[1.5px]">
                          <MicOff className="w-4 h-4 text-muted-foreground" />
                        </div>
                      )}
                    </div>
                  </div>
                </motion.button>

                <div className="pointer-events-auto inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/75 dark:bg-slate-900/75 backdrop-blur-2xl backdrop-saturate-200 border border-white/70 dark:border-white/[0.08] shadow-[0_12px_36px_-8px_rgba(15,23,42,0.22)] max-w-[95%]">
                  <span
                    className={cn(
                      'inline-block w-2 h-2 rounded-full shrink-0',
                      isSpeakingPrompt
                        ? 'bg-sky-500 animate-pulse'
                        : aiStatus === 'mapping'
                          ? 'bg-amber-500 animate-pulse'
                          : isListening || isMicOn
                            ? 'bg-emerald-500 animate-pulse'
                            : 'bg-muted-foreground/40'
                    )}
                  />
                  <span className="text-[11px] font-semibold text-foreground truncate min-w-0 max-w-[185px] sm:max-w-[300px]">
                    {isSpeakingPrompt
                      ? currentStep.getQuestion(activeMedIdx + 1, activeMed)
                      : aiStatus === 'mapping'
                        ? 'Updating prescription...'
                        : interimText
                          ? `"${interimText}"`
                          : lastHeardText
                            ? `Heard: "${lastHeardText}"`
                            : !isMicOn
                              ? isAppleDevice
                                ? 'Tap Orb to start'
                                : 'Paused — tap Orb'
                              : freeSpeakMode
                                ? 'Listening · Speak naturally...'
                                : currentStep.getQuestion(activeMedIdx + 1, activeMed)}
                  </span>
                  {canRecordAudio && speechSupported && (
                    <div className="flex items-center p-0.5 rounded-full bg-muted/90 border border-border/70 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleSwitchVoiceEngine('cloud')}
                        className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider transition-all text-muted-foreground hover:text-foreground"
                        title="Switch to Cloud Record mode"
                      >
                        Cloud
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSwitchVoiceEngine('live')}
                        className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider transition-all bg-background text-primary shadow-xs"
                        title="Live dictation mode"
                      >
                        Live
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
          </LayoutGroup>

          {/* Right / Collapsible Visit History Side Drawer */}
          {showHistoryDrawer && (
            <aside className="rounded-[26px] bg-white/70 dark:bg-slate-900/60 backdrop-blur-2xl backdrop-saturate-150 border border-slate-900/[0.06] dark:border-white/[0.05] shadow-[0_14px_40px_-12px_rgba(15,23,42,0.16)] p-4 flex flex-col min-h-0 overflow-hidden">
              <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-border">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-primary" />
                  <span className="text-xs font-black uppercase tracking-wider text-foreground">
                    Past Visits ({history.length})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowHistoryDrawer(false)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto space-y-2 pr-0.5">
                {history.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-8 italic">
                    No previous visits recorded for this patient.
                  </p>
                ) : (
                  history.map((h) => (
                    <div
                      key={h.id}
                      onClick={() => onOpenHistoryVisit?.(h)}
                      className="p-3 rounded-2xl bg-background/80 border border-border hover:border-primary/45 cursor-pointer transition-all flex items-center justify-between gap-2 group"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-foreground">
                            {new Date(h.created_at).toLocaleDateString()}
                          </span>
                          <Badge variant="outline" className="text-[9px] font-bold px-1.5 py-0">
                            #{h.token_number}
                          </Badge>
                        </div>
                        <p className="text-[11px] text-muted-foreground truncate mt-0.5 italic">
                          {h.diagnosis ? `Dx: ${h.diagnosis}` : 'Vitals / Consultation record'}
                        </p>
                      </div>
                      <Eye className="w-4 h-4 text-muted-foreground group-hover:text-primary shrink-0" />
                    </div>
                  ))
                )}
              </div>
            </aside>
          )}
        </div>

        {/* 4. Bottom Footer Actions */}
        <div className="max-w-5xl w-full mx-auto flex items-center justify-between gap-1.5 sm:gap-2 pt-2 shrink-0">
          {freeSpeakMode && !isPreviewStep ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => setFreeSpeakMode(false)}
                className="rounded-full h-9 sm:h-10 px-3 sm:px-4 text-xs sm:text-sm font-bold shrink-0"
              >
                <span className="sm:hidden">Guided</span>
                <span className="hidden sm:inline">Switch to Guided</span>
              </Button>
              <div className="flex items-center gap-1.5 sm:gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    commitPendingDiagnosis();
                    scheduleFreeSpeakFlush(true);
                    setCameFromPreview(false);
                    jumpToStep('preview');
                  }}
                  className="rounded-full h-9 sm:h-10 px-3 sm:px-4 text-xs sm:text-sm font-bold gap-1 shrink-0"
                >
                  Preview <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </Button>
                <Button
                  type="button"
                  onClick={handleSubmitAndClose}
                  className="rounded-full h-9 sm:h-10 px-3.5 sm:px-6 text-xs sm:text-sm bg-emerald-600 hover:bg-emerald-700 text-white font-black gap-1 shrink-0 shadow-md"
                >
                  <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> Submit
                </Button>
              </div>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={stepIndex === 0}
                onClick={() => {
                  if (isPreviewStep && freeSpeakMode) {
                    setStepIndex(0);
                  } else {
                    goPrevStep();
                  }
                }}
                className="rounded-full h-9 sm:h-10 px-3 sm:px-4 text-xs sm:text-sm font-bold gap-1 shrink-0"
              >
                <ChevronLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> Previous
              </Button>

              <div className="flex items-center gap-1.5 sm:gap-2">
                {currentStep.id === 'med_more' ? (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => handleAddMedicineRow(false)}
                      className="rounded-full h-9 sm:h-10 px-3 sm:px-4 text-xs sm:text-sm font-bold gap-1 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> Add Med
                    </Button>
                    <Button
                      type="button"
                      onClick={goNextStep}
                      className="rounded-full h-9 sm:h-10 px-3.5 sm:px-5 text-xs sm:text-sm font-bold gap-1 shrink-0 shadow-md"
                    >
                      Advice <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    </Button>
                  </>
                ) : isPreviewStep ? (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={handleApplyAndClose}
                      className="rounded-full h-9 sm:h-10 px-3 sm:px-4 text-xs sm:text-sm font-bold shrink-0"
                    >
                      Fill Form
                    </Button>
                    <Button
                      type="button"
                      onClick={handleSubmitAndClose}
                      className="rounded-full h-9 sm:h-10 px-3.5 sm:px-6 text-xs sm:text-sm bg-emerald-600 hover:bg-emerald-700 text-white font-black gap-1 shrink-0 shadow-md"
                    >
                      <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> Submit
                    </Button>
                  </>
                ) : (
                  <>
                    {cameFromPreview && (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          setCameFromPreview(false);
                          jumpToStep('preview');
                        }}
                        className="rounded-full h-10 px-4 font-bold"
                      >
                        Back to Preview
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      onClick={goNextStep}
                      className="rounded-full h-10 px-4 font-bold gap-1.5"
                    >
                      <SkipForward className="w-3.5 h-3.5" /> Skip
                    </Button>
                    <Button
                      type="button"
                      onClick={goNextStep}
                      className="rounded-full h-10 px-5 font-bold gap-1.5 shadow-md"
                    >
                      Next <ChevronRight className="w-4 h-4" />
                    </Button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </motion.div>
    </AnimatePresence>,
    document.body
      )}

      {onNoShow && (
        <Dialog open={showNoShowConfirm} onOpenChange={setShowNoShowConfirm}>
          <DialogContent className="max-w-sm w-[92vw] rounded-3xl border border-red-500/20 bg-card/95 backdrop-blur-2xl shadow-2xl p-6">
            <DialogHeader className="space-y-2 text-left">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-red-500/12 border border-red-500/25 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5 text-red-500" />
                </div>
                <div className="min-w-0">
                  <DialogTitle className="text-base font-black text-foreground">
                    Mark as No Show?
                  </DialogTitle>
                  <p className="text-[11px] font-bold text-red-600 dark:text-red-400 break-words">
                    {patientName || 'Patient'}{visit?.token_number ? ` · Token #${visit.token_number}` : ''}
                  </p>
                </div>
              </div>
              <DialogDescription className="text-xs text-muted-foreground leading-relaxed pt-1">
                This will permanently remove this visit and any draft/prescription attached to it (and the patient record if they have no other visits). Hold the button below for 2 seconds to confirm.
              </DialogDescription>
            </DialogHeader>

            <div className="py-2">
              <HoldToDeleteButton
                durationMs={2000}
                idleLabel="Hold 2s to Delete Visit"
                holdingLabel="Keep holding..."
                onConfirm={() => {
                  setShowNoShowConfirm(false);
                  handleCloseExplicit();
                  onNoShow();
                }}
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowNoShowConfirm(false)}
                className="w-full rounded-xl font-bold text-xs"
              >
                Cancel (Go Back)
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
