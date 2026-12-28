-- Composite indexes for high-concurrency clinic operations on Micro Postgres compute
-- Safe & idempotent (IF NOT EXISTS)

CREATE INDEX IF NOT EXISTS idx_visits_clinic_created_status
  ON public.visits (clinic_id, created_at DESC, status);

CREATE INDEX IF NOT EXISTS idx_visits_clinic_status_token
  ON public.visits (clinic_id, status, token_number);

CREATE INDEX IF NOT EXISTS idx_prescriptions_clinic_created
  ON public.prescriptions (clinic_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_prescriptions_visit_id
  ON public.prescriptions (visit_id);

CREATE INDEX IF NOT EXISTS idx_patients_clinic_last_opened
  ON public.patients (clinic_id, last_opened_at DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON public.notifications (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_appointments_clinic_date_slot
  ON public.appointments (clinic_id, appointment_date, slot_time);

CREATE INDEX IF NOT EXISTS idx_clinic_invoices_clinic_created
  ON public.clinic_invoices (clinic_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_clinic_invoice_revisions_clinic_status
  ON public.clinic_invoice_revision_requests (clinic_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_piko_chat_history_user_expires
  ON public.piko_chat_history (user_id, expires_at DESC);
