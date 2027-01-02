-- Lab / Diagnostics module: lab orders per clinic.
-- Clinic members can create and update orders for their own clinic only.
-- Superadmins can read and manage all clinics.

CREATE TABLE IF NOT EXISTS public.lab_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  visit_id uuid REFERENCES public.visits(id) ON DELETE SET NULL,
  patient_name text NOT NULL,
  patient_phone text,
  test_name text NOT NULL,
  test_category text,
  priority text NOT NULL DEFAULT 'routine' CHECK (priority IN ('routine', 'urgent')),
  status text NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered', 'sample_collected', 'processing', 'completed', 'cancelled')),
  clinical_notes text,
  ordered_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ordered_by_name text,
  result_summary text,
  result_file_path text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lab_orders_clinic_created ON public.lab_orders(clinic_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lab_orders_patient ON public.lab_orders(patient_id, clinic_id);
CREATE INDEX IF NOT EXISTS idx_lab_orders_status ON public.lab_orders(clinic_id, status);

ALTER TABLE public.lab_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "lab_orders_clinic_access" ON public.lab_orders;
CREATE POLICY "lab_orders_clinic_access" ON public.lab_orders
  FOR ALL TO authenticated
  USING (
    clinic_id = public.get_auth_clinic_id()
    OR public.is_auth_superadmin()
  )
  WITH CHECK (
    clinic_id = public.get_auth_clinic_id()
    OR public.is_auth_superadmin()
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.lab_orders TO authenticated;

-- Private storage bucket for lab reports. Files live under <clinic_id>/<order_id>/.
INSERT INTO storage.buckets (id, name, public)
VALUES ('lab-results', 'lab-results', false)
ON CONFLICT (id) DO UPDATE SET public = false;

DROP POLICY IF EXISTS "lab_results_storage_isolation" ON storage.objects;
CREATE POLICY "lab_results_storage_isolation" ON storage.objects
  FOR ALL TO authenticated
  USING (
    bucket_id = 'lab-results'
    AND (
      (storage.foldername(name))[1] = public.get_auth_clinic_id()::text
      OR public.is_auth_superadmin()
    )
  )
  WITH CHECK (
    bucket_id = 'lab-results'
    AND (
      (storage.foldername(name))[1] = public.get_auth_clinic_id()::text
      OR public.is_auth_superadmin()
    )
  );
