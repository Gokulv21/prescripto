import { serve } from "https://deno.land/std@0.168.0/http/server.ts"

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
    const { plan, billingCycle = 'monthly' } = await req.json()
    if (!PLAN_PRICING_INR[plan] || !['monthly', 'yearly'].includes(billingCycle)) {
      return new Response(JSON.stringify({ error: 'Invalid plan selected' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const amountInr = billingCycle === 'yearly' ? PLAN_PRICING_INR[plan].yearly : PLAN_PRICING_INR[plan].monthly
    const amountPaise = Math.round(amountInr * 100)

    if (!Number.isFinite(amountPaise) || amountPaise < 100) {
      return new Response(JSON.stringify({ error: 'Minimum order amount is 100 paise (₹1).' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const rzpKey = (Deno.env.get('RAZORPAY_KEY_ID') || '').trim()
    const rzpSecret = (Deno.env.get('RAZORPAY_KEY_SECRET') || '').trim()

    if (rzpKey && rzpSecret) {
      const authBasic = btoa(`${rzpKey}:${rzpSecret}`)
      const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authBasic}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: 'INR',
          receipt: `prescripto_${plan}_${Date.now()}`,
          notes: { plan, billing_cycle: billingCycle },
        }),
      })
      const orderData = await rzpRes.json()
      if (!rzpRes.ok) {
        const status = rzpRes.status === 401 ? 401 : 500
        return new Response(
          JSON.stringify({ error: orderData?.error?.description || 'Razorpay order creation failed' }),
          { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      return new Response(
        JSON.stringify({
          mode: 'razorpay',
          keyId: rzpKey,
          orderId: orderData.id,
          amount: orderData.amount,
          amountInr,
          currency: orderData.currency || 'INR',
          planName: PLAN_PRICING_INR[plan].label,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    return new Response(JSON.stringify({
      error: 'Razorpay is not configured. Add the Razorpay test/live Key ID and Key Secret to Supabase Edge Function secrets.',
    }), {
      status: 503,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err?.message || 'Unexpected error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
