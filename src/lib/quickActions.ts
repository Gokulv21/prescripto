import {
  ClipboardPlus,
  Stethoscope,
  Printer,
  Tv,
  Receipt,
  CalendarCheck,
  Users,
  BarChart3,
  User,
  Settings,
  UserCog,
  Info,
  HelpCircle,
  type LucideIcon,
} from 'lucide-react';

export type QuickActionId =
  | 'patient_entry'
  | 'consultation'
  | 'checkout_desk'
  | 'appointments'
  | 'billing'
  | 'tv_display'
  | 'patients'
  | 'analytics'
  | 'profile'
  | 'settings'
  | 'user_mgmt'
  | 'about'
  | 'help';

export type QuickActionRole = 'staff' | 'doctor' | 'superadmin' | 'owner';

export interface QuickActionItem {
  id: QuickActionId;
  label: string;
  desc: string;
  icon: LucideIcon;
  path: string;
  roles: readonly QuickActionRole[];
  color: string;
  defaultEnabled: boolean;
}

export const QUICK_ACTION_CATALOG: QuickActionItem[] = [
  {
    id: 'patient_entry',
    label: 'Patient Entry',
    desc: 'Register & vitals',
    icon: ClipboardPlus,
    path: '../nurse',
    roles: ['staff', 'doctor', 'superadmin', 'owner'],
    color: 'text-blue-500 bg-blue-500/10',
    defaultEnabled: true,
  },
  {
    id: 'consultation',
    label: 'Consultation',
    desc: 'Active queue & Rx',
    icon: Stethoscope,
    path: '../consultation',
    roles: ['doctor', 'superadmin', 'owner'],
    color: 'text-indigo-500 bg-indigo-500/10',
    defaultEnabled: true,
  },
  {
    id: 'checkout_desk',
    label: 'Checkout Desk',
    desc: 'Print Rx & OPD billing',
    icon: Printer,
    path: '../print',
    roles: ['staff', 'doctor', 'superadmin', 'owner'],
    color: 'text-amber-500 bg-amber-500/10',
    defaultEnabled: true,
  },
  {
    id: 'appointments',
    label: 'Appointments',
    desc: 'Bookings & doctor shifts',
    icon: CalendarCheck,
    path: '../appointments',
    roles: ['staff', 'doctor', 'superadmin', 'owner'],
    color: 'text-violet-500 bg-violet-500/10',
    defaultEnabled: true,
  },
  {
    id: 'billing',
    label: 'Billing',
    desc: 'OPD invoices & receipts',
    icon: Receipt,
    path: '../billing',
    roles: ['staff', 'doctor', 'superadmin', 'owner'],
    color: 'text-rose-500 bg-rose-500/10',
    defaultEnabled: true,
  },
  {
    id: 'tv_display',
    label: 'TV Display',
    desc: 'Waiting room screen',
    icon: Tv,
    path: '../display',
    roles: ['staff', 'doctor', 'superadmin', 'owner'],
    color: 'text-emerald-500 bg-emerald-500/10',
    defaultEnabled: true,
  },
  {
    id: 'patients',
    label: 'Patients',
    desc: 'Directory & Rx history',
    icon: Users,
    path: '../patients',
    roles: ['doctor', 'staff', 'superadmin', 'owner'],
    color: 'text-cyan-500 bg-cyan-500/10',
    defaultEnabled: false,
  },
  {
    id: 'analytics',
    label: 'Analytics',
    desc: 'Clinic insights & reports',
    icon: BarChart3,
    path: '../analytics',
    roles: ['superadmin', 'owner'],
    color: 'text-teal-500 bg-teal-500/10',
    defaultEnabled: false,
  },
  {
    id: 'profile',
    label: 'Profile',
    desc: 'Doctor & account details',
    icon: User,
    path: '../profile',
    roles: ['doctor', 'superadmin', 'owner'],
    color: 'text-sky-500 bg-sky-500/10',
    defaultEnabled: false,
  },
  {
    id: 'settings',
    label: 'Settings',
    desc: 'Clinic & app preferences',
    icon: Settings,
    path: '../settings',
    roles: ['doctor', 'superadmin', 'owner'],
    color: 'text-slate-600 bg-slate-500/10 dark:text-slate-300',
    defaultEnabled: false,
  },
  {
    id: 'user_mgmt',
    label: 'User Mgmt',
    desc: 'Staff, doctors & roles',
    icon: UserCog,
    path: '../users',
    roles: ['superadmin', 'owner'],
    color: 'text-purple-500 bg-purple-500/10',
    defaultEnabled: false,
  },
  {
    id: 'about',
    label: 'About',
    desc: 'PreScripto & ぴこ AI info',
    icon: Info,
    path: '../about',
    roles: ['staff', 'doctor', 'superadmin', 'owner'],
    color: 'text-blue-600 bg-blue-600/10',
    defaultEnabled: false,
  },
  {
    id: 'help',
    label: 'Help',
    desc: 'Guides & support',
    icon: HelpCircle,
    path: '../help',
    roles: ['staff', 'doctor', 'superadmin', 'owner'],
    color: 'text-orange-500 bg-orange-500/10',
    defaultEnabled: false,
  },
];

export const DEFAULT_QUICK_ACTION_IDS: QuickActionId[] = QUICK_ACTION_CATALOG
  .filter((item) => item.defaultEnabled)
  .map((item) => item.id);

export const QUICK_ACTIONS_CHANGED_EVENT = 'prescripto-quick-actions-changed';

function getStorageKey(clinicId?: string | null, userId?: string | null): string {
  return `prescripto_quick_actions:${clinicId || 'default'}:${userId || 'anon'}`;
}

export function getSavedQuickActionIds(
  clinicId?: string | null,
  userId?: string | null
): QuickActionId[] {
  try {
    const raw = localStorage.getItem(getStorageKey(clinicId, userId));
    if (!raw) return DEFAULT_QUICK_ACTION_IDS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_QUICK_ACTION_IDS;
    const validIds = new Set(QUICK_ACTION_CATALOG.map((item) => item.id));
    return parsed.filter((id): id is QuickActionId => validIds.has(id));
  } catch {
    return DEFAULT_QUICK_ACTION_IDS;
  }
}

export function saveQuickActionIds(
  ids: QuickActionId[],
  clinicId?: string | null,
  userId?: string | null
): void {
  try {
    localStorage.setItem(getStorageKey(clinicId, userId), JSON.stringify(ids));
    window.dispatchEvent(new CustomEvent(QUICK_ACTIONS_CHANGED_EVENT));
  } catch {
    // ignore storage quota errors
  }
}
