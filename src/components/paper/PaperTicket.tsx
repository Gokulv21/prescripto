import * as React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { paperEase, paperSpring } from '@/lib/paperMotion';

interface PaperTicketProps {
  children: React.ReactNode;
  stub?: React.ReactNode;
  className?: string;
  fold?: boolean;
}

/**
 * Ticket-style card with a perforation and optional tear-off stub.
 * On mount it unfolds (fold -> flat) from the top edge.
 */
export function PaperTicket({ children, stub, className, fold = true }: PaperTicketProps) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      className={cn(
        'paper-ticket relative overflow-hidden rounded-[26px] border border-slate-900/[0.08] bg-white/95 shadow-[0_14px_40px_-16px_rgba(15,23,42,0.28)] dark:border-white/10 dark:bg-slate-900/95',
        className
      )}
      style={{ transformPerspective: 900 }}
      initial={
        reduceMotion || !fold
          ? { opacity: 0 }
          : { opacity: 0, rotateX: -24, scaleY: 0.72, transformOrigin: 'top center' }
      }
      animate={{ opacity: 1, rotateX: 0, scaleY: 1 }}
      transition={reduceMotion ? { duration: 0.15 } : { ...paperSpring, duration: 0.72, ease: paperEase }}
    >
      {children}
      {stub && (
        <>
          <div aria-hidden="true" className="paper-perforation relative h-0 border-t-2 border-dashed border-slate-900/15 dark:border-white/15" />
          <div className="paper-stub">{stub}</div>
        </>
      )}
    </motion.div>
  );
}

interface TearStubProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  children: React.ReactNode;
}

/**
 * Tear-off stub button. The click handler runs immediately; the stub tears away
 * as a visual acknowledgement.
 */
export const TearStub = React.forwardRef<HTMLButtonElement, TearStubProps>(function TearStub(
  { children, className, onClick, disabled, ...props },
  ref
) {
  const reduceMotion = useReducedMotion();
  const [tearing, setTearing] = React.useState(false);

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!disabled && !reduceMotion) {
      setTearing(true);
      window.setTimeout(() => setTearing(false), 420);
    }
    onClick?.(e);
  };

  return (
    <button
      {...props}
      ref={ref}
      type="button"
      disabled={disabled}
      onClick={handleClick}
      className={cn(
        'paper-tear-stub relative inline-flex items-center justify-center gap-2 overflow-hidden rounded-full border-2 border-dashed font-bold transition-transform duration-200 active:scale-[0.97] disabled:opacity-50',
        tearing && 'is-tearing',
        className
      )}
      style={
        tearing
          ? { animation: 'paper-tear 0.4s cubic-bezier(0.22, 1, 0.36, 1) forwards' }
          : undefined
      }
    >
      {children}
    </button>
  );
});

export default PaperTicket;
