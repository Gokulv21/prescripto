---
description: Platform Superadmin Exclusion Rule across all clinics/organizations
---

# Platform Superadmin Exclusion Rule

- The platform Superadmin account (`Admin` / `doctor@clinic.com` / `is_superadmin = true` / `role = 'superadmin'`) is a **global platform administrator**, NOT a staff member, doctor, or employee of any clinic or hospital organization.
- Whenever building or updating any organization-scoped feature (e.g., Appointments, Doctor & Staff Shifts, Nurse Entry, Consultation, Billing, User Management, Analytics), **always filter out platform superadmin accounts** using `isPlatformSuperadminUser()` from `src/lib/utils.ts`.
- Never allow a platform superadmin to appear in any clinic's staff/doctor list, shift roster, or booking dropdown.
