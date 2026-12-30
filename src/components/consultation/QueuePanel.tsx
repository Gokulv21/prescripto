import React from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn, formatAge } from '@/lib/utils';
import { Loader2, RefreshCw, Users, Bell, Clock, AlertTriangle } from 'lucide-react';
import { motion } from 'framer-motion';
import { SwipeableTabContent } from '@/components/ui/swipeable-tabs';

const QUEUE_TABS = ['all', 'waiting', 'in_consultation'] as const;
type QueueTab = typeof QUEUE_TABS[number];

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
  const [statusFilter, setStatusFilter] = React.useState<QueueTab>('all');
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
    <div className="h-full p-2.5 sm:p-3 pb-24 md:pb-3 flex flex-col min-h-0">
      <div className="h-full max-h-full flex flex-col rounded-[26px] overflow-hidden bg-white/65 dark:bg-slate-900/60 backdrop-blur-2xl backdrop-saturate-150 border border-slate-900/[0.06] dark:border-white/[0.04] shadow-[0_14px_40px_-12px_rgba(15,23,42,0.16)] dark:shadow-[0_16px_44px_-12px_rgba(0,0,0,0.65)]">
        {/* Header */}
        <div className="px-4 pt-4 pb-3 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-primary/12 dark:bg-primary/20 text-primary flex items-center justify-center shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.6)]">
              <Users className="w-[18px] h-[18px]" />
            </div>
            <div className="min-w-0">
              <h2 className="font-heading font-extrabold text-[17px] leading-tight tracking-tight text-slate-900 dark:text-white truncate">
                Patient Queue
              </h2>
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                {queue.length === 0
                  ? 'No patients waiting'
                  : `${queue.length} ${queue.length === 1 ? 'patient' : 'patients'} today`}
              </p>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={(e) => {
              e.currentTarget.blur();
              refetchQueue();
            }}
            className="h-9 w-9 rounded-full bg-slate-900/[0.045] dark:bg-white/[0.08] border border-slate-200/70 dark:border-white/[0.04] text-slate-700 dark:text-slate-200 hover:bg-slate-900/[0.08] dark:hover:bg-white/[0.14] transition-all duration-200 active:scale-90 shrink-0"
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

        {/* Apple-style Segmented Control & Sort Pill */}
        <div className="px-4 pb-3 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2 flex-wrap shrink-0">
          <div className="flex items-center p-1 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.04] dark:border-white/[0.06]">
            {QUEUE_TABS.map((st) => {
              const isActive = statusFilter === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={cn(
                    "relative px-3 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wider transition-colors z-10",
                    isActive
                      ? "text-slate-900 dark:text-white"
                      : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                  )}
                >
                  {isActive && (
                    <motion.span
                      layoutId="queue-filter-pill"
                      transition={{ type: "spring", stiffness: 460, damping: 34 }}
                      className="absolute inset-0 rounded-full bg-white dark:bg-slate-800 shadow-[0_2px_8px_rgba(15,23,42,0.12)] -z-10"
                    />
                  )}
                  {st === 'all' ? 'All' : st === 'waiting' ? 'Wait' : 'Active'}
                </button>
              );
            })}
          </div>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'token' | 'wait' | 'priority')}
            aria-label="Sort patient queue"
            className="h-8 rounded-full border border-slate-200/80 dark:border-white/[0.04] bg-white/90 dark:bg-slate-800/80 px-3 text-[11px] font-bold text-slate-700 dark:text-slate-200 shadow-[0_2px_6px_rgba(15,23,42,0.06)] focus:outline-none focus:ring-2 focus:ring-primary/30"
          >
            <option value="token">Token #</option>
            <option value="wait">Longest Wait</option>
            <option value="priority">Alerts First</option>
          </select>
        </div>

        {/* Patient Cards List (Supports Instagram-like horizontal swipe between All / Wait / Active) */}
        <SwipeableTabContent
          tabs={QUEUE_TABS}
          value={statusFilter}
          onChange={setStatusFilter}
          className="flex-1 overflow-y-auto overscroll-y-contain p-2.5 bg-slate-900/[0.025] dark:bg-black/10 select-none sm:select-auto"
          innerClassName="space-y-2"
        >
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
              <div className="text-center py-12 px-4 text-slate-400 dark:text-slate-500">
                <p className="text-xs font-bold uppercase tracking-wider">No patients matching filter</p>
              </div>
            );
          }

          return filteredQueue.map(visit => {
            const vitalsAlerts = checkVitalsAlerts(visit);
            const isSelected = selectedVisit?.id === visit.id;
            const isWaiting = visit.status === 'waiting';
            const isActive = visit.status === 'in_consultation';
            const fullName = [visit.patients?.title, visit.patients?.name].filter(Boolean).join(' ') || 'Unnamed Patient';
            return (
              <div
                key={visit.id}
                onClick={() => selectVisit(visit, true)}
                className={cn(
                  "w-full p-3 rounded-[20px] border transition-all duration-200 cursor-pointer flex flex-col gap-2 active:scale-[0.985]",
                  isSelected
                    ? "bg-blue-50/95 dark:bg-blue-950/50 border-blue-400/70 dark:border-blue-500/50 shadow-[0_8px_24px_-6px_rgba(37,99,235,0.22)]"
                    : "bg-white/90 dark:bg-slate-800/80 border-slate-900/[0.06] dark:border-white/[0.04] shadow-[0_4px_14px_-4px_rgba(15,23,42,0.09)] dark:shadow-[0_6px_16px_-4px_rgba(0,0,0,0.5)] hover:bg-white dark:hover:bg-slate-800 hover:shadow-[0_8px_20px_-6px_rgba(15,23,42,0.14)]"
                )}
              >
                {/* Row 1: Token + Status + Call Button */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div
                      className={cn(
                        "h-7 min-w-[2.25rem] px-2 rounded-[10px] flex items-center justify-center shrink-0 font-heading font-black text-[12px] tracking-tight tabular-nums border",
                        isSelected
                          ? "bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-600/25"
                          : isActive
                          ? "bg-blue-500/12 text-blue-700 dark:text-blue-300 border-blue-200/80 dark:border-blue-700/50"
                          : isWaiting
                          ? "bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-700/50"
                          : "bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-600"
                      )}
                    >
                      #{visit.token_number}
                    </div>
                    <Badge variant="outline" className={cn("text-[9px] px-2 py-0 h-5 rounded-full font-black uppercase tracking-wider shrink-0", getStatusColor(visit.status))}>
                      {isWaiting ? 'Wait' : isActive ? 'Active' : 'Done'}
                    </Badge>
                  </div>

                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCallPatient(visit);
                    }}
                    className="h-8 w-8 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 active:scale-90 transition-all shrink-0"
                    title="Call Patient"
                  >
                    <Bell className="w-3.5 h-3.5" />
                  </Button>
                </div>

                {/* Row 2: Full Patient Name + Metadata */}
                <div className="w-full min-w-0">
                  <p className="font-extrabold text-[14px] leading-snug text-slate-900 dark:text-white whitespace-normal break-words [overflow-wrap:anywhere]">
                    {fullName}
                  </p>
                  <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap mt-1">
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      {formatAge(visit.patients)} · {visit.patients?.sex}
                    </span>
                    {isWaiting && (
                      <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400 inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 shrink-0" />
                        {getWaitTime(visit.created_at)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Vitals Warnings Banner */}
                {vitalsAlerts.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                    {vitalsAlerts.map((alert, idx) => (
                      <span
                        key={idx}
                        className={cn(
                          "text-[10px] font-extrabold px-2.5 py-0.5 rounded-full flex items-center gap-1 border",
                          alert.critical 
                            ? "bg-red-500/12 text-red-700 dark:text-red-300 border-red-300/60 dark:border-red-800/60"
                            : "bg-amber-500/14 text-amber-800 dark:text-amber-300 border-amber-300/70 dark:border-amber-700/60"
                        )}
                      >
                        <AlertTriangle className={cn("w-3 h-3", alert.critical ? "text-red-500" : "text-amber-600 dark:text-amber-400")} />
                        {alert.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          });
        })()}
        </SwipeableTabContent>
      </div>
    </div>
  );
}

