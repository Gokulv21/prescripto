-- Store official clinic/owner email and monthly product/billing digest opt-in preference
ALTER TABLE public.clinics
  ADD COLUMN IF NOT EXISTS contact_email TEXT,
  ADD COLUMN IF NOT EXISTS monthly_updates_opt_in BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_clinics_monthly_updates_opt_in
  ON public.clinics(monthly_updates_opt_in)
  WHERE monthly_updates_opt_in = true AND contact_email IS NOT NULL;
  