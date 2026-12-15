-- Clinic Subscriptions, Trial & Automated Payment Webhook Schema
-- 1. Add subscription columns to clinics
ALTER TABLE public.clinics
  ADD COLUMN IF NOT EXISTS subscription_plan TEXT NOT NULL DEFAULT 'trial'
    CHECK (subscription_plan IN ('trial', 'basic', 'pro')),
  ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'active'
    CHECK (subscription_status IN ('active', 'trialing', 'past_due', 'expired', 'cancelled')),
  ADD COLUMN IF NOT EXISTS subscription_expires_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '30 days'),
  ADD COLUMN IF NOT EXISTS subscription_provider TEXT,
  ADD COLUMN IF NOT EXISTS subscription_customer_id TEXT,
  ADD COLUMN IF NOT EXISTS subscription_id TEXT;

-- Backfill existing clinics to active Pro (365d) so no live clinic is interrupted
CREATE TABLE IF NOT EXISTS public.subscription_migration_flags (
  flag TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.subscription_migration_flags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subscription_migration_flags FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.subscription_migration_flags
    WHERE flag = 'legacy_clinics_pro_backfill_20261215010000'
  ) THEN
    UPDATE public.clinics
    SET subscription_plan = 'pro',
        subscription_status = 'active',
        subscription_expires_at = NOW() + INTERVAL '365 days'
    WHERE subscription_plan = 'trial'
      AND created_at < NOW() - INTERVAL '1 minute';

    INSERT INTO public.subscription_migration_flags (flag)
    VALUES ('legacy_clinics_pro_backfill_20261215010000');
  END IF;
END;
$$;

-- 2. Subscription Payment & Webhook Events (Idempotent log)
CREATE TABLE IF NOT EXISTS public.clinic_subscription_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'test',
  event_type TEXT NOT NULL,
  external_event_id TEXT UNIQUE,
  plan TEXT NOT NULL CHECK (plan IN ('trial', 'basic', 'pro')),
  amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'succeeded',
  raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sub_events_clinic_created
  ON public.clinic_subscription_events(clinic_id, created_at DESC);

ALTER TABLE public.clinic_subscription_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Sub events clinic owner read" ON public.clinic_subscription_events;
CREATE POLICY "Sub events clinic owner read" ON public.clinic_subscription_events
  FOR SELECT TO authenticated
  USING (
    public.is_auth_superadmin()
    OR (clinic_id = public.get_auth_clinic_id() AND public.get_auth_role() IN ('owner', 'admin'))
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_subscription_events.clinic_id AND c.owner_id = auth.uid())
  );

-- 3. Server-side Helper Functions
CREATE OR REPLACE FUNCTION public.is_clinic_subscription_active(p_clinic_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.clinics c
    WHERE c.id = p_clinic_id
      AND c.subscription_status IN ('active', 'trialing')
      AND (c.subscription_expires_at IS NULL OR c.subscription_expires_at > NOW())
  );
$$;

-- SuperAdmin RPC for manual plan extension / test overrides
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

  IF p_plan NOT IN ('trial', 'basic', 'pro') THEN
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
