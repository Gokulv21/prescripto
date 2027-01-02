import { Check, Circle, ShieldCheck } from 'lucide-react';
import { PASSWORD_RULES } from '@/lib/passwordPolicy';
import { cn } from '@/lib/utils';

interface PasswordRequirementsProps {
  value?: string;
  showReuseWarning?: boolean;
  className?: string;
}

/**
 * Shared note shown under every new password field.
 * Lists the exact password rules and ticks each rule as the user types.
 */
export default function PasswordRequirements({
  value = '',
  showReuseWarning = false,
  className,
}: PasswordRequirementsProps) {
  const hasValue = value.length > 0;

  return (
    <div
      className={cn(
        'rounded-xl border border-slate-200/80 bg-slate-50/80 dark:border-white/10 dark:bg-white/[0.04] px-3 py-2.5 space-y-1.5',
        className,
      )}
    >
      <p className="text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
        <ShieldCheck className="w-3.5 h-3.5 text-primary shrink-0" />
        Password must have:
      </p>
      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1">
        {PASSWORD_RULES.map((rule) => {
          const passed = hasValue && rule.test(value);
          return (
            <li
              key={rule.key}
              className={cn(
                'flex items-center gap-1.5 text-[11px] font-medium leading-snug',
                passed
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400',
              )}
            >
              {passed ? (
                <Check className="w-3 h-3 shrink-0" />
              ) : (
                <Circle className="w-2.5 h-2.5 shrink-0 opacity-60" />
              )}
              <span>{rule.label}</span>
            </li>
          );
        })}
      </ul>
      {showReuseWarning && (
        <p className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
          Do not use the old password as the new password.
        </p>
      )}
    </div>
  );
}
