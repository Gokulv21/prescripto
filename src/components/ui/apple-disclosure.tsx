import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';

export const APPLE_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

/**
 * Finds the nearest vertically scrollable ancestor container (or falls back to window)
 * and gently scrolls just enough so newly expanded dropdown / accordion content is clearly visible.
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
    const maxSafeScroll = Math.max(0, elRect.top - 72);
    const desiredDelta =
      bottomOverflow > 0
        ? Math.min(bottomOverflow + 16, maxSafeScroll, viewportHeight * 0.55)
        : elRect.top > viewportHeight * 0.68
        ? Math.min(96, maxSafeScroll)
        : 0;

    if (desiredDelta > 4) {
      window.scrollBy({ top: desiredDelta, behavior: 'smooth' });
    }
    return;
  }

  const container = scrollParent as HTMLElement;
  const containerRect = container.getBoundingClientRect();
  const bottomOverflow = elRect.bottom - (containerRect.bottom - padding);
  const maxSafeScroll = Math.max(0, elRect.top - (containerRect.top + 24));
  const desiredDelta =
    bottomOverflow > 0
      ? Math.min(bottomOverflow + 16, maxSafeScroll, container.clientHeight * 0.55)
      : elRect.top > containerRect.top + container.clientHeight * 0.68
      ? Math.min(96, maxSafeScroll)
      : 0;

  if (desiredDelta > 4) {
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
 * Smooth Apple-style spring-bezier disclosure container that gently scrolls into view when opened.
 */
export function AppleDisclosure({
  open,
  children,
  className,
  autoScroll = true,
}: AppleDisclosureProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const didRevealRef = React.useRef(false);

  React.useEffect(() => {
    if (!open) {
      didRevealRef.current = false;
      return;
    }
    if (!autoScroll) return;
    const timer = window.setTimeout(() => {
      if (!didRevealRef.current && containerRef.current) {
        didRevealRef.current = true;
        scrollRevealElement(containerRef.current);
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [open, autoScroll]);

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          ref={containerRef}
          initial={{ height: 0, opacity: 0, y: -4 }}
          animate={{ height: 'auto', opacity: 1, y: 0 }}
          exit={{ height: 0, opacity: 0, y: -4 }}
          transition={{ duration: 0.28, ease: APPLE_EASE }}
          onAnimationComplete={() => {
            if (open && autoScroll && !didRevealRef.current && containerRef.current) {
              didRevealRef.current = true;
              scrollRevealElement(containerRef.current);
            }
          }}
          className={className ? `overflow-hidden ${className}` : 'overflow-hidden'}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
