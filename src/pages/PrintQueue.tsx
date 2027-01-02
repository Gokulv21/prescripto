import { useState, useEffect, useRef, useMemo } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth';
import { useOutletContext, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { SwipeableTabContent } from '@/components/ui/swipeable-tabs';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import PageBanner from '@/components/PageBanner';
import { Printer, CheckCircle, Clock, RefreshCw, BellRing, Loader2, Receipt, Lock, Pencil, Search, X, ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence } from 'framer-motion';
import { AppleDisclosure } from '@/components/ui/apple-disclosure';
import PrescriptionTemplate, { prefetchPrescriptionMetadata } from '@/components/PrescriptionTemplate';
import { printPrescription as renderAndPrintPrescription } from '@/lib/printPrescription';
import BillingModal from '@/components/billing/BillingModal';
import {
  fetchClinicBillingSettings,
  fetchBillingCatalog,
  fetchClinicInvoicesToday,
} from '@/lib/billingService';
import { isGrowthOrProFeatureUnlocked } from '@/lib/subscriptionService';
import type { Clinic } from '@/types/clinic';
import type { ClinicInvoice } from '@/types/billing';
import { PrinterPrescriptionAnimatedIllustration } from '@/components/illustrations/PageIllustrations';
import printQueueImg from '@/assets/PrintQueue.webp';

export default function PrintQueue() {
  const { clinic } = useOutletContext<{ clinic: Clinic }>();
  const { slug } = useParams();
  const navigate = useNavigate();
  const { profile, user, roles } = useAuth();
  const queryClient = useQueryClient();
  const [missedUpdates, setMissedUpdates] = useState(false);
  const missedUpdatesRef = useRef(false);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [retryCount, setRetryCount] = useState(0);
  const [lastPrintMeta, setLastPrintMeta] = useState<{ at: string; by: string } | null>(null);

  const billingUnlocked = isGrowthOrProFeatureUnlocked(clinic, roles);
  const isOwnerOrAdmin = roles.includes('owner') || roles.includes('superadmin');
  const [billModalOpen, setBillModalOpen] = useState(false);
  const [billTargetRx, setBillTargetRx] = useState<any>(null);
  const [billExistingInvoice, setBillExistingInvoice] = useState<ClinicInvoice | null>(null);
  const [billEditMode, setBillEditMode] = useState(false);
  const [postPrintPromptRx, setPostPrintPromptRx] = useState<any>(null);
  const pendingReturnPromptRxRef = useRef<any>(null);

  // When returning from OS/browser print preview on mobile, tablet, or desktop, surface the post-print Bill prompt
  useEffect(() => {
    const flushPendingPrompt = () => {
      if (pendingReturnPromptRxRef.current && !document.hidden) {
        const queued = pendingReturnPromptRxRef.current;
        pendingReturnPromptRxRef.current = null;
        setPostPrintPromptRx(queued);
      }
    };
    window.addEventListener('focus', flushPendingPrompt);
    window.addEventListener('afterprint', flushPendingPrompt);
    document.addEventListener('visibilitychange', flushPendingPrompt);
    return () => {
      window.removeEventListener('focus', flushPendingPrompt);
      window.removeEventListener('afterprint', flushPendingPrompt);
      document.removeEventListener('visibilitychange', flushPendingPrompt);
    };
  }, []);

  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  // Dynamic page title
  useEffect(() => {
    document.title = `Checkout Desk${clinic?.name ? ` — ${clinic.name}` : ''} | Prescripto`;
    return () => { document.title = 'Prescripto'; };
  }, [clinic?.name]);

  // Show banner when tab becomes visible after missed updates
  useEffect(() => {
    const handleVisibility = () => {
      if (!document.hidden && missedUpdatesRef.current) {
        setMissedUpdates(true);
        missedUpdatesRef.current = false;
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  const [activeTab, setActiveTab] = useState<'prescriptions' | 'billing'>('prescriptions');
  const [showPrintedHistory, setShowPrintedHistory] = useState(false);
  const [showBilledHistory, setShowBilledHistory] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const isReprintRef = useRef(false);
  const sortStorageKey = `prescripto_checkout_sort_${user?.id || clinic?.id || 'default'}`;
  const todayDateKey = new Date().toISOString().slice(0, 10);
  const skippedBillsStorageKey = clinic?.id ? `prescripto_skipped_bills_${clinic.id}_${todayDateKey}` : null;
  const [skippedBillVisitIds, setSkippedBillVisitIds] = useState<string[]>(() => {
    if (!skippedBillsStorageKey) return [];
    try {
      const saved = JSON.parse(localStorage.getItem(skippedBillsStorageKey) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (!skippedBillsStorageKey) {
      setSkippedBillVisitIds([]);
      return;
    }
    try {
      const saved = JSON.parse(localStorage.getItem(skippedBillsStorageKey) || '[]');
      setSkippedBillVisitIds(Array.isArray(saved) ? saved : []);
    } catch {
      setSkippedBillVisitIds([]);
    }
  }, [skippedBillsStorageKey]);

  const toggleSkipBillForVisit = (visitId: string, skip: boolean) => {
    if (!visitId) return;
    setSkippedBillVisitIds((prev) => {
      const next = skip
        ? Array.from(new Set([...prev, visitId]))
        : prev.filter((id) => id !== visitId);
      if (skippedBillsStorageKey) {
        try { localStorage.setItem(skippedBillsStorageKey, JSON.stringify(next)); } catch { /* ignore */ }
      }
      return next;
    });
  };
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>(() => {
    try {
      const saved = localStorage.getItem(sortStorageKey);
      return saved === 'oldest' ? 'oldest' : 'newest';
    } catch {
      return 'newest';
    }
  });

  useEffect(() => {
    try {
      const saved = localStorage.getItem(sortStorageKey);
      if (saved === 'oldest' || saved === 'newest') setSortOrder(saved);
    } catch { /* ignore */ }
  }, [sortStorageKey]);

  const handleSortOrderChange = (next: 'newest' | 'oldest') => {
    setSortOrder(next);
    try {
      localStorage.setItem(sortStorageKey, next);
    } catch { /* ignore */ }
  };

  // 1. Fetch ALL Today's Prescriptions (single query powers both Ready & Completed/Revise tabs)
  const { data: todayPrescriptions = [], isLoading, isFetching, refetch: refetchPrescriptions } = useQuery({
    queryKey: ['prescriptionsTodayAll', clinic?.id],
    enabled: !!clinic?.id,
    queryFn: async () => {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const { data, error } = await supabase
        .from('prescriptions')
        .select('id, visit_id, patient_id, doctor_id, clinic_id, diagnosis, clinical_notes, medicines, is_printed, is_writing_mode, created_at, updated_at, patients(id, title, name, age, dob, sex, phone, address, registration_id), visits(id, clinic_id, token_number, assigned_doctor_id, weight, blood_pressure, pulse_rate, spo2, temperature, cbg, created_at)')
        .eq('clinic_id', clinic?.id)
        .gte('created_at', today.toISOString())
        .order('created_at', { ascending: true });

      if (error) throw error;
      return data || [];
    },
    staleTime: 30000,
  });

  // 1c. Fetch Billing Settings, Catalog & Today's Invoices for Checkout Desk
  const { data: billingSettingsRes } = useQuery({
    queryKey: ['clinicBillingSettings', clinic?.id],
    enabled: !!clinic?.id && billingUnlocked,
    queryFn: () => fetchClinicBillingSettings(clinic!.id),
    staleTime: 60000,
  });

  const billingSettings = billingSettingsRes?.settings;
  const isBillingDisabledNotice = billingUnlocked && Boolean(billingSettingsRes) && !billingSettings?.is_enabled;

  const { data: billingCatalog = [] } = useQuery({
    queryKey: ['clinicBillingCatalog', clinic?.id],
    enabled: !!clinic?.id && billingUnlocked && Boolean(billingSettings?.is_enabled),
    queryFn: () => fetchBillingCatalog(clinic!.id),
    staleTime: 60000,
  });

  const { data: todayInvoices = [] } = useQuery({
    queryKey: ['clinicInvoicesToday', clinic?.id],
    enabled: !!clinic?.id && billingUnlocked && Boolean(billingSettings?.is_enabled),
    queryFn: () => fetchClinicInvoicesToday(clinic!.id),
    staleTime: 10000,
  });

  const invoiceByVisitId = useMemo(() => {
    const map = new Map<string, ClinicInvoice>();
    todayInvoices.forEach((inv) => {
      if (inv.visit_id) map.set(inv.visit_id, inv);
    });
    return map;
  }, [todayInvoices]);

  const canBillNow = billingUnlocked && Boolean(billingSettings?.is_enabled);

  const filterAndSort = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (list: any[]) => {
      const searched = q
        ? list.filter((rx: any) => {
            const pName = `${rx.patients?.title || ''} ${rx.patients?.name || ''}`.toLowerCase();
            const tokenStr = String(rx.visits?.token_number ?? '');
            const dx = String(rx.diagnosis || '').toLowerCase();
            return pName.includes(q) || tokenStr.includes(q) || dx.includes(q);
          })
        : list;
      return searched.slice().sort((a: any, b: any) => {
        const aTime = new Date(a.created_at || 0).getTime();
        const bTime = new Date(b.created_at || 0).getTime();
        return sortOrder === 'newest' ? bTime - aTime : aTime - bTime;
      });
    };
  }, [searchQuery, sortOrder]);

  // Independent Prescription Print Lists (Printing Rx completes it immediately, never blocked by Billing)
  const pendingRxList = useMemo(
    () => filterAndSort(todayPrescriptions.filter((rx: any) => !rx.is_printed)),
    [todayPrescriptions, filterAndSort]
  );

  const printedRxList = useMemo(
    () => filterAndSort(todayPrescriptions.filter((rx: any) => Boolean(rx.is_printed))),
    [todayPrescriptions, filterAndSort]
  );

  // Independent Billing Print Lists
  const pendingBillList = useMemo(() => {
    const skippedSet = new Set(skippedBillVisitIds);
    return filterAndSort(
      todayPrescriptions.filter((rx: any) => {
        const visitId = rx.visit_id || rx.visits?.id;
        const isBilled = Boolean(visitId && invoiceByVisitId.has(visitId));
        const isSkipped = Boolean(visitId && skippedSet.has(visitId));
        return !isBilled && !isSkipped;
      })
    );
  }, [todayPrescriptions, invoiceByVisitId, skippedBillVisitIds, filterAndSort]);

  const billedTodayList = useMemo(
    () =>
      filterAndSort(
        todayPrescriptions.filter((rx: any) => {
          const visitId = rx.visit_id || rx.visits?.id;
          return Boolean(visitId && invoiceByVisitId.has(visitId));
        })
      ),
    [todayPrescriptions, invoiceByVisitId, filterAndSort]
  );

  const skippedBillCount = useMemo(() => {
    if (skippedBillVisitIds.length === 0) return 0;
    const skippedSet = new Set(skippedBillVisitIds);
    return todayPrescriptions.filter((rx: any) => {
      const visitId = rx.visit_id || rx.visits?.id;
      return Boolean(visitId && skippedSet.has(visitId) && !invoiceByVisitId.has(visitId));
    }).length;
  }, [todayPrescriptions, skippedBillVisitIds, invoiceByVisitId]);

  const handleOpenBillForRx = (rx: any, existingInv: ClinicInvoice | null, editMode = false) => {
    if (!billingUnlocked) {
      toast.info('OPD Billing is available on Growth Clinic & Pro Hospital plans.');
      return;
    }
    if (!billingSettings?.is_enabled) {
      toast.info('Billing is currently turned off. Ask the Clinic Owner to enable it in Settings → Billing.');
      return;
    }
    setBillTargetRx(rx);
    setBillExistingInvoice(existingInv);
    setBillEditMode(editMode);
    setBillModalOpen(true);
    setPostPrintPromptRx(null);
  };

  const confirmPostPrintBillPrompt = () => {
    if (!postPrintPromptRx) return;
    const visitId = postPrintPromptRx.visit_id || postPrintPromptRx.visits?.id;
    const existingInv = visitId ? invoiceByVisitId.get(visitId) || null : null;
    handleOpenBillForRx(postPrintPromptRx, existingInv, false);
  };

  // PC Keyboard shortcuts for Post-Print Bill Prompt: Enter = Open Prefilled Bill, Esc = Cancel
  useEffect(() => {
    if (!postPrintPromptRx) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        confirmPostPrintBillPrompt();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setPostPrintPromptRx(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [postPrintPromptRx, invoiceByVisitId]);

  useEffect(() => {
    if (!clinic?.id) return;

    let debounceTimer: any;
    const channel = supabase
      .channel(`prescriptions-realtime-${clinic.id}`)
      .on('postgres_changes', { 
        event: '*', 
        schema: 'public', 
        table: 'prescriptions',
        filter: `clinic_id=eq.${clinic.id}`
      }, () => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          if (!document.hidden) {
            queryClient.invalidateQueries({ queryKey: ['prescriptionsTodayAll', clinic.id] });
            setMissedUpdates(false);
          } else {
            missedUpdatesRef.current = true;
          }
        }, 1500);
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [queryClient, clinic?.id]);

  // Pre-warm clinic branding & doctor profiles as soon as queue loads so first print has 0ms delay
  useEffect(() => {
    const activeList = pendingRxList.length > 0 ? pendingRxList : printedRxList;
    if (!clinic?.id && activeList.length === 0) return;
    const docIds = activeList.map((rx: any) => rx.doctor_id || rx.visits?.assigned_doctor_id);
    prefetchPrescriptionMetadata(clinic?.id, docIds);
  }, [clinic?.id, pendingRxList, printedRxList]);

  const [printData, setPrintData] = useState<any>(null);
  const [isTemplateReady, setIsTemplateReady] = useState(false);
  const printedJobRef = useRef<string | null>(null);

  useEffect(() => {
    if (!printData) {
      printedJobRef.current = null;
      return;
    }

    const activeId = printData.id;
    let cancelled = false;

    const executePrint = async () => {
      if (cancelled || printedJobRef.current === activeId) return;
      printedJobRef.current = activeId;
      const printedRx = todayPrescriptions.find((p: any) => p.id === activeId) || printData;

      await renderAndPrintPrescription('#print-queue-container .print-container');
      if (!cancelled) {
        if (isReprintRef.current) {
          queuePostPrintBillPrompt(printedRx, 'Reprinted prescription', true);
          try {
            await supabase.rpc('log_prescription_reprint', { p_prescription_id: activeId });
          } catch {
            // non-fatal
          }
        } else {
          markPrinted(activeId);
        }
        setPrintData(null);
        setIsTemplateReady(false);
      }
    };

    if (isTemplateReady) {
      // Wait 2 animation frames so React finishes painting the loaded doctor details into the DOM
      const rafId = requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          executePrint();
        });
      });
      return () => {
        cancelled = true;
        cancelAnimationFrame(rafId);
      };
    }

    // Safety fallback if network is completely unreachable (wait max 3.5s)
    const fallbackTimer = setTimeout(() => {
      executePrint();
    }, 3500);

    return () => {
      cancelled = true;
      clearTimeout(fallbackTimer);
    };
  }, [printData, isTemplateReady]);

  const queuePostPrintBillPrompt = (printedRx: any, fallbackToast: string, promptEvenIfBilled = false) => {
    const visitId = printedRx?.visit_id || printedRx?.visits?.id;
    const alreadyBilled = Boolean(visitId && invoiceByVisitId.has(visitId));
    if (canBillNow && printedRx && (!alreadyBilled || promptEvenIfBilled)) {
      if (document.hidden || !document.hasFocus()) {
        pendingReturnPromptRxRef.current = printedRx;
      } else {
        setPostPrintPromptRx(printedRx);
      }
    } else {
      toast.success(fallbackToast);
    }
  };

  const markPrinted = async (id: string) => {
    // Strictly use narrow server-side RPC (no broad direct table update fallback)
    const { data: rpcOk, error: rpcErr } = await supabase.rpc('mark_prescription_printed', {
      p_prescription_id: id,
    });

    if (rpcErr || rpcOk !== true) {
      const errMsg = rpcErr?.message || 'Permission denied: Could not confirm print for this clinic.';
      toast.error(`Failed to confirm print: ${errMsg}`);
      queryClient.invalidateQueries({ queryKey: ['prescriptionsTodayAll', clinic?.id] });
    } else {
      const printedRx = todayPrescriptions.find((p: any) => p.id === id) || printData;

      setLastPrintMeta({
        at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        by: profile?.full_name || user?.email?.split('@')[0] || 'Staff',
      });
      queryClient.setQueryData(['prescriptionsTodayAll', clinic?.id], (old: any) =>
        Array.isArray(old) ? old.map((p: any) => (p.id === id ? { ...p, is_printed: true } : p)) : old
      );
      queryClient.invalidateQueries({ queryKey: ['prescriptionsTodayAll', clinic?.id] });

      queuePostPrintBillPrompt(printedRx, 'Print confirmed', false);
    }
  };

  const [isManualRefreshing, setIsManualRefreshing] = useState(false);

  const handleManualRefresh = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    if (isManualRefreshing) return;
    setIsManualRefreshing(true);
    try {
      await Promise.all([
        refetchPrescriptions(),
        queryClient.invalidateQueries({ queryKey: ['clinicInvoicesToday', clinic?.id] }),
        new Promise(resolve => setTimeout(resolve, 450)),
      ]);
    } finally {
      setIsManualRefreshing(false);
    }
  };

  const rxImageCacheRef = useRef<Map<string, { advice_image: string | null; signature_image: string | null }>>(new Map());

  const printPrescription = async (rx: any, isReprint = false) => {
    if (printData?.id === rx.id) return;
    isReprintRef.current = isReprint;
    setIsTemplateReady(false);

    if (rx.advice_image !== undefined) {
      setPrintData(rx);
      return;
    }

    if (rxImageCacheRef.current.has(rx.id)) {
      const cached = rxImageCacheRef.current.get(rx.id)!;
      setPrintData({ ...rx, ...cached });
      return;
    }

    try {
      const { data } = await supabase
        .from('prescriptions')
        .select('advice_image, signature_image')
        .eq('id', rx.id)
        .maybeSingle();
      const payload = {
        advice_image: data?.advice_image ?? null,
        signature_image: data?.signature_image ?? null,
      };
      rxImageCacheRef.current.set(rx.id, payload);
      setPrintData({ ...rx, ...payload });
    } catch {
      setPrintData(rx);
    }
  };


  const activeRefreshing = isManualRefreshing || isFetching;

  const renderRxPrintCard = (rx: any) => {
    const isRxPrinted = Boolean(rx.is_printed);

    return (
      <Card key={rx.id} className="animate-fade-in hover:shadow-md transition-all overflow-hidden">
        <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mb-1">
              <span className="font-bold text-base sm:text-lg text-foreground break-words">
                {(rx.patients?.title ? rx.patients.title + ' ' : '') + rx.patients?.name}
              </span>
              <span className="text-xs font-black text-blue-600 dark:text-blue-400 shrink-0 whitespace-nowrap">
                TOKEN #{rx.visits?.token_number}
              </span>
              {isRxPrinted && (
                <span className="inline-flex items-center gap-1 text-xs font-black text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                  <CheckCircle className="w-3.5 h-3.5" /> Printed
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="inline-flex items-center gap-1.5 shrink-0">
                <Clock className="w-3.5 h-3.5" />
                {new Date(rx.created_at).toDateString() !== new Date().toDateString() && (
                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                    {new Date(rx.created_at).toLocaleDateString([], { day: '2-digit', month: 'short' })} ·
                  </span>
                )}
                {new Date(rx.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
              {rx.diagnosis && <span className="text-muted-foreground/70 break-words">· {rx.diagnosis}</span>}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 lg:shrink-0 w-full lg:w-auto">
            {isRxPrinted ? (
              <Button
                variant="outline"
                onClick={() => printPrescription(rx, true)}
                disabled={printData?.id === rx.id}
                className="w-full sm:w-auto gap-2 px-4 transition-all"
                size="lg"
              >
                {printData?.id === rx.id ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />Preparing...
                  </>
                ) : (
                  <>
                    <Printer className="w-4 h-4" />Reprint Rx
                  </>
                )}
              </Button>
            ) : (
              <Button
                variant="default"
                onClick={() => printPrescription(rx, false)}
                disabled={printData?.id === rx.id}
                className="w-full sm:w-auto gap-2 px-5 shadow-sm hover:shadow-md transition-all"
                size="lg"
              >
                {printData?.id === rx.id ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />Preparing...
                  </>
                ) : (
                  <>
                    <Printer className="w-4 h-4" />Print Rx
                  </>
                )}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    );
  };

  const renderBillingCard = (rx: any) => {
    const visitId = rx.visit_id || rx.visits?.id;
    const existingInv = visitId ? invoiceByVisitId.get(visitId) || null : null;

    return (
      <Card key={rx.id} className="animate-fade-in hover:shadow-md transition-all overflow-hidden">
        <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mb-1">
              <span className="font-bold text-base sm:text-lg text-foreground break-words">
                {(rx.patients?.title ? rx.patients.title + ' ' : '') + rx.patients?.name}
              </span>
              <span className="text-xs font-black text-blue-600 dark:text-blue-400 shrink-0 whitespace-nowrap">
                TOKEN #{rx.visits?.token_number}
              </span>
              {existingInv && (
                <span
                  className={cn(
                    "inline-flex items-center gap-1 text-xs font-black whitespace-nowrap",
                    existingInv.payment_status === 'paid'
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-amber-600 dark:text-amber-400"
                  )}
                >
                  <Receipt className="w-3.5 h-3.5" />
                  {existingInv.payment_status === 'paid' ? 'Paid' : 'Pending'} ₹{Number(existingInv.total_amount || 0).toFixed(0)}
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="inline-flex items-center gap-1.5 shrink-0">
                <Clock className="w-3.5 h-3.5" />
                {new Date(rx.created_at).toDateString() !== new Date().toDateString() && (
                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                    {new Date(rx.created_at).toLocaleDateString([], { day: '2-digit', month: 'short' })} ·
                  </span>
                )}
                {new Date(rx.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
              {rx.diagnosis && <span className="text-muted-foreground/70 break-words">· {rx.diagnosis}</span>}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 lg:shrink-0 w-full lg:w-auto">
            {existingInv ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => handleOpenBillForRx(rx, existingInv, false)}
                  className="w-full sm:w-auto gap-2 px-4 font-bold transition-all"
                  size="lg"
                >
                  <Receipt className="w-4 h-4" /> Print Bill
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => handleOpenBillForRx(rx, existingInv, true)}
                  className="w-full sm:w-auto gap-2 px-4 font-bold text-blue-600 dark:text-blue-300 transition-all"
                  size="lg"
                >
                  <Pencil className="w-4 h-4" /> Edit Bill
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="secondary"
                  onClick={() => handleOpenBillForRx(rx, null, false)}
                  className={cn(
                    "w-full sm:w-auto gap-2 px-5 font-bold transition-all",
                    canBillNow && "bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm",
                    !billingUnlocked && "opacity-75"
                  )}
                  size="lg"
                >
                  {!billingUnlocked ? (
                    <>
                      <Lock className="w-3.5 h-3.5" /> Bill (Growth+)
                    </>
                  ) : (
                    <>
                      <Receipt className="w-4 h-4" /> Create / Print Bill
                    </>
                  )}
                </Button>
                {canBillNow && visitId && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      toggleSkipBillForVisit(visitId, true);
                      toast.info(`Skipped billing for ${rx.patients?.name || 'patient'}`);
                    }}
                    className="w-full sm:w-auto px-3 font-bold text-muted-foreground hover:text-foreground"
                    size="lg"
                    title="Skip billing if no charges apply for this visit"
                  >
                    No Bill
                  </Button>
                )}
              </>
            )}
          </div>
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2 sm:py-6 font-jakarta-sans pb-10">
      <PageBanner
        title="Checkout Desk"
        description="Print prescriptions and OPD bills independently."
        className="pb-2 mb-2 md:pb-5 md:mb-5"
      >
        <img 
          src={printQueueImg} 
          alt="Checkout Desk" 
          className="hidden sm:block h-24 md:h-36 lg:h-40 w-auto object-contain select-none pointer-events-none drop-shadow-sm" 
        />
      </PageBanner>

      {/* Missed Updates Banner */}
      <AnimatePresence>
        {missedUpdates && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="mb-4 flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-amber-700 dark:text-amber-400"
          >
            <div className="flex items-center gap-2 text-sm font-bold">
              <BellRing className="w-4 h-4 animate-bounce" />
              New prescriptions available while you were away!
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => { refetchPrescriptions(); setMissedUpdates(false); }}
              className="h-7 text-xs font-bold border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-900/40 rounded-xl"
            >
              Refresh Now
            </Button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Hidden print container */}
      {printData && (
        <div id="print-queue-container" className="fixed inset-0 opacity-0 pointer-events-none z-[-1]">
          {(() => {
            const isWritingMode = printData.is_writing_mode ?? (!!printData.advice_image && (printData.advice_image.startsWith('data:image') || printData.advice_image.startsWith('[')));
            return (
              <PrescriptionTemplate
                patient={printData.patients}
                visit={printData.visits}
                diagnosis={printData.diagnosis}
                clinicalNotes={printData.clinical_notes}
                medicines={printData.medicines}
                advice={!isWritingMode ? printData.advice_image : null}
                handwrittenImage={printData.advice_image || null}
                isWritingMode={isWritingMode}
                isPrint={true}
                doctorId={printData.doctor_id || printData.visits?.assigned_doctor_id}
                prescriptionCreatedAt={printData.visits?.created_at || printData.created_at}
                clinicId={printData.clinic_id || clinic?.id}
                clinicSlug={clinic?.slug || slug}
                clinicName={clinic?.name}
                clinicAddress={clinic?.address}
                clinicPhone={clinic?.phone}
                onReady={() => setIsTemplateReady(true)}
              />
            );
          })()}
        </div>
      )}

      {/* Single-Line Compact Status & Billing Strip (Prioritizes Patient List Below) */}
      <div className="mb-3 rounded-full border border-slate-900/[0.06] dark:border-white/15 bg-white/90 dark:bg-slate-900/90 px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] shadow-2xs overflow-x-auto scrollbar-none">
        <div className="flex items-center gap-2 shrink-0">
          <span className={cn(
            "inline-flex items-center gap-1.5 font-bold",
            isOnline ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"
          )}>
            <span className={cn("w-2 h-2 rounded-full shrink-0", isOnline ? "bg-emerald-500" : "bg-red-500")} />
            {isOnline ? 'Station Online' : 'Offline'}
          </span>
          {lastPrintMeta && (
            <span className="hidden sm:inline text-muted-foreground font-medium">
              · Last: <strong className="text-foreground">{lastPrintMeta.at}</strong>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isBillingDisabledNotice && (
            isOwnerOrAdmin ? (
              <button
                type="button"
                onClick={() => navigate(slug ? `/${slug}/settings` : '/settings')}
                className="inline-flex items-center gap-1 font-bold text-amber-700 dark:text-amber-300 hover:underline whitespace-nowrap"
              >
                <Receipt className="w-3 h-3 shrink-0" />
                <span>OPD Billing Off · Enable →</span>
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300 whitespace-nowrap">
                <Receipt className="w-3 h-3 shrink-0" />
                <span>OPD Billing Off</span>
              </span>
            )
          )}
          {!isBillingDisabledNotice && (
            <span className="text-muted-foreground font-medium">
              Retries: <strong className="text-foreground">{retryCount}</strong>
            </span>
          )}
        </div>
      </div>

      {/* Post-Print Bill Prompt Dialog (Opens cleanly when user returns from OS/Browser Print Preview) */}
      <Dialog
        open={Boolean(postPrintPromptRx)}
        onOpenChange={(open) => {
          if (!open) setPostPrintPromptRx(null);
        }}
      >
        <DialogContent className="max-w-md w-[94vw] rounded-[28px] border border-slate-900/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-slate-900/80 shadow-[0_24px_60px_-12px_rgba(15,23,42,0.28)] dark:shadow-[0_24px_60px_-12px_rgba(0,0,0,0.75)] p-6">
          {postPrintPromptRx && (() => {
            const promptVisitId = postPrintPromptRx.visit_id || postPrintPromptRx.visits?.id;
            const hasExistingBill = Boolean(promptVisitId && invoiceByVisitId.has(promptVisitId));
            return (
              <>
                <DialogHeader className="space-y-2.5 text-left">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
                      <Receipt className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <DialogTitle className="text-base font-black text-foreground">
                          {hasExistingBill ? 'Reprint / View OPD Bill?' : 'Print OPD Bill?'}
                        </DialogTitle>
                        {postPrintPromptRx.visits?.token_number != null && (
                          <Badge variant="outline" className="text-[10px] font-black rounded-full px-2 py-0 text-blue-600 dark:text-blue-400 border-blue-300/60">
                            Token #{postPrintPromptRx.visits.token_number}
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400 truncate">
                        {(postPrintPromptRx.patients?.title ? `${postPrintPromptRx.patients.title} ` : '') + (postPrintPromptRx.patients?.name || 'Patient')} · Rx Printed
                      </p>
                    </div>
                  </div>
                  <DialogDescription className="text-xs sm:text-sm text-muted-foreground leading-relaxed pt-1">
                    {hasExistingBill
                      ? 'An OPD bill already exists for this visit. Open it now to reprint or review?'
                      : 'Do you want to open the billing form for this patient? Consultation fee & prescribed catalog items will be prefilled—add any extra charges and print immediately.'}
                  </DialogDescription>
                </DialogHeader>

                <DialogFooter className="flex flex-wrap flex-row gap-2 sm:justify-end pt-3">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => { setPostPrintPromptRx(null); navigate(`/${slug}/nurse`); }}
                    className="rounded-full font-bold text-xs h-10 px-3 gap-1.5"
                    title="Continue to the next patient entry"
                  >
                    Next entry <ChevronDown className="w-3.5 h-3.5 -rotate-90" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setPostPrintPromptRx(null)}
                    className="rounded-full font-bold text-xs flex-1 sm:flex-none h-10 px-4 gap-1.5"
                  >
                    <span>Cancel</span>
                    <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[9px] font-mono rounded bg-muted text-muted-foreground border border-border">
                      Esc
                    </kbd>
                  </Button>
                  <Button
                    type="button"
                    autoFocus
                    onClick={confirmPostPrintBillPrompt}
                    className="rounded-full font-black text-xs flex-1 sm:flex-none h-10 px-5 bg-emerald-600 hover:bg-emerald-700 text-white shadow-md gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>{hasExistingBill ? 'Open Bill' : 'Print Bill'}</span>
                    <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[9px] font-mono rounded bg-white/20 text-white">
                      Enter
                    </kbd>
                  </Button>
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'prescriptions' | 'billing')} className="space-y-3">
        {/* Ultra-Compact Checkout Control Row (So 1st Patient appears immediately without scrolling!) */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center justify-between gap-1.5 w-full sm:w-auto">
            <div className="flex items-center p-0.5 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.05] dark:border-white/[0.08]">
              {[
                { id: 'prescriptions', label: 'Rx Print', icon: Printer, count: pendingRxList.length },
                { id: 'billing', label: 'Billing', icon: Receipt, count: canBillNow ? pendingBillList.length : 0 },
              ].map((t) => {
                const isActive = activeTab === t.id;
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id as 'prescriptions' | 'billing')}
                    className={cn(
                      "relative px-3 py-1.5 rounded-full text-xs font-bold transition-colors z-10 flex items-center gap-1.5 whitespace-nowrap",
                      isActive ? "text-slate-900 dark:text-white" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="checkout-tab-pill"
                        transition={{ type: "spring", stiffness: 460, damping: 34 }}
                        className="absolute inset-0 rounded-full bg-white dark:bg-slate-800 shadow-[0_2px_10px_rgba(15,23,42,0.12)] -z-10"
                      />
                    )}
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                    {t.count > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-primary/15 text-primary text-[10px] font-black">
                        {t.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <Select
                value={sortOrder}
                onValueChange={(v) => handleSortOrderChange(v as 'newest' | 'oldest')}
              >
                <SelectTrigger aria-label="Sort prescriptions" className="h-8 w-[104px] px-3 rounded-full text-[11px] font-bold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="newest" className="text-xs font-bold">Newest</SelectItem>
                  <SelectItem value="oldest" className="text-xs font-bold">Oldest</SelectItem>
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                size="icon"
                onClick={handleManualRefresh}
                title="Refresh"
                aria-label="Refresh queue"
                className={cn(
                  "h-8 w-8 rounded-full border transition-all duration-200 active:scale-90 shadow-2xs shrink-0",
                  activeRefreshing
                    ? "bg-primary/15 text-primary border-primary/40"
                    : ""
                )}
              >
                <RefreshCw className={cn("w-3.5 h-3.5 transition-transform", activeRefreshing && "animate-spin")} />
              </Button>
            </div>
          </div>

          <div className="relative w-full sm:w-56">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name or token #..."
              className="h-8 pl-8 pr-8 rounded-full text-xs bg-card/80"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <SwipeableTabContent
          tabs={['prescriptions', 'billing'] as const}
          value={activeTab}
          onChange={setActiveTab}
        >
        {/* Tab 1: Dedicated Prescription Print Queue */}
        <TabsContent value="prescriptions" className="mt-0 space-y-4">
          {isLoading ? (
            <div className="py-10 flex flex-col items-center justify-center text-muted-foreground gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-primary" />
              <p className="text-xs font-bold">Loading prescriptions...</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-2.5 w-full">
                {pendingRxList.length > 0 ? (
                  pendingRxList.map(renderRxPrintCard)
                ) : (
                  <div className="text-center py-8 px-4 space-y-3">
                    <div className="flex justify-center">
                      <PrinterPrescriptionAnimatedIllustration className="w-36 sm:w-48 h-auto drop-shadow-sm" clinicName={clinic?.name} />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-lg font-black text-slate-800 dark:text-slate-100">All Prescriptions Printed!</h3>
                      <p className="text-xs text-slate-400 font-medium max-w-sm mx-auto">
                        No pending prints. Printed prescriptions are listed below for quick reprint.
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {printedRxList.length > 0 && (() => {
                const isPrintedOpen = showPrintedHistory || Boolean(searchQuery.trim());
                return (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowPrintedHistory((v) => !v)}
                    className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl bg-white/90 dark:bg-slate-900/90 hover:bg-white/90 dark:hover:bg-slate-900/75 border border-slate-900/[0.06] dark:border-white/10 text-xs font-bold text-muted-foreground transition-all active:scale-[0.99] shadow-2xs"
                  >
                    <span className="flex items-center gap-1.5 text-foreground">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-500" />
                      Printed Today ({printedRxList.length})
                    </span>
                    <motion.span
                      animate={{ rotate: isPrintedOpen ? 180 : 0 }}
                      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                      className="flex items-center justify-center"
                    >
                      <ChevronDown className="w-4 h-4" />
                    </motion.span>
                  </button>
                  <AppleDisclosure open={isPrintedOpen}>
                    <div className="grid grid-cols-1 gap-2.5 w-full pt-2.5">
                      {printedRxList.map(renderRxPrintCard)}
                    </div>
                  </AppleDisclosure>
                </div>
                );
              })()}
            </>
          )}
        </TabsContent>

        {/* Tab 2: Dedicated OPD Billing Queue */}
        <TabsContent value="billing" className="mt-0 space-y-4">
          {!billingUnlocked ? (
            <div className="text-center py-10 px-4 space-y-3 border border-dashed border-border rounded-2xl">
              <Lock className="w-8 h-8 mx-auto text-muted-foreground/50" />
              <h3 className="text-base font-bold text-foreground">OPD Billing Requires Growth or Pro Plan</h3>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                Upgrade your clinic plan to create and print itemized OPD bills independently from prescriptions.
              </p>
            </div>
          ) : !billingSettings?.is_enabled ? (
            <div className="text-center py-10 px-4 space-y-3 border border-dashed border-amber-500/35 bg-amber-500/5 rounded-2xl">
              <Receipt className="w-8 h-8 mx-auto text-amber-500" />
              <h3 className="text-base font-bold text-foreground">OPD Billing is Currently Turned Off</h3>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                {isOwnerOrAdmin
                  ? 'Enable OPD Billing in Settings → Billing to start generating & printing patient bills.'
                  : 'Ask your Clinic Owner to enable OPD Billing in Settings → Billing.'}
              </p>
              {isOwnerOrAdmin && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => navigate(slug ? `/${slug}/settings` : '/settings')}
                  className="rounded-xl font-bold text-xs"
                >
                  Enable Billing in Settings →
                </Button>
              )}
            </div>
          ) : isLoading ? (
            <div className="py-10 flex flex-col items-center justify-center text-muted-foreground gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-primary" />
              <p className="text-xs font-bold">Loading billing queue...</p>
            </div>
          ) : (
            <>
              {skippedBillCount > 0 && (
                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setSkippedBillVisitIds([]);
                      if (skippedBillsStorageKey) {
                        try { localStorage.removeItem(skippedBillsStorageKey); } catch { /* ignore */ }
                      }
                      toast.success('Restored skipped billing visits');
                    }}
                    className="h-7 px-2.5 text-[11px] font-bold text-muted-foreground hover:text-foreground rounded-full"
                  >
                    Restore Skipped Bills ({skippedBillCount})
                  </Button>
                </div>
              )}

              <div className="grid grid-cols-1 gap-2.5 w-full">
                {pendingBillList.length > 0 ? (
                  pendingBillList.map(renderBillingCard)
                ) : (
                  <div className="text-center py-8 px-4 space-y-2 border border-dashed border-border rounded-2xl">
                    <CheckCircle className="w-7 h-7 mx-auto text-emerald-500/70" />
                    <h3 className="text-base font-bold text-foreground">No Pending Bills</h3>
                    <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                      All bills are created or skipped. Billed patients appear below for Print &amp; Edit.
                    </p>
                  </div>
                )}
              </div>

              {billedTodayList.length > 0 && (() => {
                const isBilledOpen = showBilledHistory || Boolean(searchQuery.trim());
                return (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowBilledHistory((v) => !v)}
                    className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl bg-white/90 dark:bg-slate-900/90 hover:bg-white/90 dark:hover:bg-slate-900/75 border border-slate-900/[0.06] dark:border-white/10 text-xs font-bold text-muted-foreground transition-all active:scale-[0.99] shadow-2xs"
                  >
                    <span className="flex items-center gap-1.5 text-foreground">
                      <Receipt className="w-3.5 h-3.5 text-emerald-500" />
                      Billed Today ({billedTodayList.length})
                    </span>
                    <motion.span
                      animate={{ rotate: isBilledOpen ? 180 : 0 }}
                      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                      className="flex items-center justify-center"
                    >
                      <ChevronDown className="w-4 h-4" />
                    </motion.span>
                  </button>
                  <AppleDisclosure open={isBilledOpen}>
                    <div className="grid grid-cols-1 gap-2.5 w-full pt-2.5">
                      {billedTodayList.map(renderBillingCard)}
                    </div>
                  </AppleDisclosure>
                </div>
                );
              })()}
            </>
          )}
        </TabsContent>
        </SwipeableTabContent>
      </Tabs>

      {billingSettings && billTargetRx && (
        <BillingModal
          open={billModalOpen}
          onOpenChange={(open) => {
            setBillModalOpen(open);
            if (!open) {
              setBillTargetRx(null);
              setBillExistingInvoice(null);
            }
          }}
          clinic={clinic}
          settings={billingSettings}
          catalog={billingCatalog}
          userId={user?.id}
          isOwnerOrAdmin={isOwnerOrAdmin}
          existingInvoice={billExistingInvoice}
          initialEditMode={billEditMode}
          patient={billTargetRx.patients || null}
          visit={billTargetRx.visits || null}
          doctorId={billTargetRx.doctor_id || billTargetRx.visits?.assigned_doctor_id || null}
          prescribedMedicines={billTargetRx.medicines || []}
          onInvoiceCreated={() => {
            queryClient.invalidateQueries({ queryKey: ['clinicInvoicesToday', clinic?.id] });
          }}
        />
      )}
    </div>
  );
}
