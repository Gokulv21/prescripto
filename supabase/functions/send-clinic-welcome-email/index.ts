import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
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
}): Promise<{ ok: boolean; error?: string; id?: string }> {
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
    if (res.ok) return { ok: true, id: `emailjs_${Date.now()}` }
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
    if (res.ok) return { ok: true, id: data?.messageId || 'brevo' }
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
    if (res.ok && data?.ok === true) return { ok: true, id: data?.id || 'gmail_apps_script' }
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
  const resData = await res.json().catch(() => ({}))
  if (res.ok) return { ok: true, id: resData?.id }
  return { ok: false, error: resData?.message || 'Resend rejected request' }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    const emailjsServiceId = (Deno.env.get('EMAILJS_SERVICE_ID') || '').trim()
    const brevoKey = (Deno.env.get('BREVO_API_KEY') || '').trim()
    const gmailWebhookUrl = (Deno.env.get('GMAIL_WEBHOOK_URL') || '').trim()
    const resendKey = (Deno.env.get('RESEND_API_KEY') || '').trim()

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    })
    const adminClient = createClient(supabaseUrl, serviceKey)

    const { data: { user }, error: authErr } = await userClient.auth.getUser()
    if (authErr || !user) {
      return new Response(JSON.stringify({ error: 'Invalid session' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const { clinicId } = await req.json()
    if (!clinicId) {
      return new Response(JSON.stringify({ error: 'clinicId is required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const [{ data: profile }, { data: clinic }] = await Promise.all([
      adminClient.from('profiles').select('full_name, clinic_id, role, is_superadmin').eq('user_id', user.id).maybeSingle(),
      adminClient
        .from('clinics')
        .select('id, name, slug, owner_id, contact_email, subscription_plan, subscription_expires_at')
        .eq('id', clinicId)
        .single(),
    ])

    const isOwner =
      profile?.is_superadmin === true ||
      clinic?.owner_id === user.id ||
      (profile?.clinic_id === clinicId && profile?.role === 'owner')

    if (!isOwner || !clinic) {
      return new Response(JSON.stringify({ error: 'Forbidden' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const toEmail = String(clinic.contact_email || '').trim().toLowerCase()
    if (!toEmail || !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(toEmail)) {
      return new Response(JSON.stringify({ error: 'No valid contact_email saved on clinic' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    if (!emailjsServiceId && !brevoKey && !gmailWebhookUrl && !resendKey) {
      return new Response(JSON.stringify({ skipped: true, reason: 'Email provider not configured' }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const planName = String(clinic.subscription_plan || 'pro').toUpperCase()
    const validityLabel = clinic.subscription_expires_at
      ? `Valid until ${new Date(clinic.subscription_expires_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`
      : 'Lifetime VIP Access'
    const ownerDisplay = profile?.full_name || 'Clinic Owner'

    const html = `
      <!DOCTYPE html>
      <html>
        <body style="margin:0;padding:32px 16px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a;">
          <table width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;margin:0 auto;">
            <tr>
              <td style="padding:0 8px 18px 8px;font-size:17px;font-weight:800;color:#0f172a;">
                PreScripto <span style="font-size:11px;font-weight:700;color:#2563eb;text-transform:uppercase;letter-spacing:0.08em;margin-left:6px;">by Zevox</span>
              </td>
            </tr>
            <tr>
              <td style="background:#ffffff;border-radius:20px;border:1px solid #e2e8f0;overflow:hidden;">
                <div style="height:4px;background:linear-gradient(90deg,#2563eb,#6366f1,#0ea5e9);"></div>
                <table width="100%" cellpadding="0" cellspacing="0" style="padding:32px;">
                  <tr>
                    <td>
                      <p style="margin:0 0 6px 0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#2563eb;">
                        Welcome to PreScripto
                      </p>
                      <h1 style="margin:0 0 14px 0;font-size:22px;font-weight:800;color:#0f172a;">
                        Official Email Connected for ${clinic.name}
                      </h1>
                      <p style="margin:0 0 20px 0;font-size:14px;line-height:1.65;color:#475569;">
                        Hi <strong>${ownerDisplay}</strong>, your official clinic email (<strong>${toEmail}</strong>) is now verified and linked to <strong>${clinic.name}</strong>.
                      </p>
                      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:16px;margin-bottom:22px;font-size:13px;">
                        <p style="margin:0 0 6px 0;"><strong>Clinic Workspace:</strong> ${clinic.name}</p>
                        <p style="margin:0 0 6px 0;"><strong>Active Plan:</strong> ${planName}</p>
                        <p style="margin:0;"><strong>Subscription Status:</strong> ${validityLabel}</p>
                      </div>
                      <p style="margin:0 0 22px 0;font-size:13px;line-height:1.6;color:#475569;">
                        You will receive billing receipts, subscription renewal alerts, and monthly PreScripto feature digests at this address.
                      </p>
                      <a href="https://gokulv21.github.io/prescripto/" style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;font-size:13px;font-weight:700;padding:12px 22px;border-radius:10px;">
                        Open Clinic Dashboard →
                      </a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 12px 0 12px;font-size:11px;color:#94a3b8;text-align:center;">
                © 2026 Zevox Enterprise Systems · Support: contact.zevox@gmail.com
              </td>
            </tr>
          </table>
        </body>
      </html>
    `

    const emailjsTplId = (Deno.env.get('EMAILJS_WELCOME_TEMPLATE_ID') || '').trim()
    const brevoTplRaw = (Deno.env.get('BREVO_WELCOME_TEMPLATE_ID') || '').trim()
    const brevoTplId = brevoTplRaw ? parseInt(brevoTplRaw, 10) : undefined

    const templateVars = {
      to_email: toEmail,
      to_name: ownerDisplay,
      clinic_name: clinic.name,
      owner_name: ownerDisplay,
      plan_name: planName,
      validity_label: validityLabel,
      contact_email: toEmail,
      dashboard_url: 'https://gokulv21.github.io/prescripto/',
      CLINIC_NAME: clinic.name,
      OWNER_NAME: ownerDisplay,
      PLAN_NAME: planName,
      VALIDITY_LABEL: validityLabel,
      CONTACT_EMAIL: toEmail,
      DASHBOARD_URL: 'https://gokulv21.github.io/prescripto/',
    }

    const sendRes = await sendZevoxEmail({
      to: toEmail,
      toName: ownerDisplay,
      subject: `Welcome to PreScripto by Zevox — ${clinic.name}`,
      html,
      brevoTemplateId: brevoTplId,
      brevoParams: templateVars,
      emailjsTemplateId: emailjsTplId || undefined,
      templateParams: templateVars,
    })

    if (!sendRes.ok) {
      return new Response(JSON.stringify({ sent: false, error: sendRes.error }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    return new Response(JSON.stringify({ sent: true, id: sendRes.id }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err?.message || 'Unexpected error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
