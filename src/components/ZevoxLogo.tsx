import React, { useId } from 'react';
import { cn } from '@/lib/utils';

interface ZevoxLogoProps {
  size?: number;
  showText?: boolean;
  className?: string;
  textClassName?: string;
}

/** Official Zevox curvy ribbon monogram & wordmark matching TrackFit & Zevox branding. */
export const ZevoxLogo: React.FC<ZevoxLogoProps> = ({
  size = 24,
  showText = true,
  className = '',
  textClassName = '',
}) => {
  const uid = useId().replace(/:/g, '');
  const gradId = `curvyZLogoGrad_${uid}`;

  return (
    <span className={cn('inline-flex items-center gap-1.5 select-none', className)}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradId} x1="12" y1="14" x2="52" y2="50" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#1a73e8" />
            <stop offset="35%" stopColor="#ea4335" />
            <stop offset="70%" stopColor="#fbbc05" />
            <stop offset="100%" stopColor="#34a853" />
          </linearGradient>
        </defs>

        <rect width="64" height="64" rx="16" fill="#ffffff" stroke="#e2e8f0" strokeWidth="1.5" />

        <path
          d="M 16 19 C 24 16, 42 16, 46 20 C 50 24, 44 30, 36 36 C 26 43, 16 46, 20 51 C 24 54, 42 53, 48 49"
          stroke={`url(#${gradId})`}
          strokeWidth="6.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        <circle cx="16" cy="19" r="4" fill="#1a73e8" />
        <circle cx="48" cy="49" r="4" fill="#34a853" />
        <circle cx="48" cy="20" r="2.75" fill="#ea4335" />
      </svg>

      {showText && (
        <span
          className={cn(
            'font-extrabold tracking-tight text-slate-900 dark:text-white leading-none',
            textClassName
          )}
          style={{ fontSize: `${Math.max(10, Math.round(size * 0.62))}px` }}
        >
          ZEVOX
        </span>
      )}
    </span>
  );
};
