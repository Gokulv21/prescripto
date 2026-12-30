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
  const [actorNames, setActorNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  const loadLogs = async () => {
    if (!clinicId) return;
    setLoading(true);
    try {
      const [{ data, error }, { data: profilesData }] = await Promise.all([
        (supabase as any)
          .from('clinic_audit_logs')
          .select('id, actor_id, action, entity_type, entity_id, metadata, created_at')
          .eq('clinic_id', clinicId)
          .not('action', 'ilike', 'prescription_%')
          .order('created_at', { ascending: false })
          .limit(30),
        supabase
          .from('profiles')
          .select('user_id, full_name, role')
          .eq('clinic_id', clinicId),
      ]);

      if (Array.isArray(profilesData)) {
        const map: Record<string, string> = {};
        profilesData.forEach((p: any) => {
          if (p.user_id) {
            const roleLabel = p.role ? ` (${String(p.role).toUpperCase()})` : '';
            map[p.user_id] = `${p.full_name || 'User'}${roleLabel}`;
          }
        });
        setActorNames(map);
      }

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
    <Card className="mt-8 w-full rounded-[26px] border border-slate-900/[0.06] dark:border-white/12 bg-white/80 dark:bg-slate-900/75 backdrop-blur-2xl saturate-150 shadow-[0_10px_32px_-10px_rgba(15,23,42,0.13)] dark:shadow-[0_12px_38px_-10px_rgba(0,0,0,0.62),inset_0_1px_0_0_rgba(255,255,255,0.12)] overflow-hidden">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <div className="p-2 rounded-xl bg-primary/10 text-primary shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <CardTitle className="text-base font-bold">Hospital Audit Trail</CardTitle>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Tracks sensitive clinic events: bill revisions, owner approvals, and password resets
            </p>
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={loadLogs} disabled={loading} className="gap-1.5 self-start sm:self-auto shrink-0">
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          Refresh
        </Button>
      </CardHeader>
      <CardContent>
        {logs.length === 0 ? (
          <p className="text-xs text-muted-foreground py-4 text-center">
            No bill revision or password reset audit events recorded yet.
          </p>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {logs.map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/60 dark:border-white/10 bg-white/40 dark:bg-slate-800/40 px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <Badge variant="secondary" className={cn("text-[10px] font-bold uppercase")}>
                    {formatAction(log.action || 'event')}
                  </Badge>
                  <span className="font-bold text-foreground">
                    {log.actor_id ? (actorNames[log.actor_id] || 'Staff/Owner') : 'System'}
                  </span>
                  <span className="text-muted-foreground truncate">
                    · {log.entity_type} {log.entity_id ? `(${String(log.entity_id).slice(0, 8)}…)` : ''}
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
