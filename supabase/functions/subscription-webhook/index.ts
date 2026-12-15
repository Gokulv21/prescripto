import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

async function verifyHmacSha256(secret: string, body: string, signature: string): Promise<boolean> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(body))
  const expectedHex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  return expectedHex.toLowerCase() === signature.trim().toLowerCase()
}

serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 })
  }

  try {
    const rawBody = await req.text()
    const webhookSecret = (Deno.env.get('SUBSCRIPTION_WEBHOOK_SECRET') || '').trim()
    const rzpSig = req.headers.get('x-razorpay-signature') || req.headers.get('x-webhook-signature') || ''

    if (!webhookSecret) {
      return new Response(JSON.stringify({ error: 'Webhook secret is not configured' }), { status: 500 })
    }

    const ok = await verifyHmacSha256(webhookSecret, rawBody, rzpSig)
    if (!ok) {
      return new Response(JSON.stringify({ error: 'Invalid webhook signature' }), { status: 401 })
    }

    const payload = JSON.parse(rawBody)
    const eventType = String(payload?.event || '')
    if (eventType !== 'payment_link.paid') {
      return new Response(JSON.stringify({ ignored: true, reason: `Unhandled event ${eventType}` }), { status: 200 })
    }

    const linkEntity = payload?.payload?.payment_link?.entity
    if (!linkEntity?.id || linkEntity.status !== 'paid') {
      return new Response(JSON.stringify({ error: 'Paid payment-link details are missing or not paid.' }), { status: 400 })
    }

    const externalEventId = String(linkEntity.id)
    const notes = linkEntity.notes || {}

    const clinicId = notes?.clinic_id
    const rawPlan = String(notes?.plan || '').toLowerCase()
    if (!['basic', 'growth', 'pro'].includes(rawPlan)) {
      return new Response(JSON.stringify({ ignored: true, reason: `Invalid plan ${rawPlan}` }), { status: 400 })
    }
    const plan = rawPlan
    const billingCycle = notes?.billing_cycle
    if (!['monthly', 'yearly'].includes(billingCycle)) {
      return new Response(JSON.stringify({ error: 'Invalid billing cycle in payment link.' }), { status: 400 })
    }
    const PLAN_PRICE_INR: Record<string, { monthly: number; yearly: number }> = {
      basic: { monthly: 499, yearly: 4990 },
      growth: { monthly: 799, yearly: 7990 },
      pro: { monthly: 999, yearly: 9990 },
    }
    const expectedInr = billingCycle === 'yearly' ? PLAN_PRICE_INR[plan].yearly : PLAN_PRICE_INR[plan].monthly
    const days = billingCycle === 'yearly' ? 365 : 30
    const amountPaise = Number(linkEntity.amount_paid)
    const amountRaw = amountPaise / 100

    if (linkEntity.currency !== 'INR' || amountPaise !== expectedInr * 100) {
      return new Response(JSON.stringify({ error: 'Payment amount or currency does not match the selected plan.' }), { status: 400 })
    }

    if (!clinicId) {
      return new Response(JSON.stringify({ ignored: true, reason: 'Missing clinic_id in notes' }), { status: 200 })
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') || ''
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
    if (!supabaseUrl || !serviceRoleKey) {
      return new Response(JSON.stringify({ error: 'Subscription database is not configured.' }), { status: 500 })
    }
    const adminClient = createClient(supabaseUrl, serviceRoleKey)
    const { data, error } = await adminClient.rpc('apply_subscription_payment', {
      p_clinic_id: clinicId,
      p_plan: plan,
      p_days: days,
      p_provider: 'razorpay',
      p_event_type: eventType,
      p_external_event_id: externalEventId,
      p_amount: amountRaw,
      p_raw_payload: payload,
    })
    if (error) throw error

    return new Response(JSON.stringify({ received: true, clinicId, plan, ...data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (err: any) {
    console.error('[subscription-webhook]', err)
    return new Response(JSON.stringify({ error: err?.message || 'Webhook error' }), { status: 500 })
  }
})
