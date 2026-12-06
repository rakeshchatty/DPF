# DPF Care — Known Issues & Schema Drift

Findings from a source-only review on 2026-12-06. Ordered by severity. Line references
are to `App.tsx` unless noted. **Not runtime-tested** — items depend on the live
Supabase/Cloudflare state, which is not in this repo.

## Critical

### C1. `schema.sql` cannot recreate production (schema drift)
The only SQL in the repo is the base schema. The app depends on objects it does not
contain: table `vehicle_customer_history`; RPCs `mark_inspection_payment_received`,
`reassign_vehicle_customer`; many `inspections`/`profiles` columns; and a widened
`documents.document_type` check that permits `customer_approval_report`
(base allows only `consolidated_report`, yet `submit-customer-approval/index.ts:108`
inserts `customer_approval_report`). **Action:** export the live schema + all migrations
into the repo (`supabase db pull` / migration files) so the DB is reproducible.

### C2. Re-issuing an approval link likely violates a UNIQUE constraint
`approvals.inspection_id` is `UNIQUE` (schema.sql:95). `issue-approval-link` *revokes*
the prior pending row (UPDATE, not delete) then `INSERT`s a new row with the same
`inspection_id` (index.ts:35–40). Under the base schema the second issuance for any
inspection fails with a duplicate-key error. Either production dropped/relaxed this
constraint (drift — capture it) or re-sending a link is broken. **Verify and fix**
(e.g. unique only on `token_hash`, or upsert/delete-then-insert).

## High

### H2. Base RLS blocks the job lifecycle
`staff update draft inspections` restricts inspection UPDATE to
`draft/inspection_completed/approval_pending` (schema.sql:166–168). But `changeJobStatus`
(App.tsx:524) updates `approved → cleaning_in_progress`, and `confirmCompleteJob`
(App.tsx:555) updates `cleaning_in_progress → completed` — both outside the allowed set.
Under base RLS these UPDATEs match 0 rows and the app shows "status was changed
elsewhere." They only work if a broader UPDATE policy was added in production. If so,
that policy may be wider than intended and partly defeats the reason the payment RPC was
introduced. **Decide:** constrain all transitions to RPCs/Edge Functions, or document
the exact production policy.

### H3. `config.toml` is incomplete
Only `issue-approval-link`, `customer-approval`, `submit-customer-approval` are listed.
`customer-approval-data` and `manage-users` are missing, so they inherit
`verify_jwt = true`. For the public `customer-approval-data`, the Cloudflare page must
send the anon key as `Authorization: Bearer` or every customer load 401s. Add explicit
entries for all five functions to make intent and deploys reproducible.

### H4. Dashboard metrics only cover the latest 1,000 inspections
`loadInspections` caps at `.limit(1000)` (App.tsx:165) and all dashboard revenue /
pending-collection / counts are computed client-side over that slice (App.tsx:1105–1160).
As history grows, old completed-but-unpaid jobs silently drop out of "Pending
Collection" and totals understate reality. **Fix:** compute aggregates server-side
(SQL view/RPC) rather than from a truncated client list.

## Medium

### M5. Partial payments are lossy
Recording any amount sets `payment_received = true` and stores one
`payment_received_amount`; the full amount then counts as revenue and pending drops to 0,
even if less than `actual_service_amount` was collected. No balance tracking, no multiple
receipts. If partial/instalment payments are a real requirement, add a
`payment_transactions` table. Confirm the business rule first.

### M6. Customer-facing data minimization
`customer-approval-data` returns `soot_reading, ash_reading, fault_codes, recommendation`
(index.ts:83–101) — the very fields the business asked to hide from customers. Even if
the Cloudflare HTML doesn't render them, they're exposed over a public endpoint. Trim the
select to what the page needs. Also note the function returns **no photo URLs**, so the
approval page cannot show before-cleaning photos unless the Cloudflare page fetches them
another way — a gap vs the stated intent.

### M7. Timezone inconsistency
Dashboard date boundaries use device-local time (`new Date(y, m, d)`, App.tsx:1088–1099),
while PDFs/photos format explicitly in `Asia/Kolkata`. On a device set to another
timezone, "Today/This month" buckets shift. Pin dashboard ranges to Asia/Kolkata.

### M8. Approval token in URL query string
The raw token rides in `?token=` (issue-approval-link:44). Query strings can leak via
browser history, referrer headers, and server logs. Consider a path segment + `Referrer-
Policy: no-referrer` on the Cloudflare page, and keep the 48h/one-time guarantees.

### M9. Email change may trigger confirmation
`manage-users` update sets the Auth email directly (index.ts:109–111). Depending on
Supabase Auth settings this can start an email-change confirmation flow even though
creation doesn't. Verify behavior against the project's Auth config.

## Low

### L10. Dead/risky deep-link session injection
`handleAuthLink` (App.tsx:129–145) sets a Supabase session from `access_token`/
`refresh_token` in any incoming URL. The app uses password login with no invite emails,
so this path is unused and is an unnecessary attack surface. Remove it unless magic links
are planned.

### L11. Duplicate style key
`secondaryButton` (and `secondaryText`/`secondaryButtonText`) are defined twice in the
`StyleSheet` (App.tsx:1468). The later definition wins for every `styles.secondaryButton`
use — harmless but confusing. De-duplicate.

### L12. Prefill inconsistency
Complete-Job prefills `service_cost ?? actual_service_amount` (App.tsx:513) while
Record-Payment prefills `actual_service_amount ?? service_cost` (App.tsx:576). Defensible
per context, but document the intended priority so it isn't "fixed" in the wrong
direction later.

### L13. No tests, no error telemetry, single-file app
No unit/integration/E2E tests; errors surface only as `Alert`s. For a billing-adjacent
app, add at least money-path tests (completion, payment RPC, dashboard sums) and
structured logging.

## Verify-only (cannot confirm from source)

- Exact deployed signature of `mark_inspection_payment_received` and its return shape
  (`status`, `payment_received_at`, `payment_received_by`, `payment_received_amount`),
  `SECURITY DEFINER`, `search_path`, grants, active-staff check, completed-only guard,
  and rejection of negative amounts.
- Storage bucket policies and that the bucket is actually private.
- Expo SDK 58 / RN 0.88 / React 19.3 / TS 6 mutual compatibility and that `npm ci` +
  `eas build` succeed — these pins are unusually new; run a real build before release.
- Whether the legacy `customer-approval` function is still deployed.
