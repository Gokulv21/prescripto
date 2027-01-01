-- Allow ONLY Clinic Owners / Co-Owners (NOT even superadmins) to permanently delete ONLY billing records
-- (clinic_invoices, cascading to clinic_invoice_items & clinic_invoice_revision_requests)
-- within a chosen timeframe. Patients, visits, and prescriptions are NEVER touched.

DROP POLICY IF EXISTS "Owners can delete clinic invoices" ON public.clinic_invoices;
CREATE POLICY "Owners can delete clinic invoices"
ON public.clinic_invoices
FOR DELETE
USING (
  EXISTS (
    SELECT 1
    FROM public.clinics c
    WHERE c.id = clinic_invoices.clinic_id
      AND c.owner_id = auth.uid()
  )
  OR EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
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
    WHERE p.id = v_user_id
      AND p.clinic_id = p_clinic_id
      AND p.role::text = 'owner'
  )
  INTO v_authorized;

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'Forbidden: only the clinic owner can delete billing records';
  END IF;

  -- Explicitly remove any revision requests tied to invoices in this range
  DELETE FROM public.clinic_invoice_revision_requests r
  USING public.clinic_invoices i
  WHERE r.invoice_id = i.id
    AND i.clinic_id = p_clinic_id
    AND i.created_at >= p_from
    AND i.created_at < p_to;

  -- Explicitly remove line items tied to invoices in this range
  DELETE FROM public.clinic_invoice_items it
  USING public.clinic_invoices i
  WHERE it.invoice_id = i.id
    AND i.clinic_id = p_clinic_id
    AND i.created_at >= p_from
    AND i.created_at < p_to;

  -- Permanently delete ONLY the invoices in this range (never touches patients/visits/prescriptions)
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
