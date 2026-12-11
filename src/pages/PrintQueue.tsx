import { useState, useEffect, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useOutletContext } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import PageBanner from '@/components/PageBanner';
import { Printer, CheckCircle, Clock, RefreshCw, BellRing } from 'lucide-react';
import { Printer, CheckCircle, Clock, RefreshCw, BellRing, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence } from 'framer-motion';
import PrescriptionTemplate from '@/components/PrescriptionTemplate';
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

  // 1. Fetch Active Print Requests via React Query
  const { data: prescriptions = [], isLoading, isFetching, refetch: refetchPrescriptions } = useQuery({
    queryKey: ['prescriptionsToPrint', clinic?.id],
    enabled: !!clinic?.id,
    queryFn: async () => {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const { data, error } = await supabase
        .from('prescriptions')
        .select('*, patients(*), visits(*) ')
        .eq('clinic_id', clinic?.id)
        .eq('is_printed', false) // FOCUS ONLY on unprinted for less server load
        .gte('created_at', today.toISOString())
        .order('created_at', { ascending: true }); // Process oldest first
      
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
    if (!clinic?.id && prescriptions.length === 0) return;
    const docIds = prescriptions.map((rx: any) => rx.doctor_id || rx.visits?.assigned_doctor_id);
    prefetchPrescriptionMetadata(clinic?.id, docIds);
  }, [clinic?.id, prescriptions]);

  const [printData, setPrintData] = useState<any>(null);
  const [isTemplateReady, setIsTemplateReady] = useState(false);
  const printedJobRef = useRef<string | null>(null);

  useEffect(() => {
    if (printData) {
      // Reduced delay for faster responsiveness
      const timer = setTimeout(() => {
        renderAndPrintPrescription();
        markPrinted(printData.id);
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
        markPrinted(activeId);
        setPrintData(null);
      }, 100); 
      return () => clearTimeout(timer);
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
  }, [printData]);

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
    const { data, error } = await supabase
      .from('prescriptions')
      .update({ is_printed: true })
      .eq('id', id)
      .select('id');

    if (error) {
      toast.error(`Failed to update: ${error.message}`);
    } else if (!data || data.length === 0) {
      toast.error('Permission denied: Could not mark prescription as printed for this clinic.');
      queryClient.invalidateQueries({ queryKey: ['prescriptionsToPrint', clinic?.id] });
    } else {
      toast.success('Printed & Cleared');
      // Optimistically remove from list
      queryClient.setQueryData(['prescriptionsToPrint', clinic?.id], (old: any) => old?.filter((p: any) => p.id !== id));
      queryClient.invalidateQueries({ queryKey: ['prescriptionsToPrint', clinic?.id] });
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
        new Promise(resolve => setTimeout(resolve, 450)),
      ]);
    } finally {
      setIsManualRefreshing(false);
    }
  };

  const printPrescription = (rx: any) => {
    if (printData?.id === rx.id) return;
    setIsTemplateReady(false);
    setPrintData(rx);
  };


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
        <div className="fixed inset-0 opacity-0 pointer-events-none z-[-1]">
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
                doctorId={printData.doctor_id}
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

      <div className="space-y-6 sm:space-y-8">
        <div className="flex flex-col md:flex-row items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-heading font-bold text-foreground">Prescriptions To Print</h1>
            <p className="text-muted-foreground">{prescriptions.length} items currently waiting</p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={handleManualRefresh}
            className={cn(
              "gap-2 h-9 border transition-all duration-200 active:scale-95 shadow-2xs",
              (isManualRefreshing || isFetching)
                ? "bg-primary/10 text-primary border-primary/40 hover:bg-primary/15 hover:text-primary"
                : "bg-background text-foreground border-border hover:bg-muted/80 hover:text-foreground"
            )}
          >
            <RefreshCw className={cn("w-4 h-4 transition-transform", (isManualRefreshing || isFetching) && "animate-spin")} />
            <span>Manual Refresh</span>
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-3 w-full">
          {prescriptions.map(rx => (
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
                  </div>
                  <p className="text-xs sm:text-sm text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="inline-flex items-center gap-1.5 shrink-0">
                      <Clock className="w-3.5 h-3.5" />
                      {new Date(rx.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    {rx.diagnosis && <span className="text-muted-foreground/70 break-words">· {rx.diagnosis}</span>}
                  </p>
                </div>
                <div className="flex items-center sm:shrink-0 w-full sm:w-auto">
                   <Button onClick={() => printPrescription(rx)} className="w-full sm:w-auto gap-2 px-5 shadow-md hover:shadow-lg transition-all" size="lg">
                    <Printer className="w-4 h-4" />Print Prescription
                  <Button
                    onClick={() => printPrescription(rx)}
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
                        <Printer className="w-4 h-4" />Print Prescription
                      </>
                    )}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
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
      </div>
    </div>
  );
}