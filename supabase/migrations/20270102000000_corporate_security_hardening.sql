-- ============================================================================
-- CORPORATE-GRADE SECURITY HARDENING
-- Fixes privilege escalation, public booking abuse, PII leaks, password reset
-- spoofing, public prescription access, web push authorization, invoice RPC
-- authorization and billing purge checks. All existing feature contracts are
-- preserved (same RPC names, parameters and response shapes unless noted).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Helpers
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_request_ip()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_headers JSONB;
BEGIN
  BEGIN
    v_headers := current_setting('request.headers', true)::jsonb;
  EXCEPTION WHEN OTHERS THEN
    v_headers := NULL;
  END;
  RETURN COALESCE(
    NULLIF(trim(split_part(COALESCE(v_headers->>'x-forwarded-for', ''), ',', 1)), ''),
    NULLIF(trim(COALESCE(v_headers->>'x-real-ip', '')), ''),
    'unknown'
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_request_ip() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_request_ip() TO service_role;

CREATE OR REPLACE FUNCTION public.hhmm_to_minutes(p_value TEXT)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT (split_part(COALESCE(p_value, '0:0'), ':', 1)::int * 60)
       + (split_part(COALESCE(p_value, '0:0'), ':', 2)::int);
$$;

-- ----------------------------------------------------------------------------
-- 1. PROFILES: block self privilege escalation
--    Users may edit their own non-privileged fields (name, avatar, bio...).
--    Only SuperAdmin / service_role can change is_superadmin, user_id, id,
--    role or clinic_id. Clinic owners may change role of members in their own
--    clinic (Team Management / Former Staff restore) but never move a profile
--    to another clinic or grant superadmin.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_profile_privileged_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT;
  v_caller_is_owner BOOLEAN := FALSE;
  v_base_role TEXT;
BEGIN
  IF current_setting('role', true) = 'service_role'
     OR auth.uid() IS NULL
     OR public.is_auth_superadmin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.is_superadmin, false) = true OR LOWER(COALESCE(NEW.role, '')) = 'superadmin' THEN
      RAISE EXCEPTION 'Forbidden: cannot create a SuperAdmin profile';
    END IF;
    IF NEW.user_id = auth.uid() THEN
      IF LOWER(COALESCE(NEW.role, '')) NOT IN ('', 'staff', 'nurse', 'doctor', 'owner') THEN
        RAISE EXCEPTION 'Forbidden: invalid role';
      END IF;
      IF NEW.clinic_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.clinics c WHERE c.id = NEW.clinic_id AND c.owner_id = auth.uid()
      ) THEN
        RAISE EXCEPTION 'Forbidden: you cannot join a clinic by yourself';
      END IF;
      IF LOWER(COALESCE(NEW.role, '')) = 'owner' AND NEW.clinic_id IS NULL THEN
        RAISE EXCEPTION 'Forbidden: invalid owner profile';
      END IF;
      RETURN NEW;
    END IF;
    -- Clinic owner / manager creating a team member profile in their clinic
    SELECT LOWER(COALESCE(p.role, '')) INTO v_caller_role
    FROM public.profiles p WHERE p.user_id = auth.uid() LIMIT 1;
    SELECT EXISTS (
      SELECT 1 FROM public.clinics c WHERE c.id = NEW.clinic_id AND c.owner_id = auth.uid()
    ) INTO v_caller_is_owner;
    IF NEW.clinic_id = public.get_auth_clinic_id()
       AND (v_caller_is_owner OR v_caller_role = 'owner')
       AND LOWER(COALESCE(NEW.role, '')) IN ('', 'staff', 'nurse', 'doctor', 'owner') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Forbidden: cannot create profiles for another clinic';
  END IF;

  -- UPDATE: immutable identity + superadmin flag
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Forbidden: profile identity cannot be changed';
  END IF;

  IF NEW.is_superadmin IS DISTINCT FROM OLD.is_superadmin THEN
    RAISE EXCEPTION 'Forbidden: only a SuperAdmin can change SuperAdmin status';
  END IF;

  SELECT LOWER(COALESCE(p.role, '')) INTO v_caller_role
  FROM public.profiles p WHERE p.user_id = auth.uid() LIMIT 1;
  SELECT EXISTS (
    SELECT 1 FROM public.clinics c
    WHERE c.id = COALESCE(OLD.clinic_id, NEW.clinic_id) AND c.owner_id = auth.uid()
  ) INTO v_caller_is_owner;

  IF NEW.clinic_id IS DISTINCT FROM OLD.clinic_id THEN
    -- Clinic owner may attach a newly signed-up (unassigned) profile to their clinic.
    IF OLD.clinic_id IS NULL
       AND NEW.clinic_id = public.get_auth_clinic_id()
       AND (v_caller_is_owner OR v_caller_role = 'owner') THEN
      NULL;
    ELSE
      RAISE EXCEPTION 'Forbidden: only a SuperAdmin can change a profile clinic';
    END IF;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role THEN
    IF LOWER(COALESCE(NEW.role, '')) = 'superadmin' THEN
      RAISE EXCEPTION 'Forbidden: cannot assign superadmin role';
    END IF;
    v_base_role := LOWER(REGEXP_REPLACE(COALESCE(NEW.role, ''), '^former_', ''));
    IF v_base_role NOT IN ('owner', 'doctor', 'staff', 'nurse') THEN
      RAISE EXCEPTION 'Forbidden: invalid role change';
    END IF;

    -- Self role changes are never allowed (blocks staff -> owner/doctor escalation)
    IF OLD.user_id = auth.uid() THEN
      RAISE EXCEPTION 'Forbidden: you cannot change your own role';
    END IF;

    IF COALESCE(OLD.clinic_id, NEW.clinic_id) IS NOT NULL
       AND COALESCE(OLD.clinic_id, NEW.clinic_id) = public.get_auth_clinic_id()
       AND (v_caller_is_owner OR v_caller_role = 'owner') THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Forbidden: only the clinic owner can change roles in this clinic';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_privileged_columns ON public.profiles;
CREATE TRIGGER trg_guard_profile_privileged_columns
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_privileged_columns();

-- Remove old permissive profile policies and tighten the active policy.
DROP POLICY IF EXISTS "Allow update own profile" ON public.profiles;
DROP POLICY IF EXISTS "Allow insert own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
DROP POLICY IF EXISTS "Clinic Scoped Update Profiles" ON public.profiles;
DROP POLICY IF EXISTS "Clinic Scoped Insert Profiles" ON public.profiles;
DROP POLICY IF EXISTS "Clinic Scoped View Profiles" ON public.profiles;
DROP POLICY IF EXISTS "Superadmins can update profiles" ON public.profiles;
DROP POLICY IF EXISTS "Superadmins can view all profiles" ON public.profiles;

DROP POLICY IF EXISTS "production_profiles_all_v3" ON public.profiles;
CREATE POLICY "production_profiles_all_v3" ON public.profiles
  FOR ALL TO authenticated
  USING (
    user_id = auth.uid()
    OR (clinic_id = public.get_auth_clinic_id() AND is_superadmin = false)
    OR public.is_auth_superadmin()
  )
  WITH CHECK (
    (user_id = auth.uid() AND COALESCE(is_superadmin, false) = false)
    OR public.is_auth_superadmin()
    OR (
      clinic_id = public.get_auth_clinic_id()
      AND public.is_clinic_manager()
      AND COALESCE(is_superadmin, false) = false
    )
  );

-- ----------------------------------------------------------------------------
-- 2. PUSH SUBSCRIPTIONS: subscription clinic must match the caller's clinic
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users manage own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users manage own push subscriptions" ON public.push_subscriptions
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (
    user_id = auth.uid()
    AND (
      clinic_id IS NULL
      OR clinic_id = public.get_auth_clinic_id()
      OR public.is_auth_superadmin()
    )
  );

-- ----------------------------------------------------------------------------
-- 3. NOTIFY_CLINIC_TEAM: internal helper only (called from SECURITY DEFINER RPCs)
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.notify_clinic_team(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notify_clinic_team(UUID, TEXT, TEXT, TEXT) TO service_role;

-- ----------------------------------------------------------------------------
-- 4. get_next_invoice_number: require clinic membership / ownership
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_next_invoice_number(p_clinic_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prefix TEXT;
  v_year TEXT;
  v_existing_max INTEGER;
  v_next INTEGER;
  v_uid UUID := auth.uid();
  v_allowed BOOLEAN := FALSE;
BEGIN
  IF p_clinic_id IS NULL THEN
    RAISE EXCEPTION 'Invalid clinic';
  END IF;

  IF current_setting('role', true) = 'service_role' OR public.is_auth_superadmin() THEN
    v_allowed := TRUE;
  ELSIF v_uid IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = v_uid AND p.clinic_id = p_clinic_id
    ) OR EXISTS (
      SELECT 1 FROM public.clinics c
      WHERE c.id = p_clinic_id AND c.owner_id = v_uid
    ) INTO v_allowed;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Forbidden: not a member of this clinic';
  END IF;

  SELECT COALESCE(NULLIF(TRIM(invoice_prefix), ''), 'INV')
  INTO v_prefix
  FROM public.clinic_billing_settings
  WHERE clinic_id = p_clinic_id;

  IF v_prefix IS NULL THEN
    v_prefix := 'INV';
  END IF;

  v_year := to_char(CURRENT_DATE, 'YYYY');

  SELECT COALESCE(COUNT(*), 0)
  INTO v_existing_max
  FROM public.clinic_invoices
  WHERE clinic_id = p_clinic_id
    AND invoice_number LIKE v_prefix || '-' || v_year || '-%';

  INSERT INTO public.clinic_invoice_counters (clinic_id, year, last_number)
  VALUES (p_clinic_id, v_year, v_existing_max + 1)
  ON CONFLICT (clinic_id, year)
  DO UPDATE SET last_number = GREATEST(clinic_invoice_counters.last_number + 1, EXCLUDED.last_number)
  RETURNING last_number INTO v_next;

  RETURN v_prefix || '-' || v_year || '-' || lpad(v_next::TEXT, 4, '0');
END;
$$;
REVOKE ALL ON FUNCTION public.get_next_invoice_number(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_next_invoice_number(UUID) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5. PURGE BILLING: fix profile lookup (p.id -> p.user_id)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Owners can delete clinic invoices" ON public.clinic_invoices;
CREATE POLICY "Owners can delete clinic invoices"
ON public.clinic_invoices
FOR DELETE
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.clinics c
    WHERE c.id = clinic_invoices.clinic_id AND c.owner_id = auth.uid()
  )
  OR EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = auth.uid()
      AND p.clinic_id = clinic_invoices.clinic_id
      AND p.role::text = 'owner'
  )
);

CREATE OR REPLACE FUNCTION public.purge_clinic_billing_in_range(
  p_clinic_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_authorized boolean := false;
  v_deleted_count integer := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: sign in required';
  END IF;

  IF p_clinic_id IS NULL OR p_from IS NULL OR p_to IS NULL OR p_to <= p_from THEN
    RAISE EXCEPTION 'Invalid clinic or date range';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.clinics c
    WHERE c.id = p_clinic_id AND c.owner_id = v_user_id
  )
  OR EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = v_user_id
      AND p.clinic_id = p_clinic_id
      AND p.role::text = 'owner'
  )
  INTO v_authorized;

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'Forbidden: only the clinic owner can delete billing records';
  END IF;

  DELETE FROM public.clinic_invoice_revision_requests r
  USING public.clinic_invoices i
  WHERE r.invoice_id = i.id
    AND i.clinic_id = p_clinic_id
    AND i.created_at >= p_from
    AND i.created_at < p_to;

  DELETE FROM public.clinic_invoice_items it
  USING public.clinic_invoices i
  WHERE it.invoice_id = i.id
    AND i.clinic_id = p_clinic_id
    AND i.created_at >= p_from
    AND i.created_at < p_to;

  WITH deleted AS (
    DELETE FROM public.clinic_invoices
    WHERE clinic_id = p_clinic_id
      AND created_at >= p_from
      AND created_at < p_to
    RETURNING id
  )
  SELECT COUNT(*)::integer INTO v_deleted_count FROM deleted;

  RETURN v_deleted_count;
END;
$$;
GRANT EXECUTE ON FUNCTION public.purge_clinic_billing_in_range(uuid, timestamptz, timestamptz) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. PASSWORD RESET REQUESTS: no anonymous forged inserts
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Enable insert for everyone" ON public.password_reset_requests;

CREATE OR REPLACE FUNCTION public.request_password_reset(p_email TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT;
  v_profile RECORD;
  v_roles TEXT[];
  v_role TEXT := 'staff';
BEGIN
  v_email := lower(trim(COALESCE(p_email, '')));
  IF v_email = '' OR length(v_email) > 254 THEN
    RAISE EXCEPTION 'Please enter a valid email address';
  END IF;
  -- Accept a plain username by resolving it to the internal @prescripto.app login email
  IF position('@' IN v_email) = 0 THEN
    v_email := v_email || '@prescripto.app';
  END IF;
  IF v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
    RAISE EXCEPTION 'Please enter a valid email address';
  END IF;

  IF public.check_rate_limit('pwdreq_ip:' || public.get_request_ip(), 'password-reset-request-ip', 20, 3600) = false THEN
    RAISE EXCEPTION 'Too many reset requests. Please try again later.';
  END IF;

  IF public.check_rate_limit('pwdreq_email:' || v_email, 'password-reset-request', 3, 3600) = false THEN
    RAISE EXCEPTION 'Too many reset requests. Please try again later.';
  END IF;

  SELECT p.user_id, p.clinic_id, p.email, COALESCE(p.is_superadmin, false) AS is_superadmin
  INTO v_profile
  FROM public.profiles p
  WHERE lower(COALESCE(p.email, '')) = v_email
  LIMIT 1;

  -- Generic response prevents account enumeration. SuperAdmin uses platform recovery.
  IF NOT FOUND OR v_profile.is_superadmin THEN
    RETURN jsonb_build_object('requested', true);
  END IF;

  SELECT array_agg(r.role::text) INTO v_roles
  FROM public.user_roles r WHERE r.user_id = v_profile.user_id;

  IF v_roles IS NOT NULL AND v_roles @> ARRAY['owner'] THEN
    v_role := 'owner';
  ELSIF v_roles IS NOT NULL AND v_roles @> ARRAY['doctor'] THEN
    v_role := 'doctor';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.password_reset_requests r
    WHERE r.user_id = v_profile.user_id
      AND r.status = 'pending'
      AND r.created_at > now() - interval '24 hours'
  ) THEN
    RETURN jsonb_build_object('requested', true);
  END IF;

  INSERT INTO public.password_reset_requests (user_id, clinic_id, email, requester_role, status)
  VALUES (v_profile.user_id, v_profile.clinic_id, v_email, v_role, 'pending');

  RETURN jsonb_build_object('requested', true);
END;
$$;
REVOKE ALL ON FUNCTION public.request_password_reset(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_password_reset(TEXT) TO anon, authenticated, service_role;

-- Prevent clients from tampering with request identity/fields during UPDATE
CREATE OR REPLACE FUNCTION public.guard_password_reset_request()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_setting('role', true) = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.clinic_id IS DISTINCT FROM OLD.clinic_id
     OR NEW.email IS DISTINCT FROM OLD.email
     OR NEW.requester_role IS DISTINCT FROM OLD.requester_role
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Forbidden: reset request identity fields cannot be changed';
  END IF;

  IF OLD.status <> 'pending' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'Forbidden: this reset request is already finalized';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_password_reset_request ON public.password_reset_requests;
CREATE TRIGGER trg_guard_password_reset_request
  BEFORE UPDATE ON public.password_reset_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_password_reset_request();

-- ----------------------------------------------------------------------------
-- 7. PUBLIC BOOKING RPCs: validation, doctor/schedule checks, rate limits,
--    mandatory phone match on cancellation
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_public_appointment(
  p_slug TEXT,
  p_patient_name TEXT,
  p_patient_phone TEXT,
  p_patient_type TEXT,
  p_patient_reg_no TEXT,
  p_doctor_id UUID,
  p_doctor_name TEXT,
  p_appointment_date DATE,
  p_slot_time TEXT,
  p_booked_via_qr BOOLEAN DEFAULT false,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic_id UUID;
  v_clinic_name TEXT;
  v_clinic_blocked BOOLEAN;
  v_patient_id UUID := NULL;
  v_appt_id UUID;
  v_notif_msg TEXT;
  v_phone_digits TEXT;
  v_patient_name TEXT;
  v_slot TEXT;
  v_notes TEXT;
  v_doctor_user_id UUID;
  v_doctor_name TEXT;
  v_doctor_ok BOOLEAN := FALSE;
  v_has_schedule BOOLEAN := FALSE;
  v_sched RECORD;
  v_slot_min INTEGER;
  v_start_min INTEGER;
  v_end_min INTEGER;
  v_slot_cmp INTEGER;
  v_ip TEXT;
  v_req RECORD;
  v_perm_blocked BOOLEAN := FALSE;
BEGIN
  IF p_slug IS NULL OR length(trim(p_slug)) = 0 THEN
    RAISE EXCEPTION 'Clinic not found or unavailable';
  END IF;

  SELECT id, name, COALESCE(is_blocked, false)
  INTO v_clinic_id, v_clinic_name, v_clinic_blocked
  FROM public.clinics
  WHERE slug = p_slug
  LIMIT 1;

  IF NOT FOUND OR v_clinic_blocked THEN
    RAISE EXCEPTION 'Clinic not found or unavailable';
  END IF;

  v_patient_name := trim(COALESCE(p_patient_name, ''));
  IF length(v_patient_name) < 2 OR length(v_patient_name) > 120 THEN
    RAISE EXCEPTION 'Please enter a valid patient name';
  END IF;

  v_phone_digits := right(regexp_replace(COALESCE(p_patient_phone, ''), '\D', '', 'g'), 10);
  IF length(v_phone_digits) <> 10 THEN
    RAISE EXCEPTION 'Please enter a valid 10-digit mobile number';
  END IF;

  v_slot := trim(COALESCE(p_slot_time, ''));
  IF v_slot !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RAISE EXCEPTION 'Invalid appointment slot';
  END IF;

  IF p_appointment_date IS NULL
     OR p_appointment_date < CURRENT_DATE
     OR p_appointment_date > (CURRENT_DATE + 90) THEN
    RAISE EXCEPTION 'Invalid appointment date';
  END IF;

  v_notes := NULLIF(trim(COALESCE(p_notes, '')), '');
  IF v_notes IS NOT NULL AND length(v_notes) > 500 THEN
    RAISE EXCEPTION 'Additional notes are too long';
  END IF;

  IF p_doctor_id IS NULL THEN
    RAISE EXCEPTION 'Please select a doctor';
  END IF;

  -- Doctor must belong to this clinic and be an active doctor/owner
  SELECT COALESCE(p.user_id, p.id), COALESCE(NULLIF(trim(p.full_name), ''), 'Doctor')
  INTO v_doctor_user_id, v_doctor_name
  FROM public.profiles p
  WHERE p.clinic_id = v_clinic_id
    AND (p.user_id = p_doctor_id OR p.id = p_doctor_id)
    AND LOWER(COALESCE(p.role, '')) IN ('doctor', 'owner')
    AND COALESCE(p.is_superadmin, false) = false
    AND lower(COALESCE(p.email, '')) <> 'doctor@clinic.com'
  LIMIT 1;

  IF v_doctor_user_id IS NULL THEN
    RAISE EXCEPTION 'Selected doctor is not available at this clinic';
  END IF;

  -- Rate limits per phone / clinic / IP
  v_ip := public.get_request_ip();
  IF public.check_rate_limit('pubbook_phone:' || v_clinic_id::text || ':' || v_phone_digits, 'public-booking-phone', 5, 3600) = false
     OR public.check_rate_limit('pubbook_ip:' || v_ip, 'public-booking-ip', 30, 600) = false
     OR public.check_rate_limit('pubbook_clinic:' || v_clinic_id::text, 'public-booking-clinic', 120, 600) = false THEN
    RAISE EXCEPTION 'Too many booking attempts. Please try again later.';
  END IF;

  -- Approved full-day leave block
  IF EXISTS (
    SELECT 1
    FROM public.clinic_shift_change_requests r
    WHERE r.clinic_id = v_clinic_id
      AND r.user_id = v_doctor_user_id
      AND r.status = 'approved'
      AND (r.request_type = 'leave' OR COALESCE(r.reason, '') ILIKE '[LEAVE%')
      AND r.target_dates IS NOT NULL
      AND p_appointment_date::text = ANY(r.target_dates)
  ) THEN
    RAISE EXCEPTION 'Selected doctor is on approved leave on %', p_appointment_date;
  END IF;

  -- Doctor must have an active schedule for that weekday and the slot must be inside it
  v_slot_min := public.hhmm_to_minutes(v_slot);
  FOR v_sched IN
    SELECT s.*
    FROM public.clinic_staff_schedules s
    WHERE s.clinic_id = v_clinic_id
      AND s.user_id = v_doctor_user_id
      AND s.day_of_week = EXTRACT(DOW FROM p_appointment_date)::int
      AND s.is_active = true
      AND s.staff_role IN ('doctor', 'owner')
  LOOP
    IF v_sched.is_24_hours THEN
      v_has_schedule := TRUE;
      EXIT;
    END IF;
    v_start_min := public.hhmm_to_minutes(v_sched.start_time);
    v_end_min := public.hhmm_to_minutes(v_sched.end_time);
    IF v_end_min <= v_start_min THEN
      v_end_min := v_end_min + 1440;
    END IF;
    v_slot_cmp := v_slot_min;
    IF v_slot_cmp < v_start_min AND v_end_min > 1440 THEN
      v_slot_cmp := v_slot_cmp + 1440;
    END IF;
    IF v_slot_cmp >= v_start_min AND v_slot_cmp < v_end_min THEN
      v_has_schedule := TRUE;
      EXIT;
    END IF;
  END LOOP;

  IF NOT v_has_schedule THEN
    RAISE EXCEPTION 'Selected doctor is not available at this time';
  END IF;

  -- Block slots inside an approved partial-day permission window for that date
  FOR v_req IN
    SELECT r.requested_start_time, r.requested_end_time
    FROM public.clinic_shift_change_requests r
    WHERE r.clinic_id = v_clinic_id
      AND r.user_id = v_doctor_user_id
      AND r.status = 'approved'
      AND r.request_type = 'permission'
      AND r.target_dates IS NOT NULL
      AND p_appointment_date::text = ANY(r.target_dates)
  LOOP
    v_start_min := public.hhmm_to_minutes(v_req.requested_start_time);
    v_end_min := public.hhmm_to_minutes(v_req.requested_end_time);
    IF v_end_min <= v_start_min THEN
      v_end_min := v_end_min + 1440;
    END IF;
    v_slot_cmp := v_slot_min;
    IF v_slot_cmp < v_start_min AND v_end_min > 1440 THEN
      v_slot_cmp := v_slot_cmp + 1440;
    END IF;
    IF v_slot_cmp >= v_start_min AND v_slot_cmp < v_end_min THEN
      v_perm_blocked := TRUE;
      EXIT;
    END IF;
  END LOOP;

  IF v_perm_blocked THEN
    RAISE EXCEPTION 'Selected doctor is not available at this time';
  END IF;

  -- Prevent double booking of the same doctor/date/slot
  IF EXISTS (
    SELECT 1 FROM public.appointments a
    WHERE a.clinic_id = v_clinic_id
      AND a.doctor_id = v_doctor_user_id
      AND a.appointment_date = p_appointment_date
      AND a.slot_time = v_slot
      AND a.status IN ('scheduled', 'checked_in')
  ) THEN
    RAISE EXCEPTION 'This slot is already booked. Please select another slot.';
  END IF;

  -- Link existing patient only when registration number AND phone match
  IF p_patient_reg_no IS NOT NULL AND length(trim(p_patient_reg_no)) > 0 THEN
    SELECT id INTO v_patient_id
    FROM public.patients
    WHERE clinic_id = v_clinic_id
      AND (registration_id = trim(p_patient_reg_no) OR reg_no::text = trim(p_patient_reg_no))
      AND right(regexp_replace(COALESCE(phone::text, ''), '\D', '', 'g'), 10) = v_phone_digits
    LIMIT 1;
  END IF;

  INSERT INTO public.appointments (
    clinic_id,
    patient_id,
    patient_reg_no,
    patient_name,
    patient_phone,
    patient_type,
    doctor_id,
    doctor_name,
    appointment_date,
    slot_time,
    booking_source,
    booked_via_qr,
    status,
    notes
  ) VALUES (
    v_clinic_id,
    v_patient_id,
    NULLIF(trim(COALESCE(p_patient_reg_no, '')), ''),
    v_patient_name,
    v_phone_digits,
    CASE WHEN p_patient_type = 'old' THEN 'old' ELSE 'new' END,
    v_doctor_user_id,
    v_doctor_name,
    p_appointment_date,
    v_slot,
    'qr_public',
    COALESCE(p_booked_via_qr, false),
    'scheduled',
    v_notes
  )
  RETURNING id INTO v_appt_id;

  v_notif_msg := format(
    '%s (%s) booked %s on %s at %s via Public QR.',
    v_patient_name,
    v_phone_digits,
    v_doctor_name,
    to_char(p_appointment_date, 'DD Mon YYYY'),
    v_slot
  );
  PERFORM public.notify_clinic_team(
    v_clinic_id,
    'New QR Appointment Booked',
    v_notif_msg,
    'appointment_booked'
  );

  RETURN jsonb_build_object(
    'id', v_appt_id,
    'patient_linked', (v_patient_id IS NOT NULL),
    'clinic_name', v_clinic_name
  );
END;
$$;
REVOKE ALL ON FUNCTION public.create_public_appointment(TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, DATE, TEXT, BOOLEAN, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_appointment(TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, DATE, TEXT, BOOLEAN, TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_public_patient_appointments(
  p_slug TEXT,
  p_phone TEXT DEFAULT NULL,
  p_ids UUID[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic_id UUID;
  v_clean_phone TEXT;
  v_rows JSONB;
  v_has_ids BOOLEAN := (p_ids IS NOT NULL AND COALESCE(array_length(p_ids, 1), 0) > 0);
BEGIN
  SELECT id INTO v_clinic_id
  FROM public.clinics
  WHERE slug = p_slug AND COALESCE(is_blocked, false) = false
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN '[]'::jsonb;
  END IF;

  IF v_has_ids AND array_length(p_ids, 1) > 20 THEN
    RAISE EXCEPTION 'Too many appointment references';
  END IF;

  v_clean_phone := right(regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g'), 10);
  IF length(v_clean_phone) < 10 AND NOT v_has_ids THEN
    RETURN '[]'::jsonb;
  END IF;

  IF public.check_rate_limit('publook_ip:' || public.get_request_ip(), 'public-lookup-ip', 60, 60) = false
     OR public.check_rate_limit('publook_phone:' || v_clinic_id::text || ':' || v_clean_phone, 'public-lookup-phone', 8, 900) = false THEN
    RAISE EXCEPTION 'Too many lookup attempts. Please try again later.';
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', a.id,
      'patient_name', a.patient_name,
      'patient_phone', a.patient_phone,
      'patient_reg_no', a.patient_reg_no,
      'doctor_id', a.doctor_id,
      'doctor_name', a.doctor_name,
      'appointment_date', a.appointment_date,
      'slot_time', a.slot_time,
      'booked_via_qr', a.booked_via_qr,
      'status', a.status,
      'notes', a.notes,
      'cancellation_reason', a.cancellation_reason,
      'created_at', a.created_at
    )
    ORDER BY a.appointment_date DESC, a.slot_time DESC, a.created_at DESC
  ), '[]'::jsonb)
  INTO v_rows
  FROM public.appointments a
  WHERE a.clinic_id = v_clinic_id
    AND a.appointment_date >= (CURRENT_DATE - INTERVAL '1 day')
    AND a.status IN ('scheduled', 'checked_in', 'cancelled')
    AND (
      (length(v_clean_phone) = 10 AND right(regexp_replace(COALESCE(a.patient_phone, ''), '\D', '', 'g'), 10) = v_clean_phone)
      OR (v_has_ids AND a.id = ANY(p_ids))
    );

  RETURN v_rows;
END;
$$;
REVOKE ALL ON FUNCTION public.get_public_patient_appointments(TEXT, TEXT, UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_patient_appointments(TEXT, TEXT, UUID[]) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.cancel_public_appointment(
  p_slug TEXT,
  p_appointment_id UUID,
  p_phone TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic_id UUID;
  v_appt RECORD;
  v_clean_phone TEXT;
  v_notif_msg TEXT;
BEGIN
  SELECT id INTO v_clinic_id
  FROM public.clinics
  WHERE slug = p_slug AND COALESCE(is_blocked, false) = false
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Clinic not found or unavailable';
  END IF;

  SELECT * INTO v_appt
  FROM public.appointments
  WHERE id = p_appointment_id AND clinic_id = v_clinic_id
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Appointment not found';
  END IF;

  v_clean_phone := right(regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g'), 10);
  IF length(v_clean_phone) <> 10 THEN
    RAISE EXCEPTION 'Phone number is required to cancel this appointment';
  END IF;

  IF right(regexp_replace(COALESCE(v_appt.patient_phone, ''), '\D', '', 'g'), 10) <> v_clean_phone THEN
    RAISE EXCEPTION 'Phone number does not match this appointment';
  END IF;

  IF public.check_rate_limit('pubcancel:' || p_appointment_id::text, 'public-cancel', 10, 600) = false
     OR public.check_rate_limit('pubcancel_phone:' || v_clean_phone, 'public-cancel-phone', 10, 600) = false THEN
    RAISE EXCEPTION 'Too many cancellation attempts. Please try again later.';
  END IF;

  IF v_appt.status = 'cancelled' THEN
    RETURN jsonb_build_object('cancelled', true, 'already_cancelled', true);
  END IF;

  IF v_appt.status NOT IN ('scheduled', 'checked_in') THEN
    RAISE EXCEPTION 'Completed appointments cannot be cancelled';
  END IF;

  UPDATE public.appointments
  SET status = 'cancelled',
      updated_at = now()
  WHERE id = p_appointment_id;

  v_notif_msg := format(
    '%s (%s) cancelled their %s appointment (%s at %s).',
    v_appt.patient_name,
    v_appt.patient_phone,
    v_appt.doctor_name,
    to_char(v_appt.appointment_date, 'DD Mon YYYY'),
    v_appt.slot_time
  );
  PERFORM public.notify_clinic_team(
    v_clinic_id,
    'Appointment Cancelled (Patient)',
    v_notif_msg,
    'appointment_cancelled'
  );

  RETURN jsonb_build_object('cancelled', true, 'id', p_appointment_id);
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_public_appointment(TEXT, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cancel_public_appointment(TEXT, UUID, TEXT) TO anon, authenticated;

-- Add light rate limit to public clinic info fetch (blocks scraping)
CREATE OR REPLACE FUNCTION public.get_public_clinic_booking_info(
  p_slug TEXT,
  p_date DATE DEFAULT CURRENT_DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic_row JSONB;
  v_clinic_id UUID;
  v_clinic_name TEXT;
  v_clinic_slug TEXT;
  v_clinic_address TEXT;
  v_clinic_phone TEXT;
  v_clinic_website TEXT;
  v_clinic_photo TEXT;
  v_clinic_owner_id UUID;
  v_owner_bio TEXT;
  v_bio_json JSONB;
  v_clinic_blocked BOOLEAN;
  v_doctors JSONB;
  v_schedules JSONB;
  v_booked JSONB;
  v_overrides JSONB;
BEGIN
  IF public.check_rate_limit('pubinfo_ip:' || public.get_request_ip(), 'public-clinic-info', 120, 60) = false THEN
    RAISE EXCEPTION 'Too many requests. Please try again later.';
  END IF;

  v_clinic_row := (
    SELECT to_jsonb(c)
    FROM public.clinics c
    WHERE c.slug = p_slug
    LIMIT 1
  );

  IF v_clinic_row IS NULL THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  v_clinic_id := (v_clinic_row->>'id')::uuid;
  v_clinic_name := v_clinic_row->>'name';
  v_clinic_slug := v_clinic_row->>'slug';
  v_clinic_address := v_clinic_row->>'address';
  v_clinic_phone := v_clinic_row->>'phone';
  v_clinic_website := v_clinic_row->>'website_url';
  v_clinic_photo := NULLIF(trim(COALESCE(v_clinic_row->>'photo_url', '')), '');
  v_clinic_owner_id := NULLIF(trim(COALESCE(v_clinic_row->>'owner_id', '')), '')::uuid;
  v_clinic_blocked := COALESCE((v_clinic_row->>'is_blocked')::boolean, false);

  IF v_clinic_blocked THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  IF (v_clinic_photo IS NULL OR length(trim(v_clinic_photo)) = 0) AND v_clinic_owner_id IS NOT NULL THEN
    SELECT bio INTO v_owner_bio
    FROM public.profiles
    WHERE user_id = v_clinic_owner_id
    LIMIT 1;
    IF v_owner_bio IS NOT NULL AND length(trim(v_owner_bio)) > 0 THEN
      BEGIN
        v_bio_json := v_owner_bio::jsonb;
        v_clinic_photo := NULLIF(trim(COALESCE(v_bio_json->>'clinic_photo', '')), '');
      EXCEPTION WHEN OTHERS THEN
        v_clinic_photo := NULL;
      END;
    END IF;
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'user_id', COALESCE(p.user_id, p.id),
      'full_name', COALESCE(NULLIF(trim(p.full_name), ''), 'Doctor'),
      'role', p.role,
      'qualifications', p.qualifications
    )
    ORDER BY CASE WHEN p.role = 'doctor' THEN 0 ELSE 1 END, p.full_name
  ), '[]'::jsonb)
  INTO v_doctors
  FROM public.profiles p
  WHERE p.clinic_id = v_clinic_id
    AND p.role IN ('doctor', 'owner')
    AND COALESCE(p.is_superadmin, false) = false;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'user_id', s.user_id,
      'staff_name', s.staff_name,
      'staff_role', s.staff_role,
      'day_of_week', s.day_of_week,
      'start_time', s.start_time,
      'end_time', s.end_time,
      'is_24_hours', s.is_24_hours,
      'slot_duration_mins', s.slot_duration_mins,
      'is_active', s.is_active
    )
  ), '[]'::jsonb)
  INTO v_schedules
  FROM public.clinic_staff_schedules s
  WHERE s.clinic_id = v_clinic_id
    AND s.is_active = true
    AND s.staff_role IN ('doctor', 'owner');

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'doctor_id', a.doctor_id,
      'slot_time', a.slot_time
    )
  ), '[]'::jsonb)
  INTO v_booked
  FROM public.appointments a
  WHERE a.clinic_id = v_clinic_id
    AND a.appointment_date = p_date
    AND a.status IN ('scheduled', 'checked_in');

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', r.id,
      'user_id', r.user_id,
      'request_type', r.request_type,
      'requested_start_time', r.requested_start_time,
      'requested_end_time', r.requested_end_time,
      'target_dates', r.target_dates
    )
  ), '[]'::jsonb)
  INTO v_overrides
  FROM public.clinic_shift_change_requests r
  WHERE r.clinic_id = v_clinic_id
    AND r.status = 'approved'
    AND r.request_type IN ('leave', 'permission')
    AND r.target_dates IS NOT NULL
    AND p_date::text = ANY(r.target_dates);

  RETURN jsonb_build_object(
    'found', true,
    'clinic', jsonb_build_object(
      'id', v_clinic_id,
      'name', v_clinic_name,
      'slug', v_clinic_slug,
      'address', v_clinic_address,
      'phone', v_clinic_phone,
      'website_url', v_clinic_website,
      'photo_url', v_clinic_photo
    ),
    'doctors', v_doctors,
    'schedules', v_schedules,
    'booked_slots', v_booked,
    'approved_overrides', v_overrides
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_public_clinic_booking_info(TEXT, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_clinic_booking_info(TEXT, DATE) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 8. PUBLIC PRESCRIPTION SHARE: signed, expiring, revocable share tokens
--    Replaces anonymous direct table access with token-based SECURITY DEFINER RPCs.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.visit_share_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id UUID NOT NULL REFERENCES public.visits(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_visit_share_links_visit
  ON public.visit_share_links(visit_id);
CREATE INDEX IF NOT EXISTS idx_visit_share_links_expires
  ON public.visit_share_links(expires_at);

ALTER TABLE public.visit_share_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.visit_share_links FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.visit_share_links TO service_role;

CREATE OR REPLACE FUNCTION public.create_prescription_share_link(p_visit_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_visit RECORD;
  v_allowed BOOLEAN := FALSE;
  v_token TEXT;
  v_expires TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: sign in required';
  END IF;

  SELECT v.id, v.clinic_id INTO v_visit
  FROM public.visits v
  WHERE v.id = p_visit_id
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Visit not found';
  END IF;

  IF public.is_auth_superadmin() THEN
    v_allowed := TRUE;
  ELSE
    SELECT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = v_uid AND p.clinic_id = v_visit.clinic_id
    ) OR EXISTS (
      SELECT 1 FROM public.clinics c
      WHERE c.id = v_visit.clinic_id AND c.owner_id = v_uid
    ) INTO v_allowed;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Forbidden: you cannot share this prescription';
  END IF;

  IF public.check_rate_limit('sharelink:' || v_uid::text, 'prescription-share-link', 60, 3600) = false THEN
    RAISE EXCEPTION 'Too many share links created. Please try again later.';
  END IF;

  DELETE FROM public.visit_share_links WHERE expires_at <= now();

  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_expires := now() + interval '24 hours';

  INSERT INTO public.visit_share_links (visit_id, token, created_by, expires_at)
  VALUES (p_visit_id, v_token, v_uid, v_expires);

  RETURN jsonb_build_object('token', v_token, 'expires_at', v_expires);
END;
$$;
REVOKE ALL ON FUNCTION public.create_prescription_share_link(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_prescription_share_link(UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_public_prescription(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_link RECORD;
  v_result JSONB;
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 32 OR length(trim(p_token)) > 128 THEN
    RETURN NULL;
  END IF;

  IF public.check_rate_limit('rxshare_ip:' || public.get_request_ip(), 'public-rx-share-ip', 120, 60) = false
     OR public.check_rate_limit('rxshare_token:' || md5(trim(p_token)), 'public-rx-share-token', 60, 3600) = false THEN
    RAISE EXCEPTION 'Too many requests. Please try again later.';
  END IF;

  SELECT l.visit_id INTO v_link
  FROM public.visit_share_links l
  WHERE l.token = trim(p_token)
    AND l.expires_at > now()
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT to_jsonb(v) || jsonb_build_object(
    'patients', COALESCE((
      SELECT to_jsonb(p) FROM public.patients p WHERE p.id = v.patient_id LIMIT 1
    ), '{}'::jsonb),
    'prescriptions', COALESCE((
      SELECT jsonb_agg(to_jsonb(rx) ORDER BY rx.created_at DESC)
      FROM public.prescriptions rx
      WHERE rx.visit_id = v.id
    ), '[]'::jsonb),
    'clinics', COALESCE((
      SELECT jsonb_build_object('name', c.name, 'slug', c.slug, 'address', c.address, 'phone', c.phone)
      FROM public.clinics c WHERE c.id = v.clinic_id LIMIT 1
    ), '{}'::jsonb)
  )
  INTO v_result
  FROM public.visits v
  WHERE v.id = v_link.visit_id
  LIMIT 1;

  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_public_prescription(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_prescription(TEXT) TO anon, authenticated, service_role;
