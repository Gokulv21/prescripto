import { useEffect, useState } from 'react';
import { FlaskConical, FileText, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import {
  fetchLabOrders,
  getLabResultSignedUrl,
  LAB_STATUS_LABEL,
  LAB_STATUS_STYLE,
  type LabOrder,
} from '@/lib/labService';
import { cn } from '@/lib/utils';

interface PatientLabOrdersProps {
  patientId?: string | null;
  clinicId?: string | null;
}

export default function PatientLabOrders({ patientId, clinicId }: PatientLabOrdersProps) {
  const [orders, setOrders] = useState<LabOrder[]>([]);
  const [loading, setLoading] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);

  useEffect(() => {
    if (!patientId || !clinicId) {
      setOrders([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetchLabOrders(clinicId, { patientId })
      .then((rows) => {
        if (!cancelled) setOrders(rows);
      })
      .catch((err) => {
        console.warn('[PatientLabOrders] Load failed:', err?.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [patientId, clinicId]);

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

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading lab orders...
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="font-heading font-bold text-sm flex items-center gap-1.5">
          <FlaskConical className="w-4 h-4 text-primary" /> Lab Orders ({orders.length})
        </h3>
      </div>
      {orders.length === 0 ? (
        <p className="text-xs text-muted-foreground">No lab orders for this patient.</p>
      ) : (
        <div className="space-y-1.5 max-h-48 overflow-auto">
          {orders.map((o) => (
            <div
              key={o.id}
              className="flex items-center justify-between gap-2 text-xs p-2 rounded-xl border border-slate-900/[0.06] dark:border-white/10 bg-white/80 dark:bg-slate-900/60"
            >
              <div className="min-w-0">
                <div className="font-bold truncate">{o.test_name}</div>
                <div className="text-muted-foreground">
                  {new Date(o.created_at).toLocaleDateString()}
                  {o.test_category ? ` · ${o.test_category}` : ''}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className={cn('text-[10px] font-bold px-1.5 py-0.5 rounded-full border', LAB_STATUS_STYLE[o.status])}>
                  {LAB_STATUS_LABEL[o.status]}
                </span>
                {o.result_file_path && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-primary"
                    onClick={() => void openReport(o)}
                    disabled={openingId === o.id}
                  >
                    {openingId === o.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                    Report
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
