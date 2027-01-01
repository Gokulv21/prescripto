import { supabase } from '@/integrations/supabase/client';

export type SubscriptionPlanId = 'trial' | 'basic' | 'growth' | 'pro';
export type PaidPlanId = 'basic' | 'growth' | 'pro';
export type BillingCycle = 'monthly' | 'yearly';

/** Toggle to true once Live Razorpay KYC keys are active in Supabase Secrets */
export const LIVE_PAYMENTS_ENABLED = false;

export interface PlanRoleLimits {
  maxOwners: number;
  maxDoctors: number;
  maxStaff: number;
}

export interface PlanDefinition {
  id: PaidPlanId;
  name: string;
  tagline: string;
  monthlyInr: number;
  yearlyInr: number;
  limits: PlanRoleLimits;
  features: string[];
}

export const SUBSCRIPTION_PLANS: PlanDefinition[] = [
  {
    id: 'basic',
    name: 'Basic Clinic',
    tagline: '1 Owner · 2 Doctors · 2 Staff — Core OPD & QR Check-In',
    monthlyInr: 499,
    yearlyInr: 4990,
    limits: { maxOwners: 1, maxDoctors: 2, maxStaff: 2 },
    features: [
      '1 Owner, 2 Doctors, 2 Staff accounts',
      'Patient Registration & QR Check-In',
      'Digital Pen & Typed Prescriptions',
      'Print Queue & TV Waiting Display',
    ],
  },
  {
    id: 'growth',
    name: 'Growth Clinic',
    tagline: '1 Owner · 5 Doctors · 5 Staff — + OPD Billing & Approvals',
    monthlyInr: 799,
    yearlyInr: 7990,
    limits: { maxOwners: 1, maxDoctors: 5, maxStaff: 5 },
    features: [
      '1 Owner, 5 Doctors, 5 Staff accounts',
      'Everything in Basic Clinic',
      'OPD Billing Desk & Owner Edit Approvals',
      'A4 & 80mm Thermal Receipts + Clinic Logo',
    ],
  },
  {
    id: 'pro',
    name: 'Pro Hospital',
    tagline: '2 Owners · 10 Doctors · 10 Staff — Full Analytics & Audit Suite',
    monthlyInr: 999,
    yearlyInr: 9990,
    limits: { maxOwners: 2, maxDoctors: 10, maxStaff: 10 },
    features: [
      '2 Owners (1 Co-Owner), 10 Doctors, 10 Staff',
      'Everything in Growth Clinic',
      'Clinical Assistant (ぴこ AI)',
      'Predictive Analytics & Hospital Audit Trail',
    ],
  },
];

export function getPlanLimits(plan?: string): PlanRoleLimits {
  if (plan === 'pro' || plan === 'trial') return { maxOwners: 2, maxDoctors: 10, maxStaff: 10 };
  if (plan === 'growth') return { maxOwners: 1, maxDoctors: 5, maxStaff: 5 };
  return { maxOwners: 1, maxDoctors: 2, maxStaff: 2 };
}

export interface SubscriptionSnapshot {
  plan: SubscriptionPlanId;
  status: string;
  expiresAt: Date | null;
  daysLeft: number | null;
  isExpired: boolean;
  isTrial: boolean;
}

export function getSubscriptionSnapshot(clinic: any): SubscriptionSnapshot {
  const rawPlan = clinic?.subscription_plan as string | undefined;
  const plan: SubscriptionPlanId =
    rawPlan === 'trial' || rawPlan === 'basic' || rawPlan === 'growth' || rawPlan === 'pro'
      ? rawPlan
      : 'basic';
  const status = String(clinic?.subscription_status || 'active');
  const rawExp = clinic?.subscription_expires_at;
  const expiresAt = rawExp ? new Date(rawExp) : null;
  const daysLeft = expiresAt ? Math.ceil((expiresAt.getTime() - Date.now()) / (1000 * 60 * 60 * 24)) : null;

  const isExpired =
    status === 'expired' ||
    status === 'cancelled' ||
    (expiresAt !== null && expiresAt.getTime() < Date.now() && Boolean(clinic?.subscription_plan));

  return {
    plan,
    status,
    expiresAt,
    daysLeft,
    isExpired,
    isTrial: plan === 'trial',
  };
}

export function isGrowthOrProFeatureUnlocked(clinic: any, roles: string[] = []): boolean {
  if (roles.includes('superadmin')) return true;
  const snap = getSubscriptionSnapshot(clinic);
  if (snap.isExpired) return false;
  return snap.plan === 'growth' || snap.plan === 'pro' || snap.plan === 'trial';
}

export function isProFeatureUnlocked(clinic: any, roles: string[] = []): boolean {
  if (roles.includes('superadmin')) return true;
  const snap = getSubscriptionSnapshot(clinic);
  if (snap.isExpired) return false;
  return snap.plan === 'pro' || snap.plan === 'trial';
}

export async function startSubscriptionCheckout(
  clinicId: string,
  plan: PaidPlanId,
  billingCycle: BillingCycle
): Promise<{ mode: 'live_redirect' | 'test_activated'; checkoutUrl?: string; expiresAt?: string }> {
  const { data, error } = await supabase.functions.invoke('create-subscription-checkout', {
    body: { clinicId, plan, billingCycle },
  });

  if (error) {
    throw new Error(error.message || 'Failed to start subscription checkout');
  }
  if (data?.error) {
    throw new Error(data.error);
  }
  return data;
}

export async function adminOverrideSubscription(
  clinicId: string,
  plan: SubscriptionPlanId,
  status: 'active' | 'trialing' | 'expired',
  days = 30
): Promise<void> {
  const { data, error } = await (supabase as any).rpc('admin_update_clinic_subscription', {
    p_clinic_id: clinicId,
    p_plan: plan,
    p_status: status,
    p_days: days,
  });
  if (error || data !== true) {
    throw new Error(error?.message || 'Failed to update subscription');
  }
}
