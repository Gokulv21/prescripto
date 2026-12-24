# PreScripto by Zevox — 2027 Roadmap & Architecture Notes

## 1. Hospital Product Stability & Launch (Target: Feb 2027)
- **Domain & Hosting Migration (GH Pages → Cloudflare Pages)**
  - Acquire domain for Zevox and point `hospital.prescripto.<domain>` (or `prescripto.<domain>`) to Cloudflare Pages.
  - Benefits: clean SPA routing without `404.html` fallback hacks, global CDN edge caching, instant SSL, and clean DNS verification for **Resend** (SPF/DKIM/DMARC) and **Dodo Payments** webhooks.
  - Update `vite.config.ts` (`base: '/'`) and `src/App.tsx` (`basename="/"`) when moving off the `/prescripto` subpath.
- **High-Value Hospital Additions**
  1. **Lab / Diagnostics Module**: Test catalog (CBC, LFT, Lipid, X-Ray, USG), direct **Lab Order** from Consultation → Lab Queue → Technician enters results / uploads PDF → auto-linked to Patient History & **ぴこ AI** analysis.
  2. **Vitals Trend Graphs & Follow-Up Reminders**: Multi-visit BP/Sugar/Weight charts + automated WhatsApp / Web Push follow-up reminders.
  3. **TV Queue Audio / Next-in-Line Alerts**: Optional voice token call-out on TV Display.
  4. **IPD / Bed & Discharge Summary** (later phase for larger hospitals).

---

## 2. Standalone Pharmacy ERP (Wondersoft-Style) & Hospital Bridge
- **Separate Database Architecture (Zero Overload on Hospital DB)**
  - Host **Prescripto Pharmacy** (`pharmacy.prescripto.<domain>`) on its own dedicated database (separate Supabase / Neon Postgres / Cloudflare Workers + D1) so 10,000+ medicine SKUs, batch/expiry tables, GST purchase invoices, and supplier ledgers never slow down or bloat Hospital Supabase.
- **Hospital ↔ Pharmacy API Bridge**
  - Hospital Billing splits into two tabs:
    1. **Service (Hospital Billing)** — stored in Hospital Supabase (`clinic_bills`).
    2. **Medicine (Pharmacy Billing)** — fetches live stock, batch, expiry, and MRP from the linked Pharmacy API (`GET /api/stock/search?pharmacy_id=...`).
  - Confirming a Medicine Bill in Hospital sends `POST /api/pharmacy/dispense` (with an idempotency key to prevent double-deduction) → Pharmacy DB atomically deducts **FEFO (First Expiry First Out)** batch stock and returns the confirmed invoice.
  - **Pending Rx Queue**: Medicines prescribed in Hospital Consultation can also be pulled directly into the linked Pharmacy's billing screen in 1 click.

---

## 3. Multi-Branch Edge Cases & Per-Branch Monetization
- **Same Name, Different Areas**
  - Never link or identify branches by clinic/pharmacy name. Always use:
    - `id` (UUID) + unique `slug` (e.g., `gv-clinic-sathanur`, `gv-clinic-adyar`)
    - `area` / `branch_label` (e.g., `"Sathanur"`, `"Adyar"`)
    - `owner_id` / `organization_id` (groups all branches under the Owner's unified dashboard with clear area tags)
  - Linking is strictly **`clinic_id` (UUID) ↔ `pharmacy_id` (UUID)** (`clinic_integrations`), so Sathanur Clinic only talks to Sathanur Pharmacy.
- **Per-Branch & Pharmacy Add-On Billing (Dodo Payments)**
  - **Add Extra Clinic**: Enforce `max_clinics` in backend/RLS; clicking `+ Add Branch` prompts Dodo Payments per-branch subscription checkout (or a `"Contact Sales — Mail / Phone"` CTA).
  - **Link Pharmacy ERP**: Gated by `pharmacy_addon_active` on that clinic's subscription; prompts Dodo Payments Add-On checkout or `"Contact Sales (Phone / Mail)"`.
