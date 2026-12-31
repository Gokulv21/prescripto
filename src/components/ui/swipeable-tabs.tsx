import React from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';

interface HorizontalSwipeOptions {
  canSwipeLeft: boolean;
  canSwipeRight: boolean;
  onSwipeLeft: () => void;
  onSwipeRight: () => void;
  threshold?: number;
  disabled?: boolean;
  ignoreMouseInputs?: boolean;
}

function hasHorizontalScrollableAncestor(target: EventTarget | null, boundary: HTMLElement | null): boolean {
  let el = target as HTMLElement | null;
  while (el && el !== boundary) {
    if (el.dataset?.noSwipe !== undefined) return true;
    if (el.tagName === 'CANVAS' || el.classList?.contains('recharts-wrapper')) return true;
    if (el.scrollWidth > el.clientWidth + 4) {
      const overflowX = window.getComputedStyle(el).overflowX;
      if (overflowX === 'auto' || overflowX === 'scroll') {
        return true;
      }
    }
    el = el.parentElement;
  }
  return false;
}

/**
 * Shared axis-locked horizontal swipe recognizer using direct DOM transform updates
 * so dragging runs at a silky 60 FPS with zero React re-renders per frame.
 */
export function useHorizontalSwipe({
  canSwipeLeft,
  canSwipeRight,
  onSwipeLeft,
  onSwipeRight,
  threshold = 52,
  disabled = false,
  ignoreMouseInputs = false,
}: HorizontalSwipeOptions) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const trackRef = React.useRef<HTMLDivElement | null>(null);
  const startRef = React.useRef<{ x: number; y: number; locked: 'h' | 'v' | null; isMouse?: boolean } | null>(null);
  const suppressClickRef = React.useRef(false);

  const applyTransform = React.useCallback((x: number, dragging: boolean) => {
    const el = trackRef.current;
    if (!el) return;
    if (Math.abs(x) < 0.5) {
      el.style.transition = dragging ? 'none' : 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)';
      el.style.transform = '';
      el.style.willChange = '';
      return;
    }
    el.style.willChange = 'transform';
    el.style.transition = dragging ? 'none' : 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)';
    el.style.transform = `translate3d(${x.toFixed(1)}px, 0, 0)`;
  }, []);

  const begin = React.useCallback(
    (x: number, y: number, target: EventTarget | null, isMouse = false) => {
      if (disabled) return;
      if (isMouse && ignoreMouseInputs) return;
      if (isMouse && (target as HTMLElement | null)?.closest('button, select, input, textarea, a, label, [role="button"]')) {
        return;
      }
      if (hasHorizontalScrollableAncestor(target, containerRef.current)) return;
      startRef.current = { x, y, locked: null, isMouse };
    },
    [disabled, ignoreMouseInputs]
  );

  const move = React.useCallback(
    (x: number, y: number, nativeEvent?: any) => {
      if (nativeEvent?._prescriptoSwipeDragging) {
        startRef.current = null;
        applyTransform(0, false);
        return;
      }
      const start = startRef.current;
      if (!start || disabled) return;
      const dx = x - start.x;
      const dy = y - start.y;

      if (!start.locked) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        start.locked = Math.abs(dx) > Math.abs(dy) * 1.25 ? 'h' : 'v';
      }

      if (start.locked === 'h') {
        const canMoveThisWay = (dx < 0 && canSwipeLeft) || (dx > 0 && canSwipeRight);
        if (canMoveThisWay && nativeEvent) {
          nativeEvent._prescriptoSwipeDragging = true;
        }
        const atEdge = (dx > 0 && !canSwipeRight) || (dx < 0 && !canSwipeLeft);
        applyTransform(atEdge ? dx * 0.16 : dx * 0.52, true);
      }
    },
    [applyTransform, canSwipeLeft, canSwipeRight, disabled]
  );

  const end = React.useCallback(
    (endX: number, nativeEvent?: any) => {
      if (nativeEvent?._prescriptoSwipeHandled) {
        startRef.current = null;
        applyTransform(0, false);
        return;
      }
      const start = startRef.current;
      startRef.current = null;
      applyTransform(0, false);
      if (!start || start.locked !== 'h' || disabled) return;

      const dx = endX - start.x;
      if (dx <= -threshold && canSwipeLeft) {
        if (nativeEvent) nativeEvent._prescriptoSwipeHandled = true;
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 120);
        onSwipeLeft();
      } else if (dx >= threshold && canSwipeRight) {
        if (nativeEvent) nativeEvent._prescriptoSwipeHandled = true;
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 120);
        onSwipeRight();
      }
    },
    [applyTransform, canSwipeLeft, canSwipeRight, disabled, onSwipeLeft, onSwipeRight, threshold]
  );

  const cancel = React.useCallback(() => {
    startRef.current = null;
    applyTransform(0, false);
  }, [applyTransform]);

  const swipeHandlers = React.useMemo(
    () => ({
      ref: containerRef,
      onTouchStart: (e: React.TouchEvent) => {
        if (e.touches.length === 1) {
          begin(e.touches[0].clientX, e.touches[0].clientY, e.target, false);
        }
      },
      onTouchMove: (e: React.TouchEvent) => {
        if (e.touches.length === 1) {
          move(e.touches[0].clientX, e.touches[0].clientY, e.nativeEvent);
        }
      },
      onTouchEnd: (e: React.TouchEvent) => {
        end(e.changedTouches[0]?.clientX ?? startRef.current?.x ?? 0, e.nativeEvent);
      },
      onTouchCancel: cancel,
      onMouseDown: (e: React.MouseEvent) => {
        if (e.button === 0) {
          begin(e.clientX, e.clientY, e.target, true);
        }
      },
      onMouseMove: (e: React.MouseEvent) => {
        if (startRef.current?.isMouse) {
          move(e.clientX, e.clientY, e.nativeEvent);
        }
      },
      onMouseUp: (e: React.MouseEvent) => {
        if (startRef.current?.isMouse) {
          end(e.clientX, e.nativeEvent);
        }
      },
      onMouseLeave: (e: React.MouseEvent) => {
        if (startRef.current?.isMouse) {
          end(e.clientX, e.nativeEvent);
        }
      },
      onClickCapture: (e: React.MouseEvent) => {
        if (suppressClickRef.current) {
          e.stopPropagation();
          suppressClickRef.current = false;
        }
      },
    }),
    [begin, cancel, end, move]
  );

  return { trackRef, swipeHandlers };
}

interface SwipeableTabContentProps<T extends string> {
  tabs: readonly T[];
  value: T;
  onChange: (nextTab: T) => void;
  children: React.ReactNode;
  className?: string;
  innerClassName?: string;
  disabled?: boolean;
  ignoreMouseInputs?: boolean;
}

/** Instagram-style swipeable tab viewport with zero-rerender drag tracking and GPU-only slide transitions. */
export function SwipeableTabContent<T extends string>({
  tabs,
  value,
  onChange,
  children,
  className,
  innerClassName,
  disabled = false,
  ignoreMouseInputs = false,
}: SwipeableTabContentProps<T>) {
  const prevValueRef = React.useRef<T>(value);
  const slideDirRef = React.useRef<number>(0);

  if (prevValueRef.current !== value) {
    const prevIdx = tabs.indexOf(prevValueRef.current);
    const nextIdx = tabs.indexOf(value);
    slideDirRef.current =
      prevIdx !== -1 && nextIdx !== -1 && prevIdx !== nextIdx ? (nextIdx > prevIdx ? 1 : -1) : 0;
    prevValueRef.current = value;
  }

  const curIdx = tabs.indexOf(value);
  const canSwipeLeft = curIdx >= 0 && curIdx < tabs.length - 1;
  const canSwipeRight = curIdx > 0;

  const { trackRef, swipeHandlers } = useHorizontalSwipe({
    canSwipeLeft,
    canSwipeRight,
    onSwipeLeft: () => {
      if (canSwipeLeft) onChange(tabs[curIdx + 1]);
    },
    onSwipeRight: () => {
      if (canSwipeRight) onChange(tabs[curIdx - 1]);
    },
    disabled,
    ignoreMouseInputs,
  });

  const dir = slideDirRef.current;

  return (
    <div {...swipeHandlers} className={cn('overflow-x-clip touch-pan-y', className)}>
      <motion.div
        key={value}
        initial={dir === 0 ? false : { opacity: 0.4, x: dir * 28 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      >
        <div ref={trackRef} className={innerClassName}>
          {children}
        </div>
      </motion.div>
    </div>
  );
}
