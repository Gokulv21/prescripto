-- ==============================================================================
-- PRESCRIPTO HOSPITAL APPOINTMENTS, 24/7 SHIFTS & PUBLIC QR BOOKING
-- Multi-tenant, owner-controlled schedules with shift-change approval workflow
-- ==============================================================================

-- 0. Official Clinic / Hospital Website URL for QR & Quick Link
ALTER TABLE public.clinics ADD COLUMN IF NOT EXISTS website_url TEXT;

-- 1. Per-Doctor & Staff Weekly/24x7 Shift Schedules
CREATE TABLE IF NOT EXISTS public.clinic_staff_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  staff_name TEXT NOT NULL,
  staff_role TEXT NOT NULL DEFAULT 'doctor' CHECK (staff_role IN ('owner', 'doctor', 'staff')),
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6), -- 0=Sun .. 6=Sat
  start_time TEXT NOT NULL DEFAULT '09:00', -- HH:MM (24h)
  end_time TEXT NOT NULL DEFAULT '17:00',   -- HH:MM (24h)
  is_24_hours BOOLEAN NOT NULL DEFAULT false,
  slot_duration_mins INTEGER NOT NULL DEFAULT 15 CHECK (slot_duration_mins BETWEEN 5 AND 120),
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (clinic_id, user_id, day_of_week)
);

CREATE INDEX IF NOT EXISTS idx_clinic_staff_schedules_clinic_day
  ON public.clinic_staff_schedules (clinic_id, day_of_week, is_active);

-- 2. Staff / Doctor Shift Change Requests (Requires Owner Approval)
CREATE TABLE IF NOT EXISTS public.clinic_shift_change_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  requester_name TEXT NOT NULL,
  requester_role TEXT NOT NULL DEFAULT 'doctor',
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  requested_start_time TEXT NOT NULL,
  requested_end_time TEXT NOT NULL,
  requested_is_24_hours BOOLEAN NOT NULL DEFAULT false,
  request_type TEXT NOT NULL DEFAULT 'shift_change' CHECK (request_type IN ('shift_change', 'leave', 'permission')),
  target_dates TEXT[],
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.clinic_shift_change_requests ADD COLUMN IF NOT EXISTS request_type TEXT NOT NULL DEFAULT 'shift_change';
ALTER TABLE public.clinic_shift_change_requests ADD COLUMN IF NOT EXISTS target_dates TEXT[];

CREATE INDEX IF NOT EXISTS idx_shift_requests_clinic_status
  ON public.clinic_shift_change_requests (clinic_id, status, created_at DESC);

-- 3. Hospital Appointments (Walk-In, Phone, & Public QR Self-Booking)
CREATE TABLE IF NOT EXISTS public.appointments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  patient_id UUID REFERENCES public.patients(id) ON DELETE SET NULL,
  patient_reg_no TEXT,
  patient_name TEXT NOT NULL,
  patient_phone TEXT NOT NULL,
  patient_type TEXT NOT NULL DEFAULT 'new' CHECK (patient_type IN ('old', 'new')),
  doctor_id UUID NOT NULL,
  doctor_name TEXT NOT NULL,
  appointment_date DATE NOT NULL,
  slot_time TEXT NOT NULL, -- HH:MM (24h)
  booking_source TEXT NOT NULL DEFAULT 'walk_in' CHECK (booking_source IN ('walk_in', 'phone', 'qr_public')),
  booked_via_qr BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'checked_in', 'completed', 'cancelled', 'no_show')),
  visit_id UUID REFERENCES public.visits(id) ON DELETE SET NULL,
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_appointments_clinic_date
  ON public.appointments (clinic_id, appointment_date, slot_time);

-- Prevent double-booking the same doctor & slot for active appointments
CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_unique_active_slot
  ON public.appointments (clinic_id, doctor_id, appointment_date, slot_time)
  WHERE status IN ('scheduled', 'checked_in');

-- 4. Enable RLS
ALTER TABLE public.clinic_staff_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_shift_change_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;

-- 5. RLS Policies: Schedules
DROP POLICY IF EXISTS "Schedules clinic read" ON public.clinic_staff_schedules;
CREATE POLICY "Schedules clinic read" ON public.clinic_staff_schedules
  FOR SELECT TO authenticated
  USING (
    public.is_auth_superadmin()
    OR clinic_id = public.get_auth_clinic_id()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_staff_schedules.clinic_id AND c.owner_id = auth.uid())
  );

DROP POLICY IF EXISTS "Schedules owner write" ON public.clinic_staff_schedules;
CREATE POLICY "Schedules owner write" ON public.clinic_staff_schedules
  FOR ALL TO authenticated
  USING (
    public.is_auth_superadmin()
    OR (clinic_id = public.get_auth_clinic_id() AND public.get_auth_role() = 'owner')
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_staff_schedules.clinic_id AND c.owner_id = auth.uid())
  )
  WITH CHECK (
    public.is_auth_superadmin()
    OR (clinic_id = public.get_auth_clinic_id() AND public.get_auth_role() = 'owner')
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_staff_schedules.clinic_id AND c.owner_id = auth.uid())
  );

-- 6. RLS Policies: Shift Change Requests
DROP POLICY IF EXISTS "Shift requests clinic read" ON public.clinic_shift_change_requests;
CREATE POLICY "Shift requests clinic read" ON public.clinic_shift_change_requests
  FOR SELECT TO authenticated
  USING (
    public.is_auth_superadmin()
    OR clinic_id = public.get_auth_clinic_id()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_shift_change_requests.clinic_id AND c.owner_id = auth.uid())
  );

DROP POLICY IF EXISTS "Shift requests member insert" ON public.clinic_shift_change_requests;
CREATE POLICY "Shift requests member insert" ON public.clinic_shift_change_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_auth_superadmin()
    OR clinic_id = public.get_auth_clinic_id()
  );

DROP POLICY IF EXISTS "Shift requests owner update" ON public.clinic_shift_change_requests;
CREATE POLICY "Shift requests owner update" ON public.clinic_shift_change_requests
  FOR UPDATE TO authenticated
  USING (
    public.is_auth_superadmin()
    OR (clinic_id = public.get_auth_clinic_id() AND public.get_auth_role() = 'owner')
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_shift_change_requests.clinic_id AND c.owner_id = auth.uid())
  );

-- 7. RLS Policies: Appointments (Authenticated Clinic Members)
DROP POLICY IF EXISTS "Appointments clinic isolation" ON public.appointments;
CREATE POLICY "Appointments clinic isolation" ON public.appointments
  FOR ALL TO authenticated
  USING (
    public.is_auth_superadmin()
    OR clinic_id = public.get_auth_clinic_id()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = appointments.clinic_id AND c.owner_id = auth.uid())
  )
  WITH CHECK (
    public.is_auth_superadmin()
    OR clinic_id = public.get_auth_clinic_id()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = appointments.clinic_id AND c.owner_id = auth.uid())
  );

-- 8. Public Self-Booking RPCs (Zero PII leaked to anon)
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
  v_clinic_id UUID;
  v_clinic_name TEXT;
  v_clinic_slug TEXT;
  v_clinic_address TEXT;
  v_clinic_phone TEXT;
  v_clinic_blocked BOOLEAN;
  v_schedules JSONB;
  v_booked JSONB;
  v_overrides JSONB;
BEGIN
  SELECT id, name, slug, address, phone, is_blocked
  INTO v_clinic_id, v_clinic_name, v_clinic_slug, v_clinic_address, v_clinic_phone, v_clinic_blocked
  FROM public.clinics
  WHERE slug = p_slug
  LIMIT 1;

  IF NOT FOUND OR v_clinic_blocked THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'user_id', s.user_id,
      'staff_name', s.staff_name,
      'staff_role', s.staff_role,
      'day_of_week', s.day_of_week,
      'start_time', s.start_time,
      'end_time', s.end_time,
      'is_24_hours', s.is_24_hours,
      'slot_duration_mins', s.slot_duration_mins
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
      'phone', v_clinic_phone
    ),
    'schedules', v_schedules,
    'booked_slots', v_booked,
    'approved_overrides', v_overrides
  );
END;
$$;

-- Enable Supabase Realtime for live public booking & doctor availability updates
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.appointments;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.clinic_staff_schedules;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.clinic_shift_change_requests;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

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
  v_clinic_owner_id UUID;
  v_clinic_blocked BOOLEAN;
  v_patient_id UUID := NULL;
  v_appt_id UUID;
BEGIN
  SELECT id, name, owner_id, is_blocked
  INTO v_clinic_id, v_clinic_name, v_clinic_owner_id, v_clinic_blocked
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

  RETURN jsonb_build_object(
    'id', v_appt_id,
    'patient_linked', (v_patient_id IS NOT NULL),
    'clinic_name', v_clinic.name
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_clinic_booking_info(TEXT, DATE) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_public_appointment(TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, DATE, TEXT, BOOLEAN, TEXT) TO anon, authenticated;
