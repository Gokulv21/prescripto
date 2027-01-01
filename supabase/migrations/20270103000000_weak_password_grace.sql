-- ============================================================================
-- WEAK PASSWORD GRACE PERIOD + SOFT DEACTIVATION
-- - Flags accounts that log in with a weak password (old policy).
-- - Gives a 14-day grace period to change the password.
-- - After the deadline, deactivates the account (blocks login) WITHOUT
--   deleting any clinic/patient data.
-- - Any successful password change clears the flag and restores login access.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Profile security columns
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS weak_password_flagged BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS weak_password_detected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS weak_password_deadline TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS account_deactivated BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS account_deactivated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS account_deactivation_reason TEXT;

-- ----------------------------------------------------------------------------
-- 2. Block clients from editing security flags directly
--    SECURITY DEFINER RPCs / auth triggers run as postgres or service_role.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_weak_password_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_setting('role', true) = 'service_role'
     OR current_user IN ('postgres', 'supabase_admin', 'supabase_auth_admin')
     OR auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.weak_password_flagged, false) = true
       OR COALESCE(NEW.account_deactivated, false) = true
       OR NEW.weak_password_deadline IS NOT NULL
       OR NEW.account_deactivation_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Forbidden: account security flags cannot be set directly';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.weak_password_flagged IS DISTINCT FROM OLD.weak_password_flagged
     OR NEW.weak_password_detected_at IS DISTINCT FROM OLD.weak_password_detected_at
     OR NEW.weak_password_deadline IS DISTINCT FROM OLD.weak_password_deadline
     OR NEW.account_deactivated IS DISTINCT FROM OLD.account_deactivated
     OR NEW.account_deactivated_at IS DISTINCT FROM OLD.account_deactivated_at
     OR NEW.account_deactivation_reason IS DISTINCT FROM OLD.account_deactivation_reason THEN
    RAISE EXCEPTION 'Forbidden: account security flags cannot be changed directly';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_weak_password_columns ON public.profiles;
CREATE TRIGGER trg_guard_weak_password_columns
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_weak_password_columns();

-- ----------------------------------------------------------------------------
-- 3. RPC: flag the signed-in user's account after a weak-password login
--    Keeps the original 14-day deadline if already flagged.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.flag_weak_password()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_profile RECORD;
  v_deadline TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: sign in required';
  END IF;

  SELECT id, weak_password_flagged, weak_password_deadline, account_deactivated
    INTO v_profile
  FROM public.profiles
  WHERE user_id = v_uid
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('flagged', false);
  END IF;

  IF COALESCE(v_profile.account_deactivated, false) THEN
    RETURN jsonb_build_object(
      'flagged', true,
      'deactivated', true,
      'deadline', v_profile.weak_password_deadline
    );
  END IF;

  IF COALESCE(v_profile.weak_password_flagged, false)
     AND v_profile.weak_password_deadline IS NOT NULL THEN
    RETURN jsonb_build_object('flagged', true, 'deadline', v_profile.weak_password_deadline);
  END IF;

  UPDATE public.profiles
     SET weak_password_flagged = true,
         weak_password_detected_at = COALESCE(weak_password_detected_at, now()),
         weak_password_deadline = COALESCE(weak_password_deadline, now() + interval '14 days'),
         updated_at = now()
   WHERE id = v_profile.id
   RETURNING weak_password_deadline INTO v_deadline;

  RETURN jsonb_build_object('flagged', true, 'deadline', v_deadline);
END;
$$;
REVOKE ALL ON FUNCTION public.flag_weak_password() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.flag_weak_password() TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. Any password change clears the weak flag and restores a soft-deactivated
--    account. Old clinic/patient data stays untouched.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_user_password_changed()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_was_weak_deactivated BOOLEAN := FALSE;
BEGIN
  IF NEW.encrypted_password IS DISTINCT FROM OLD.encrypted_password THEN
    SELECT COALESCE(account_deactivated, false)
           AND COALESCE(account_deactivation_reason, '') = 'weak_password'
      INTO v_was_weak_deactivated
    FROM public.profiles
    WHERE user_id = NEW.id
    LIMIT 1;

    UPDATE public.profiles
       SET weak_password_flagged = false,
           weak_password_detected_at = NULL,
           weak_password_deadline = NULL,
           account_deactivated = false,
           account_deactivated_at = NULL,
           account_deactivation_reason = NULL,
           updated_at = now()
     WHERE user_id = NEW.id;

    IF v_was_weak_deactivated THEN
      NEW.banned_until := NULL;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_password_changed ON auth.users;
CREATE TRIGGER on_auth_user_password_changed
  BEFORE UPDATE OF encrypted_password ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_user_password_changed();

-- ----------------------------------------------------------------------------
-- 5. Enforce the 14-day deadline: soft-deactivate + block login.
--    Nothing is deleted. A later password change restores access with all data
--    still present.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_weak_password_deadlines()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_count INTEGER := 0;
BEGIN
  FOR v_user_id IN
    SELECT user_id
    FROM public.profiles
    WHERE COALESCE(weak_password_flagged, false) = true
      AND COALESCE(account_deactivated, false) = false
      AND weak_password_deadline IS NOT NULL
      AND weak_password_deadline <= now()
  LOOP
    UPDATE public.profiles
       SET account_deactivated = true,
           account_deactivated_at = now(),
           account_deactivation_reason = 'weak_password',
           updated_at = now()
     WHERE user_id = v_user_id;

    BEGIN
      UPDATE auth.users
         SET banned_until = now() + interval '100 years'
       WHERE id = v_user_id;

      DELETE FROM auth.sessions WHERE user_id = v_user_id;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Could not block auth user %: %', v_user_id, SQLERRM;
    END;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_weak_password_deadlines() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_weak_password_deadlines() TO service_role;

-- Schedule daily enforcement when pg_cron is available.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    EXECUTE 'SELECT cron.unschedule(''enforce-weak-password-deadlines'') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = ''enforce-weak-password-deadlines'')';
    EXECUTE 'SELECT cron.schedule(''enforce-weak-password-deadlines'', ''15 0 * * *'', ''SELECT public.enforce_weak_password_deadlines();'')';
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron schedule skipped: %', SQLERRM;
END;
$$;
