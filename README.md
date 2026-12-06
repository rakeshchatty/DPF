# DPF Care – MVP starter

Cross-platform DPF inspection and customer approval starter built with Expo + Supabase.

## Included
- Expo React Native technician app starter
- Supabase PostgreSQL schema with RLS
- Customer, vehicle, inspection, photo, approval and document tables
- Approval-link security model (random token; store only SHA-256 hash)
- Environment template and implementation notes

## Stack
- Expo / React Native / TypeScript
- Supabase Auth, PostgreSQL, Storage and Edge Functions
- Customer approval page: add as a small web app or Expo web route in Phase 2
- Consolidated PDF: generate server-side after approval and store in private Storage

## Run the mobile starter
1. Install Node.js LTS.
2. Copy `.env.example` to `.env` and enter your Supabase project URL and anon key.
3. Install dependencies: `npm install`
4. Start: `npx expo start`
5. Scan the QR code with Expo Go, or run `npx expo run:android` / `npx expo run:ios`.

## Supabase setup
1. Create a Supabase project.
2. Open SQL Editor and run `supabase/schema.sql`.
3. Create a **private** Storage bucket named `inspection-files`.
4. Enable Email/Password authentication and create a technician user.
5. Add that user to `profiles` with role `technician` (see SQL comments).
6. Add the Supabase URL and anon key to `.env`.

## Important
This is a development starter, not a production-ready deployed service. WhatsApp sending, the public customer approval page, signature capture, PDF generation, OTP, and production hardening are the next implementation steps. Never put the Supabase service-role key in the mobile app. Keep approval submission behind an Edge Function and validate the one-time token server-side.

## MVP workflow
Technician creates inspection -> inspection saved as `draft` -> technician marks inspection ready -> secure approval link is issued -> link is sent through WhatsApp -> customer reviews, accepts terms and signs -> server records approval -> server generates one consolidated PDF -> inspection becomes `approved`.

## Suggested branding
DPF Care: deep navy, teal accent, white backgrounds, simple automotive/diagnostic visual language. Replace the working name and logo before launch.
