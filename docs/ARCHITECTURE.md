# DPF Care — Architecture Reference

Verified against source on 2026-12-06. Companion to [../CLAUDE.md](../CLAUDE.md).

## Components

| Layer | Location | Notes |
|---|---|---|
| Mobile app | `App.tsx` | Single-file Expo RN app. Screen = `useState` (`dashboard \| new \| history \| details \| users`). |
| Database | `supabase/schema.sql` | Base schema only — **drifted** from production (see KNOWN_ISSUES). |
| Edge Functions | `supabase/functions/*` | Deno, service-role. |
| Function config | `supabase/config.toml` | `verify_jwt` per function (incomplete — see below). |
| Customer page | Cloudflare Worker (not in repo) | `https://dpf-pro-services.rakeshchatty.workers.dev/` |
| Assets | `assets/` | `dpf-pro-clean-logo.png`, `dpf-app-icon.png`. |

## Tables (base schema)

`profiles` · `customers` · `vehicles` · `inspections` · `inspection_photos` ·
`terms_versions` · `approvals` · `documents`

Referenced by the app but **absent from `schema.sql`** (added by out-of-repo migrations):
- Table `vehicle_customer_history` (authoritative vehicle↔customer association; `vehicles.customer_id` is legacy).
- RPCs `mark_inspection_payment_received(p_inspection_id uuid, p_payment_received_amount numeric)`, `reassign_vehicle_customer(p_vehicle_id, p_new_customer_id, p_relationship_type)`.
- Columns: `profiles.is_active/email/created_by`; `inspections.actual_service_amount/payment_received/payment_received_amount/payment_received_at/payment_received_by/cleaning_started_at/cleaning_started_by/completed_by`.
- `documents.document_type` must allow `customer_approval_report` (base check only allows `consolidated_report`).

## Edge Functions

### issue-approval-link  (`verify_jwt = true`)
Auth → checks `owner`/`technician` profile → loads inspection → (technician may only
issue for inspections they created; owner any) → rejects if already
approved/cleaning/completed → requires an active terms version → **revokes** prior
pending approval → inserts new `approvals` row with token hash + 48h expiry → sets
inspection `approval_pending` → returns Cloudflare URL with raw token.

### customer-approval-data  (public, token in query)
Validates token format → hashes → requires `pending` + unexpired → returns inspection
(incl. diagnostic fields), terms, expiry. **Note:** not listed in `config.toml`, so it
inherits `verify_jwt = true` — the Cloudflare page must send the anon key as Bearer.

### submit-customer-approval  (`verify_jwt = false`, public, token in body)
Validates token/name/consent/signature → re-reads inspection & terms from DB (never
trusts client payload) → stores signature evidence → atomically flips approval
`pending → approved` (`.eq('status','pending')`, second concurrent call gets 409) →
sets inspection `approved` → builds PDF with `pdf-lib` (embeds before/after photos,
terms snapshot, signature) → uploads PDF, inserts `documents` row with SHA-256 →
returns short-lived signed URL or `pdf_pending`.

### manage-users  (owner only; `verify_jwt` default true)
Actions `list | create | update | set_status`. Creates Auth users with
`email_confirm:true` (no invite email) then upserts `profiles`. Protects the last
active owner. `set_status` bans at the Auth layer *and* flips `is_active`.

### customer-approval  (legacy)
Renders approval HTML server-side. Likely superseded by the Cloudflare static page +
the two functions above. Confirm before maintaining — avoid two approval UIs.

## Storage

Bucket `inspection-files` (private):
- `inspections/{id}/photos/{photoId}.jpg`
- `approvals/{approvalId}/signature.png|.txt`
- `inspections/{id}/customer-approval-{approvalId}.pdf`

Staff read via 1-hour signed URLs. Edge Functions use service role.

## RLS model (base schema)

Broad authenticated read on customers/vehicles/inspections/photos. Inserts check
`created_by = auth.uid()` / `uploaded_by = auth.uid()`. **Inspection UPDATE is limited
to statuses `draft/inspection_completed/approval_pending`** — this does not cover
`approved → cleaning_in_progress → completed` transitions or payment, which is why an
RPC exists for payment. Whether direct status updates work depends on migrations not in
this repo (see KNOWN_ISSUES #2). `approvals`/`documents` have no anon/authenticated
policies by design (Edge-Function-only).
