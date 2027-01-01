// Shared motion tokens for the "UI made of paper" interaction language.
// Transform + opacity only, 600-900ms cap, and reduced-motion aware.
export const paperSpring = {
  type: 'spring' as const,
  stiffness: 260,
  damping: 24,
  mass: 0.9,
};

export const paperEase = [0.22, 1, 0.36, 1] as const;

export const PAPER_MAX_MS = 900;

export const paperTones = {
  emerald: 'border-emerald-600/70 text-emerald-700 dark:text-emerald-300',
  rose: 'border-rose-600/70 text-rose-700 dark:text-rose-300',
  amber: 'border-amber-600/70 text-amber-700 dark:text-amber-300',
  primary: 'border-primary/70 text-primary',
} as const;

export type PaperTone = keyof typeof paperTones;
