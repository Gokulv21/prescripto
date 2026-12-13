-- Billing Revision Requests & Owner Approval Workflow
CREATE TABLE IF NOT EXISTS public.clinic_invoice_revision_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  invoice_id UUID NOT NULL REFERENCES public.clinic_invoices(id) ON DELETE CASCADE,
  requested_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  requested_by_name TEXT,
  proposed_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  proposed_subtotal NUMERIC(10,2) NOT NULL DEFAULT 0,
  proposed_discount NUMERIC(10,2) NOT NULL DEFAULT 0,
  proposed_tax NUMERIC(10,2) NOT NULL DEFAULT 0,
  proposed_total NUMERIC(10,2) NOT NULL DEFAULT 0,
  proposed_payment_mode TEXT NOT NULL DEFAULT 'cash',
  proposed_payment_status TEXT NOT NULL DEFAULT 'paid',
  proposed_notes TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invoice_revisions_clinic_status
  ON public.clinic_invoice_revision_requests(clinic_id, status, created_at DESC);

ALTER TABLE public.clinic_invoice_revision_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Invoice revisions clinic read" ON public.clinic_invoice_revision_requests;
CREATE POLICY "Invoice revisions clinic read" ON public.clinic_invoice_revision_requests
  FOR SELECT TO authenticated
  USING (
    public.is_auth_superadmin()
    OR clinic_id = public.get_auth_clinic_id()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_invoice_revision_requests.clinic_id AND c.owner_id = auth.uid())
  );

DROP POLICY IF EXISTS "Invoice revisions staff insert" ON public.clinic_invoice_revision_requests;
CREATE POLICY "Invoice revisions staff insert" ON public.clinic_invoice_revision_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    requested_by = auth.uid()
    AND (
      public.is_auth_superadmin()
      OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_invoice_revision_requests.clinic_id AND c.owner_id = auth.uid())
      OR (
        clinic_id = public.get_auth_clinic_id()
        AND public.get_auth_role() IN ('owner', 'doctor', 'staff', 'nurse', 'admin')
      )
    )
  );

DROP POLICY IF EXISTS "Invoice revisions owner update" ON public.clinic_invoice_revision_requests;
CREATE POLICY "Invoice revisions owner update" ON public.clinic_invoice_revision_requests
  FOR UPDATE TO authenticated
  USING (
    public.is_auth_superadmin()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_invoice_revision_requests.clinic_id AND c.owner_id = auth.uid())
    OR (clinic_id = public.get_auth_clinic_id() AND public.get_auth_role() IN ('owner', 'admin'))
  );

-- Atomic RPC for Owner/Superadmin to approve and apply an invoice revision
CREATE OR REPLACE FUNCTION public.approve_invoice_revision(p_request_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req RECORD;
  v_item JSONB;
  v_allowed BOOLEAN := FALSE;
BEGIN
  SELECT * INTO v_req
  FROM public.clinic_invoice_revision_requests
  WHERE id = p_request_id;

  IF v_req IS NULL OR v_req.status <> 'pending' THEN
    RETURN FALSE;
  END IF;

  v_allowed := (
    public.is_auth_superadmin()
    OR EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = v_req.clinic_id AND c.owner_id = auth.uid())
    OR (v_req.clinic_id = public.get_auth_clinic_id() AND public.get_auth_role() IN ('owner', 'admin'))
  );

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Forbidden: Only clinic owners may approve bill revisions.';
  END IF;

  UPDATE public.clinic_invoices
  SET subtotal = v_req.proposed_subtotal,
      discount_amount = v_req.proposed_discount,
      tax_amount = v_req.proposed_tax,
      total_amount = v_req.proposed_total,
      payment_mode = v_req.proposed_payment_mode,
      payment_status = v_req.proposed_payment_status,
      cash_amount = CASE WHEN v_req.proposed_payment_status = 'paid' AND v_req.proposed_payment_mode = 'cash' THEN v_req.proposed_total ELSE 0 END,
      upi_amount = CASE WHEN v_req.proposed_payment_status = 'paid' AND v_req.proposed_payment_mode = 'upi' THEN v_req.proposed_total ELSE 0 END,
      card_amount = CASE WHEN v_req.proposed_payment_status = 'paid' AND v_req.proposed_payment_mode = 'card' THEN v_req.proposed_total ELSE 0 END,
      notes = v_req.proposed_notes,
      updated_at = NOW()
  WHERE id = v_req.invoice_id;

  DELETE FROM public.clinic_invoice_items WHERE invoice_id = v_req.invoice_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_req.proposed_items)
  LOOP
    INSERT INTO public.clinic_invoice_items (
      invoice_id, clinic_id, item_name, category, quantity, unit_price, line_total
    ) VALUES (
      v_req.invoice_id,
      v_req.clinic_id,
      COALESCE(v_item->>'item_name', 'Item'),
      COALESCE(v_item->>'category', 'other'),
      GREATEST(1, COALESCE((v_item->>'quantity')::INTEGER, 1)),
      GREATEST(0, COALESCE((v_item->>'unit_price')::NUMERIC, 0)),
      GREATEST(0, COALESCE((v_item->>'line_total')::NUMERIC, 0))
    );
  END LOOP;

  UPDATE public.clinic_invoice_revision_requests
  SET status = 'approved',
      reviewed_by = auth.uid(),
      reviewed_at = NOW()
  WHERE id = p_request_id;

  INSERT INTO public.clinic_audit_logs (clinic_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_req.clinic_id,
    auth.uid(),
    'invoice_revision_approved',
    'invoice',
    v_req.invoice_id::TEXT,
    jsonb_build_object('request_id', p_request_id, 'new_total', v_req.proposed_total)
  );

  RETURN TRUE;
END;
$$;
