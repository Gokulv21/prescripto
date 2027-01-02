import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useAuth } from '@/lib/auth';
import type { Clinic } from '@/types/clinic';
import PageBanner from '@/components/PageBanner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import LabOrderDialog from '@/components/lab/LabOrderDialog';
import {
  FlaskConical, Plus, Search, RefreshCw, Loader2, FileText, X, CheckCircle2,
  AlertTriangle, Clock, ClipboardCheck, Activity, Upload, Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  fetchLabOrders,
  updateLabOrder,
  uploadLabResultFile,
  getLabResultSignedUrl,
  LAB_STATUS_LABEL,
  LAB_STATUS_STYLE,
  type LabOrder,
  type LabOrderStatus,
} from '@/lib/labService';

const FILTERS: { value: LabOrderStatus | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'ordered', label: 'Ordered' },
  { value: 'sample_collected', label: 'Sample Collected' },
  { value: 'processing', label: 'Processing' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
];

export default function LabOrders() {
  const { clinic } = useOutletContext<{ clinic: Clinic }>();
  const { user, profile } = useAuth();
  const [orders, setOrders] = useState<LabOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [statusFilter, setStatusFilter] = useState<LabOrderStatus | 'all'>('all');
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  // Result entry modal state
  const [resultOrder, setResultOrder] = useState<LabOrder | null>(null);
  const [resultSummary, setResultSummary] = useState('');
  const [resultFile, setResultFile] = useState<File | null>(null);
  const [savingResult, setSavingResult] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadOrders = useCallback(async (showSpinner = false) => {
    if (!clinic?.id) {
      setOrders([]);
      setLoading(false);
      return;
    }
    if (showSpinner) setRefreshing(true);
    try {
      const rows = await fetchLabOrders(clinic.id);
      setOrders(rows);
    } catch (err: any) {
      toast.error(err?.message || 'Could not load lab orders.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [clinic?.id]);

  useEffect(() => {
    setLoading(true);
    void loadOrders();
  }, [loadOrders]);

  useEffect(() => {
    document.title = `Lab Orders${clinic?.name ? ` — ${clinic.name}` : ''} | Prescripto`;
    return () => { document.title = 'Prescripto'; };
  }, [clinic?.name]);

  const counts = useMemo(() => {
    const base: Record<LabOrderStatus, number> = {
      ordered: 0, sample_collected: 0, processing: 0, completed: 0, cancelled: 0,
    };
    for (const o of orders) base[o.status]++;
    return base;
  }, [orders]);

  const visibleOrders = useMemo(() => {
    const term = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (!term) return true;
      return (
        o.patient_name.toLowerCase().includes(term) ||
        o.test_name.toLowerCase().includes(term) ||
        (o.patient_phone || '').toLowerCase().includes(term)
      );
    });
  }, [orders, statusFilter, search]);

  const changeStatus = async (order: LabOrder, next: LabOrderStatus) => {
    setUpdatingId(order.id);
    try {
      const updated = await updateLabOrder(order.id, { status: next });
      setOrders((prev) => prev.map((o) => (o.id === order.id ? updated : o)));
      toast.success(`${order.test_name}: ${LAB_STATUS_LABEL[next]}`);
    } catch (err: any) {
      toast.error(err?.message || 'Could not update the order.');
    } finally {
      setUpdatingId(null);
    }
  };

  const cancelOrder = async (order: LabOrder) => {
    if (!window.confirm(`Cancel lab order for ${order.patient_name} (${order.test_name})?`)) return;
    await changeStatus(order, 'cancelled');
  };

  const openResultDialog = (order: LabOrder) => {
    setResultOrder(order);
    setResultSummary(order.result_summary || '');
    setResultFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSaveResult = async () => {
    if (!resultOrder || !clinic?.id) return;
    if (!resultSummary.trim() && !resultFile) {
      toast.error('Enter a result summary or upload a report file.');
      return;
    }
    setSavingResult(true);
    try {
      let filePath = resultOrder.result_file_path;
      if (resultFile) {
        filePath = await uploadLabResultFile(clinic.id, resultOrder.id, resultFile);
      }
      const updated = await updateLabOrder(resultOrder.id, {
        status: 'completed',
        result_summary: resultSummary.trim() || null,
        result_file_path: filePath || null,
        completed_at: new Date().toISOString(),
      });
      setOrders((prev) => prev.map((o) => (o.id === resultOrder.id ? updated : o)));
      toast.success('Lab result saved.');
      setResultOrder(null);
    } catch (err: any) {
      toast.error(err?.message || 'Could not save the result.');
    } finally {
      setSavingResult(false);
    }
  };

  const openPikoAnalysis = (order: LabOrder) => {
    const lines = [
      `Analyze this lab result for ${order.patient_name}:`,
      `Test: ${order.test_name}${order.test_category ? ` (${order.test_category})` : ''}`,
      `Priority: ${order.priority}`,
      order.clinical_notes ? `Clinical notes: ${order.clinical_notes}` : '',
      `Result: ${order.result_summary || 'No text summary entered (report file attached)'}`,
      'Give a short clinical interpretation, likely causes, and suggested next steps.',
    ].filter(Boolean);
    window.dispatchEvent(
      new CustomEvent('prescripto-open-piko', {
        detail: { prompt: lines.join('\n'), patientId: order.patient_id || undefined },
      })
    );
  };

  const openReport = async (order: LabOrder) => {
    if (!order.result_file_path) return;
    setOpeningId(order.id);
    try {
      const url = await getLabResultSignedUrl(order.result_file_path);
      if (!url) {
        toast.error('Could not open the report file.');
        return;
      }
      window.open(url, '_blank', 'noopener,noreferrer');
    } finally {
      setOpeningId(null);
    }
  };

  return (
    <div className="space-y-5">
      <PageBanner
        title="Lab & Diagnostics"
        description="Order tests, collect samples, track processing, and upload reports. Results link to patient history."
      >
        <Button onClick={() => setCreateOpen(true)} className="rounded-2xl font-bold gap-2 shadow-md">
          <Plus className="w-4 h-4" /> New Lab Order
        </Button>
      </PageBanner>

      {/* Quick stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {[
          { label: 'Ordered', value: counts.ordered, icon: Clock, color: 'text-blue-600 bg-blue-500/10' },
          { label: 'Sample Collected', value: counts.sample_collected, icon: ClipboardCheck, color: 'text-amber-600 bg-amber-500/10' },
          { label: 'Processing', value: counts.processing, icon: Activity, color: 'text-violet-600 bg-violet-500/10' },
          { label: 'Completed', value: counts.completed, icon: CheckCircle2, color: 'text-emerald-600 bg-emerald-500/10' },
        ].map((s) => (
          <div
            key={s.label}
            className="rounded-2xl border border-slate-900/[0.06] dark:border-white/10 bg-white/80 dark:bg-slate-900/75 p-3 flex items-center gap-3 shadow-sm"
          >
            <div className={cn('w-9 h-9 rounded-xl flex items-center justify-center shrink-0', s.color)}>
              <s.icon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-muted-foreground truncate">{s.label}</p>
              <p className="text-lg font-black leading-tight">{s.value}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by patient name, phone, or test..."
            className="pl-9 h-10 rounded-xl"
          />
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setStatusFilter(f.value)}
              className={cn(
                'px-3 py-1.5 rounded-full text-[11px] font-bold border transition-colors',
                statusFilter === f.value
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-white/70 dark:bg-slate-900/60 border-slate-900/[0.08] dark:border-white/10 text-muted-foreground hover:border-primary/40'
              )}
            >
              {f.label}
              {f.value !== 'all' && <span className="ml-1 opacity-70">{counts[f.value as LabOrderStatus]}</span>}
            </button>
          ))}
          <Button
            variant="outline"
            size="sm"
            className="h-9 rounded-xl gap-1.5"
            onClick={() => void loadOrders(true)}
            disabled={refreshing}
          >
            <RefreshCw className={cn('w-3.5 h-3.5', refreshing && 'animate-spin')} /> Refresh
          </Button>
        </div>
      </div>

      {/* Orders list */}
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading lab orders...
        </div>
      ) : visibleOrders.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-slate-900/10 dark:border-white/10 bg-white/60 dark:bg-slate-900/50 py-16 px-6 text-center">
          <FlaskConical className="w-10 h-10 mx-auto text-primary/50 mb-3" />
          <h3 className="font-extrabold text-base">No lab orders</h3>
          <p className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">
            {orders.length === 0
              ? 'Create a new lab order or order a test from Consultation.'
              : 'No orders match this filter or search.'}
          </p>
          {orders.length === 0 && (
            <Button onClick={() => setCreateOpen(true)} className="mt-4 rounded-xl font-bold gap-1.5">
              <Plus className="w-4 h-4" /> New Lab Order
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleOrders.map((o) => {
            const busy = updatingId === o.id;
            return (
              <div
                key={o.id}
                className={cn(
                  'rounded-2xl border bg-white/85 dark:bg-slate-900/80 p-3.5 sm:p-4 shadow-sm border-slate-900/[0.06] dark:border-white/10',
                  o.priority === 'urgent' && o.status !== 'completed' && o.status !== 'cancelled' && 'border-red-400/60 dark:border-red-500/50'
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-extrabold text-sm truncate">{o.patient_name}</span>
                      {o.patient_phone && (
                        <span className="text-[11px] text-muted-foreground">{o.patient_phone}</span>
                      )}
                      {o.priority === 'urgent' && (
                        <Badge variant="outline" className="text-[10px] font-black uppercase border-red-400 text-red-600 gap-1">
                          <AlertTriangle className="w-3 h-3" /> Urgent
                        </Badge>
                      )}
                      <span className={cn('text-[10px] font-bold px-2 py-0.5 rounded-full border', LAB_STATUS_STYLE[o.status])}>
                        {LAB_STATUS_LABEL[o.status]}
                      </span>
                    </div>
                    <p className="text-sm font-bold mt-1.5 text-primary">{o.test_name}</p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {o.test_category || 'General'} · Ordered {new Date(o.created_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      {o.ordered_by_name ? ` · by ${o.ordered_by_name}` : ''}
                    </p>
                    {o.clinical_notes && (
                      <p className="text-xs mt-1.5 text-muted-foreground whitespace-pre-wrap">
                        <span className="font-bold text-foreground">Note:</span> {o.clinical_notes}
                      </p>
                    )}
                    {o.result_summary && (
                      <p className="text-xs mt-1.5 p-2 rounded-xl bg-emerald-500/5 border border-emerald-500/20 whitespace-pre-wrap">
                        <span className="font-bold text-emerald-700 dark:text-emerald-300">Result:</span> {o.result_summary}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {o.status === 'ordered' && (
                      <>
                        <Button size="sm" variant="outline" className="h-8 rounded-lg text-xs font-bold" disabled={busy} onClick={() => void changeStatus(o, 'sample_collected')}>
                          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ClipboardCheck className="w-3.5 h-3.5" />} Collect Sample
                        </Button>
                        <Button size="sm" variant="ghost" className="h-8 rounded-lg text-xs text-red-600" disabled={busy} onClick={() => void cancelOrder(o)}>
                          Cancel
                        </Button>
                      </>
                    )}
                    {o.status === 'sample_collected' && (
                      <>
                        <Button size="sm" variant="outline" className="h-8 rounded-lg text-xs font-bold" disabled={busy} onClick={() => void changeStatus(o, 'processing')}>
                          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />} Start Processing
                        </Button>
                        <Button size="sm" variant="ghost" className="h-8 rounded-lg text-xs text-red-600" disabled={busy} onClick={() => void cancelOrder(o)}>
                          Cancel
                        </Button>
                      </>
                    )}
                    {o.status === 'processing' && (
                      <>
                        <Button size="sm" className="h-8 rounded-lg text-xs font-bold" onClick={() => openResultDialog(o)}>
                          <Upload className="w-3.5 h-3.5" /> Enter Results
                        </Button>
                        <Button size="sm" variant="ghost" className="h-8 rounded-lg text-xs text-red-600" disabled={busy} onClick={() => void cancelOrder(o)}>
                          Cancel
                        </Button>
                      </>
                    )}
                    {o.status === 'completed' && (
                      <>
                        <Button size="sm" variant="outline" className="h-8 rounded-lg text-xs font-bold" onClick={() => openResultDialog(o)}>
                          <FileText className="w-3.5 h-3.5" /> Edit Result
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 rounded-lg text-xs font-bold text-violet-700 dark:text-violet-300 border-violet-400/40"
                          onClick={() => openPikoAnalysis(o)}
                        >
                          <Sparkles className="w-3.5 h-3.5" /> ぴこ Analysis
                        </Button>
                      </>
                    )}
                    {o.result_file_path && (
                      <Button size="sm" variant="ghost" className="h-8 rounded-lg text-xs font-bold text-primary" disabled={openingId === o.id} onClick={() => void openReport(o)}>
                        {openingId === o.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />} View Report
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create order */}
      <LabOrderDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        clinicId={clinic?.id}
        userId={user?.id}
        userName={profile?.full_name || undefined}
        onCreated={(order) => setOrders((prev) => [order, ...prev])}
      />

      {/* Enter / edit result */}
      <Dialog open={!!resultOrder} onOpenChange={(open) => { if (!open && !savingResult) setResultOrder(null); }}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FlaskConical className="w-5 h-5 text-primary" /> Lab Result
            </DialogTitle>
            <DialogDescription>
              {resultOrder ? `${resultOrder.test_name} · ${resultOrder.patient_name}` : ''}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label>Result Summary</Label>
              <Textarea
                value={resultSummary}
                onChange={(e) => setResultSummary(e.target.value)}
                placeholder="Enter key findings and values, e.g. Hb 13.2 g/dL, WBC 7200..."
                rows={4}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Report File (PDF or image, max 5 MB)</Label>
              <Input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,image/*"
                onChange={(e) => setResultFile(e.target.files?.[0] || null)}
              />
              {resultFile && (
                <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                  <FileText className="w-3 h-3" /> {resultFile.name} ({Math.round(resultFile.size / 1024)} KB)
                  <button type="button" className="text-red-500 ml-1" onClick={() => { setResultFile(null); if (fileInputRef.current) fileInputRef.current.value = ''; }}>
                    <X className="w-3 h-3" />
                  </button>
                </p>
              )}
              {resultOrder?.result_file_path && !resultFile && (
                <p className="text-[11px] text-emerald-600">A report file is already attached. Upload a new file to replace it.</p>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setResultOrder(null)} disabled={savingResult}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void handleSaveResult()} disabled={savingResult}>
              {savingResult ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              {savingResult ? 'Saving...' : 'Save & Complete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
