import * as React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { paperEase } from '@/lib/paperMotion';

interface PaperButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  loading?: boolean;
  icon?: React.ReactNode;
}

/**
 * Paper-plane send button. The action fires immediately; the paper plane is a
 * non-blocking visual flourish (morph -> curved flight) that respects reduced motion.
 */
export const PaperButton = React.forwardRef<HTMLButtonElement, PaperButtonProps>(
  function PaperButton(
    { children, className, loading = false, disabled, icon, onClick, type = 'button', ...props },
    forwardedRef
  ) {
    const reduceMotion = useReducedMotion();
    const innerRef = React.useRef<HTMLButtonElement | null>(null);
    const [flightKey, setFlightKey] = React.useState(0);

    const setRefs = React.useCallback(
      (node: HTMLButtonElement | null) => {
        innerRef.current = node;
        if (typeof forwardedRef === 'function') forwardedRef(node);
        else if (forwardedRef) forwardedRef.current = node;
      },
      [forwardedRef]
    );

    const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
      if (!reduceMotion && !disabled && !loading) {
        setFlightKey((k) => k + 1);
      }
      onClick?.(e);
    };

    return (
      <button
        {...props}
        ref={setRefs}
        type={type}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        onClick={handleClick}
        className={cn(
          'paper-button relative isolate inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-semibold transition-[color,background-color,border-color,transform,opacity] duration-150 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50',
          className
        )}
      >
        <span className="relative z-10 inline-flex items-center justify-center gap-2">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
          {children}
        </span>

        <AnimatePresence>
          {flightKey > 0 && !reduceMotion && (
            <motion.span
              key={flightKey}
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 z-20"
              initial={{ x: '-50%', y: '-50%', opacity: 0, rotate: 0, scale: 0.7 }}
              animate={{
                x: ['-50%', '-10%', '120%', '260%'],
                y: ['-50%', '-120%', '-220%', '-340%'],
                rotate: [0, 8, 24, 34],
                scale: [0.7, 1.05, 0.8, 0.35],
                opacity: [0, 1, 0.9, 0],
              }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.72, ease: paperEase, times: [0, 0.25, 0.6, 1] }}
              onAnimationComplete={() => setFlightKey(0)}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" className="drop-shadow-sm">
                <path
                  d="M2.5 11.2 21 3.2l-5.4 17.3-4.9-6.8-8.2-2.5Z"
                  fill="currentColor"
                  className="text-primary"
                  opacity="0.92"
                />
                <path d="m10.7 13.7 9.8-10" stroke="white" strokeWidth="1.1" strokeLinecap="round" opacity="0.75" />
              </svg>
            </motion.span>
          )}
        </AnimatePresence>
      </button>
    );
  }
);

export default PaperButton;
