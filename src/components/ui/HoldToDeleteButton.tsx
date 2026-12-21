import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Loader2, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface HoldToDeleteButtonProps {
  onConfirm: () => void;
  disabled?: boolean;
  loading?: boolean;
  durationMs?: number;
  idleLabel?: string;
  holdingLabel?: string;
  className?: string;
}

/**
 * Animated press-and-hold destructive button.
 * Requires holding continuously for `durationMs` (default 2000ms) before firing `onConfirm`.
 */
export function HoldToDeleteButton({
  onConfirm,
  disabled = false,
  loading = false,
  durationMs = 2000,
  idleLabel = 'Hold 2s to Delete',
  holdingLabel = 'Keep holding...',
  className,
}: HoldToDeleteButtonProps) {
  const [holding, setHolding] = useState(false);
  const [progress, setProgress] = useState(0); // 0 to 1
  const rafRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const firedRef = useRef(false);

  const stopHold = (reset = true) => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setHolding(false);
    if (reset) setProgress(0);
  };

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const startHold = () => {
    if (disabled || loading || holding) return;
    firedRef.current = false;
    setHolding(true);
    startTimeRef.current = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTimeRef.current;
      const pct = Math.min(1, elapsed / durationMs);
      setProgress(pct);
      if (pct >= 1) {
        if (!firedRef.current) {
          firedRef.current = true;
          stopHold(false);
          onConfirm();
        }
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  };

  const remainingSec = Math.max(0.1, ((1 - progress) * durationMs) / 1000).toFixed(1);
  const radius = 9;
  const circumference = 2 * Math.PI * radius;
  const strokeOffset = circumference * (1 - progress);

  return (
    <motion.button
      type="button"
      disabled={disabled || loading}
      onPointerDown={startHold}
      onPointerUp={() => stopHold(true)}
      onPointerLeave={() => stopHold(true)}
      onPointerCancel={() => stopHold(true)}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          stopHold(true);
        }
      }}
      whileTap={disabled || loading ? undefined : { scale: 0.97 }}
      className={cn(
        'relative overflow-hidden select-none touch-none w-full h-11 rounded-xl font-black text-xs uppercase tracking-wider border transition-colors flex items-center justify-center gap-2.5',
        disabled || loading
          ? 'bg-slate-100 dark:bg-slate-800/60 text-slate-400 border-slate-200 dark:border-slate-800 cursor-not-allowed'
          : 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30 hover:border-red-500/60 cursor-pointer',
        holding && 'text-white border-red-600 shadow-lg shadow-red-600/25',
        className
      )}
    >
      {/* Sweeping Crimson Fill Progress */}
      <motion.div
        aria-hidden="true"
        className="absolute inset-y-0 left-0 bg-gradient-to-r from-red-600 via-rose-600 to-red-500 pointer-events-none"
        style={{ width: `${progress * 100}%` }}
      />

      {/* Icon + Circular Ring */}
      <span className="relative z-10 flex items-center justify-center w-6 h-6 shrink-0">
        {loading ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <>
            <svg className="absolute inset-0 w-6 h-6 -rotate-90" viewBox="0 0 24 24">
              <circle
                cx="12"
                cy="12"
                r={radius}
                fill="none"
                stroke="currentColor"
                strokeOpacity={0.2}
                strokeWidth="2"
              />
              {progress > 0 && (
                <circle
                  cx="12"
                  cy="12"
                  r={radius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={strokeOffset}
                />
              )}
            </svg>
            <Trash2 className={cn('w-3.5 h-3.5 transition-transform', holding && 'scale-110')} />
          </>
        )}
      </span>

      <span className="relative z-10">
        {loading
          ? 'Processing...'
          : holding
            ? `${holdingLabel} (${remainingSec}s)`
            : idleLabel}
      </span>
    </motion.button>
  );
}
