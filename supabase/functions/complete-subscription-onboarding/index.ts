import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

async function verifyRazorpaySignature(secret: string, orderId: string, paymentId: string, signature: string): Promise<boolean> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const payload = `${orderId}|${paymentId}`
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(payload))
  const expectedHex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  return expectedHex.toLowerCase() === signature.trim().toLowerCase()
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || `clinic-${Date.now().toString().slice(-4)}`
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const body = await req.json()
    const adminClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // Mode A: Live Username Availability Check
    if (body?.checkUsernameOnly) {
      const rawUser = String(body.username || '').trim().toLowerCase()
      const cleanUser = rawUser.replace(/\s+/g, '')
      if (cleanUser.length < 3) {
        return new Response(JSON.stringify({ available: false, reason: 'Username must be at least 3 characters.' }), {
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }
      if (!/^[a-z0-9._@-]+$/.test(cleanUser)) {
        return new Response(JSON.stringify({ available: false, reason: 'Use only letters, numbers, dots, underscores, or hyphens.' }), {
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }
      const targetEmail = cleanUser.includes('@') ? cleanUser : `${cleanUser}@prescripto.app`
      const { data: existingProf } = await adminClient
        .from('profiles')
        .select('user_id')
        .ilike('email', targetEmail)
        .limit(1)
        .maybeSingle()

      return new Response(
        JSON.stringify({ available: !existingProf, reason: existingProf ? 'Username is already taken.' : 'Username is available!' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const {
      plan,
      billingCycle = 'monthly',
      paymentId,
      orderId,
      signature,
      clinicName,
      clinicAddress,
      clinicPhone,
      clinicWebsite,
      ownerName,
      ownerRegId,
      username,
      email,
      password,
    } = body

    if (!['basic', 'growth', 'pro'].includes(plan)) {
      return new Response(JSON.stringify({ error: 'Invalid subscription plan' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const rawLogin = String(username || email || '').trim().toLowerCase().replace(/\s+/g, '')
    const rawPassword = typeof password === 'string' ? password : ''
    if (!clinicName?.trim() || !ownerName?.trim() || rawLogin.length < 3 || rawPassword.length < 8) {
      return new Response(
        JSON.stringify({ error: 'Clinic name, owner name, username (min 3 chars), and password (min 8 chars) are required.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    if (rawPassword.length > 72 || !/[a-z]/.test(rawPassword) || !/[A-Z]/.test(rawPassword) || !/[0-9]/.test(rawPassword)) {
      return new Response(
        JSON.stringify({ error: 'Password must be 8-72 characters and include uppercase, lowercase and a number.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    if (!/^[a-z0-9._@-]+$/.test(rawLogin)) {
      return new Response(
        JSON.stringify({ error: 'Username can only contain letters, numbers, dots, underscores, or hyphens.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const authEmail = rawLogin.includes('@') && rawLogin.includes('.') ? rawLogin : `${rawLogin.replace(/@.*/, '')}@prescripto.app`

    const PLAN_PRICING_INR: Record<string, { monthly: number; yearly: number }> = {
      basic: { monthly: 499, yearly: 4990 },
      growth: { monthly: 799, yearly: 7990 },
      pro: { monthly: 999, yearly: 9990 },
    }
    if (billingCycle !== 'monthly' && billingCycle !== 'yearly') {
      return new Response(JSON.stringify({ error: 'Invalid billing cycle' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }
    const expectedAmountInr = billingCycle === 'yearly' ? PLAN_PRICING_INR[plan].yearly : PLAN_PRICING_INR[plan].monthly
    const expectedPaise = expectedAmountInr * 100

    const rzpKey = (Deno.env.get('RAZORPAY_KEY_ID') || '').trim()
    const rzpSecret = (Deno.env.get('RAZORPAY_KEY_SECRET') || '').trim()
    const allowSimulator = Deno.env.get('APP_ENV') === 'staging'
      && Deno.env.get('ALLOW_TEST_SIMULATOR') === 'true'
    const isTestPayment = String(paymentId || '').startsWith('pay_test_')

    if (isTestPayment && (!allowSimulator || !String(orderId || '').startsWith('order_test_'))) {
      return new Response(JSON.stringify({ error: 'Simulated payments are disabled in production.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    if (!isTestPayment) {
      if (!rzpSecret || !rzpKey || !paymentId || !orderId || !signature) {
        return new Response(JSON.stringify({ error: 'Payment verification is not configured or missing paymentId.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }

      const valid = await verifyRazorpaySignature(rzpSecret, orderId, paymentId, signature)
      if (!valid) {
        return new Response(JSON.stringify({ error: 'Payment signature verification failed.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }

      const authBasic = btoa(`${rzpKey}:${rzpSecret}`)
      const orderRes = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}`, {
        headers: { Authorization: `Basic ${authBasic}` },
      })
      const orderData = await orderRes.json()
      if (!orderRes.ok || orderData?.id !== orderId || orderData?.currency !== 'INR'
        || Number(orderData?.amount) !== expectedPaise
        || orderData?.notes?.plan !== plan
        || orderData?.notes?.billing_cycle !== billingCycle) {
        return new Response(JSON.stringify({ error: 'Payment order does not match the selected plan and billing cycle.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }

      const payRes = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
        headers: { Authorization: `Basic ${authBasic}` },
      })
      const payData = await payRes.json()
      if (!payRes.ok || payData?.status !== 'captured') {
        return new Response(JSON.stringify({ error: 'Payment has not been captured by Razorpay.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }
      if (payData?.currency !== 'INR' || Number(payData?.amount || 0) !== expectedPaise) {
        return new Response(JSON.stringify({ error: 'Paid amount does not match the selected subscription plan.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }
      if (payData?.order_id !== orderId) {
        return new Response(JSON.stringify({ error: 'Payment order mismatch.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }
    } else if (!allowSimulator) {
      return new Response(JSON.stringify({ error: 'Payment simulator is disabled.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // 1. Check uniqueness & Create Auth User for the Clinic Owner
    const { data: existingProf } = await adminClient
      .from('profiles')
      .select('user_id')
      .ilike('email', authEmail)
      .limit(1)
      .maybeSingle()

    if (existingProf) {
      return new Response(
        JSON.stringify({ error: 'Username is already taken. Please choose a different username.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const { data: userRes, error: userErr } = await adminClient.auth.admin.createUser({
      email: authEmail,
      password: rawPassword,
      email_confirm: true,
      user_metadata: {
        full_name: ownerName.trim(),
        username: rawLogin,
        role: 'owner',
      },
    })

    if (userErr || !userRes?.user) {
      const msg = String(userErr?.message || '')
      const friendly = msg.toLowerCase().includes('already')
        ? 'Username is already taken. Please choose another.'
        : msg || 'Could not create owner account.'
      return new Response(
        JSON.stringify({ error: friendly }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const ownerUserId = userRes.user.id
    const baseSlug = slugify(clinicName)
    const finalSlug = `${baseSlug}-${Date.now().toString(36).slice(-5)}`
    const days = billingCycle === 'yearly' ? 365 : 30
    const provider = isTestPayment ? 'test_gateway' : 'razorpay'
    const { data: provisioned, error: provisionErr } = await adminClient.rpc('complete_subscription_onboarding', {
      p_owner_user_id: ownerUserId,
      p_clinic_name: clinicName.trim(),
      p_slug: finalSlug,
      p_address: clinicAddress?.trim() || '',
      p_phone: clinicPhone?.trim() || '',
      p_owner_name: ownerName.trim(),
      p_auth_email: authEmail,
      p_registration_id: ownerRegId?.trim() || null,
      p_plan: plan,
      p_days: days,
      p_provider: provider,
      p_external_event_id: isTestPayment ? `test_${orderId}` : paymentId,
      p_amount: expectedAmountInr,
      p_payment_id: paymentId || '',
      p_order_id: orderId || '',
      p_billing_cycle: billingCycle,
    })

    if (provisionErr || !provisioned?.clinicId) {
      await adminClient.auth.admin.deleteUser(ownerUserId)
      const message = provisionErr?.code === '23505'
        ? 'This payment has already been used to create a clinic.'
        : provisionErr?.message || 'Failed to finish clinic setup.'
      return new Response(JSON.stringify({ error: message }), {
        status: provisionErr?.code === '23505' ? 409 : 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const rawWebsite = String(clinicWebsite || '').trim()
    if (rawWebsite) {
      const normalizedWebsite = /^https?:\/\//i.test(rawWebsite) ? rawWebsite : `https://${rawWebsite}`
      try {
        await adminClient
          .from('clinics')
          .update({ website_url: normalizedWebsite })
          .eq('id', provisioned.clinicId)
      } catch { /* ignore */ }
    }

    return new Response(
      JSON.stringify({
        success: true,
        clinicId: provisioned.clinicId,
        slug: provisioned.slug,
        authEmail,
        plan,
        expiresAt: provisioned.expiresAt,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (err: any) {
    console.error('[complete-subscription-onboarding]', err)
    return new Response(JSON.stringify({ error: err?.message || 'Onboarding failed' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
