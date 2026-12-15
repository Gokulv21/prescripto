-- Upgrade subscription_plan & clinic_subscription_events to 3 paid tiers: basic, growth, pro (+ trial)
ALTER TABLE public.clinics
  DROP CONSTRAINT IF EXISTS clinics_subscription_plan_check;

ALTER TABLE public.clinics
  ADD CONSTRAINT clinics_subscription_plan_check
  CHECK (subscription_plan IN ('trial', 'basic', 'growth', 'pro'));

ALTER TABLE public.clinic_subscription_events
  DROP CONSTRAINT IF EXISTS clinic_subscription_events_plan_check;

ALTER TABLE public.clinic_subscription_events
  ADD CONSTRAINT clinic_subscription_events_plan_check
  CHECK (plan IN ('trial', 'basic', 'growth', 'pro'));

CREATE OR REPLACE FUNCTION public.admin_update_clinic_subscription(
  p_clinic_id UUID,
  p_plan TEXT,
  p_status TEXT,
  p_days INTEGER DEFAULT 30
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_expires TIMESTAMPTZ;
BEGIN
  IF NOT public.is_auth_superadmin() THEN
    RAISE EXCEPTION 'Forbidden: SuperAdmin only';
  END IF;

  IF p_plan NOT IN ('trial', 'basic', 'growth', 'pro') THEN
    RAISE EXCEPTION 'Invalid plan: %', p_plan;
  END IF;

  IF p_status NOT IN ('active', 'trialing', 'past_due', 'expired', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid status: %', p_status;
  END IF;

  IF p_status IN ('expired', 'cancelled') THEN
    v_expires := NOW() - INTERVAL '1 minute';
  ELSE
    v_expires := GREATEST(NOW(), COALESCE((SELECT subscription_expires_at FROM public.clinics WHERE id = p_clinic_id), NOW()))
                 + make_interval(days => GREATEST(1, COALESCE(p_days, 30)));
  END IF;

  UPDATE public.clinics
  SET subscription_plan = p_plan,
      subscription_status = p_status,
      subscription_expires_at = v_expires
  WHERE id = p_clinic_id;

  INSERT INTO public.clinic_subscription_events (
    clinic_id, provider, event_type, plan, amount, currency, status, raw_payload
  ) VALUES (
    p_clinic_id, 'superadmin', 'manual_override', p_plan, 0, 'INR', p_status,
    jsonb_build_object('days', p_days, 'actor_id', auth.uid())
  );

  RETURN TRUE;
END;
$$;
