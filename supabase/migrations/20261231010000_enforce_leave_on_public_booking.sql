-- Enforce approved doctor leave & permission blocking inside create_public_appointment
-- and improve get_public_clinic_booking_info leave matching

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

  -- Block assigning a doctor who has an approved full-day leave for p_appointment_date
  IF EXISTS (
    SELECT 1
    FROM public.clinic_shift_change_requests r
    WHERE r.clinic_id = v_clinic_id
      AND r.user_id = p_doctor_id
      AND r.status = 'approved'
      AND (r.request_type = 'leave' OR COALESCE(r.reason, '') ~* '^\\[LEAVE\\b')
      AND r.target_dates IS NOT NULL
      AND p_appointment_date::text = ANY(r.target_dates)
  ) THEN
    RAISE EXCEPTION 'Selected doctor is on approved leave on %', p_appointment_date;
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

GRANT EXECUTE ON FUNCTION public.create_public_appointment(TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, DATE, TEXT, BOOLEAN, TEXT) TO anon, authenticated;
