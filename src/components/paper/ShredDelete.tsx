import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Loader2, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ShredDeleteProps {
  onConfirm: () => void;
  disabled?: boolean;
  loading?: boolean;
  durationMs?: number;
  idleLabel?: string;
  holdingLabel?: string;
  className?: string;
}

/**
 * Hold-to-confirm destructive button with a paper shredder animation.
 * The destructive action fires the moment the hold completes (no waiting on
 * the shred strips), and the strips play as visual feedback.
 */
export function ShredDelete({
  onConfirm,
  disabled = false,
  loading = false,
  durationMs = 2000,
  idleLabel = 'Hold 2s to Delete',
  holdingLabel = 'Keep holding...',
  className,
}: ShredDeleteProps) {
  const reduceMotion = useReducedMotion();
  const [holding, setHolding] = useState(false);
  const [shredding, setShredding] = useState(false);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const ringRef = useRef<SVGCircleElement | null>(null);
  const labelRef = useRef<HTMLSpanElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const firedRef = useRef(false);
  const shredTimerRef = useRef<number | null>(null);

  const radius = 9;
  const circumference = 2 * Math.PI * radius;

  const paintProgress = (pct: number) => {
    if (fillRef.current) fillRef.current.style.transform = `scaleX(${pct})`;
    if (ringRef.current) {
      ringRef.current.style.strokeDashoffset = String(circumference * (1 - pct));
      ringRef.current.style.opacity = pct > 0 ? '1' : '0';
    }
    if (labelRef.current) {
      const remainingSec = Math.max(0.1, ((1 - pct) * durationMs) / 1000).toFixed(1);
      labelRef.current.textContent = pct > 0 ? `${holdingLabel} (${remainingSec}s)` : idleLabel;
    }
  };

  const stopHold = (reset = true) => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setHolding(false);
    if (reset) paintProgress(0);
  };

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (shredTimerRef.current !== null) window.clearTimeout(shredTimerRef.current);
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
      paintProgress(pct);
      if (pct >= 1) {
        if (!firedRef.current) {
          firedRef.current = true;
          stopHold(false);
          if (!reduceMotion) {
            setShredding(true);
            shredTimerRef.current = window.setTimeout(() => setShredding(false), 420);
          }
          onConfirm();
        }
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  };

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
        'paper-shred relative overflow-hidden select-none touch-none w-full h-11 rounded-xl font-black text-xs uppercase tracking-wider border transition-colors flex items-center justify-center gap-2.5',
        disabled || loading
          ? 'bg-slate-100 dark:bg-slate-800/60 text-slate-400 border-slate-200 dark:border-slate-800 cursor-not-allowed'
          : 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30 hover:border-red-500/60 cursor-pointer',
        holding && 'text-white border-red-600 shadow-lg shadow-red-600/25',
        className
      )}
    >
      <div
        ref={fillRef}
        aria-hidden="true"
        className="absolute inset-0 origin-left bg-gradient-to-r from-red-600 via-rose-600 to-red-500 pointer-events-none"
        style={{ transform: 'scaleX(0)' }}
      />

      {shredding && !reduceMotion && (
        <span aria-hidden="true" className="pointer-events-none absolute inset-0 z-30 flex overflow-hidden">
          {Array.from({ length: 9 }).map((_, i) => (
            <span
              key={i}
              className="paper-shred-strip flex-1 bg-white/85 dark:bg-slate-200/80"
              style={{ animationDelay: `${i * 18}ms` }}
            />
          ))}
        </span>
      )}

      <span className="relative z-10 flex items-center justify-center w-6 h-6 shrink-0">
        {loading ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <>
            <svg className="absolute inset-0 w-6 h-6 -rotate-90" viewBox="0 0 24 24">
              <circle cx="12" cy="12" r={radius} fill="none" stroke="currentColor" strokeOpacity={0.2} strokeWidth="2" />
              <circle
                ref={ringRef}
                cx="12"
                cy="12"
                r={radius}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={circumference}
                style={{ opacity: 0 }}
              />
            </svg>
            <Trash2 className={cn('w-3.5 h-3.5 transition-transform', holding && 'scale-110')} />
          </>
        )}
      </span>

      <span ref={labelRef} className="relative z-10">
        {loading ? 'Processing...' : idleLabel}
      </span>
    </motion.button>
  );
}

export default ShredDelete;
