-- Make paid onboarding and webhook entitlements atomic and replay-safe.

DROP FUNCTION IF EXISTS public.complete_subscription_onboarding(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.complete_subscription_onboarding(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.complete_subscription_onboarding(
  p_owner_user_id UUID,
  p_clinic_name TEXT,
  p_slug TEXT,
  p_address TEXT,
  p_phone TEXT,
  p_owner_name TEXT,
  p_auth_email TEXT,
  p_registration_id TEXT,
  p_plan TEXT,
  p_days INTEGER,
  p_provider TEXT,
  p_event_type TEXT,
  p_external_event_id TEXT,
  p_amount NUMERIC,
  p_payment_id TEXT,
  p_order_id TEXT,
  p_billing_cycle TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic_id UUID;
  v_slug TEXT := p_slug;
  v_expires_at TIMESTAMPTZ;
BEGIN
  IF p_plan NOT IN ('basic', 'growth', 'pro')
     OR p_days NOT IN (30, 365)
     OR p_billing_cycle NOT IN ('monthly', 'yearly')
     OR p_provider NOT IN ('razorpay', 'test_gateway')
     OR NULLIF(p_external_event_id, '') IS NULL THEN
    RAISE EXCEPTION 'Invalid subscription provisioning data';
  END IF;

  v_expires_at := NOW() + make_interval(days => p_days);

  INSERT INTO public.clinics (
    name, slug, address, phone, owner_id, subscription_plan,
    subscription_status, subscription_expires_at, subscription_provider
  ) VALUES (
    p_clinic_name, v_slug, COALESCE(p_address, ''), COALESCE(p_phone, ''), p_owner_user_id,
    p_plan, 'active', v_expires_at, p_provider
  ) RETURNING id INTO v_clinic_id;

  INSERT INTO public.profiles (
    user_id, clinic_id, full_name, email, registration_id, role,
    clinic_name, clinic_address, clinic_phone
  ) VALUES (
    p_owner_user_id, v_clinic_id, p_owner_name, p_auth_email, p_registration_id, 'owner',
    p_clinic_name, COALESCE(p_address, ''), COALESCE(p_phone, '')
  );
  )
  ON CONFLICT (user_id) DO UPDATE SET
    clinic_id = EXCLUDED.clinic_id,
    full_name = EXCLUDED.full_name,
    email = EXCLUDED.email,
    registration_id = EXCLUDED.registration_id,
    role = EXCLUDED.role,
    clinic_name = EXCLUDED.clinic_name,
    clinic_address = EXCLUDED.clinic_address,
    clinic_phone = EXCLUDED.clinic_phone;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (p_owner_user_id, 'owner')
  ON CONFLICT (user_id, role) DO NOTHING;

  INSERT INTO public.clinic_subscription_events (
    clinic_id, provider, event_type, external_event_id, plan, amount, currency, status, raw_payload
  ) VALUES (
    v_clinic_id, p_provider, 'onboarding.payment_succeeded', p_external_event_id,
    p_plan, p_amount, 'INR', 'succeeded',
    jsonb_build_object('paymentId', p_payment_id, 'orderId', p_order_id, 'billingCycle', p_billing_cycle)
  );

  RETURN jsonb_build_object('clinicId', v_clinic_id, 'slug', v_slug, 'expiresAt', v_expires_at);
END;
$$;

DROP FUNCTION IF EXISTS public.apply_subscription_payment(UUID, TEXT, INTEGER, TEXT, TEXT, NUMERIC, JSONB);
DROP FUNCTION IF EXISTS public.apply_subscription_payment(UUID, TEXT, INTEGER, TEXT, TEXT, TEXT, NUMERIC, JSONB);

CREATE OR REPLACE FUNCTION public.apply_subscription_payment(
  p_clinic_id UUID,
  p_plan TEXT,
  p_days INTEGER,
  p_provider TEXT,
  p_event_type TEXT,
  p_external_event_id TEXT,
  p_amount NUMERIC,
  p_raw_payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event_id UUID;
  v_expires_at TIMESTAMPTZ;
BEGIN
  IF p_plan NOT IN ('basic', 'growth', 'pro')
     OR p_days NOT IN (30, 365)
     OR NULLIF(p_external_event_id, '') IS NULL THEN
    RAISE EXCEPTION 'Invalid subscription payment data';
  END IF;

  INSERT INTO public.clinic_subscription_events (
    clinic_id, provider, event_type, external_event_id, plan, amount, currency, status, raw_payload
  ) VALUES (
    p_clinic_id, p_provider, p_event_type, p_external_event_id,
    p_clinic_id, p_provider, COALESCE(NULLIF(p_event_type, ''), 'payment.captured'), p_external_event_id,
    p_plan, p_amount, 'INR', 'succeeded', COALESCE(p_raw_payload, '{}'::jsonb)
  ) ON CONFLICT (external_event_id) DO NOTHING
  RETURNING id INTO v_event_id;

  IF v_event_id IS NULL THEN
    RETURN jsonb_build_object('deduplicated', TRUE);
  END IF;

  UPDATE public.clinics
  SET subscription_plan = p_plan,
      subscription_status = 'active',
      subscription_expires_at = GREATEST(NOW(), COALESCE(subscription_expires_at, NOW()))
        + make_interval(days => p_days),
      subscription_provider = p_provider
  WHERE id = p_clinic_id
  RETURNING subscription_expires_at INTO v_expires_at;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Clinic not found';
  END IF;

  RETURN jsonb_build_object('deduplicated', FALSE, 'expiresAt', v_expires_at);
END;
$$;

REVOKE ALL ON FUNCTION public.complete_subscription_onboarding(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_subscription_onboarding(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.apply_subscription_payment(UUID, TEXT, INTEGER, TEXT, TEXT, TEXT, NUMERIC, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_subscription_payment(UUID, TEXT, INTEGER, TEXT, TEXT, TEXT, NUMERIC, JSONB) TO service_role;
