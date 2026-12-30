import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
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
    const style = window.getComputedStyle(el);
    if (
      (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
      el.scrollWidth > el.clientWidth + 4
    ) {
      return true;
    }
    el = el.parentElement;
  }
  return false;
}

/** Shared axis-locked horizontal swipe recognizer supporting touch and optional mouse drag. */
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
  const startRef = React.useRef<{ x: number; y: number; locked: 'h' | 'v' | null; isMouse?: boolean } | null>(null);
  const suppressClickRef = React.useRef(false);
  const [dragX, setDragX] = React.useState(0);
  const [isDragging, setIsDragging] = React.useState(false);

  const begin = React.useCallback(
    (x: number, y: number, target: EventTarget | null, isMouse = false) => {
      if (disabled) return;
      if (isMouse && ignoreMouseInputs) return;
      if (isMouse && (target as HTMLElement | null)?.closest('button, select, input, textarea, a, label, [role="button"]')) {
        return;
      }
      if (hasHorizontalScrollableAncestor(target, containerRef.current)) return;
      startRef.current = { x, y, locked: null, isMouse };
      setDragX(0);
      setIsDragging(false);
    },
    [disabled, ignoreMouseInputs]
  );

  const move = React.useCallback(
    (x: number, y: number, nativeEvent?: any) => {
      if (nativeEvent?._prescriptoSwipeDragging) {
        startRef.current = null;
        setDragX(0);
        setIsDragging(false);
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
        setIsDragging(true);
        const atEdge = (dx > 0 && !canSwipeRight) || (dx < 0 && !canSwipeLeft);
        setDragX(atEdge ? dx * 0.16 : dx * 0.52);
      }
    },
    [canSwipeLeft, canSwipeRight, disabled]
  );

  const end = React.useCallback(
    (endX: number, nativeEvent?: any) => {
      if (nativeEvent?._prescriptoSwipeHandled) {
        startRef.current = null;
        setDragX(0);
        setIsDragging(false);
        return;
      }
      const start = startRef.current;
      startRef.current = null;
      setDragX(0);
      setIsDragging(false);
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
    [canSwipeLeft, canSwipeRight, disabled, onSwipeLeft, onSwipeRight, threshold]
  );

  const cancel = React.useCallback(() => {
    startRef.current = null;
    setDragX(0);
    setIsDragging(false);
  }, []);

  const swipeHandlers = {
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
  };

  return { dragX, isDragging, swipeHandlers };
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

/** Instagram-style swipeable tab viewport with live drag tracking and directional slide transitions. */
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
  const [tabHistory, setTabHistory] = React.useState<{ current: T; dir: number }>({
    current: value,
    dir: 0,
  });

  if (tabHistory.current !== value) {
    const prevIdx = tabs.indexOf(tabHistory.current);
    const nextIdx = tabs.indexOf(value);
    setTabHistory({
      current: value,
      dir: prevIdx !== -1 && nextIdx !== -1 && prevIdx !== nextIdx ? (nextIdx > prevIdx ? 1 : -1) : 0,
    });
  }
  const slideDir = tabHistory.dir;

  const curIdx = tabs.indexOf(value);
  const canSwipeLeft = curIdx >= 0 && curIdx < tabs.length - 1;
  const canSwipeRight = curIdx > 0;

  const { dragX, isDragging, swipeHandlers } = useHorizontalSwipe({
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

  return (
    <div {...swipeHandlers} className={cn('overflow-x-clip touch-pan-y', className)}>
      <AnimatePresence mode="popLayout" initial={false} custom={slideDir}>
        <motion.div
          key={value}
          custom={slideDir}
          variants={{
            enter: (dir: number) => ({ opacity: 0.35, x: dir * 64 }),
            center: { opacity: 1, x: 0 },
            exit: (dir: number) => ({ opacity: 0.15, x: -dir * 64 }),
          }}
          initial="enter"
          animate="center"
          exit="exit"
          transition={{ type: 'spring', stiffness: 360, damping: 32, mass: 0.8 }}
        >
          <div
            className={innerClassName}
            style={
              dragX
                ? {
                    transform: `translateX(${dragX}px)`,
                    transition: isDragging ? 'none' : 'transform 180ms ease-out',
                  }
                : undefined
            }
          >
            {children}
          </div>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
