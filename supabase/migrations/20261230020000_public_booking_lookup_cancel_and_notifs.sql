-- ==============================================================================
-- PUBLIC BOOKING ENHANCEMENTS: DOCTORS INFO, CLINIC-WIDE NOTIFICATIONS,
-- RETURNING-PATIENT APPOINTMENT PASS LOOKUP & SAFE PUBLIC CANCELLATION
-- ==============================================================================

ALTER TABLE public.clinics
  ADD COLUMN IF NOT EXISTS photo_url TEXT;

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;

-- 1. Helper: Fan-out notification to all Owner, Doctors & Staff of a clinic
CREATE OR REPLACE FUNCTION public.notify_clinic_team(
  p_clinic_id UUID,
  p_title TEXT,
  p_message TEXT,
  p_type TEXT DEFAULT 'info'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID;
BEGIN
  FOR v_uid IN
    SELECT DISTINCT uid FROM (
      SELECT c.owner_id AS uid
      FROM public.clinics c
      WHERE c.id = p_clinic_id AND c.owner_id IS NOT NULL
      UNION
      SELECT p.user_id AS uid
      FROM public.profiles p
      WHERE p.clinic_id = p_clinic_id
        AND p.user_id IS NOT NULL
        AND p.role IN ('owner', 'doctor', 'staff')
    ) recipients
  LOOP
    INSERT INTO public.notifications (user_id, clinic_id, title, message, type, is_read)
    VALUES (v_uid, p_clinic_id, p_title, p_message, p_type, false);
  END LOOP;
END;
$$;

-- 2. Updated Public Booking Info RPC (Returns clinic details, registered doctors, active schedules & overrides)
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

-- 3. Fixed create_public_appointment + Clinic-Wide Notifications (Owner, Doctor, Staff)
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
BEGIN
  SELECT id, name, is_blocked
  INTO v_clinic_id, v_clinic_name, v_clinic_blocked
  FROM public.clinics
  WHERE slug = p_slug
  LIMIT 1;

  IF NOT FOUND OR v_clinic_blocked THEN
    RAISE EXCEPTION 'Clinic not found or unavailable';
  END IF;

  -- If patient scanned their old Rx QR (registration_id), safely link patient_id
  IF p_patient_reg_no IS NOT NULL AND length(trim(p_patient_reg_no)) > 0 THEN
    SELECT id INTO v_patient_id
    FROM public.patients
    WHERE clinic_id = v_clinic_id
      AND (registration_id = trim(p_patient_reg_no) OR reg_no = trim(p_patient_reg_no))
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
    trim(p_patient_name),
    trim(p_patient_phone),
    CASE WHEN p_patient_type = 'old' THEN 'old' ELSE 'new' END,
    p_doctor_id,
    trim(p_doctor_name),
    p_appointment_date,
    trim(p_slot_time),
    'qr_public',
    COALESCE(p_booked_via_qr, false),
    'scheduled',
    NULLIF(trim(COALESCE(p_notes, '')), '')
  )
  RETURNING id INTO v_appt_id;

  v_notif_msg := format(
    '%s (%s) booked %s on %s at %s via Public QR.',
    trim(p_patient_name),
    trim(p_patient_phone),
    trim(p_doctor_name),
    to_char(p_appointment_date, 'DD Mon YYYY'),
    trim(p_slot_time)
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

-- 4. Returning Patient Appointment Pass Lookup (Requires matching phone OR exact browser booking UUIDs)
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
BEGIN
  SELECT id INTO v_clinic_id
  FROM public.clinics
  WHERE slug = p_slug AND COALESCE(is_blocked, false) = false
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN '[]'::jsonb;
  END IF;

  v_clean_phone := right(regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g'), 10);
  IF length(v_clean_phone) < 10 AND (p_ids IS NULL OR array_length(p_ids, 1) IS NULL) THEN
    RETURN '[]'::jsonb;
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
      (length(v_clean_phone) = 10 AND right(regexp_replace(a.patient_phone, '\D', '', 'g'), 10) = v_clean_phone)
      OR (p_ids IS NOT NULL AND a.id = ANY(p_ids))
    );

  RETURN v_rows;
END;
$$;

-- 5. Public Self-Cancellation RPC + Clinic-Wide Cancellation Notification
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
  IF length(v_clean_phone) = 10
     AND right(regexp_replace(v_appt.patient_phone, '\D', '', 'g'), 10) <> v_clean_phone THEN
    RAISE EXCEPTION 'Phone number does not match this appointment';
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

GRANT EXECUTE ON FUNCTION public.get_public_clinic_booking_info(TEXT, DATE) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_public_appointment(TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, DATE, TEXT, BOOLEAN, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_patient_appointments(TEXT, TEXT, UUID[]) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_public_appointment(TEXT, UUID, TEXT) TO anon, authenticated;
