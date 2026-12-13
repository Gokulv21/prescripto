import { useState, useEffect, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useOutletContext } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import PageBanner from '@/components/PageBanner';
import { Printer, CheckCircle, Clock, RefreshCw, BellRing, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence } from 'framer-motion';
import PrescriptionTemplate, { prefetchPrescriptionMetadata } from '@/components/PrescriptionTemplate';
import { printPrescription as renderAndPrintPrescription } from '@/lib/printPrescription';
import type { Clinic } from '@/types/clinic';
import { PrinterPrescriptionAnimatedIllustration } from '@/components/illustrations/PageIllustrations';
import printQueueImg from '@/assets/PrintQueue.png';

export default function PrintQueue() {
  const { clinic } = useOutletContext<{ clinic: Clinic }>();
  const queryClient = useQueryClient();
  const [missedUpdates, setMissedUpdates] = useState(false);
  const missedUpdatesRef = useRef(false);

  // Dynamic page title
  useEffect(() => {
    document.title = `Print Queue${clinic?.name ? ` — ${clinic.name}` : ''} | Prescripto`;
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

  // 1. Fetch ALL Active Pending Print Requests (spans dates so unprinted items never vanish at midnight)
  const { data: prescriptions = [], isLoading, isFetching, refetch: refetchPrescriptions } = useQuery({
    queryKey: ['prescriptionsToPrint', clinic?.id],
    enabled: !!clinic?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('prescriptions')
        .select('*, patients(*), visits(*) ')
        .eq('clinic_id', clinic?.id)
        .eq('is_printed', false) // Pending queue across all dates
        .order('created_at', { ascending: true }); // Process oldest first
      
      if (error) throw error;
      return data || [];
    },
    staleTime: 10000,
  });

  // 1b. Fetch Today's Already-Printed Prescriptions (for instant one-click Reprint if paper jams)
  const { data: printedPrescriptions = [], isLoading: isLoadingPrinted, isFetching: isFetchingPrinted, refetch: refetchPrinted } = useQuery({
    queryKey: ['printedPrescriptionsToday', clinic?.id],
    enabled: !!clinic?.id && activeTab === 'printed',
    queryFn: async () => {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const { data, error } = await supabase
        .from('prescriptions')
        .select('*, patients(*), visits(*) ')
        .eq('clinic_id', clinic?.id)
        .eq('is_printed', true)
        .gte('created_at', today.toISOString())
        .order('updated_at', { ascending: false })
        .limit(50);

      if (error) throw error;
      return data || [];
    },
    staleTime: 10000,
  });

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
            queryClient.invalidateQueries({ queryKey: ['prescriptionsToPrint', clinic.id] });
            queryClient.invalidateQueries({ queryKey: ['printedPrescriptionsToday', clinic.id] });
            setMissedUpdates(false);
          } else {
            missedUpdatesRef.current = true;
          }
        }, 500);
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [queryClient, clinic?.id]);

  // Pre-warm clinic branding & doctor profiles as soon as queue loads so first print has 0ms delay
  useEffect(() => {
    const activeList = activeTab === 'queue' ? prescriptions : printedPrescriptions;
    if (!clinic?.id && activeList.length === 0) return;
    const docIds = activeList.map((rx: any) => rx.doctor_id || rx.visits?.assigned_doctor_id);
    prefetchPrescriptionMetadata(clinic?.id, docIds);
  }, [clinic?.id, prescriptions, printedPrescriptions, activeTab]);

  const [printData, setPrintData] = useState<any>(null);
  const [isTemplateReady, setIsTemplateReady] = useState(false);
  const [pendingConfirmRx, setPendingConfirmRx] = useState<any>(null);
  const printedJobRef = useRef<string | null>(null);

  useEffect(() => {
    if (!printData) {
      printedJobRef.current = null;
      return;
    }

    const activeId = printData.id;
    const currentRx = printData;
    let cancelled = false;

    const executePrint = async () => {
      if (cancelled || printedJobRef.current === activeId) return;
      printedJobRef.current = activeId;

      await renderAndPrintPrescription('#print-queue-container .print-container');
      if (!cancelled) {
        if (isReprintRef.current) {
          toast.success('Reprint dialog opened');
          try {
            await supabase.rpc('log_prescription_reprint', { p_prescription_id: activeId });
          } catch {
            // non-fatal if migration not yet applied
          }
        } else {
          // Do NOT auto-clear from queue until staff confirms print succeeded
          setPendingConfirmRx(currentRx);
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
    let ok = false;
    let errMsg = '';

    // Prefer narrow server-side RPC with audit logging
    const { data: rpcOk, error: rpcErr } = await supabase.rpc('mark_prescription_printed', {
      p_prescription_id: id,
    });

    if (!rpcErr && rpcOk === true) {
      ok = true;
    } else if (rpcErr && (rpcErr.code === '42883' || rpcErr.message?.includes('does not exist'))) {
      // Fallback if migration hasn't been applied yet
      const { data, error } = await supabase
        .from('prescriptions')
        .update({ is_printed: true })
        .eq('id', id)
        .select('id');
      if (error) {
        errMsg = error.message;
      } else if (data && data.length > 0) {
        ok = true;
      } else {
        errMsg = 'Permission denied: Could not mark prescription as printed for this clinic.';
      }
    } else {
      errMsg = rpcErr?.message || 'Permission denied: Could not mark prescription as printed.';
    }

    if (!ok) {
      toast.error(`Failed to update: ${errMsg}`);
      queryClient.invalidateQueries({ queryKey: ['prescriptionsToPrint', clinic?.id] });
    } else {
      toast.success('Print confirmed & cleared from queue');
      setPendingConfirmRx(null);
      queryClient.setQueryData(['prescriptionsToPrint', clinic?.id], (old: any) => old?.filter((p: any) => p.id !== id));
      queryClient.invalidateQueries({ queryKey: ['prescriptionsToPrint', clinic?.id] });
      queryClient.invalidateQueries({ queryKey: ['printedPrescriptionsToday', clinic?.id] });
    }
  };

  const [isManualRefreshing, setIsManualRefreshing] = useState(false);

  const handleManualRefresh = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    if (isManualRefreshing) return;
    setIsManualRefreshing(true);
    try {
      await Promise.all([
        activeTab === 'queue' ? refetchPrescriptions() : refetchPrinted(),
        new Promise(resolve => setTimeout(resolve, 450)),
      ]);
    } finally {
      setIsManualRefreshing(false);
    }
  };

  const printPrescription = (rx: any, isReprint = false) => {
    if (printData?.id === rx.id) return;
    isReprintRef.current = isReprint;
    setIsTemplateReady(false);
    setPrintData(rx);
  };


  const activeRefreshing = isManualRefreshing || (activeTab === 'queue' ? isFetching : isFetchingPrinted);

  const renderPrescriptionCard = (rx: any, isReprint: boolean) => (
    <Card key={rx.id} className="animate-fade-in border-border bg-card hover:bg-muted/20 transition-colors shadow-sm overflow-hidden">
      <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className="font-bold text-base sm:text-lg text-foreground break-words">
              {(rx.patients?.title ? rx.patients.title + ' ' : '') + rx.patients?.name}
            </span>
            <Badge variant="secondary" className="bg-blue-500/10 text-blue-500 border-none font-bold shrink-0 whitespace-nowrap">
              TOKEN #{rx.visits?.token_number}
            </Badge>
            {isReprint && (
              <Badge variant="secondary" className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-none font-bold shrink-0 whitespace-nowrap gap-1">
                <CheckCircle className="w-3 h-3" /> Printed
              </Badge>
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
        <div className="flex items-center sm:shrink-0 w-full sm:w-auto">
          <Button
            variant={isReprint ? 'outline' : 'default'}
            onClick={() => printPrescription(rx, isReprint)}
            disabled={printData?.id === rx.id}
            className="w-full sm:w-auto gap-2 px-5 shadow-md hover:shadow-lg transition-all"
            size="lg"
          >
            {printData?.id === rx.id ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />Preparing Print...
              </>
            ) : (
              <>
                <Printer className="w-4 h-4" />{isReprint ? 'Reprint' : 'Print Prescription'}
              </>
            )}
          </Button>
        </div>
      </CardContent>
    </Card>
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 font-jakarta-sans pb-12 animate-in fade-in duration-500">
      <PageBanner
        title="Pharmacy Print Queue"
        description="Monitor and process prescription print requests in real-time for efficient patient service."
      >
        <img 
          src={printQueueImg} 
          alt="Pharmacy Print Queue" 
          className="h-24 sm:h-32 md:h-36 lg:h-40 w-auto object-contain select-none pointer-events-none drop-shadow-sm" 
        />
      </PageBanner>

      {/* Print Confirmation Banner (prevents cancelled prints from disappearing) */}
      <AnimatePresence>
        {pendingConfirmRx && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="mb-6 rounded-2xl border-2 border-amber-500/40 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-md"
          >
            <div className="space-y-0.5">
              <p className="text-sm font-black text-foreground flex items-center gap-2">
                <Printer className="w-4 h-4 text-amber-600" />
                Did "{(pendingConfirmRx.patients?.title ? pendingConfirmRx.patients.title + ' ' : '') + pendingConfirmRx.patients?.name}" print successfully?
              </p>
              <p className="text-xs text-muted-foreground">
                Confirm to clear from pending queue, or keep/retry if you cancelled the print dialog or paper jammed.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPendingConfirmRx(null)}
                className="font-bold"
              >
                Keep in Queue
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const rx = pendingConfirmRx;
                  setPendingConfirmRx(null);
                  printPrescription(rx, false);
                }}
                className="font-bold gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Retry Print
              </Button>
              <Button
                size="sm"
                onClick={() => markPrinted(pendingConfirmRx.id)}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5"
              >
                <CheckCircle className="w-3.5 h-3.5" /> Confirm Printed
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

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

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'queue' | 'printed')} className="space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-heading font-bold text-foreground">
              {activeTab === 'queue' ? 'Prescriptions To Print' : 'Printed Today'}
            </h1>
            <p className="text-muted-foreground">
              {activeTab === 'queue'
                ? `${prescriptions.length} items currently waiting`
                : `${printedPrescriptions.length} printed prescriptions today (Reprint ready)`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <TabsList className="h-9">
              <TabsTrigger value="queue" className="text-xs font-bold gap-1.5">
                Queue
                {prescriptions.length > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-primary/15 text-primary text-[10px] font-black">
                    {prescriptions.length}
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger value="printed" className="text-xs font-bold gap-1.5">
                Printed Today
              </TabsTrigger>
            </TabsList>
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
            {prescriptions.map(rx => renderPrescriptionCard(rx, false))}
            {prescriptions.length === 0 && !isLoading && (
              <div className="text-center py-10 px-4 space-y-4">
                <div className="flex justify-center">
                  <PrinterPrescriptionAnimatedIllustration className="w-44 sm:w-52 h-auto drop-shadow-sm" clinicName={clinic?.name} />
                </div>
                <div className="space-y-1">
                  <h3 className="text-xl font-black text-slate-800 dark:text-slate-100">All Prescriptions Dispatched!</h3>
                  <p className="text-xs sm:text-sm text-slate-400 font-medium max-w-sm mx-auto">No pending print jobs in pharmacy queue. When doctors finish writing, prescriptions appear here immediately.</p>
                </div>
              </div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="printed" className="mt-0">
          <div className="grid grid-cols-1 gap-3 w-full">
            {isLoadingPrinted ? (
              <div className="py-12 flex flex-col items-center justify-center text-muted-foreground gap-2">
                <Loader2 className="w-6 h-6 animate-spin text-primary" />
                <p className="text-xs font-bold">Loading today's printed prescriptions...</p>
              </div>
            ) : printedPrescriptions.length > 0 ? (
              printedPrescriptions.map(rx => renderPrescriptionCard(rx, true))
            ) : (
              <div className="text-center py-12 px-4 space-y-2 border border-dashed border-border rounded-2xl">
                <CheckCircle className="w-8 h-8 mx-auto text-muted-foreground/40" />
                <h3 className="text-base font-bold text-foreground">No Printed Prescriptions Today</h3>
                <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                  Completed prints will appear here for instant one-click reprinting if a printer jams.
                </p>
              </div>
            )}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}