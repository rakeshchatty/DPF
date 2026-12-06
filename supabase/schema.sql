-- DPF Care MVP schema
-- Run in Supabase SQL Editor. Storage bucket setup is documented in README.

create extension if not exists pgcrypto;

create type public.app_role as enum ('owner', 'technician');
create type public.inspection_status as enum (
  'draft', 'inspection_completed', 'approval_pending', 'approved',
  'rejected', 'cleaning_in_progress', 'completed', 'expired'
);
create type public.approval_status as enum ('pending', 'approved', 'rejected', 'expired', 'revoked');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role public.app_role not null default 'technician',
  created_at timestamptz not null default now()
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  phone text not null,
  email text,
  address text,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index customers_phone_idx on public.customers(phone);

create table public.vehicles (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete restrict,
  registration_number text not null,
  make text,
  model text,
  manufacturing_year integer check (manufacturing_year is null or manufacturing_year between 1950 and 2100),
  vin text,
  odometer_km bigint check (odometer_km is null or odometer_km >= 0),
  created_at timestamptz not null default now(),
  unique (registration_number)
);

create table public.inspections (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete restrict,
  vehicle_id uuid not null references public.vehicles(id) on delete restrict,
  created_by uuid not null references auth.users(id),
  status public.inspection_status not null default 'draft',
  inspection_date timestamptz not null default now(),
  differential_pressure text,
  soot_reading text,
  ash_reading text,
  fault_codes text,
  findings text,
  recommendation text,
  service_cost numeric(12,2) check (service_cost is null or service_cost >= 0),
  currency_code char(3) not null default 'INR',
  approved_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index inspections_customer_idx on public.inspections(customer_id);
create index inspections_vehicle_idx on public.inspections(vehicle_id);
create index inspections_status_idx on public.inspections(status);

create table public.inspection_photos (
  id uuid primary key default gen_random_uuid(),
  inspection_id uuid not null references public.inspections(id) on delete cascade,
  photo_type text not null check (photo_type in ('before', 'after', 'inspection', 'other')),
  storage_path text not null,
  caption text,
  uploaded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.terms_versions (
  id uuid primary key default gen_random_uuid(),
  version text not null unique,
  title text not null,
  content text not null,
  is_active boolean not null default false,
  effective_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create unique index one_active_terms_version on public.terms_versions(is_active) where is_active = true;

create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  inspection_id uuid not null unique references public.inspections(id) on delete cascade,
  token_hash text not null unique,
  status public.approval_status not null default 'pending',
  expires_at timestamptz not null,
  terms_version_id uuid references public.terms_versions(id),
  accepted_terms_snapshot text,
  customer_name_confirmed text,
  signature_storage_path text,
  accepted_at timestamptz,
  customer_ip inet,
  user_agent text,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  inspection_id uuid not null references public.inspections(id) on delete cascade,
  document_type text not null check (document_type in ('consolidated_report')),
  storage_path text not null,
  sha256 text,
  generated_at timestamptz not null default now(),
  unique (inspection_id, document_type)
);

-- Helper: current user's role
create or replace function public.current_user_role()
returns public.app_role
language sql stable security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid()
$$;

-- RLS
alter table public.profiles enable row level security;
alter table public.customers enable row level security;
alter table public.vehicles enable row level security;
alter table public.inspections enable row level security;
alter table public.inspection_photos enable row level security;
alter table public.terms_versions enable row level security;
alter table public.approvals enable row level security;
alter table public.documents enable row level security;

create policy "users read own profile" on public.profiles
for select to authenticated using (id = auth.uid());

create policy "owner manages profiles" on public.profiles
for all to authenticated using (public.current_user_role() = 'owner')
with check (public.current_user_role() = 'owner');

create policy "staff read customers" on public.customers
for select to authenticated using (true);
create policy "staff create customers" on public.customers
for insert to authenticated with check (created_by = auth.uid());
create policy "staff update customers" on public.customers
for update to authenticated using (true) with check (true);

create policy "staff read vehicles" on public.vehicles
for select to authenticated using (true);
create policy "staff create vehicles" on public.vehicles
for insert to authenticated with check (
  exists (select 1 from public.customers c where c.id = customer_id)
);
create policy "staff update vehicles" on public.vehicles
for update to authenticated using (true) with check (true);

create policy "staff read inspections" on public.inspections
for select to authenticated using (true);
create policy "staff create inspections" on public.inspections
for insert to authenticated with check (created_by = auth.uid());
create policy "staff update draft inspections" on public.inspections
for update to authenticated using (status in ('draft','inspection_completed','approval_pending'))
with check (status in ('draft','inspection_completed','approval_pending'));

create policy "staff read photos" on public.inspection_photos
for select to authenticated using (true);
create policy "staff add photos" on public.inspection_photos
for insert to authenticated with check (uploaded_by = auth.uid());

create policy "staff read terms" on public.terms_versions
for select to authenticated using (true);
create policy "owner manages terms" on public.terms_versions
for all to authenticated using (public.current_user_role() = 'owner')
with check (public.current_user_role() = 'owner');

-- Approval tokens and documents are accessed by trusted Edge Functions using service role.
-- No anon/authenticated policies are intentionally created for approvals/documents.
