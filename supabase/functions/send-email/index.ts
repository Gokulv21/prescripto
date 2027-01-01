import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const APP_BASE_URL = 'https://gokulv21.github.io/prescripto'

const ALLOWED_ORIGIN_PATTERNS = [
  /^http:\/\/localhost(:\d+)?$/,
  /^http:\/\/127\.0\.0\.1(:\d+)?$/,
  /^capacitor:\/\/localhost$/,
  /^ionic:\/\/localhost$/,
  /^https:\/\/([a-zA-Z0-9-]+\.)?github\.io$/,
  /^https:\/\/([a-zA-Z0-9-]+\.)?vercel\.app$/,
]

function isOriginAllowed(origin: string | null): boolean {
  if (!origin) return false
  return ALLOWED_ORIGIN_PATTERNS.some((pattern) => pattern.test(origin))
}

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('origin')
  const allowed = isOriginAllowed(origin)
  return {
    'Access-Control-Allow-Origin': allowed ? (origin as string) : 'null',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  }
}

function jsonResponse(body: unknown, status: number, req: Request) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' },
  })
}

function clean(value: unknown, max = 200): string {
  return String(value ?? '').trim().slice(0, max)
}

function buildTemplateParams(body: any): Record<string, string> | null {
  const type = clean(body?.type || 'welcome', 20)
  const toEmail = clean(body?.toEmail, 254)
  const clinicName = clean(body?.clinicName, 160)
  const owner = clean(body?.ownerName, 160) || 'Clinic Owner'
  const planName = clean(body?.planName, 40).toUpperCase()
  const validityLabel = clean(body?.validityLabel, 80)
  const slug = clean(body?.slug, 80)

  if (!toEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail) || !clinicName) return null

  if (type === 'welcome') {
    const dashboardUrl = slug ? `${APP_BASE_URL}/${slug}/dashboard` : `${APP_BASE_URL}/`
    return {
      to_email: toEmail,
      logo_url: `${APP_BASE_URL}/logo.png`,
      subject: `Welcome to PreScripto by Zevox — ${clinicName}`,
      badge_text: 'WORKSPACE CONNECTED',
      headline: `Official Email Linked for ${clinicName}`,
      greeting: `Hi ${owner},`,
      intro_text: `Your official clinic email (${toEmail}) is now connected to ${clinicName} on PreScripto by Zevox.`,
      label_1: 'Clinic Workspace',
      value_1: clinicName,
      label_2: 'Active Plan',
      value_2: planName,
      label_3: 'Subscription Status',
      value_3: validityLabel || 'Active',
      extra_note:
        'You will receive important subscription notices, renewal reminders, and PreScripto feature highlights here.',
      cta_text: 'Open Clinic Dashboard →',
      cta_url: dashboardUrl,
    }
  }

  if (type === 'renewal') {
    const daysLeft = Math.max(0, Math.min(3650, Number(body?.daysLeft) || 0))
    const expiryDate = clean(body?.expiryDate, 80)
    const settingsUrl = slug ? `${APP_BASE_URL}/${slug}/settings` : `${APP_BASE_URL}/`
    return {
      to_email: toEmail,
      logo_url: `${APP_BASE_URL}/logo.png`,
      subject: `Action Needed: ${clinicName} PreScripto Plan (${daysLeft} Days Left)`,
      badge_text: 'SUBSCRIPTION RENEWAL NOTICE',
      headline: `${daysLeft} days remaining on ${planName}`,
      greeting: `Hi ${owner},`,
      intro_text: `Your ${clinicName} subscription expires on ${expiryDate}. Renew before expiry to keep your OPD queue, printing, and billing uninterrupted.`,
      label_1: 'Clinic',
      value_1: clinicName,
      label_2: 'Plan',
      value_2: planName,
      label_3: 'Expiry Date',
      value_3: expiryDate,
      extra_note:
        'All patient records, prescriptions, and invoices remain 100% safely preserved even if a plan expires.',
      cta_text: 'Renew Subscription Now →',
      cta_url: settingsUrl,
    }
  }

  if (type === 'digest') {
    const monthLabel = clean(body?.monthLabel, 60) || 'Monthly'
    const extraNote = clean(body?.extraNote, 500) ||
      'Highlights: Patient QR Check-In, Owner-Approved OPD Billing, and ぴこ AI Clinical Copilot.'
    const dashboardUrl = slug ? `${APP_BASE_URL}/${slug}/dashboard` : `${APP_BASE_URL}/`
    return {
      to_email: toEmail,
      logo_url: `${APP_BASE_URL}/logo.png`,
      subject: `${clinicName} — ${monthLabel} PreScripto Summary`,
      badge_text: `MONTHLY DIGEST · ${monthLabel.toUpperCase()}`,
      headline: `Your ${monthLabel} overview for ${clinicName}`,
      greeting: `Hi ${owner},`,
      intro_text:
        'Thank you for running your outpatient practice on PreScripto by Zevox. Here is your monthly workspace summary.',
      label_1: 'Clinic',
      value_1: clinicName,
      label_2: 'Active Plan',
      value_2: planName,
      label_3: 'Validity',
      value_3: validityLabel || 'Active',
      extra_note: extraNote,
      cta_text: 'Open Clinic Dashboard →',
      cta_url: dashboardUrl,
    }
  }

  return null
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    const origin = req.headers.get('origin')
    if (origin && !isOriginAllowed(origin)) return new Response('Forbidden origin', { status: 403 })
    return new Response('ok', { headers: getCorsHeaders(req) })
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, req)
  }

  const origin = req.headers.get('origin')
  if (origin && !isOriginAllowed(origin)) {
    return jsonResponse({ ok: false, error: 'Access denied: Unauthorized domain origin.' }, 403, req)
  }

  try {
    const authHeader = req.headers.get('Authorization') || ''
    if (!authHeader) {
      return jsonResponse({ ok: false, error: 'Unauthorized' }, 401, req)
    }

    const callerClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authHeader } } }
    )
    const { data: { user }, error: userError } = await callerClient.auth.getUser()
    if (userError || !user) {
      return jsonResponse({ ok: false, error: 'Unauthorized' }, 401, req)
    }

    const adminClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    const body = await req.json().catch(() => ({}))
    const type = clean(body?.type || 'welcome', 20)

    if (type === 'universal') {
      return jsonResponse({ ok: false, error: 'Unsupported email type.' }, 400, req)
    }

    const params = buildTemplateParams(body)
    if (!params) {
      return jsonResponse({ ok: false, error: 'Invalid email request.' }, 400, req)
    }

    const { data: callerProfile } = await adminClient
      .from('profiles')
      .select('user_id, email, role, is_superadmin, clinic_id')
      .eq('user_id', user.id)
      .maybeSingle()

    if (!callerProfile) {
      return jsonResponse({ ok: false, error: 'Forbidden' }, 403, req)
    }

    const isSuper =
      callerProfile.is_superadmin === true ||
      String(callerProfile.role || '').toLowerCase() === 'superadmin'

    const slug = clean(body?.slug, 80)
    if (!isSuper) {
      if (!slug) {
        return jsonResponse({ ok: false, error: 'Forbidden' }, 403, req)
      }
      const { data: clinicRow } = await adminClient
        .from('clinics')
        .select('id, owner_id, contact_email')
        .eq('slug', slug)
        .maybeSingle()

      if (!clinicRow) {
        return jsonResponse({ ok: false, error: 'Clinic not found.' }, 404, req)
      }

      const isOwner =
        clinicRow.owner_id === user.id ||
        (callerProfile.clinic_id === clinicRow.id && String(callerProfile.role || '').toLowerCase() === 'owner')

      if (!isOwner) {
        return jsonResponse({ ok: false, error: 'Forbidden: clinic owner access required.' }, 403, req)
      }

      const toEmail = params.to_email.toLowerCase()
      const allowedEmails = [
        String(clinicRow.contact_email || '').toLowerCase(),
        String(callerProfile.email || '').toLowerCase(),
      ].filter(Boolean)
      if (!allowedEmails.includes(toEmail)) {
        return jsonResponse({ ok: false, error: 'Forbidden: email must match the clinic contact email.' }, 403, req)
      }
    }

    const serviceId = (Deno.env.get('EMAILJS_SERVICE_ID') || '').trim()
    const templateId = (Deno.env.get('EMAILJS_TEMPLATE_ID') || '').trim()
    const publicKey = (Deno.env.get('EMAILJS_PUBLIC_KEY') || '').trim()
    const privateKey = (Deno.env.get('EMAILJS_PRIVATE_KEY') || '').trim()

    if (!serviceId || !templateId || (!publicKey && !privateKey)) {
      return jsonResponse({ ok: false, error: 'Email service is not configured on the server.' }, 200, req)
    }

    const emailRes = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        service_id: serviceId,
        template_id: templateId,
        user_id: publicKey || undefined,
        accessToken: privateKey || undefined,
        template_params: params,
      }),
    })

    if (!emailRes.ok) {
      const errText = await emailRes.text().catch(() => '')
      console.error('[send-email] provider error:', emailRes.status, errText.slice(0, 300))
      return jsonResponse({ ok: false, error: `Email provider rejected the request (${emailRes.status})` }, 502, req)
    }

    return jsonResponse({ ok: true }, 200, req)
  } catch (err: any) {
    console.error('[send-email]', err?.message || err)
    return jsonResponse({ ok: false, error: 'Email delivery failed.' }, 500, req)
  }
})
