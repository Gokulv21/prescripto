import { useState, useEffect, useRef, useMemo } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth';
import { useOutletContext, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import PageBanner from '@/components/PageBanner';
import { Printer, CheckCircle, Clock, RefreshCw, BellRing, Loader2, Receipt, Lock, Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence } from 'framer-motion';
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
import printQueueImg from '@/assets/PrintQueue.png';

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

  const [activeTab, setActiveTab] = useState<'queue' | 'printed'>('queue');
  const isReprintRef = useRef(false);
  const sortStorageKey = `prescripto_checkout_sort_${user?.id || clinic?.id || 'default'}`;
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
    } catch {}
  }, [sortStorageKey]);

  const handleSortOrderChange = (next: 'newest' | 'oldest') => {
    setSortOrder(next);
    try {
      localStorage.setItem(sortStorageKey, next);
    } catch {}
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
        .select('id, visit_id, patient_id, doctor_id, clinic_id, diagnosis, clinical_notes, medicines, is_printed, is_writing_mode, created_at, updated_at, patients(id, title, name, age, dob, sex, phone, address, registration_id), visits(id, token_number, assigned_doctor_id, weight, blood_pressure, pulse_rate, spo2, temperature, cbg, created_at)')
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

  const readyPrescriptions = useMemo(() => {
    const filtered = todayPrescriptions.filter((rx: any) => {
      const visitId = rx.visit_id || rx.visits?.id;
      const isBilled = Boolean(visitId && invoiceByVisitId.has(visitId));
      if (!canBillNow) return !rx.is_printed;
      // Stay in Ready until BOTH Rx is printed AND Bill is created
      return !(rx.is_printed && isBilled);
    });
    return filtered.slice().sort((a: any, b: any) => {
      const aTime = new Date(a.created_at || 0).getTime();
      const bTime = new Date(b.created_at || 0).getTime();
      return sortOrder === 'newest' ? bTime - aTime : aTime - bTime;
    });
  }, [todayPrescriptions, invoiceByVisitId, canBillNow, sortOrder]);

  const completedPrescriptions = useMemo(() => {
    const filtered = todayPrescriptions.filter((rx: any) => {
      const visitId = rx.visit_id || rx.visits?.id;
      const isBilled = Boolean(visitId && invoiceByVisitId.has(visitId));
      if (!canBillNow) return Boolean(rx.is_printed);
      return Boolean(rx.is_printed) && isBilled;
    });
    return filtered.slice().sort((a: any, b: any) => {
      const aTime = new Date(a.created_at || 0).getTime();
      const bTime = new Date(b.created_at || 0).getTime();
      return sortOrder === 'newest' ? bTime - aTime : aTime - bTime;
    });
  }, [todayPrescriptions, invoiceByVisitId, canBillNow, sortOrder]);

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
    const activeList = activeTab === 'queue' ? readyPrescriptions : completedPrescriptions;
    if (!clinic?.id && activeList.length === 0) return;
    const docIds = activeList.map((rx: any) => rx.doctor_id || rx.visits?.assigned_doctor_id);
    prefetchPrescriptionMetadata(clinic?.id, docIds);
  }, [clinic?.id, readyPrescriptions, completedPrescriptions, activeTab]);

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

      await renderAndPrintPrescription('#print-queue-container .print-container');
      if (!cancelled) {
        if (isReprintRef.current) {
          toast.success('Reprinted prescription');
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
      const visitId = printedRx?.visit_id || printedRx?.visits?.id;
      const alreadyBilled = Boolean(visitId && invoiceByVisitId.has(visitId));

      setLastPrintMeta({
        at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        by: profile?.full_name || user?.email?.split('@')[0] || 'Staff',
      });
      queryClient.setQueryData(['prescriptionsTodayAll', clinic?.id], (old: any) =>
        Array.isArray(old) ? old.map((p: any) => (p.id === id ? { ...p, is_printed: true } : p)) : old
      );
      queryClient.invalidateQueries({ queryKey: ['prescriptionsTodayAll', clinic?.id] });

      if (canBillNow && !alreadyBilled && printedRx) {
        setPostPrintPromptRx(printedRx);
        toast.success(`Rx printed for ${printedRx?.patients?.name || 'patient'}!`, {
          description: 'Create or print their OPD Bill now?',
          action: {
            label: 'Create Bill →',
            onClick: () => handleOpenBillForRx(printedRx, null, false),
          },
        });
      } else {
        toast.success('Print confirmed');
      }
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

  const renderPrescriptionCard = (rx: any, isCompletedTab: boolean) => {
    const visitId = rx.visit_id || rx.visits?.id;
    const existingInv = visitId ? invoiceByVisitId.get(visitId) || null : null;
    const canBill = canBillNow;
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
            </div>
            {activeTab === 'completed' && (isRxPrinted || (canBill && existingInv)) && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mb-1">
                {isRxPrinted && (
                  <span className="inline-flex items-center gap-1 text-xs font-black text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                    <CheckCircle className="w-3.5 h-3.5" /> Rx Printed
                  </span>
                )}
                {canBill && existingInv && (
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
            )}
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
            {isCompletedTab ? (
              <>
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
                {existingInv && (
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
                )}
              </>
            ) : (
              <>
                <Button
                  variant={isRxPrinted ? 'outline' : 'default'}
                  onClick={() => printPrescription(rx, false)}
                  disabled={isRxPrinted || printData?.id === rx.id}
                  className="w-full sm:w-auto gap-2 px-4 shadow-sm hover:shadow-md transition-all"
                  size="lg"
                >
                  {printData?.id === rx.id ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />Preparing...
                    </>
                  ) : isRxPrinted ? (
                    <>
                      <CheckCircle className="w-4 h-4 text-emerald-600" />Rx Printed ✓
                    </>
                  ) : (
                    <>
                      <Printer className="w-4 h-4" />Print Rx
                    </>
                  )}
                </Button>

                <Button
                  variant={existingInv ? 'outline' : 'secondary'}
                  disabled={Boolean(existingInv)}
                  onClick={() => handleOpenBillForRx(rx, existingInv, false)}
                  className={cn(
                    "w-full sm:w-auto gap-2 px-4 font-bold transition-all",
                    !existingInv && canBill && "bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm",
                    !billingUnlocked && "opacity-75"
                  )}
                  size="lg"
                >
                  {!billingUnlocked ? (
                    <>
                      <Lock className="w-3.5 h-3.5" /> Bill (Growth+)
                    </>
                  ) : existingInv ? (
                    <>
                      <CheckCircle className="w-4 h-4 text-emerald-600" /> Billed ₹{Number(existingInv.total_amount || 0).toFixed(0)} ✓
                    </>
                  ) : (
                    <>
                      <Receipt className="w-4 h-4" /> Create Bill
                    </>
                  )}
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 font-jakarta-sans pb-12">
      <PageBanner
        title="Checkout Desk"
        description="Print prescriptions and generate OPD bills side-by-side right after consultation."
      >
        <img 
          src={printQueueImg} 
          alt="Checkout Desk" 
          className="h-24 sm:h-32 md:h-36 lg:h-40 w-auto object-contain select-none pointer-events-none drop-shadow-sm" 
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
      <div className="mb-3 rounded-full border border-slate-900/[0.06] dark:border-white/15 bg-white/65 dark:bg-slate-900/60 backdrop-blur-xl px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] shadow-2xs overflow-x-auto scrollbar-none">
        <div className="flex items-center gap-2 shrink-0">
          <span className={cn(
            "inline-flex items-center gap-1.5 font-bold",
            isOnline ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"
          )}>
            <span className={cn("w-2 h-2 rounded-full shrink-0", isOnline ? "bg-emerald-500 animate-pulse" : "bg-red-500")} />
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

      {/* Post-Print Bill Prompt Banner (on the exact device that just printed Rx) */}
      <AnimatePresence>
        {postPrintPromptRx && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="mb-5 rounded-2xl border border-emerald-300/80 dark:border-emerald-700/60 bg-emerald-50/90 dark:bg-emerald-950/35 px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm"
          >
            <div className="flex items-center gap-2.5 text-xs sm:text-sm text-emerald-950 dark:text-emerald-100 font-semibold">
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                Prescription printed for <strong>{(postPrintPromptRx.patients?.title ? postPrintPromptRx.patients.title + ' ' : '') + (postPrintPromptRx.patients?.name || 'Patient')}</strong>! Create &amp; print their OPD Bill now?
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setPostPrintPromptRx(null)}
                className="h-8 rounded-xl text-xs font-bold text-emerald-800 dark:text-emerald-200"
              >
                Later
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => handleOpenBillForRx(postPrintPromptRx, null, false)}
                className="h-8 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-3.5 gap-1.5"
              >
                <Receipt className="w-3.5 h-3.5" /> Create / Print Bill →
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'queue' | 'printed')} className="space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-heading font-bold text-foreground">
              {activeTab === 'queue' ? 'Ready for Checkout' : 'Completed & Revise'}
            </h1>
            <p className="text-muted-foreground">
              {activeTab === 'queue'
                ? `${readyPrescriptions.length} patients waiting for prescription print or billing`
                : `${completedPrescriptions.length} completed checkouts today (Reprint Rx, Print Bill & Edit Bill)`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center p-1 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.05] dark:border-white/[0.08] backdrop-blur-md">
              {[
                { id: 'queue', label: 'Ready', count: readyPrescriptions.length },
                { id: 'printed', label: 'Completed & Revise', count: 0 },
              ].map((t) => {
                const isActive = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id as 'queue' | 'printed')}
                    className={cn(
                      "relative px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors z-10 flex items-center gap-1.5",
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
            <select
              value={sortOrder}
              onChange={(e) => handleSortOrderChange(e.target.value as 'newest' | 'oldest')}
              aria-label="Sort prescriptions"
              className="h-9 px-2.5 rounded-xl border border-border/60 bg-background/80 text-xs font-bold text-foreground cursor-pointer focus:outline-none focus:ring-2 focus:ring-primary/20"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
            </select>
            <Button
              variant="outline"
              size="sm"
              onClick={handleManualRefresh}
              className={cn(
                "gap-2 h-9 border transition-all duration-200 active:scale-95 shadow-2xs",
                activeRefreshing
                  ? "bg-primary/10 text-primary border-primary/40 hover:bg-primary/15 hover:text-primary"
                  : "bg-background text-foreground border-border hover:bg-muted/80 hover:text-foreground"
              )}
            >
              <RefreshCw className={cn("w-4 h-4 transition-transform", activeRefreshing && "animate-spin")} />
              <span>Manual Refresh</span>
            </Button>
          </div>
        </div>

        <TabsContent value="queue" className="mt-0">
          <div className="grid grid-cols-1 gap-3 w-full">
            {readyPrescriptions.map(rx => renderPrescriptionCard(rx, false))}
            {readyPrescriptions.length === 0 && !isLoading && (
              <div className="text-center py-10 px-4 space-y-4">
                <div className="flex justify-center">
                  <PrinterPrescriptionAnimatedIllustration className="w-44 sm:w-52 h-auto drop-shadow-sm" clinicName={clinic?.name} />
                </div>
                <div className="space-y-1">
                  <h3 className="text-xl font-black text-slate-800 dark:text-slate-100">All Checkouts Completed!</h3>
                  <p className="text-xs sm:text-sm text-slate-400 font-medium max-w-sm mx-auto">No pending prescription prints or unbilled visits. Completed items are in the Completed &amp; Revise tab.</p>
                </div>
              </div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="printed" className="mt-0">
          <div className="grid grid-cols-1 gap-3 w-full">
            {isLoading ? (
              <div className="py-12 flex flex-col items-center justify-center text-muted-foreground gap-2">
                <Loader2 className="w-6 h-6 animate-spin text-primary" />
                <p className="text-xs font-bold">Loading today's completed checkouts...</p>
              </div>
            ) : completedPrescriptions.length > 0 ? (
              completedPrescriptions.map(rx => renderPrescriptionCard(rx, true))
            ) : (
              <div className="text-center py-12 px-4 space-y-2 border border-dashed border-border rounded-2xl">
                <CheckCircle className="w-8 h-8 mx-auto text-muted-foreground/40" />
                <h3 className="text-base font-bold text-foreground">No Completed Checkouts Today</h3>
                <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                  Patients move here once both Rx Print and Billing are finished. You can Reprint Rx, Print Bill, or Edit Bill anytime today.
                </p>
              </div>
            )}
          </div>
        </TabsContent>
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
          onInvoiceCreated={() => {
            queryClient.invalidateQueries({ queryKey: ['clinicInvoicesToday', clinic?.id] });
          }}
        />
      )}
    </div>
  );
}