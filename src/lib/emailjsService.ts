import { supabase } from '@/integrations/supabase/client';

export interface UniversalEmailParams {
  to_email: string;
  logo_url?: string;
  subject: string;
  badge_text: string;
  headline: string;
  greeting: string;
  intro_text: string;
  label_1: string;
  value_1: string;
  label_2: string;
  value_2: string;
  label_3: string;
  value_3: string;
  extra_note: string;
  cta_text: string;
  cta_url: string;
}

/**
 * Email delivery now runs through the server-side `send-email` edge function.
 * No provider keys are bundled into the browser anymore.
 */
export function isEmailJsConfigured(): boolean {
  return true;
}

type EmailRequest =
  | {
      type: 'welcome';
      toEmail: string;
      clinicName: string;
      ownerName?: string;
      planName: string;
      validityLabel: string;
      slug?: string;
    }
  | {
      type: 'renewal';
      toEmail: string;
      clinicName: string;
      ownerName?: string;
      planName: string;
      daysLeft: number;
      expiryDate: string;
      slug?: string;
    }
  | {
      type: 'digest';
      toEmail: string;
      clinicName: string;
      ownerName?: string;
      planName: string;
      validityLabel: string;
      monthLabel: string;
      extraNote?: string;
      slug?: string;
    };

async function invokeEmailFunction(
  payload: EmailRequest
): Promise<{ ok: boolean; error?: string }> {
  try {
    const { data, error } = await supabase.functions.invoke('send-email', {
      body: payload,
    });
    if (error) {
      let detail = error.message || 'Email request failed';
      try {
        const ctxBody = await (error as any).context?.json?.();
        if (ctxBody?.error) detail = ctxBody.error;
      } catch {
        // ignore parse errors
      }
      return { ok: false, error: detail };
    }
    if (data?.ok === false) {
      return { ok: false, error: data?.error || 'Email delivery failed' };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error while sending email' };
  }
}

export async function sendUniversalEmail(
  params: UniversalEmailParams
): Promise<{ ok: boolean; error?: string }> {
  try {
    const { data, error } = await supabase.functions.invoke('send-email', {
      body: { type: 'universal', params },
    });
    if (error) {
      let detail = error.message || 'Email request failed';
      try {
        const ctxBody = await (error as any).context?.json?.();
        if (ctxBody?.error) detail = ctxBody.error;
      } catch {
        // ignore parse errors
      }
      return { ok: false, error: detail };
    }
    if (data?.ok === false) {
      return { ok: false, error: data?.error || 'Email delivery failed' };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error while sending email' };
  }
}

export function sendClinicWelcomeEmail(opts: {
  toEmail: string;
  clinicName: string;
  ownerName?: string;
  planName: string;
  validityLabel: string;
  slug?: string;
}): Promise<{ ok: boolean; error?: string }> {
  return invokeEmailFunction({
    type: 'welcome',
    toEmail: opts.toEmail,
    clinicName: opts.clinicName,
    ownerName: opts.ownerName,
    planName: opts.planName,
    validityLabel: opts.validityLabel,
    slug: opts.slug,
  });
}

export function sendRenewalReminderEmail(opts: {
  toEmail: string;
  clinicName: string;
  ownerName?: string;
  planName: string;
  daysLeft: number;
  expiryDate: string;
  slug?: string;
}): Promise<{ ok: boolean; error?: string }> {
  return invokeEmailFunction({
    type: 'renewal',
    toEmail: opts.toEmail,
    clinicName: opts.clinicName,
    ownerName: opts.ownerName,
    planName: opts.planName,
    daysLeft: opts.daysLeft,
    expiryDate: opts.expiryDate,
    slug: opts.slug,
  });
}

export function sendMonthlyDigestEmail(opts: {
  toEmail: string;
  clinicName: string;
  ownerName?: string;
  planName: string;
  validityLabel: string;
  monthLabel: string;
  extraNote?: string;
  slug?: string;
}): Promise<{ ok: boolean; error?: string }> {
  return invokeEmailFunction({
    type: 'digest',
    toEmail: opts.toEmail,
    clinicName: opts.clinicName,
    ownerName: opts.ownerName,
    planName: opts.planName,
    validityLabel: opts.validityLabel,
    monthLabel: opts.monthLabel,
    extraNote: opts.extraNote,
    slug: opts.slug,
  });
}
