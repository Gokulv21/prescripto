import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const PLAN_PRICING_INR: Record<string, { monthly: number; yearly: number; label: string }> = {
  basic: { monthly: 499, yearly: 4990, label: 'PreScripto Basic Clinic' },
  growth: { monthly: 799, yearly: 7990, label: 'PreScripto Growth Clinic' },
  pro: { monthly: 999, yearly: 9990, label: 'PreScripto Pro Hospital' },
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

    const { clinicId, plan, billingCycle = 'monthly', simulateSuccess = false } = await req.json()
    if (!clinicId || !PLAN_PRICING_INR[plan]) {
      return new Response(JSON.stringify({ error: 'Invalid clinicId or plan' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Verify caller is clinic owner or superadmin
    const [{ data: profile }, { data: clinic }] = await Promise.all([
      adminClient.from('profiles').select('clinic_id, role, is_superadmin').eq('user_id', user.id).maybeSingle(),
      adminClient.from('clinics').select('id, name, owner_id, subscription_expires_at').eq('id', clinicId).single(),
    ])

    const isOwner =
      profile?.is_superadmin === true ||
      clinic?.owner_id === user.id ||
      (profile?.clinic_id === clinicId && profile?.role === 'owner')

    if (!isOwner) {
      return new Response(JSON.stringify({ error: 'Only the Clinic Owner can manage billing subscriptions.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const amountInr = billingCycle === 'yearly' ? PLAN_PRICING_INR[plan].yearly : PLAN_PRICING_INR[plan].monthly
    const days = billingCycle === 'yearly' ? 365 : 30
    const allowSimulator = Deno.env.get('APP_ENV') === 'staging'
      && Deno.env.get('ALLOW_TEST_SIMULATOR') === 'true'
    const rzpKey = (Deno.env.get('RAZORPAY_KEY_ID') || '').trim()
    const rzpSecret = (Deno.env.get('RAZORPAY_KEY_SECRET') || '').trim()

    // Live / Razorpay Test-Key Payment Link flow (fail closed unless ALLOW_TEST_SIMULATOR=true)
    if (!(allowSimulator && simulateSuccess)) {
      if (!rzpKey || !rzpSecret) {
        return new Response(
          JSON.stringify({ error: 'Payment gateway is not configured on the server.' }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
      const authBasic = btoa(`${rzpKey}:${rzpSecret}`)
      const res = await fetch('https://api.razorpay.com/v1/payment_links', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authBasic}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: amountInr * 100,
          currency: 'INR',
          description: `${PLAN_PRICING_INR[plan].label} (${billingCycle}) — ${clinic.name}`,
          notes: { clinic_id: clinicId, plan, billing_cycle: billingCycle, days: String(days) },
        }),
      })
      const linkData = await res.json()
      if (!res.ok) {
        return new Response(JSON.stringify({ error: linkData?.error?.description || 'Gateway error' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }
      return new Response(
        JSON.stringify({ mode: 'live_redirect', provider: 'razorpay', checkoutUrl: linkData.short_url }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Explicit Staging Simulator (ONLY when ALLOW_TEST_SIMULATOR=true)
    const baseDate = clinic?.subscription_expires_at && new Date(clinic.subscription_expires_at) > new Date()
      ? new Date(clinic.subscription_expires_at)
      : new Date()
    const newExpiry = new Date(baseDate.getTime() + days * 24 * 60 * 60 * 1000).toISOString()

    const { data: simulatorData, error: simulatorErr } = await adminClient.rpc('apply_subscription_payment', {
      p_clinic_id: clinicId,
      p_plan: plan,
      p_days: days,
      p_provider: 'test_gateway',
      p_event_type: 'checkout.completed',
      p_external_event_id: `test_${clinicId}_${crypto.randomUUID()}`,
      p_amount: amountInr,
      p_raw_payload: { billingCycle, days, simulatedBy: user.id },
    })
    if (simulatorErr) throw simulatorErr

    return new Response(
      JSON.stringify({
        mode: 'test_activated',
        provider: 'test_gateway',
        plan,
        expiresAt: simulatorData?.expiresAt || newExpiry,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (err: any) {
    console.error('[create-subscription-checkout]', err)
    return new Response(JSON.stringify({ error: err?.message || 'Unexpected error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
