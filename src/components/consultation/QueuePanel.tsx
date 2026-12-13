import React from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn, formatAge } from '@/lib/utils';
import { Loader2, RefreshCw, Users, Bell, Clock, AlertTriangle } from 'lucide-react';
import { motion } from 'framer-motion';

interface QueuePanelProps {
  queue: any[];
  isLoadingQueue: boolean;
  refetchQueue: () => void;
  selectedVisit: any;
  selectVisit: (visit: any, checkForDrafts?: boolean) => void;
  onCallPatient: (visit: any) => void;
}

export default function QueuePanel({
  queue,
  isLoadingQueue,
  refetchQueue,
  selectedVisit,
  selectVisit,
  onCallPatient,
}: QueuePanelProps) {
  const [now, setNow] = React.useState(Date.now());
  const [statusFilter, setStatusFilter] = React.useState<'all' | 'waiting' | 'in_consultation'>('all');
  const [sortBy, setSortBy] = React.useState<'token' | 'wait' | 'priority'>('token');

  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);

  const getStatusColor = (s: string) => {
    if (s === 'waiting') return 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-amber-200 dark:border-amber-800/50';
    if (s === 'in_consultation') return 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border-blue-200 dark:border-blue-800/50';
    return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/50';
  };

  const getWaitTime = (createdAt: string) => {
    const diff = Math.floor((now - new Date(createdAt).getTime()) / 60000);
    if (diff < 1) return 'just in';
    if (diff < 60) return `${diff}m wait`;
    const hrs = Math.floor(diff / 60);
    const mins = diff % 60;
    return `${hrs}h ${mins}m wait`;
  };

  const checkVitalsAlerts = (visit: any) => {
    const alerts = [];
    if (visit.spo2 !== null && visit.spo2 !== undefined && visit.spo2 < 95 && visit.spo2 > 0) {
      alerts.push({ type: 'spo2', label: `SpO₂: ${visit.spo2}%`, critical: visit.spo2 < 90 });
    }
    if (visit.temperature !== null && visit.temperature !== undefined && visit.temperature > 100.4) {
      alerts.push({ type: 'temp', label: `Temp: ${visit.temperature}°F`, critical: visit.temperature > 102 });
    }
    if (visit.blood_pressure) {
      const parts = visit.blood_pressure.split('/');
      if (parts.length === 2) {
        const sys = parseInt(parts[0]);
        const dia = parseInt(parts[1]);
        if (sys > 140 || dia > 90) {
          alerts.push({ type: 'bp', label: `BP: ${visit.blood_pressure}`, critical: sys > 160 || dia > 100 });
        }
      }
    }
    return alerts;
  };

  return (
    <div className="h-full flex flex-col bg-card">
      <div className="p-4 border-b border-border bg-card sticky top-0 z-10 flex items-center justify-between">
        <div>
          <h2 className="font-heading font-bold text-lg flex items-center gap-2">
            <Users className="w-5 h-5 text-primary" />
            Patient Queue
          </h2>
          {queue.length > 0 ? (
            <p className="text-sm text-muted-foreground">{queue.length} patients today</p>
          ) : (
            <p className="text-xs text-muted-foreground/60 uppercase tracking-widest font-bold">Queue is Empty</p>
          )}
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={(e) => {
            e.currentTarget.blur();
            refetchQueue();
          }}
          className="h-8 w-8 rounded-full overflow-hidden text-foreground hover:bg-muted/80 hover:text-foreground active:bg-primary/10 active:text-primary transition-all duration-200 active:scale-95"
          title="Refresh Queue"
        >
          <motion.div
            animate={isLoadingQueue ? { rotate: 360 } : { rotate: 0 }}
            transition={isLoadingQueue ? { repeat: Infinity, duration: 1, ease: "linear" } : { type: "spring", stiffness: 500, damping: 30 }}
          >
            {isLoadingQueue ? <Loader2 className="w-4 h-4 animate-spin text-primary" /> : <RefreshCw className="w-4 h-4" />}
          </motion.div>
        </Button>
      </div>

      <div className="px-3 py-2 border-b border-border/70 bg-muted/30 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1">
          {(['all', 'waiting', 'in_consultation'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={cn(
                "px-2 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-colors",
                statusFilter === st
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted"
              )}
            >
              {st === 'all' ? 'All' : st === 'waiting' ? 'Wait' : 'Active'}
            </button>
          ))}
        </div>
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as 'token' | 'wait' | 'priority')}
          aria-label="Sort patient queue"
          className="h-7 rounded-lg border border-border bg-background px-2 text-[11px] font-semibold text-foreground"
        >
          <option value="token">Sort: Token #</option>
          <option value="wait">Sort: Longest Wait</option>
          <option value="priority">Sort: Alerts First</option>
        </select>
      </div>

      <div className="flex-1 overflow-auto p-2 space-y-1">
        {(() => {
          const filteredQueue = queue
            .filter((v) => statusFilter === 'all' || v.status === statusFilter)
            .slice()
            .sort((a, b) => {
              if (sortBy === 'priority') {
                const aAlerts = checkVitalsAlerts(a);
                const bAlerts = checkVitalsAlerts(b);
                const aScore = aAlerts.some((x) => x.critical) ? 2 : aAlerts.length > 0 ? 1 : 0;
                const bScore = bAlerts.some((x) => x.critical) ? 2 : bAlerts.length > 0 ? 1 : 0;
                if (bScore !== aScore) return bScore - aScore;
              }
              if (sortBy === 'wait') {
                return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
              }
              return (a.token_number ?? 0) - (b.token_number ?? 0);
            });

          if (filteredQueue.length === 0) {
            return (
              <div className="text-center py-8 text-muted-foreground">
                <p className="text-sm">No patients matching filter.</p>
              </div>
            );
          }

          return filteredQueue.map(visit => {
            const vitalsAlerts = checkVitalsAlerts(visit);
            return (
              <div
                key={visit.id}
                onClick={() => selectVisit(visit, true)}
                className={cn(
                  "w-full p-3 rounded-xl border border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-all cursor-pointer flex flex-col gap-2",
                  selectedVisit?.id === visit.id && "bg-blue-50/50 border-blue-100 dark:bg-blue-950/20 dark:border-blue-900/50 shadow-sm"
                )}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={cn(
                      "w-9 h-9 rounded-xl flex items-center justify-center shrink-0 font-heading font-black text-sm",
                      selectedVisit?.id === visit.id ? "bg-blue-600 text-white shadow-md shadow-blue-500/10" : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                    )}>
                      #{visit.token_number}
                    </div>
                    <div className="min-w-0">
                      <p className="font-bold text-sm text-foreground truncate md:whitespace-normal md:break-words lg:truncate">
                        {(visit.patients?.title ? visit.patients.title + ' ' : '') + visit.patients?.name}
                      </p>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[11px] font-bold text-muted-foreground">
                          {formatAge(visit.patients)} · {visit.patients?.sex}
                        </span>
                        {visit.status === 'waiting' && (
                          <>
                            <span className="text-slate-300 dark:text-slate-700 text-xs">•</span>
                            <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400 flex items-center gap-1">
                              <Clock className="w-3 h-3 shrink-0" />
                              {getWaitTime(visit.created_at)}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  
                  <div className="flex items-center gap-1.5 shrink-0 ml-2">
                    <Badge variant="outline" className={cn("text-[9px] px-1.5 py-0 h-5 font-black uppercase tracking-wider", getStatusColor(visit.status))}>
                      {visit.status === 'waiting' ? 'Wait' : visit.status === 'in_consultation' ? 'Active' : 'Done'}
                    </Badge>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCallPatient(visit);
                      }}
                      className="h-8 w-8 hover:bg-emerald-50 text-emerald-600 dark:hover:bg-emerald-950/30 rounded-xl"
                      title="Call Patient"
                    >
                      <Bell className="w-4 h-4 animate-pulse" />
                    </Button>
                  </div>
                </div>

                {/* Vitals Warnings Banner */}
                {vitalsAlerts.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap pl-12">
                    {vitalsAlerts.map((alert, idx) => (
                      <span
                        key={idx}
                        className={cn(
                          "text-[10px] font-extrabold px-2 py-0.5 rounded-full flex items-center gap-1 border",
                          alert.critical 
                            ? "bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-400 border-red-200 dark:border-red-900/50"
                            : "bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-400 border-amber-200 dark:border-amber-900/50"
                        )}
                      >
                        <AlertTriangle className={cn("w-3 h-3", alert.critical ? "text-red-500 animate-bounce" : "text-amber-500")} />
                        {alert.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          });
        })()}
      </div>
    </div>
  );
}

