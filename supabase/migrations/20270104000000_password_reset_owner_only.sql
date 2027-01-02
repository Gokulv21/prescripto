-- Password reset requests for clinic staff/doctors must be visible only to the
-- clinic owner/doctor team. Platform super admins see only clinic owner requests.
-- These rules apply to every clinic.

DROP POLICY IF EXISTS "Admins can see clinic requests" ON public.password_reset_requests;
DROP POLICY IF EXISTS "Admins can update clinic requests" ON public.password_reset_requests;
DROP POLICY IF EXISTS "SuperAdmins can see owner requests" ON public.password_reset_requests;
DROP POLICY IF EXISTS "SuperAdmins can update owner requests" ON public.password_reset_requests;
-- Remove new policy names too, so this migration can be safely re-run.
DROP POLICY IF EXISTS "Owners and doctors can see clinic reset requests" ON public.password_reset_requests;
DROP POLICY IF EXISTS "Owners and doctors can update clinic reset requests" ON public.password_reset_requests;
DROP POLICY IF EXISTS "Super admins can see owner reset requests" ON public.password_reset_requests;
DROP POLICY IF EXISTS "Super admins can update owner reset requests" ON public.password_reset_requests;
-- Remove older policy names too, in case earlier migrations were not applied.
DROP POLICY IF EXISTS "Admins can see clinic staff requests" ON public.password_reset_requests;
DROP POLICY IF EXISTS "Admins can update request status" ON public.password_reset_requests;
DROP POLICY IF EXISTS "SuperAdmins can see doctor requests" ON public.password_reset_requests;
DROP POLICY IF EXISTS "SuperAdmins can update status" ON public.password_reset_requests;

CREATE POLICY "Owners and doctors can see clinic reset requests" ON public.password_reset_requests
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_auth_clinic_id()
        AND requester_role IN ('staff', 'doctor')
        AND EXISTS (
            SELECT 1 FROM public.profiles
            WHERE user_id = auth.uid()
              AND role IN ('owner', 'doctor')
        )
    );

CREATE POLICY "Owners and doctors can update clinic reset requests" ON public.password_reset_requests
    FOR UPDATE TO authenticated
    USING (
        clinic_id = public.get_auth_clinic_id()
        AND requester_role IN ('staff', 'doctor')
        AND EXISTS (
            SELECT 1 FROM public.profiles
            WHERE user_id = auth.uid()
              AND role IN ('owner', 'doctor')
        )
    );

CREATE POLICY "Super admins can see owner reset requests" ON public.password_reset_requests
    FOR SELECT TO authenticated
    USING (
        public.is_auth_superadmin()
        AND requester_role = 'owner'
    );

CREATE POLICY "Super admins can update owner reset requests" ON public.password_reset_requests
    FOR UPDATE TO authenticated
    USING (
        public.is_auth_superadmin()
        AND requester_role = 'owner'
    );
