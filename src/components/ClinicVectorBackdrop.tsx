import { motion } from 'framer-motion';

interface ScatteredItem {
  id: string;
  top: string;
  left: string;
  rotate: number;
  size: string;
  duration: number;
  delay: number;
  mobile?: boolean;
  kind:
    | 'stethoscope'
    | 'rx'
    | 'ecg'
    | 'capsule'
    | 'cross'
    | 'syringe'
    | 'clipboard'
    | 'calendar'
    | 'thermometer'
    | 'heart'
    | 'vial'
    | 'shield';
  colorClass: string;
}

const SCATTERED_ITEMS: ScatteredItem[] = [
  { id: 'v1', kind: 'stethoscope', top: '6%', left: '5%', rotate: -14, size: 'w-14 sm:w-20', duration: 9, delay: 0, mobile: true, colorClass: 'text-sky-600/20 dark:text-sky-400/15' },
  { id: 'v2', kind: 'rx', top: '9%', left: '28%', rotate: 12, size: 'w-11 sm:w-14', duration: 11, delay: 0.4, mobile: true, colorClass: 'text-indigo-600/20 dark:text-indigo-400/15' },
  { id: 'v3', kind: 'ecg', top: '7%', left: '66%', rotate: -6, size: 'w-16 sm:w-24', duration: 10, delay: 0.8, mobile: true, colorClass: 'text-rose-500/20 dark:text-rose-400/15' },
  { id: 'v4', kind: 'capsule', top: '12%', left: '86%', rotate: 24, size: 'w-12 sm:w-16', duration: 8.5, delay: 0.2, mobile: true, colorClass: 'text-emerald-600/20 dark:text-emerald-400/15' },
  { id: 'v5', kind: 'clipboard', top: '28%', left: '7%', rotate: 8, size: 'w-12 sm:w-18', duration: 10.5, delay: 1.0, mobile: false, colorClass: 'text-blue-600/18 dark:text-blue-400/14' },
  { id: 'v6', kind: 'cross', top: '31%', left: '88%', rotate: -18, size: 'w-10 sm:w-14', duration: 9.5, delay: 0.3, mobile: false, colorClass: 'text-emerald-500/20 dark:text-emerald-400/14' },
  { id: 'v7', kind: 'syringe', top: '48%', left: '4%', rotate: -28, size: 'w-12 sm:w-16', duration: 11.5, delay: 0.6, mobile: true, colorClass: 'text-cyan-600/18 dark:text-cyan-400/14' },
  { id: 'v8', kind: 'heart', top: '52%', left: '90%', rotate: 10, size: 'w-12 sm:w-16', duration: 8.8, delay: 1.1, mobile: true, colorClass: 'text-rose-500/18 dark:text-rose-400/14' },
  { id: 'v9', kind: 'thermometer', top: '69%', left: '8%', rotate: 22, size: 'w-10 sm:w-14', duration: 10.2, delay: 0.5, mobile: false, colorClass: 'text-amber-600/20 dark:text-amber-400/14' },
  { id: 'v10', kind: 'vial', top: '68%', left: '84%', rotate: -12, size: 'w-11 sm:w-15', duration: 9.2, delay: 0.9, mobile: false, colorClass: 'text-violet-600/18 dark:text-violet-400/14' },
  { id: 'v11', kind: 'calendar', top: '83%', left: '6%', rotate: -9, size: 'w-12 sm:w-16', duration: 9.8, delay: 0.2, mobile: true, colorClass: 'text-blue-600/20 dark:text-blue-400/15' },
  { id: 'v12', kind: 'capsule', top: '86%', left: '29%', rotate: -32, size: 'w-10 sm:w-14', duration: 10.6, delay: 0.7, mobile: true, colorClass: 'text-teal-600/20 dark:text-teal-400/15' },
  { id: 'v13', kind: 'shield', top: '85%', left: '66%', rotate: 14, size: 'w-11 sm:w-15', duration: 9.4, delay: 0.3, mobile: true, colorClass: 'text-emerald-600/20 dark:text-emerald-400/15' },
  { id: 'v14', kind: 'ecg', top: '83%', left: '85%', rotate: 8, size: 'w-14 sm:w-20', duration: 11.2, delay: 0.6, mobile: true, colorClass: 'text-sky-600/20 dark:text-sky-400/15' },
  { id: 'v15', kind: 'cross', top: '20%', left: '50%', rotate: 15, size: 'w-9 sm:w-11', duration: 12, delay: 0.5, mobile: true, colorClass: 'text-sky-500/15 dark:text-sky-400/10' },
  { id: 'v16', kind: 'rx', top: '76%', left: '49%', rotate: -10, size: 'w-9 sm:w-12', duration: 11.4, delay: 0.9, mobile: true, colorClass: 'text-indigo-500/15 dark:text-indigo-400/10' },
];

function VectorGlyph({ kind }: { kind: ScatteredItem['kind'] }) {
  switch (kind) {
    case 'stethoscope':
      return (
        <svg viewBox="0 0 64 64" fill="none" className="w-full h-full">
          <path
            d="M18 12v14a12 12 0 0 0 24 0V12M14 12h8M38 12h8M30 38v8a10 10 0 0 0 20 0v-6"
            stroke="currentColor"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="50" cy="36" r="4.5" stroke="currentColor" strokeWidth="3" />
        </svg>
      );
    case 'rx':
      return (
        <svg viewBox="0 0 64 64" fill="none" className="w-full h-full">
          <rect x="8" y="8" width="48" height="48" rx="14" stroke="currentColor" strokeWidth="2.8" />
          <path
            d="M20 42V20h10a6.5 6.5 0 0 1 0 13H20m8 0 14 13m0-10-10 10"
            stroke="currentColor"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'ecg':
      return (
        <svg viewBox="0 0 80 48" fill="none" className="w-full h-full">
          <path
            d="M4 26h16l7-16 9 28 8-20 6 8h26"
            stroke="currentColor"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'capsule':
      return (
        <svg viewBox="0 0 64 64" fill="none" className="w-full h-full">
          <rect x="10" y="21" width="44" height="22" rx="11" stroke="currentColor" strokeWidth="3" />
          <path d="M32 21v22" stroke="currentColor" strokeWidth="3" />
        </svg>
      );
    case 'cross':
      return (
        <svg viewBox="0 0 48 48" fill="none" className="w-full h-full">
          <path
            d="M20 8h8v12h12v8H28v12h-8V28H8v-8h12V8Z"
            stroke="currentColor"
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'syringe':
      return (
        <svg viewBox="0 0 64 64" fill="none" className="w-full h-full">
          <path
            d="m44 12 8 8M48 16l-8 8m-20 4 14-14 12 12-14 14m-12-12-4 16 16-4m-14 2-6 6"
            stroke="currentColor"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'clipboard':
      return (
        <svg viewBox="0 0 64 64" fill="none" className="w-full h-full">
          <rect x="14" y="12" width="36" height="44" rx="8" stroke="currentColor" strokeWidth="2.8" />
          <rect x="24" y="7" width="16" height="9" rx="4" stroke="currentColor" strokeWidth="2.5" />
          <path d="M22 28h20M22 37h14M22 46h18" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
        </svg>
      );
    case 'calendar':
      return (
        <svg viewBox="0 0 64 64" fill="none" className="w-full h-full">
          <rect x="10" y="14" width="44" height="40" rx="10" stroke="currentColor" strokeWidth="2.8" />
          <path d="M10 26h44M22 8v10M42 8v10" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
          <circle cx="24" cy="36" r="2.5" fill="currentColor" />
          <circle cx="34" cy="36" r="2.5" fill="currentColor" />
          <circle cx="24" cy="45" r="2.5" fill="currentColor" />
        </svg>
      );
    case 'thermometer':
      return (
        <svg viewBox="0 0 48 64" fill="none" className="w-full h-full">
          <path
            d="M28 36V12a4 4 0 0 0-8 0v24a9 9 0 1 0 8 0Z"
            stroke="currentColor"
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
          <circle cx="24" cy="44" r="3.5" fill="currentColor" />
        </svg>
      );
    case 'heart':
      return (
        <svg viewBox="0 0 64 64" fill="none" className="w-full h-full">
          <path
            d="M32 52S10 38 10 23a12 12 0 0 1 22-6.5A12 12 0 0 1 54 23c0 15-22 29-22 29Z"
            stroke="currentColor"
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'vial':
      return (
        <svg viewBox="0 0 48 64" fill="none" className="w-full h-full">
          <path
            d="M16 10h16M18 10v34a6 6 0 0 0 12 0V10M18 30h12"
            stroke="currentColor"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'shield':
      return (
        <svg viewBox="0 0 64 64" fill="none" className="w-full h-full">
          <path
            d="M32 8 12 16v14c0 13 8.5 22.5 20 26 11.5-3.5 20-13 20-26V16L32 8Z"
            stroke="currentColor"
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
          <path d="M32 23v14M25 30h14" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
        </svg>
      );
  }
}

/** Scattered TrackFit-inspired clinic & healthcare vector atmosphere for Auth and Onboarding pages. */
export default function ClinicVectorBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none select-none fixed inset-0 overflow-hidden z-0"
    >
      {/* Soft Pastel Ambient Aura */}
      <div className="absolute -top-28 -left-24 w-[360px] sm:w-[460px] h-[360px] sm:h-[460px] rounded-full bg-sky-400/20 dark:bg-sky-500/15 blur-3xl" />
      <div className="absolute top-1/3 -right-28 w-[360px] sm:w-[480px] h-[360px] sm:h-[480px] rounded-full bg-indigo-400/15 dark:bg-indigo-500/15 blur-3xl" />
      <div className="absolute -bottom-28 left-1/4 w-[340px] sm:w-[440px] h-[340px] sm:h-[440px] rounded-full bg-emerald-400/20 dark:bg-emerald-500/12 blur-3xl" />

      {/* Crisp Scattered Dot Pattern */}
      <svg className="absolute inset-0 w-full h-full opacity-40 dark:opacity-15" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <pattern id="clinic-scattered-dots" width="28" height="28" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1.1" className="fill-sky-600/25 dark:fill-sky-300/25" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#clinic-scattered-dots)" />
      </svg>

      {/* Scattered Floating Clinical Vectors */}
      {SCATTERED_ITEMS.map((item) => (
        <motion.div
          key={item.id}
          style={{ top: item.top, left: item.left }}
          initial={{ opacity: 0, rotate: item.rotate }}
          animate={{
            opacity: 1,
            y: [0, -7, 0],
            rotate: [item.rotate, item.rotate + 3, item.rotate],
          }}
          transition={{
            opacity: { duration: 0.6, delay: item.delay * 0.3 },
            y: { duration: item.duration, repeat: Infinity, ease: 'easeInOut', delay: item.delay },
            rotate: { duration: item.duration * 1.2, repeat: Infinity, ease: 'easeInOut', delay: item.delay },
          }}
          className={`${item.mobile ? 'block' : 'hidden sm:block'} absolute ${item.size} ${item.colorClass}`}
        >
          <VectorGlyph kind={item.kind} />
        </motion.div>
      ))}
    </div>
  );
}
