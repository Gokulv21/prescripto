-- 1. Allow SuperAdmin to set Lifetime (NULL expiry when p_days <= 0 or NULL), timed days, or remove/cancel subscription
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
  ELSIF p_days IS NULL OR p_days <= 0 THEN
    -- Lifetime / Permanent VIP plan (no expiry)
    v_expires := NULL;
  ELSE
    v_expires := NOW() + make_interval(days => p_days);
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
    jsonb_build_object('days', p_days, 'lifetime', (p_days IS NULL OR p_days <= 0), 'actor_id', auth.uid())
  );

  RETURN TRUE;
END;
$$;

-- 2. Keep ABC (testing), GV, and Jayam clinics/hospitals permanently on Pro Hospital plan (no expiry)
UPDATE public.clinics
SET subscription_plan = 'pro',
    subscription_status = 'active',
    subscription_expires_at = NULL
WHERE LOWER(slug) ~ '(^|-)(abc|gv|jayam)(-|$)'
   OR LOWER(name) ~ '\m(abc|gv|jayam)\M';

-- 3. Prevent clinic owners/staff from tampering with subscription columns via direct REST API updates
CREATE OR REPLACE FUNCTION public.guard_clinic_subscription_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (
    NEW.subscription_plan IS DISTINCT FROM OLD.subscription_plan
    OR NEW.subscription_status IS DISTINCT FROM OLD.subscription_status
    OR NEW.subscription_expires_at IS DISTINCT FROM OLD.subscription_expires_at
    OR NEW.subscription_provider IS DISTINCT FROM OLD.subscription_provider
    OR NEW.subscription_customer_id IS DISTINCT FROM OLD.subscription_customer_id
    OR NEW.subscription_id IS DISTINCT FROM OLD.subscription_id
  ) THEN
    IF current_setting('role', true) <> 'service_role' AND NOT public.is_auth_superadmin() THEN
      RAISE EXCEPTION 'Forbidden: subscription fields can only be updated by verified payment or SuperAdmin.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_clinic_subscription_columns ON public.clinics;
CREATE TRIGGER trg_guard_clinic_subscription_columns
  BEFORE UPDATE ON public.clinics
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_clinic_subscription_columns();

-- 4. Server-side enforcement of team member quotas per subscription plan
CREATE OR REPLACE FUNCTION public.enforce_clinic_team_quotas()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_plan TEXT;
  v_max_owners INTEGER;
  v_max_doctors INTEGER;
  v_max_staff INTEGER;
  v_count INTEGER;
  v_role TEXT;
BEGIN
  IF NEW.clinic_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF current_setting('role', true) = 'service_role' OR public.is_auth_superadmin() THEN
    RETURN NEW;
  END IF;

  v_role := LOWER(COALESCE(NEW.role, ''));
  IF v_role NOT IN ('owner', 'doctor', 'staff', 'nurse') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.clinic_id IS NOT DISTINCT FROM NEW.clinic_id AND LOWER(COALESCE(OLD.role, '')) = v_role THEN
    RETURN NEW;
  END IF;

  SELECT LOWER(COALESCE(subscription_plan, 'basic')) INTO v_plan
  FROM public.clinics
  WHERE id = NEW.clinic_id;

  IF v_plan IN ('pro', 'trial') THEN
    v_max_owners := 2; v_max_doctors := 10; v_max_staff := 10;
  ELSIF v_plan = 'growth' THEN
    v_max_owners := 1; v_max_doctors := 5; v_max_staff := 5;
  ELSE
    v_max_owners := 1; v_max_doctors := 2; v_max_staff := 2;
  END IF;

  IF v_role = 'owner' THEN
    IF v_plan NOT IN ('pro', 'trial') THEN
      RAISE EXCEPTION 'Co-Owner accounts require the Pro Hospital plan.';
    END IF;
    SELECT COUNT(*) INTO v_count FROM public.profiles
    WHERE clinic_id = NEW.clinic_id AND LOWER(COALESCE(role, '')) = 'owner' AND user_id <> NEW.user_id;
    IF v_count >= v_max_owners THEN
      RAISE EXCEPTION 'Owner quota reached (% max on % plan).', v_max_owners, UPPER(v_plan);
    END IF;
  ELSIF v_role = 'doctor' THEN
    SELECT COUNT(*) INTO v_count FROM public.profiles
    WHERE clinic_id = NEW.clinic_id AND LOWER(COALESCE(role, '')) = 'doctor' AND user_id <> NEW.user_id;
    IF v_count >= v_max_doctors THEN
      RAISE EXCEPTION 'Doctor quota reached (% max on % plan).', v_max_doctors, UPPER(v_plan);
    END IF;
  ELSE
    SELECT COUNT(*) INTO v_count FROM public.profiles
    WHERE clinic_id = NEW.clinic_id AND LOWER(COALESCE(role, '')) IN ('staff', 'nurse') AND user_id <> NEW.user_id;
    IF v_count >= v_max_staff THEN
      RAISE EXCEPTION 'Staff quota reached (% max on % plan).', v_max_staff, UPPER(v_plan);
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_clinic_team_quotas ON public.profiles;
CREATE TRIGGER trg_enforce_clinic_team_quotas
  BEFORE INSERT OR UPDATE OF clinic_id, role ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_clinic_team_quotas();
