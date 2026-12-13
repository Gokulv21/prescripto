-- Security Hardening Migration:
-- 1. Audit log table for sensitive clinical, print, billing, and auth actions
-- 2. Narrow prescription UPDATE RLS + dedicated mark_prescription_printed / log_prescription_reprint RPCs
-- 3. Granular billing RLS + server-side invoice total validation trigger
-- 4. Atomic race-free invoice number counter per clinic per year
-- 5. Clean up any leftover permissive debug policies from legacy migrations

-- 1. Audit Trail Table
CREATE TABLE IF NOT EXISTS public.clinic_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID REFERENCES public.clinics(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_clinic_audit_logs_clinic_created
  ON public.clinic_audit_logs(clinic_id, created_at DESC);

ALTER TABLE public.clinic_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Clinic audit logs owner read" ON public.clinic_audit_logs;
CREATE POLICY "Clinic audit logs owner read" ON public.clinic_audit_logs
  FOR SELECT TO authenticated
  USING (
    public.is_auth_superadmin()
    OR (clinic_id = public.get_auth_clinic_id() AND public.get_auth_role() IN ('owner', 'admin', 'superadmin'))
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_audit_logs.clinic_id AND c.owner_id = auth.uid())
  );

DROP POLICY IF EXISTS "Clinic audit logs insert" ON public.clinic_audit_logs;
CREATE POLICY "Clinic audit logs insert" ON public.clinic_audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    actor_id = auth.uid()
    AND (
      public.is_auth_superadmin()
      OR clinic_id = public.get_auth_clinic_id()
      OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_audit_logs.clinic_id AND c.owner_id = auth.uid())
    )
  );

-- 2. Remove any legacy permissive debug policies if still present
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND policyname ILIKE '%allow_all%'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;
END $$;

-- 3. Restrict direct UPDATE on prescriptions to Doctor / Owner / Superadmin only
DROP POLICY IF EXISTS "Clinic Scoped Update Prescriptions" ON public.prescriptions;
CREATE POLICY "Clinic Scoped Update Prescriptions" ON public.prescriptions
  FOR UPDATE TO authenticated
  USING (
    public.is_auth_superadmin()
    OR EXISTS (
      SELECT 1 FROM public.clinics c
      WHERE c.id = prescriptions.clinic_id AND c.owner_id = auth.uid()
    )
    OR (
      clinic_id = public.get_auth_clinic_id()
      AND (
        public.get_auth_role() IN ('owner', 'doctor')
        OR doctor_id = auth.uid()
      )
    )
  )
  WITH CHECK (
    public.is_auth_superadmin()
    OR EXISTS (
      SELECT 1 FROM public.clinics c
      WHERE c.id = prescriptions.clinic_id AND c.owner_id = auth.uid()
    )
    OR (
      clinic_id = public.get_auth_clinic_id()
      AND (
        public.get_auth_role() IN ('owner', 'doctor')
        OR doctor_id = auth.uid()
      )
    )
  );

-- Dedicated narrow RPC for staff/printer/doctor to mark a prescription as printed (cannot modify clinical fields)
CREATE OR REPLACE FUNCTION public.mark_prescription_printed(p_prescription_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic_id UUID;
  v_allowed BOOLEAN := FALSE;
BEGIN
  SELECT clinic_id INTO v_clinic_id
  FROM public.prescriptions
  WHERE id = p_prescription_id;

  IF v_clinic_id IS NULL THEN
    RETURN FALSE;
  END IF;

  v_allowed := (
    public.is_auth_superadmin()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = v_clinic_id AND c.owner_id = auth.uid())
    OR (
      v_clinic_id = public.get_auth_clinic_id()
      AND public.get_auth_role() IN ('staff', 'nurse', 'printer', 'doctor', 'owner', 'admin', 'superadmin')
    )
  );

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Forbidden: not authorized to mark prescriptions printed for this clinic';
  END IF;

  UPDATE public.prescriptions
  SET is_printed = TRUE,
      updated_at = NOW()
  WHERE id = p_prescription_id;

  INSERT INTO public.clinic_audit_logs (clinic_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (v_clinic_id, auth.uid(), 'prescription_printed', 'prescription', p_prescription_id::TEXT, '{}'::jsonb);

  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.log_prescription_reprint(p_prescription_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic_id UUID;
BEGIN
  SELECT clinic_id INTO v_clinic_id
  FROM public.prescriptions
  WHERE id = p_prescription_id;

  IF v_clinic_id IS NULL THEN
    RETURN FALSE;
  END IF;

  IF NOT (
    public.is_auth_superadmin()
    OR v_clinic_id = public.get_auth_clinic_id()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = v_clinic_id AND c.owner_id = auth.uid())
  ) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  INSERT INTO public.clinic_audit_logs (clinic_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (v_clinic_id, auth.uid(), 'prescription_reprinted', 'prescription', p_prescription_id::TEXT, '{}'::jsonb);

  RETURN TRUE;
END;
$$;

-- 4. Granular Billing RLS + Server-Side Validation
DROP POLICY IF EXISTS "Clinic invoices isolation" ON public.clinic_invoices;
DROP POLICY IF EXISTS "Clinic invoices read" ON public.clinic_invoices;
DROP POLICY IF EXISTS "Clinic invoices insert" ON public.clinic_invoices;
DROP POLICY IF EXISTS "Clinic invoices owner update" ON public.clinic_invoices;
DROP POLICY IF EXISTS "Clinic invoices owner delete" ON public.clinic_invoices;

CREATE POLICY "Clinic invoices read" ON public.clinic_invoices
  FOR SELECT TO authenticated
  USING (
    public.is_auth_superadmin()
    OR clinic_id = public.get_auth_clinic_id()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_invoices.clinic_id AND c.owner_id = auth.uid())
  );

CREATE POLICY "Clinic invoices insert" ON public.clinic_invoices
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_auth_superadmin()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_invoices.clinic_id AND c.owner_id = auth.uid())
    OR (
      clinic_id = public.get_auth_clinic_id()
      AND public.get_auth_role() IN ('owner', 'doctor', 'staff', 'nurse', 'admin')
    )
  );

CREATE POLICY "Clinic invoices owner update" ON public.clinic_invoices
  FOR UPDATE TO authenticated
  USING (
    public.is_auth_superadmin()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_invoices.clinic_id AND c.owner_id = auth.uid())
    OR (clinic_id = public.get_auth_clinic_id() AND public.get_auth_role() IN ('owner', 'admin'))
  )
  WITH CHECK (
    public.is_auth_superadmin()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_invoices.clinic_id AND c.owner_id = auth.uid())
    OR (clinic_id = public.get_auth_clinic_id() AND public.get_auth_role() IN ('owner', 'admin'))
  );

CREATE POLICY "Clinic invoices owner delete" ON public.clinic_invoices
  FOR DELETE TO authenticated
  USING (
    public.is_auth_superadmin()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_invoices.clinic_id AND c.owner_id = auth.uid())
    OR (clinic_id = public.get_auth_clinic_id() AND public.get_auth_role() IN ('owner', 'admin'))
  );

DROP POLICY IF EXISTS "Clinic invoice items isolation" ON public.clinic_invoice_items;
DROP POLICY IF EXISTS "Clinic invoice items read" ON public.clinic_invoice_items;
DROP POLICY IF EXISTS "Clinic invoice items insert" ON public.clinic_invoice_items;
DROP POLICY IF EXISTS "Clinic invoice items owner mutate" ON public.clinic_invoice_items;
DROP POLICY IF EXISTS "Clinic invoice items owner delete" ON public.clinic_invoice_items;

CREATE POLICY "Clinic invoice items read" ON public.clinic_invoice_items
  FOR SELECT TO authenticated
  USING (
    public.is_auth_superadmin()
    OR clinic_id = public.get_auth_clinic_id()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_invoice_items.clinic_id AND c.owner_id = auth.uid())
  );

CREATE POLICY "Clinic invoice items insert" ON public.clinic_invoice_items
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_auth_superadmin()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_invoice_items.clinic_id AND c.owner_id = auth.uid())
    OR (
      clinic_id = public.get_auth_clinic_id()
      AND public.get_auth_role() IN ('owner', 'doctor', 'staff', 'nurse', 'admin')
    )
  );

CREATE POLICY "Clinic invoice items owner mutate" ON public.clinic_invoice_items
  FOR UPDATE TO authenticated
  USING (
    public.is_auth_superadmin()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_invoice_items.clinic_id AND c.owner_id = auth.uid())
    OR (clinic_id = public.get_auth_clinic_id() AND public.get_auth_role() IN ('owner', 'admin'))
  )
  WITH CHECK (
    public.is_auth_superadmin()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_invoice_items.clinic_id AND c.owner_id = auth.uid())
    OR (clinic_id = public.get_auth_clinic_id() AND public.get_auth_role() IN ('owner', 'admin'))
  );

CREATE POLICY "Clinic invoice items owner delete" ON public.clinic_invoice_items
  FOR DELETE TO authenticated
  USING (
    public.is_auth_superadmin()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_invoice_items.clinic_id AND c.owner_id = auth.uid())
    OR (clinic_id = public.get_auth_clinic_id() AND public.get_auth_role() IN ('owner', 'admin'))
  );

-- Server-side financial validation trigger
CREATE OR REPLACE FUNCTION public.validate_clinic_invoice_totals()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.subtotal < 0 OR NEW.discount_amount < 0 OR NEW.tax_amount < 0 OR NEW.total_amount < 0 THEN
    RAISE EXCEPTION 'Invoice financial amounts cannot be negative';
  END IF;

  -- Enforce canonical server-side calculation: total = max(0, subtotal - discount + tax)
  NEW.total_amount := GREATEST(0, ROUND((COALESCE(NEW.subtotal, 0) - COALESCE(NEW.discount_amount, 0) + COALESCE(NEW.tax_amount, 0))::NUMERIC, 2));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_clinic_invoice_totals ON public.clinic_invoices;
CREATE TRIGGER trg_validate_clinic_invoice_totals
  BEFORE INSERT OR UPDATE ON public.clinic_invoices
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_clinic_invoice_totals();

-- 5. Atomic Race-Free Invoice Number Generator
CREATE TABLE IF NOT EXISTS public.clinic_invoice_counters (
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  year TEXT NOT NULL,
  last_number INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (clinic_id, year)
);

ALTER TABLE public.clinic_invoice_counters ENABLE ROW LEVEL SECURITY;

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
BEGIN
  SELECT COALESCE(NULLIF(TRIM(invoice_prefix), ''), 'INV')
  INTO v_prefix
  FROM public.clinic_billing_settings
  WHERE clinic_id = p_clinic_id;

  IF v_prefix IS NULL THEN
    v_prefix := 'INV';
  END IF;

  v_year := to_char(CURRENT_DATE, 'YYYY');

  -- Seed counter from existing invoices if first time for this clinic/year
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
