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

const APP_BASE_URL = 'https://gokulv21.github.io/prescripto';

export function isEmailJsConfigured(): boolean {
  const serviceId = (import.meta.env.VITE_EMAILJS_SERVICE_ID || '').trim();
  const templateId = (import.meta.env.VITE_EMAILJS_TEMPLATE_ID || '').trim();
  const publicKey = (import.meta.env.VITE_EMAILJS_PUBLIC_KEY || '').trim();
  return Boolean(serviceId && templateId && publicKey);
}

export async function sendUniversalEmail(
  params: UniversalEmailParams
): Promise<{ ok: boolean; error?: string }> {
  const serviceId = (import.meta.env.VITE_EMAILJS_SERVICE_ID || '').trim();
  const templateId = (import.meta.env.VITE_EMAILJS_TEMPLATE_ID || '').trim();
  const publicKey = (import.meta.env.VITE_EMAILJS_PUBLIC_KEY || '').trim();

  if (!serviceId || !templateId || !publicKey) {
    return { ok: false, error: 'EmailJS environment variables are not configured.' };
  }

  try {
    const res = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        service_id: serviceId,
        template_id: templateId,
        user_id: publicKey,
        template_params: {
          logo_url: `${APP_BASE_URL}/logo.png`,
          ...params,
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false, error: errText || `EmailJS error (${res.status})` };
    }

    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error while sending email' };
  }
}

export async function sendClinicWelcomeEmail(opts: {
  toEmail: string;
  clinicName: string;
  ownerName?: string;
  planName: string;
  validityLabel: string;
  slug?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const owner = opts.ownerName?.trim() || 'Clinic Owner';
  const dashboardUrl = opts.slug ? `${APP_BASE_URL}/${opts.slug}/dashboard` : `${APP_BASE_URL}/`;
  return sendUniversalEmail({
    to_email: opts.toEmail,
    subject: `Welcome to PreScripto by Zevox — ${opts.clinicName}`,
    badge_text: 'WORKSPACE CONNECTED',
    headline: `Official Email Linked for ${opts.clinicName}`,
    greeting: `Hi ${owner},`,
    intro_text: `Your official clinic email (${opts.toEmail}) is now connected to ${opts.clinicName} on PreScripto by Zevox.`,
    label_1: 'Clinic Workspace',
    value_1: opts.clinicName,
    label_2: 'Active Plan',
    value_2: opts.planName.toUpperCase(),
    label_3: 'Subscription Status',
    value_3: opts.validityLabel,
    extra_note:
      'You will receive important subscription notices, renewal reminders, and PreScripto feature highlights here.',
    cta_text: 'Open Clinic Dashboard →',
    cta_url: dashboardUrl,
  });
}

export async function sendRenewalReminderEmail(opts: {
  toEmail: string;
  clinicName: string;
  ownerName?: string;
  planName: string;
  daysLeft: number;
  expiryDate: string;
  slug?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const owner = opts.ownerName?.trim() || 'Clinic Owner';
  const settingsUrl = opts.slug ? `${APP_BASE_URL}/${opts.slug}/settings` : `${APP_BASE_URL}/`;
  return sendUniversalEmail({
    to_email: opts.toEmail,
    subject: `Action Needed: ${opts.clinicName} PreScripto Plan (${opts.daysLeft} Days Left)`,
    badge_text: 'SUBSCRIPTION RENEWAL NOTICE',
    headline: `${opts.daysLeft} days remaining on ${opts.planName.toUpperCase()}`,
    greeting: `Hi ${owner},`,
    intro_text: `Your ${opts.clinicName} subscription expires on ${opts.expiryDate}. Renew before expiry to keep your OPD queue, printing, and billing uninterrupted.`,
    label_1: 'Clinic',
    value_1: opts.clinicName,
    label_2: 'Plan',
    value_2: opts.planName.toUpperCase(),
    label_3: 'Expiry Date',
    value_3: opts.expiryDate,
    extra_note:
      'All patient records, prescriptions, and invoices remain 100% safely preserved even if a plan expires.',
    cta_text: 'Renew Subscription Now →',
    cta_url: settingsUrl,
  });
}

export async function sendMonthlyDigestEmail(opts: {
  toEmail: string;
  clinicName: string;
  ownerName?: string;
  planName: string;
  validityLabel: string;
  monthLabel: string;
  extraNote?: string;
  slug?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const owner = opts.ownerName?.trim() || 'Doctor & Team';
  const dashboardUrl = opts.slug ? `${APP_BASE_URL}/${opts.slug}/dashboard` : `${APP_BASE_URL}/`;
  return sendUniversalEmail({
    to_email: opts.toEmail,
    subject: `${opts.clinicName} — ${opts.monthLabel} PreScripto Summary`,
    badge_text: `MONTHLY DIGEST · ${opts.monthLabel.toUpperCase()}`,
    headline: `Your ${opts.monthLabel} overview for ${opts.clinicName}`,
    greeting: `Hi ${owner},`,
    intro_text:
      'Thank you for running your outpatient practice on PreScripto by Zevox. Here is your monthly workspace summary.',
    label_1: 'Clinic',
    value_1: opts.clinicName,
    label_2: 'Active Plan',
    value_2: opts.planName.toUpperCase(),
    label_3: 'Validity',
    value_3: opts.validityLabel,
    extra_note:
      opts.extraNote ||
      'Highlights: Patient QR Check-In, Owner-Approved OPD Billing, and ぴこ AI Clinical Copilot.',
    cta_text: 'Open Clinic Dashboard →',
    cta_url: dashboardUrl,
  });
}
