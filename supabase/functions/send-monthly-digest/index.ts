import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
}

async function sendZevoxEmail(params: {
  to: string;
  toName?: string;
  subject: string;
  html: string;
  brevoTemplateId?: number;
  brevoParams?: Record<string, string>;
  emailjsTemplateId?: string;
  templateParams?: Record<string, string>;
}): Promise<{ ok: boolean; error?: string }> {
  const emailjsServiceId = (Deno.env.get('EMAILJS_SERVICE_ID') || '').trim()
  const emailjsPublicKey = (Deno.env.get('EMAILJS_PUBLIC_KEY') || '').trim()
  const emailjsPrivateKey = (Deno.env.get('EMAILJS_PRIVATE_KEY') || '').trim()
  if (emailjsServiceId && emailjsPublicKey && params.emailjsTemplateId) {
    const res = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        service_id: emailjsServiceId,
        template_id: params.emailjsTemplateId,
        user_id: emailjsPublicKey,
        ...(emailjsPrivateKey ? { accessToken: emailjsPrivateKey } : {}),
        template_params: params.templateParams || {},
      }),
    })
    const txt = await res.text().catch(() => '')
    if (res.ok) return { ok: true }
    return { ok: false, error: txt || `EmailJS error (${res.status})` }
  }

  const brevoKey = (Deno.env.get('BREVO_API_KEY') || '').trim()
  const brevoSender = (Deno.env.get('BREVO_SENDER_EMAIL') || 'contact.zevox@gmail.com').trim()
  if (brevoKey) {
    const payload: Record<string, unknown> = {
      sender: { name: 'PreScripto by Zevox', email: brevoSender },
      to: [{ email: params.to, ...(params.toName ? { name: params.toName } : {}) }],
      replyTo: { email: 'contact.zevox@gmail.com', name: 'Zevox Support' },
    }
    if (params.brevoTemplateId && Number.isFinite(params.brevoTemplateId)) {
      payload.templateId = params.brevoTemplateId
      payload.params = params.brevoParams || {}
    } else {
      payload.subject = params.subject
      payload.htmlContent = params.html
    }
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': brevoKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok) return { ok: true }
    return { ok: false, error: data?.message || `Brevo error (${res.status})` }
  }

  const gmailWebhookUrl = (Deno.env.get('GMAIL_WEBHOOK_URL') || '').trim()
  const gmailWebhookSecret = (Deno.env.get('GMAIL_WEBHOOK_SECRET') || '').trim()
  if (gmailWebhookUrl) {
    const res = await fetch(gmailWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secret: gmailWebhookSecret,
        to: params.to,
        subject: params.subject,
        html: params.html,
        fromName: 'PreScripto by Zevox',
        replyTo: 'contact.zevox@gmail.com',
      }),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok && data?.ok === true) return { ok: true }
    return { ok: false, error: data?.error || `Apps Script did not confirm send (${res.status})` }
  }

  const resendKey = (Deno.env.get('RESEND_API_KEY') || '').trim()
  const fromEmail = (Deno.env.get('RESEND_FROM_EMAIL') || 'PreScripto by Zevox <onboarding@resend.dev>').trim()
  if (!resendKey) return { ok: false, error: 'No email provider configured' }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: fromEmail,
      to: [params.to],
      reply_to: 'contact.zevox@gmail.com',
      subject: params.subject,
      html: params.html,
    }),
  })
  if (res.ok) return { ok: true }
  const errBody = await res.text().catch(() => '')
  return { ok: false, error: errBody.slice(0, 200) }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    const cronSecret = (Deno.env.get('DIGEST_CRON_SECRET') || '').trim()
    const emailjsServiceId = (Deno.env.get('EMAILJS_SERVICE_ID') || '').trim()
    const brevoKey = (Deno.env.get('BREVO_API_KEY') || '').trim()
    const gmailWebhookUrl = (Deno.env.get('GMAIL_WEBHOOK_URL') || '').trim()
    const resendKey = (Deno.env.get('RESEND_API_KEY') || '').trim()

    // Authorize either via cron secret, service-role bearer token, or superadmin user
    const authHeader = req.headers.get('Authorization') || ''
    const reqCronSecret = req.headers.get('x-cron-secret') || ''
    const isServiceBearer = serviceKey && authHeader === `Bearer ${serviceKey}`
    const isCronAuthorized = cronSecret && reqCronSecret === cronSecret

    const adminClient = createClient(supabaseUrl, serviceKey)

    if (!isServiceBearer && !isCronAuthorized) {
      if (!authHeader) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }
      const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
      const userClient = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: authHeader } },
      })
      const { data: { user } } = await userClient.auth.getUser()
      const { data: profile } = user
        ? await adminClient.from('profiles').select('is_superadmin').eq('user_id', user.id).maybeSingle()
        : { data: null }
      if (!profile?.is_superadmin) {
        return new Response(JSON.stringify({ error: 'Forbidden: SuperAdmin or Cron only' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }
    }

    if (!emailjsServiceId && !brevoKey && !gmailWebhookUrl && !resendKey) {
      return new Response(JSON.stringify({ error: 'No email provider (BREVO_API_KEY / GMAIL_WEBHOOK_URL / RESEND_API_KEY) is configured' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const body = await req.json().catch(() => ({}))
    const customHeadline = String(body?.headline || 'PreScripto Monthly Clinical Digest').trim()
    const customHighlights: string[] = Array.isArray(body?.highlights) && body.highlights.length > 0
      ? body.highlights
      : [
          'Three-tier subscription architecture (Basic Clinic, Growth Clinic, Pro Hospital) with automated quota & expiry protection.',
          'Patient QR Check-In to eliminate duplicate registrations at reception.',
          'Owner-approved OPD Billing revisions and A4/80mm clinic-branded receipts.',
          'ぴこ AI Clinical Copilot & Hospital Audit Trail for Pro Hospital workspaces.',
        ]

    const { data: clinics, error: clinicsErr } = await adminClient
      .from('clinics')
      .select('id, name, slug, contact_email, subscription_plan, subscription_status, subscription_expires_at')
      .eq('monthly_updates_opt_in', true)
      .not('contact_email', 'is', null)

    if (clinicsErr) throw clinicsErr

    let sent = 0
    const failures: Array<{ clinicId: string; error: string }> = []

    for (const c of clinics || []) {
      const to = String(c.contact_email || '').trim()
      if (!to || !to.includes('@')) continue

      const planName = String(c.subscription_plan || 'basic').toUpperCase()
      const expiryLabel = c.subscription_expires_at
        ? new Date(c.subscription_expires_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
        : 'Lifetime VIP'

      const html = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; color: #0f172a; line-height: 1.6;">
          <div style="background: linear-gradient(135deg, #0f172a, #1e1b4b); color: #ffffff; padding: 24px 28px; border-radius: 16px 16px 0 0;">
            <p style="margin: 0; font-size: 11px; letter-spacing: 0.14em; text-transform: uppercase; color: #93c5fd; font-weight: 700;">PreScripto by Zevox</p>
            <h1 style="margin: 6px 0 0; font-size: 20px; font-weight: 800;">${customHeadline}</h1>
          </div>
          <div style="border: 1px solid #e2e8f0; border-top: none; padding: 24px 28px; border-radius: 0 0 16px 16px; background: #ffffff;">
            <p style="margin-top: 0;">Hello <strong>${c.name}</strong> Team,</p>
            <p>Here is your monthly summary and latest improvements on PreScripto:</p>
            <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px 16px; margin: 16px 0;">
              <p style="margin: 0; font-size: 12px; color: #64748b;">ACTIVE PLAN &amp; VALIDITY</p>
              <p style="margin: 4px 0 0; font-size: 15px; font-weight: 700;">${planName} · Valid until ${expiryLabel}</p>
            </div>
            <p style="font-weight: 700; margin-bottom: 8px;">What's New in PreScripto:</p>
            <ul style="padding-left: 18px; margin-top: 0; color: #334155;">
              ${customHighlights.map((h) => `<li style="margin-bottom: 6px;">${h}</li>`).join('')}
            </ul>
            <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 20px 0;" />
            <p style="font-size: 12px; color: #64748b; margin-bottom: 0;">
              Need help or want to opt out of monthly digests? Reply to this email or contact <strong>contact.zevox@gmail.com</strong>.
            </p>
          </div>
        </div>
      `

      const emailjsTplId = (Deno.env.get('EMAILJS_DIGEST_TEMPLATE_ID') || '').trim()
      const brevoTplRaw = (Deno.env.get('BREVO_DIGEST_TEMPLATE_ID') || '').trim()
      const brevoTplId = brevoTplRaw ? parseInt(brevoTplRaw, 10) : undefined
      const monthLabel = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' })

      const templateVars = {
        to_email: to,
        to_name: c.name,
        clinic_name: c.name,
        plan_name: planName,
        validity_label: expiryLabel,
        month_label: monthLabel,
        contact_email: to,
        dashboard_url: `https://gokulv21.github.io/prescripto/${c.slug}/dashboard`,
        CLINIC_NAME: c.name,
        PLAN_NAME: planName,
        VALIDITY_LABEL: expiryLabel,
        MONTH_LABEL: monthLabel,
        CONTACT_EMAIL: to,
        DASHBOARD_URL: `https://gokulv21.github.io/prescripto/${c.slug}/dashboard`,
      }

      const sendRes = await sendZevoxEmail({
        to,
        toName: c.name,
        subject: `${customHeadline} — ${c.name}`,
        html,
        brevoTemplateId: brevoTplId,
        brevoParams: templateVars,
        emailjsTemplateId: emailjsTplId || undefined,
        templateParams: templateVars,
      })

      if (sendRes.ok) {
        sent += 1
      } else {
        failures.push({ clinicId: c.id, error: sendRes.error || 'Failed to send' })
      }
    }

    return new Response(
      JSON.stringify({ success: true, totalOptedIn: (clinics || []).length, sent, failures }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (err: any) {
    console.error('[send-monthly-digest]', err)
    return new Response(JSON.stringify({ error: err?.message || 'Digest error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
