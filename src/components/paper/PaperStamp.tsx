import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { paperSpring, paperTones, type PaperTone } from '@/lib/paperMotion';

interface PaperStampProps {
  show: boolean;
  label: string;
  subLabel?: string;
  tone?: PaperTone;
  className?: string;
}

/**
 * Rubber-stamp feedback. Scales down from 1.8 -> 1, rotates -8deg, fades in,
 * adds a small screen shake and ink bleed. Purely visual, never blocks actions.
 */
export function PaperStamp({ show, label, subLabel, tone = 'emerald', className }: PaperStampProps) {
  const reduceMotion = useReducedMotion();

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute z-30 select-none rounded-[10px] border-[3px] bg-white/85 px-3 py-1.5 text-center font-black uppercase tracking-[0.18em] shadow-sm backdrop-blur-[1px] paper-stamp dark:bg-slate-900/80',
            paperTones[tone],
            className
          )}
          initial={
            reduceMotion
              ? { opacity: 0 }
              : { opacity: 0, scale: 1.8, rotate: -8, x: 0 }
          }
          animate={
            reduceMotion
              ? { opacity: 1 }
              : {
                  opacity: 1,
                  scale: 1,
                  rotate: -8,
                  x: [0, -2.5, 2.5, -1.5, 1.5, 0],
                }
          }
          exit={{ opacity: 0, scale: reduceMotion ? 1 : 0.92 }}
          transition={
            reduceMotion
              ? { duration: 0.15 }
              : { ...paperSpring, x: { duration: 0.32, ease: 'easeOut' } }
          }
        >
          <span className="block text-[13px] leading-tight sm:text-sm">{label}</span>
          {subLabel && (
            <span className="mt-0.5 block text-[9px] font-bold tracking-wider opacity-80">{subLabel}</span>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default PaperStamp;
