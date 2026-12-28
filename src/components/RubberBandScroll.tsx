import React, { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { cn } from '@/lib/utils';

export const PULL_REFRESH_EVENT = 'prescripto-pull-refresh';

interface RubberBandContainerProps {
  children: React.ReactNode;
  scrollContainerRef?: React.RefObject<HTMLElement>;
  enablePullToRefresh?: boolean;
  className?: string;
}

const PULL_THRESHOLD = 62;
const TOUCH_C = 0.55; // Apple UIScrollView touch coefficient
const WHEEL_C = 0.35; // Trackpad / mouse wheel coefficient
const TICKS = Array.from({ length: 12 }, (_, i) => i);

/**
 * Exact iOS UIScrollView rubber-band formula:
 * overscroll = (1 - 1 / ((c * x) / d + 1)) * d
 */
function iosRubberBand(x: number, d: number, c: number): number {
  const abs = Math.abs(x);
  if (abs < 0.01 || d <= 0) return 0;
  const overscroll = (1 - 1 / ((c * abs) / d + 1)) * d;
  return Math.sign(x) * overscroll;
}

/**
 * iOS UIScrollView-style rubber-band overscroll (top & bottom) + authentic
 * 12-tick iOS UIActivityIndicatorView pull-to-refresh positioned cleanly
 * below the pinned header (never overlapping header, zero white gap).
 */
export function RubberBandContainer({
  children,
  scrollContainerRef,
  enablePullToRefresh = false,
  className,
}: RubberBandContainerProps) {
  const queryClient = useQueryClient();
  const contentRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLDivElement>(null);
  const tickRefs = useRef<(SVGRectElement | null)[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const isRefreshingRef = useRef(false);
  isRefreshingRef.current = isRefreshing;

  useEffect(() => {
    const scroller = scrollContainerRef?.current || null;
    const listenTarget: EventTarget = scroller || window;

    let offset = 0;
    let rafId: number | null = null;
    let isTouching = false;
    let startX = 0;
    let prevY = 0;
    let edgeAnchorY: number | null = null;
    let wheelOverscroll = 0;
    let wheelIdleTimer: number | null = null;

    const getViewHeight = () =>
      (scroller ? scroller.clientHeight : window.innerHeight) || 844;

    const applyVisuals = (y: number) => {
      const content = contentRef.current;
      if (content) {
        if (Math.abs(y) < 0.15) {
          content.style.transform = '';
          content.style.willChange = '';
        } else {
          content.style.willChange = 'transform';
          content.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`;
        }
      }

      const indicator = indicatorRef.current;
      if (indicator && enablePullToRefresh) {
        if (y > 6 || isRefreshingRef.current) {
          const progress = Math.min(1, Math.max(0, y / PULL_THRESHOLD));
          indicator.style.opacity = isRefreshingRef.current ? '1' : String(Math.min(1, progress * 1.1));
          indicator.style.transform = `translate(-50%, ${Math.max(0, Math.min(14, y * 0.24)).toFixed(1)}px) scale(${(
            isRefreshingRef.current ? 1 : 0.78 + progress * 0.22
          ).toFixed(3)})`;
          if (!isRefreshingRef.current) {
            const visibleCount = Math.ceil(progress * 12);
            tickRefs.current.forEach((tick, idx) => {
              if (!tick) return;
              tick.style.opacity = idx < visibleCount ? '0.85' : '0.12';
            });
          }
        } else {
          indicator.style.opacity = '0';
          indicator.style.transform = 'translate(-50%, -6px) scale(0.75)';
        }
      }
    };

    const stopDecay = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const snapTo = (target: number) => {
      stopDecay();
      const initialOffset = offset;
      const distance = initialOffset - target;
      if (Math.abs(distance) < 0.2) {
        offset = target;
        applyVisuals(target);
        return;
      }

      const startTime = performance.now();
      const decayRate = 8.5;

      const step = (now: number) => {
        const elapsedSec = (now - startTime) / 1000;
        const remaining = distance * Math.exp(-decayRate * elapsedSec);
        offset = target + remaining;

        if (Math.abs(remaining) < 0.2) {
          offset = target;
          applyVisuals(target);
          rafId = null;
          return;
        }

        applyVisuals(offset);
        rafId = requestAnimationFrame(step);
      };

      rafId = requestAnimationFrame(step);
    };

    const findInnerScrollable = (target: EventTarget | null): HTMLElement | null => {
      let el = target as HTMLElement | null;
      while (el && el !== scroller && el !== document.body) {
        const style = window.getComputedStyle(el);
        const oy = style.overflowY;
        if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 2) {
          return el;
        }
        el = el.parentElement;
      }
      return null;
    };

    const isAtTop = () => {
      if (scroller) return scroller.scrollTop <= 1;
      return window.scrollY <= 1 && document.documentElement.scrollTop <= 1;
    };

    const isAtBottom = () => {
      if (scroller) {
        return scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
      }
      const doc = document.documentElement;
      return window.scrollY + window.innerHeight >= doc.scrollHeight - 2;
    };

    const triggerRefresh = () => {
      setIsRefreshing(true);
      isRefreshingRef.current = true;
      snapTo(46);
      window.dispatchEvent(new CustomEvent(PULL_REFRESH_EVENT));
      const refetchPromise = Promise.all([
        queryClient.invalidateQueries({ type: 'active' }),
        queryClient.refetchQueries({ type: 'active' }),
      ]).catch(() => {});
      const minSpinPromise = new Promise<void>((resolve) => window.setTimeout(resolve, 480));
      const timeoutPromise = new Promise<void>((resolve) => window.setTimeout(resolve, 4500));
      Promise.all([
        Promise.race([refetchPromise, timeoutPromise]),
        minSpinPromise,
      ]).finally(() => {
        setIsRefreshing(false);
        isRefreshingRef.current = false;
        snapTo(0);
      });
    };

    const onTouchStart = (e: Event) => {
      const te = e as TouchEvent;
      if (te.touches.length !== 1 || isRefreshingRef.current) return;
      if (findInnerScrollable(te.target)) return;
      stopDecay();
      isTouching = true;
      startX = te.touches[0].clientX;
      prevY = te.touches[0].clientY;
      edgeAnchorY = null;
    };

    const onTouchMove = (e: Event) => {
      const te = e as TouchEvent;
      if (!isTouching || isRefreshingRef.current) return;
      const curY = te.touches[0].clientY;
      const curX = te.touches[0].clientX;
      const stepDy = curY - prevY;
      prevY = curY;

      if (Math.abs(curX - startX) > Math.abs(stepDy) * 1.5 && Math.abs(offset) < 2) return;

      const pullingTop = isAtTop() && (stepDy > 0 || offset > 0);
      const pullingBottom = isAtBottom() && (stepDy < 0 || offset < 0);

      if (pullingTop || pullingBottom) {
        if (edgeAnchorY === null) {
          edgeAnchorY = curY;
        }
        const rawDelta = curY - edgeAnchorY;
        if ((pullingTop && rawDelta >= 0) || (pullingBottom && rawDelta <= 0)) {
          offset = iosRubberBand(rawDelta, getViewHeight(), TOUCH_C);
          applyVisuals(offset);
        } else {
          edgeAnchorY = null;
          offset = 0;
          applyVisuals(0);
        }
      } else if (offset !== 0 || edgeAnchorY !== null) {
        edgeAnchorY = null;
        offset = 0;
        applyVisuals(0);
      }
    };

    const onTouchEnd = () => {
      if (!isTouching) return;
      isTouching = false;
      edgeAnchorY = null;

      if (enablePullToRefresh && offset >= PULL_THRESHOLD && !isRefreshingRef.current) {
        triggerRefresh();
      } else if (offset !== 0) {
        snapTo(0);
      }
    };

    const onWheel = (e: Event) => {
      const we = e as WheelEvent;
      if (isTouching || isRefreshingRef.current) return;
      if (findInnerScrollable(we.target)) return;

      const atTop = isAtTop() && we.deltaY < 0;
      const atBottom = isAtBottom() && we.deltaY > 0;

      if (!atTop && !atBottom) {
        if (offset !== 0) {
          wheelOverscroll = 0;
          snapTo(0);
        }
        return;
      }

      stopDecay();
      wheelOverscroll = Math.max(-220, Math.min(220, wheelOverscroll - we.deltaY * 0.35));
      offset = iosRubberBand(wheelOverscroll, Math.min(220, getViewHeight() * 0.25), WHEEL_C);
      applyVisuals(offset);

      if (wheelIdleTimer) window.clearTimeout(wheelIdleTimer);
      wheelIdleTimer = window.setTimeout(() => {
        wheelOverscroll = 0;
        snapTo(0);
      }, 110);
    };

    listenTarget.addEventListener('touchstart', onTouchStart, { passive: true });
    listenTarget.addEventListener('touchmove', onTouchMove, { passive: true });
    listenTarget.addEventListener('touchend', onTouchEnd, { passive: true });
    listenTarget.addEventListener('touchcancel', onTouchEnd, { passive: true });
    listenTarget.addEventListener('wheel', onWheel, { passive: true });

    return () => {
      stopDecay();
      if (wheelIdleTimer) window.clearTimeout(wheelIdleTimer);
      listenTarget.removeEventListener('touchstart', onTouchStart);
      listenTarget.removeEventListener('touchmove', onTouchMove);
      listenTarget.removeEventListener('touchend', onTouchEnd);
      listenTarget.removeEventListener('touchcancel', onTouchEnd);
      listenTarget.removeEventListener('wheel', onWheel);
    };
  }, [scrollContainerRef, enablePullToRefresh, queryClient]);

  return (
    <div className={cn('relative', className)}>
      {enablePullToRefresh && (
        <div
          ref={indicatorRef}
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1 z-30 flex items-center justify-center opacity-0"
          style={{ transform: 'translate(-50%, -6px) scale(0.75)' }}
        >
          <svg
            viewBox="0 0 24 24"
            className="w-6 h-6 text-slate-500 dark:text-slate-300"
          >
            {TICKS.map((i) => (
              <rect
                key={i}
                ref={(el) => {
                  tickRefs.current[i] = el;
                }}
                x="11"
                y="2.2"
                width="2"
                height="5.2"
                rx="1"
                fill="currentColor"
                transform={`rotate(${i * 30} 12 12)`}
                className={isRefreshing ? 'ios-tick-spin' : undefined}
                style={
                  isRefreshing
                    ? { animationDelay: `${(-0.84 + i * 0.07).toFixed(2)}s` }
                    : { opacity: 0.12 }
                }
              />
            ))}
          </svg>
        </div>
      )}

      <div ref={contentRef}>{children}</div>
    </div>
  );
}
