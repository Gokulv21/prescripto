import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface SwipeablePrescriptionViewProps {
  itemKey: string;
  currentIndex: number;
  total: number;
  /** Older / previous visit */
  onPrev: () => void;
  /** Newer / next visit */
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
  const [isDragging, setIsDragging] = useState(false);
  const [enterDir, setEnterDir] = useState(0);

  const triggerPrev = () => {
    if (!canPrev) return;
    setEnterDir(1);
    onPrev();
  };

  const triggerNext = () => {
    if (!canNext) return;
    setEnterDir(-1);
    onNext();
  };

  // Keyboard navigation (ArrowLeft = Next, ArrowRight = Previous)
  useEffect(() => {
    if (total <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowRight' && canNext) {
        triggerNext();
      } else if (e.key === 'ArrowLeft' && canPrev) {
        triggerPrev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [total, canPrev, canNext, onPrev, onNext]);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (total <= 1 || e.touches.length !== 1) return;
    startRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, locked: null };
    setDragX(0);
    setIsDragging(false);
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
      setIsDragging(true);
      const atEdge = (dx > 0 && !canNext) || (dx < 0 && !canPrev);
      // Smooth iOS logarithmic-like drag resistance at edges
      setDragX(atEdge ? dx * 0.16 : dx * 0.62);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = startRef.current;
    startRef.current = null;
    setDragX(0);
    setIsDragging(false);
    if (!start || start.locked !== 'h') return;

    const endX = e.changedTouches[0]?.clientX ?? start.x;
    const dx = endX - start.x;
    const THRESHOLD = 52;

    if (dx > THRESHOLD && canNext) {
      triggerNext();
    } else if (dx < -THRESHOLD && canPrev) {
      triggerPrev();
    }
  };

  const dragScale = isDragging ? Math.max(0.96, 1 - Math.abs(dragX) / 2200) : 1;
  const dragOpacity = isDragging ? Math.max(0.75, 1 - Math.abs(dragX) / 900) : 1;
  const dragTilt = isDragging ? Math.max(-2.5, Math.min(2.5, dragX * 0.014)) : 0;

  return (
    <div
      className="w-full flex flex-col items-center gap-3 touch-pan-y select-none overflow-hidden"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => {
        startRef.current = null;
        setDragX(0);
        setIsDragging(false);
      }}
    >
      {total > 1 && (
        <div className="flex items-center justify-between gap-2 w-full max-w-[850px] bg-white/90 dark:bg-slate-900/80 backdrop-blur-xl border border-slate-900/[0.06] dark:border-white/[0.05] rounded-full px-2 py-1 shadow-sm">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!canNext}
            onClick={triggerNext}
            className="h-7 px-2.5 rounded-full text-[11px] font-bold gap-1"
            title="Next prescription (Swipe right)"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Next</span>
          </Button>

          <div className="flex items-center gap-2 text-[11px] font-bold text-slate-700 dark:text-slate-200 min-w-0">
            <span className="px-2 py-0.5 rounded-full bg-primary/12 text-primary font-black tabular-nums">
              {currentIndex + 1} / {total}
            </span>
            {dateLabel && <span className="truncate">{dateLabel}</span>}
            <span className="hidden md:inline text-[10px] font-semibold text-slate-400">
              · Swipe right for next, left for previous
            </span>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!canPrev}
            onClick={triggerPrev}
            className="h-7 px-2.5 rounded-full text-[11px] font-bold gap-1"
            title="Previous prescription (Swipe left)"
          >
            <span className="hidden sm:inline">Previous</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </Button>
        </div>
      )}

      <div
        className="w-full max-w-[850px]"
        style={{
          transform: `translate3d(${dragX}px, 0, 0) scale(${dragScale}) rotate(${dragTilt}deg)`,
          opacity: dragOpacity,
          transition: isDragging
            ? 'none'
            : 'transform 340ms cubic-bezier(0.22, 1, 0.36, 1), opacity 260ms ease-out',
          willChange: 'transform, opacity',
        }}
      >
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={itemKey}
            initial={enterDir === 0 ? false : { x: enterDir * 68, scale: 0.96, opacity: 0.35 }}
            animate={{ x: 0, scale: 1, opacity: 1 }}
            exit={{ x: enterDir * -48, scale: 0.97, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 30, mass: 0.85 }}
            style={{ willChange: 'transform, opacity' }}
            className="w-full"
          >
            {children}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
