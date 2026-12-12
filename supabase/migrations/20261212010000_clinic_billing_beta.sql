-- ==============================================================================
-- PRESCRIPTO BILLING (BETA) - MULTI-TENANT OWNER-CONTROLLED SCHEMA
-- Safe, idempotent migration for per-clinic billing settings, catalog, & invoices
-- ==============================================================================

-- 1. Owner-controlled per-clinic billing configuration
CREATE TABLE IF NOT EXISTS public.clinic_billing_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL UNIQUE REFERENCES public.clinics(id) ON DELETE CASCADE,
  is_enabled BOOLEAN NOT NULL DEFAULT false,
  default_consultation_fee NUMERIC(10,2) NOT NULL DEFAULT 200,
  followup_free_days INTEGER NOT NULL DEFAULT 0,
  followup_fee NUMERIC(10,2) NOT NULL DEFAULT 100,
  tax_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  max_staff_discount_percent NUMERIC(5,2) NOT NULL DEFAULT 10,
  receipt_format TEXT NOT NULL DEFAULT 'a4' CHECK (receipt_format IN ('a4', 'thermal')),
  invoice_prefix TEXT NOT NULL DEFAULT 'INV',
  gstin TEXT,
  footer_note TEXT DEFAULT 'Thank you for visiting. Wishing you a speedy recovery!',
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Owner-controlled service / procedure / medicine fee catalog
CREATE TABLE IF NOT EXISTS public.clinic_billing_catalog (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'procedure' CHECK (category IN ('consultation', 'procedure', 'medicine', 'lab', 'other')),
  name TEXT NOT NULL,
  unit_price NUMERIC(10,2) NOT NULL DEFAULT 0,
  doctor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_clinic_billing_catalog_clinic
  ON public.clinic_billing_catalog(clinic_id, is_active);

-- 3. Clinic invoices (one or more bills per visit/patient, strictly clinic-isolated)
CREATE TABLE IF NOT EXISTS public.clinic_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  visit_id UUID REFERENCES public.visits(id) ON DELETE SET NULL,
  patient_id UUID REFERENCES public.patients(id) ON DELETE SET NULL,
  doctor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  invoice_number TEXT NOT NULL,
  subtotal NUMERIC(10,2) NOT NULL DEFAULT 0,
  discount_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'paid' CHECK (payment_status IN ('paid', 'pending', 'partial', 'cancelled')),
  payment_mode TEXT NOT NULL DEFAULT 'cash' CHECK (payment_mode IN ('cash', 'upi', 'card', 'split')),
  cash_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  upi_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  card_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (clinic_id, invoice_number)
);

CREATE INDEX IF NOT EXISTS idx_clinic_invoices_clinic_created
  ON public.clinic_invoices(clinic_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_clinic_invoices_visit
  ON public.clinic_invoices(visit_id);

-- 4. Line items per invoice
CREATE TABLE IF NOT EXISTS public.clinic_invoice_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id UUID NOT NULL REFERENCES public.clinic_invoices(id) ON DELETE CASCADE,
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  catalog_id UUID REFERENCES public.clinic_billing_catalog(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'other',
  quantity NUMERIC(10,2) NOT NULL DEFAULT 1,
  unit_price NUMERIC(10,2) NOT NULL DEFAULT 0,
  line_total NUMERIC(10,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_clinic_invoice_items_invoice
  ON public.clinic_invoice_items(invoice_id);

-- 5. Enable RLS
ALTER TABLE public.clinic_billing_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_billing_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_invoice_items ENABLE ROW LEVEL SECURITY;

-- 6. RLS Policies: Settings (Read: Clinic Members | Write: Owner & Superadmin)
DROP POLICY IF EXISTS "Billing settings clinic read" ON public.clinic_billing_settings;
CREATE POLICY "Billing settings clinic read" ON public.clinic_billing_settings
  FOR SELECT TO authenticated
  USING (
    public.is_auth_superadmin()
    OR clinic_id = public.get_auth_clinic_id()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_billing_settings.clinic_id AND c.owner_id = auth.uid())
  );

DROP POLICY IF EXISTS "Billing settings owner write" ON public.clinic_billing_settings;
CREATE POLICY "Billing settings owner write" ON public.clinic_billing_settings
  FOR ALL TO authenticated
  USING (
    public.is_auth_superadmin()
    OR (clinic_id = public.get_auth_clinic_id() AND public.get_auth_role() = 'owner')
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_billing_settings.clinic_id AND c.owner_id = auth.uid())
  )
  WITH CHECK (
    public.is_auth_superadmin()
    OR (clinic_id = public.get_auth_clinic_id() AND public.get_auth_role() = 'owner')
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_billing_settings.clinic_id AND c.owner_id = auth.uid())
  );

-- 7. RLS Policies: Catalog (Read: Clinic Members | Write: Owner & Superadmin)
DROP POLICY IF EXISTS "Billing catalog clinic read" ON public.clinic_billing_catalog;
CREATE POLICY "Billing catalog clinic read" ON public.clinic_billing_catalog
  FOR SELECT TO authenticated
  USING (
    public.is_auth_superadmin()
    OR clinic_id = public.get_auth_clinic_id()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_billing_catalog.clinic_id AND c.owner_id = auth.uid())
  );

DROP POLICY IF EXISTS "Billing catalog owner write" ON public.clinic_billing_catalog;
CREATE POLICY "Billing catalog owner write" ON public.clinic_billing_catalog
  FOR ALL TO authenticated
  USING (
    public.is_auth_superadmin()
    OR (clinic_id = public.get_auth_clinic_id() AND public.get_auth_role() = 'owner')
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_billing_catalog.clinic_id AND c.owner_id = auth.uid())
  )
  WITH CHECK (
    public.is_auth_superadmin()
    OR (clinic_id = public.get_auth_clinic_id() AND public.get_auth_role() = 'owner')
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_billing_catalog.clinic_id AND c.owner_id = auth.uid())
  );

-- 8. RLS Policies: Invoices & Items (Clinic Scoped)
DROP POLICY IF EXISTS "Clinic invoices isolation" ON public.clinic_invoices;
CREATE POLICY "Clinic invoices isolation" ON public.clinic_invoices
  FOR ALL TO authenticated
  USING (
    public.is_auth_superadmin()
    OR clinic_id = public.get_auth_clinic_id()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_invoices.clinic_id AND c.owner_id = auth.uid())
  )
  WITH CHECK (
    public.is_auth_superadmin()
    OR clinic_id = public.get_auth_clinic_id()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_invoices.clinic_id AND c.owner_id = auth.uid())
  );

DROP POLICY IF EXISTS "Clinic invoice items isolation" ON public.clinic_invoice_items;
CREATE POLICY "Clinic invoice items isolation" ON public.clinic_invoice_items
  FOR ALL TO authenticated
  USING (
    public.is_auth_superadmin()
    OR clinic_id = public.get_auth_clinic_id()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_invoice_items.clinic_id AND c.owner_id = auth.uid())
  )
  WITH CHECK (
    public.is_auth_superadmin()
    OR clinic_id = public.get_auth_clinic_id()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_invoice_items.clinic_id AND c.owner_id = auth.uid())
  );

-- 9. Helper RPC to generate sequential invoice numbers per clinic per year
CREATE OR REPLACE FUNCTION public.get_next_invoice_number(p_clinic_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prefix TEXT;
  v_year TEXT;
  v_count INTEGER;
BEGIN
  SELECT COALESCE(NULLIF(TRIM(invoice_prefix), ''), 'INV')
  INTO v_prefix
  FROM public.clinic_billing_settings
  WHERE clinic_id = p_clinic_id;

  IF v_prefix IS NULL THEN
    v_prefix := 'INV';
  END IF;

  v_year := to_char(CURRENT_DATE, 'YYYY');

  SELECT COUNT(*) + 1
  INTO v_count
  FROM public.clinic_invoices
  WHERE clinic_id = p_clinic_id
    AND invoice_number LIKE v_prefix || '-' || v_year || '-%';

  RETURN v_prefix || '-' || v_year || '-' || lpad(v_count::TEXT, 4, '0');
END;
$$;
