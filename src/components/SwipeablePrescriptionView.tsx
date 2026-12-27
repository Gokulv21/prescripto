import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface SwipeablePrescriptionViewProps {
  itemKey: string;
  currentIndex: number;
  total: number;
  /** Swipe RIGHT -> previous (older) prescription */
  onPrev: () => void;
  /** Swipe LEFT -> next (newer) prescription */
  onNext: () => void;
  canPrev: boolean;
  canNext: boolean;
  dateLabel?: string;
  children: React.ReactNode;
}

export function SwipeablePrescriptionView({
  itemKey,
  currentIndex,
  total,
  onPrev,
  onNext,
  canPrev,
  canNext,
  dateLabel,
  children,
}: SwipeablePrescriptionViewProps) {
  const startRef = useRef<{ x: number; y: number; locked: 'h' | 'v' | null } | null>(null);
  const [dragX, setDragX] = useState(0);
  const [enterDir, setEnterDir] = useState(0);

  const triggerPrev = () => {
    if (!canPrev) return;
    setEnterDir(-1);
    onPrev();
  };

  const triggerNext = () => {
    if (!canNext) return;
    setEnterDir(1);
    onNext();
  };

  // Keyboard navigation (ArrowRight = previous/older, ArrowLeft = next/newer)
  useEffect(() => {
    if (total <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowRight' && canPrev) {
        triggerPrev();
      } else if (e.key === 'ArrowLeft' && canNext) {
        triggerNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [total, canPrev, canNext, onPrev, onNext]);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (total <= 1 || e.touches.length !== 1) return;
    startRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, locked: null };
    setDragX(0);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const start = startRef.current;
    if (!start || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - start.x;
    const dy = e.touches[0].clientY - start.y;

    if (!start.locked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      start.locked = Math.abs(dx) > Math.abs(dy) * 1.25 ? 'h' : 'v';
    }

    if (start.locked === 'h') {
      // Gentle elastic resistance at boundaries
      const atEdge = (dx > 0 && !canPrev) || (dx < 0 && !canNext);
      setDragX(atEdge ? dx * 0.16 : dx * 0.45);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = startRef.current;
    startRef.current = null;
    setDragX(0);
    if (!start || start.locked !== 'h') return;

    const endX = e.changedTouches[0]?.clientX ?? start.x;
    const dx = endX - start.x;
    const THRESHOLD = 55;

    if (dx > THRESHOLD && canPrev) {
      // Swipe RIGHT -> previous prescription
      triggerPrev();
    } else if (dx < -THRESHOLD && canNext) {
      // Swipe LEFT -> next prescription
      triggerNext();
    }
  };

  return (
    <div
      className="w-full flex flex-col items-center gap-3 touch-pan-y select-none"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => {
        startRef.current = null;
        setDragX(0);
      }}
    >
      {total > 1 && (
        <div className="flex items-center justify-between gap-2 w-full max-w-[850px] bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-slate-200/80 dark:border-slate-700/80 rounded-full px-2 py-1 shadow-sm">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!canNext}
            onClick={triggerNext}
            className="h-7 px-2.5 rounded-full text-[11px] font-bold gap-1"
            title="Newer prescription (Swipe left)"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Next</span>
          </Button>

          <div className="flex items-center gap-2 text-[11px] font-bold text-slate-700 dark:text-slate-200 min-w-0">
            <span className="px-2 py-0.5 rounded-full bg-blue-500/12 text-blue-600 dark:text-blue-400 font-black tabular-nums">
              {currentIndex + 1} / {total}
            </span>
            {dateLabel && <span className="truncate">{dateLabel}</span>}
            <span className="hidden md:inline text-[10px] font-semibold text-slate-400">
              · Swipe right for previous
            </span>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!canPrev}
            onClick={triggerPrev}
            className="h-7 px-2.5 rounded-full text-[11px] font-bold gap-1"
            title="Previous prescription (Swipe right)"
          >
            <span className="hidden sm:inline">Previous</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </Button>
        </div>
      )}

      <div
        className="w-full max-w-[850px]"
        style={{
          transform: dragX !== 0 ? `translate3d(${dragX}px, 0, 0)` : undefined,
          transition: dragX !== 0 ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          willChange: 'transform',
        }}
      >
        <motion.div
          key={itemKey}
          initial={enterDir === 0 ? false : { x: enterDir * 36, opacity: 0.65 }}
          animate={{ x: 0, opacity: 1 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="w-full"
        >
          {children}
        </motion.div>
      </div>
    </div>
  );
}
