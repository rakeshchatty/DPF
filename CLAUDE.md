# CLAUDE.md — DPF Care

Context for any AI assistant (Claude Code, Cursor, etc.) working in this repo.
This file is **verified against the actual source** on 2026-12-06. Where it differs
from `DPF_Care_Project_Context_for_Claude.md` (a business brief kept outside the
repo), trust the code and this file.

## What this is

DPF Care is a **staff-only** Expo React Native mobile app for a Diesel Particulate
Filter (DPF) inspection & cleaning business in India (currency: INR ₹). Customers
never install the app — they approve jobs through a **Cloudflare Worker web page**
backed by Supabase Edge Functions.

Two roles: `owner` and `technician`. Owners additionally manage users.

## Architecture (data flow)

```
Mobile app (App.tsx, Expo RN)
   │  Supabase JS client (anon/publishable key + user JWT)
   ├── Postgres tables (RLS enforced)         ← CRUD for customers/vehicles/inspections/photos
   ├── RPCs: mark_inspection_payment_received, reassign_vehicle_customer
   ├── Storage bucket `inspection-files` (PRIVATE, signed URLs)
   └── Edge Functions (service-role, bypass RLS):
         issue-approval-link        (auth required)  → creates token, returns Cloudflare URL
         manage-users               (owner only)     → Auth admin create/update/deactivate
         customer-approval-data     (public, token)  → inspection+terms for the web page
         submit-customer-approval   (public, token)  → records consent, signature, PDF
         customer-approval          (legacy HTML renderer — likely obsolete)

Customer browser → Cloudflare Worker (static HTML, logo inline)
   → calls customer-approval-data + submit-customer-approval
```

Approval tokens: 32 random bytes, base64url; only the **SHA-256 hash** is stored in
`approvals.token_hash`. Raw token travels only in the Cloudflare URL. 48-hour expiry,
one-time use.

## Single source of truth

Essentially the **entire app is one file**: [App.tsx](App.tsx) (~1,470 lines, dense
one-liners). There is no component/folder split, no navigation library (screen state is
a `useState` string), no test suite, no state manager. Keep edits surgical; the file
packs many statements per line.

Backend lives in [supabase/functions/](supabase/functions/) and
[supabase/schema.sql](supabase/schema.sql).

## Job lifecycle (inspection `status`)

`draft → approval_pending → approved → cleaning_in_progress → completed`
plus `rejected`, `expired`, `revoked` (and an unused `inspection_completed`).

- Inspection is created `draft`. `issue-approval-link` moves it to `approval_pending`.
- `submit-customer-approval` moves it to `approved`.
- "Start Cleaning" → `cleaning_in_progress`; "Mark Work Completed" → `completed`.
- **Job completion and payment receipt are deliberately separate.** A job can be
  `completed` with payment still pending. Payment is recorded later via the RPC.

## Conventions & intent (do not regress these)

- **Service amount, not "estimate".** `service_cost` = agreed amount at inspection;
  `actual_service_amount` = final amount at completion; `payment_received_amount` =
  what was actually collected. Keep the three distinct.
- **Removed from the New Inspection UI** (columns still exist in DB for history):
  soot reading, ash reading, fault codes, recommendation. Do not re-surface them in
  the creation form or on the customer page without business approval.
- **No invitation emails** on user creation (`email_confirm: true`); owner shares
  credentials directly.
- Photos: compressed to JPEG, resize width 1600, quality 0.78. Uploaded as **base64 →
  binary** (not `fetch().arrayBuffer()`, which produced corrupt tiny files). JPEG magic
  bytes + min-size are validated before upload.
- Dashboard **Revenue Generated** = amount actually received; **Pending Collection** =
  `actual_service_amount` for completed-but-unpaid jobs.
- Brand palette: navy `#10243A` / teal `#16B8A6` / white. Logo + adaptive icon in
  [assets/](assets/).

## Environment / build

- Env vars (Expo public, safe to ship): `EXPO_PUBLIC_SUPABASE_URL`,
  `EXPO_PUBLIC_SUPABASE_ANON_KEY`. Template in [.env.example](.env.example); real values
  in gitignored `.env` and in [eas.json](eas.json) build profiles.
- **Never** put `SUPABASE_SERVICE_ROLE_KEY` in the app bundle, eas.json, or the
  Cloudflare page — it is Edge-Function-only.
- Builds via EAS: `preview` = Android APK (internal), `production` = AAB. iOS needs an
  Apple Developer account the owner does not have — don't claim an installable IPA.
- See [BUILD_GUIDE.md](BUILD_GUIDE.md).

## Before you change anything

1. The repo `schema.sql` is **behind production** — see
   [docs/KNOWN_ISSUES_AND_SCHEMA_DRIFT.md](docs/KNOWN_ISSUES_AND_SCHEMA_DRIFT.md).
   Verify the live Supabase schema before proposing migrations. Never apply destructive
   SQL without explicit approval.
2. Do not commit secrets. `.env`, keystores, `.p8/.p12/.mobileprovision` are gitignored.
3. Distinguish source inspection from runtime testing — this project has no automated
   tests and parts can only be verified against live Supabase/Cloudflare.
```