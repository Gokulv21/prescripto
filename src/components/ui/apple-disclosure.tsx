import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';

export const APPLE_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

/**
 * Finds the nearest vertically scrollable ancestor container (or falls back to window)
 * and gently scrolls just enough so newly expanded dropdown / accordion content is visible.
 */
export function scrollRevealElement(el: HTMLElement | null, padding = 28) {
  if (!el || typeof window === 'undefined') return;

  const findScrollParent = (node: HTMLElement | null): HTMLElement | Window => {
    let curr: HTMLElement | null = node?.parentElement || null;
    while (curr && curr !== document.body && curr !== document.documentElement) {
      const style = window.getComputedStyle(curr);
      const overflowY = style.overflowY;
      if ((overflowY === 'auto' || overflowY === 'scroll') && curr.scrollHeight > curr.clientHeight + 2) {
        return curr;
      }
      curr = curr.parentElement;
    }
    return window;
  };

  const scrollParent = findScrollParent(el);
  const elRect = el.getBoundingClientRect();

  if (scrollParent === window) {
    const viewportHeight = window.innerHeight;
    const bottomOverflow = elRect.bottom - (viewportHeight - padding);
    const maxSafeScroll = Math.max(0, elRect.top - 76);
    const desiredDelta =
      bottomOverflow > 0
        ? Math.min(bottomOverflow + 16, maxSafeScroll, viewportHeight * 0.52)
        : elRect.top > viewportHeight * 0.72
        ? Math.min(84, maxSafeScroll)
        : 0;

    if (desiredDelta > 6) {
      window.scrollBy({ top: desiredDelta, behavior: 'smooth' });
    }
    return;
  }

  const container = scrollParent as HTMLElement;
  const containerRect = container.getBoundingClientRect();
  const bottomOverflow = elRect.bottom - (containerRect.bottom - padding);
  const maxSafeScroll = Math.max(0, elRect.top - (containerRect.top + 28));
  const desiredDelta =
    bottomOverflow > 0
      ? Math.min(bottomOverflow + 16, maxSafeScroll, container.clientHeight * 0.52)
      : elRect.top > containerRect.top + container.clientHeight * 0.72
      ? Math.min(84, maxSafeScroll)
      : 0;

  if (desiredDelta > 6) {
    container.scrollBy({ top: desiredDelta, behavior: 'smooth' });
  }
}

interface AppleDisclosureProps {
  open: boolean;
  children: React.ReactNode;
  className?: string;
  autoScroll?: boolean;
}

/**
 * Smooth Apple-style spring-bezier disclosure container that expands without shadow clipping
 * and gently scrolls into view once expanded.
 */
export function AppleDisclosure({
  open,
  children,
  className,
  autoScroll = true,
}: AppleDisclosureProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open || !autoScroll) return;
    const timer = window.setTimeout(() => {
      if (containerRef.current) {
        scrollRevealElement(containerRef.current);
      }
    }, 230);
    return () => window.clearTimeout(timer);
  }, [open, autoScroll]);

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          ref={containerRef}
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{
            height: { duration: 0.28, ease: APPLE_EASE },
            opacity: { duration: 0.2, ease: 'easeOut' },
          }}
          className={className ? `overflow-hidden ${className}` : 'overflow-hidden'}
        >
          <div className="px-0.5 pb-0.5">{children}</div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
