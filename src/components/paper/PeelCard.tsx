import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface PeelCardProps {
  children: ReactNode;
  className?: string;
  cornerLabel?: string;
}

/**
 * Card with a peelable paper corner. Hovering/focusing inside lifts the corner
 * with a gradient shadow. CSS-only so it stays at 60fps and respects reduced motion.
 */
export function PeelCard({ children, className, cornerLabel }: PeelCardProps) {
  return (
    <div className={cn('paper-peel-card group relative', className)}>
      {children}
      <span aria-hidden="true" className="paper-peel-corner pointer-events-none absolute bottom-0 right-0 z-10">
        <span className="paper-peel-flap" />
      </span>
      {cornerLabel && (
        <span className="pointer-events-none absolute bottom-2 right-2 z-20 text-[9px] font-black uppercase tracking-wider text-amber-700/80 opacity-0 transition-opacity duration-300 group-hover:opacity-100 dark:text-amber-300/90">
          {cornerLabel}
        </span>
      )}
    </div>
  );
}

export default PeelCard;
