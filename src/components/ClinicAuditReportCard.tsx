import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ShieldCheck, RefreshCw, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ClinicAuditReportCardProps {
  clinicId?: string;
}

export default function ClinicAuditReportCard({ clinicId }: ClinicAuditReportCardProps) {
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  const loadLogs = async () => {
    if (!clinicId) return;
    setLoading(true);
    try {
      const { data, error } = await (supabase as any)
        .from('clinic_audit_logs')
        .select('id, actor_id, action, entity_type, entity_id, created_at')
        .eq('clinic_id', clinicId)
        .order('created_at', { ascending: false })
        .limit(30);

      if (!error && Array.isArray(data)) {
        setLogs(data);
      }
    } catch {
      // Non-fatal if audit migration has not been run yet
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLogs();
  }, [clinicId]);

  const formatAction = (action: string) =>
    action.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
        <div className="flex items-center gap-2">
          <div className="p-2 rounded-xl bg-primary/10 text-primary">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div>
            <CardTitle className="text-base font-bold">Hospital Audit Trail</CardTitle>
            <p className="text-xs text-muted-foreground">
              Recent prescription prints, reprints, password resets, and sensitive actions
            </p>
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={loadLogs} disabled={loading} className="gap-1.5">
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          Refresh
        </Button>
      </CardHeader>
      <CardContent>
        {logs.length === 0 ? (
          <p className="text-xs text-muted-foreground py-4 text-center">
            No audit events recorded yet. Actions will appear here once the audit migration is active.
          </p>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {logs.map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/30 px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Badge variant="secondary" className={cn("text-[10px] font-bold uppercase")}>
                    {formatAction(log.action || 'event')}
                  </Badge>
                  <span className="font-semibold text-foreground truncate">
                    {log.entity_type} {log.entity_id ? `(${String(log.entity_id).slice(0, 8)}…)` : ''}
                  </span>
                </div>
                <span className="text-muted-foreground shrink-0">
                  {new Date(log.created_at).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
