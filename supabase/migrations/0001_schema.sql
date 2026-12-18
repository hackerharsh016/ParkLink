-- ParkLink SRS v1.1 — Migration 0001: Core Schema & Geospatial Model
-- No excluded tables (no Bluetooth, negative/visual crowdsourcing, mobile scanner, IoT devices, raw GPS trails).

create extension if not exists postgis;
create extension if not exists pgcrypto;

-- ── Enums ──────────────────────────────────────────────────────────────────────

create type public.app_role as enum ('citizen', 'operator', 'admin');
create type public.vehicle_type as enum ('car', 'two_wheeler');
create type public.legal_status as enum ('approved', 'candidate', 'prohibited', 'unverified');
create type public.safety_status as enum ('safe', 'caution', 'unsafe', 'unassessed');
create type public.parking_orientation as enum ('parallel', 'perpendicular', 'angled', 'lot');
create type public.zone_geometry_type as enum ('polygon', 'curb_segment');
create type public.session_status as enum ('active', 'closed');
create type public.event_source as enum ('manual', 'qr', 'ipede_confirmed', 'authority_snapshot', 'authority_correction');
create type public.observation_type as enum ('arrival', 'departure', 'snapshot', 'correction');
create type public.observation_status as enum ('accepted', 'duplicate', 'late_reconciled', 'rejected');
create type public.snapshot_coverage as enum ('full_zone', 'partial');
create type public.freshness_status as enum ('fresh', 'estimated', 'stale', 'unknown');
create type public.confidence_label as enum ('high', 'medium', 'low', 'unknown', 'conflict');
create type public.notice_type as enum ('closure', 'restriction', 'advisory', 'demo_info');
create type public.correction_status as enum ('pending', 'approved', 'rejected');

-- ── Profiles & Vehicles ────────────────────────────────────────────────────────

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  role public.app_role not null default 'citizen',
  locale text not null default 'en',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.vehicles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 60),
  vehicle_type public.vehicle_type not null,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);

create index vehicles_owner_idx on public.vehicles(owner_id);

-- Auto-create profile with server-forced 'citizen' role on auth.users signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  insert into public.profiles (id, display_name, role, locale)
  values (
    new.id,
    coalesce(nullif(trim(coalesce(new.raw_user_meta_data->>'display_name', '')), ''), split_part(coalesce(new.email, 'Driver'), '@', 1)),
    'citizen', -- NEVER trust client user_metadata for role
    'en'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ── Zones, Class Capacities, Revisions & Closures ──────────────────────────────

create table public.zones (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9_-]{3,24}$'),
  name text not null check (char_length(name) between 2 and 120),
  area text not null check (char_length(area) between 2 and 60),
  address_hint text not null default '',
  geometry_type public.zone_geometry_type not null default 'polygon',
  geom geography(geometry, 4326) not null,
  segment_buffer_m numeric(6,2) not null default 4.0 check (segment_buffer_m between 1 and 25),
  orientation public.parking_orientation not null default 'parallel',
  legal_status public.legal_status not null default 'candidate',
  safety_status public.safety_status not null default 'unassessed',
  approval_ref text,
  access_restrictions text not null default '',
  -- JSON format: { "timezone": "Asia/Kolkata", "always_open": true } or
  -- { "timezone": "Asia/Kolkata", "always_open": false, "open": "08:00", "close": "22:00", "days": [0,1,2,3,4,5,6] }
  operating_hours jsonb not null default '{"timezone":"Asia/Kolkata","always_open":true}'::jsonb,
  is_demo boolean not null default false,
  is_published boolean not null default false,
  is_closed boolean not null default false,
  revision integer not null default 1 check (revision >= 1),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index zones_geom_gix on public.zones using gist (geom);
create index zones_area_status_idx on public.zones(area, legal_status, safety_status, is_closed);

create table public.zone_class_capacities (
  zone_id uuid not null references public.zones(id) on delete cascade,
  vehicle_type public.vehicle_type not null,
  capacity integer not null check (capacity >= 0 and capacity <= 5000),
  is_validated boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (zone_id, vehicle_type)
);

create table public.zone_revisions (
  id uuid primary key default gen_random_uuid(),
  zone_id uuid not null references public.zones(id) on delete cascade,
  revision integer not null,
  actor_id uuid references public.profiles(id) on delete set null,
  reason text not null default '',
  snapshot jsonb not null,
  created_at timestamptz not null default now(),
  unique (zone_id, revision)
);

create table public.zone_closures (
  id uuid primary key default gen_random_uuid(),
  zone_id uuid not null references public.zones(id) on delete cascade,
  effective_from timestamptz not null default now(),
  effective_to timestamptz,
  reason text not null check (char_length(reason) between 3 and 400),
  restrictions text not null default '',
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  lifted_by uuid references public.profiles(id) on delete set null,
  lifted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint closure_valid_window check (effective_to is null or effective_to > effective_from)
);

create index zone_closures_active_idx on public.zone_closures(zone_id, is_active, effective_from, effective_to);

-- ── QR Tokens (hashed server-side only) ────────────────────────────────────────

create table public.qr_tokens (
  id uuid primary key default gen_random_uuid(),
  zone_id uuid not null references public.zones(id) on delete cascade,
  token_hash text not null unique,
  token_hint text not null, -- last 4 chars for operator identification only
  version integer not null default 1,
  is_demo boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  revoked_at timestamptz,
  revoked_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index qr_tokens_zone_active_idx on public.qr_tokens(zone_id) where revoked_at is null;

-- ── Search Sessions (for search-to-park analytics) ─────────────────────────────

create table public.search_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  area text not null,
  vehicle_type public.vehicle_type not null,
  started_at timestamptz not null default now(),
  linked_session_id uuid,
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0)
);

create index search_sessions_user_idx on public.search_sessions(user_id, started_at desc);

-- ── Parking Sessions ───────────────────────────────────────────────────────────

create table public.parking_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  vehicle_id uuid not null references public.vehicles(id) on delete restrict,
  zone_id uuid not null references public.zones(id) on delete restrict,
  vehicle_type public.vehicle_type not null,
  source public.event_source not null check (source in ('manual', 'qr', 'ipede_confirmed')),
  channel text not null default 'app' check (channel in ('app', 'notification', 'qr_scan', 'qr_manual', 'ipede_prompt')),
  status public.session_status not null default 'active',
  started_at timestamptz not null,
  ended_at timestamptz,
  -- Optional single private saved position (never publicly exposed, no continuous trail)
  saved_lat double precision check (saved_lat is null or saved_lat between -90 and 90),
  saved_lng double precision check (saved_lng is null or saved_lng between -180 and 180),
  saved_accuracy_m numeric(6,2),
  search_session_id uuid references public.search_sessions(id) on delete set null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint session_end_after_start check (ended_at is null or ended_at >= started_at)
);

-- Invariant: at most one active session per user & vehicle
create unique index parking_sessions_one_active_per_vehicle
  on public.parking_sessions(user_id, vehicle_id)
  where status = 'active';

create index parking_sessions_zone_idx on public.parking_sessions(zone_id, vehicle_type, status, started_at desc);
create index parking_sessions_user_idx on public.parking_sessions(user_id, started_at desc);

alter table public.search_sessions
  add constraint search_sessions_linked_fk
  foreign key (linked_session_id) references public.parking_sessions(id) on delete set null;

-- ── Immutable Observations (logical events & evidence summaries) ───────────────

create table public.observations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null,
  actor_id uuid references public.profiles(id) on delete set null,
  session_id uuid references public.parking_sessions(id) on delete set null,
  zone_id uuid not null references public.zones(id) on delete restrict,
  vehicle_type public.vehicle_type not null,
  source public.event_source not null,
  type public.observation_type not null,
  channel text not null default 'app',
  observed_at timestamptz not null,
  received_at timestamptz not null default now(),
  evidence_summary jsonb not null default '{}'::jsonb,
  quality_score text not null default 'standard' check (quality_score in ('high', 'standard', 'low')),
  status public.observation_status not null default 'accepted',
  note text not null default '',
  unique (event_id)
);

-- Invariant: one accepted logical arrival and one accepted logical departure per session
create unique index observations_unique_logical_transition
  on public.observations(session_id, type)
  where session_id is not null and type in ('arrival', 'departure') and status in ('accepted', 'late_reconciled');

create index observations_zone_time_idx on public.observations(zone_id, vehicle_type, observed_at desc);

-- ── Verified Whole-Zone Occupancy Snapshots ────────────────────────────────────

create table public.snapshots (
  id uuid primary key default gen_random_uuid(),
  zone_id uuid not null references public.zones(id) on delete cascade,
  vehicle_type public.vehicle_type not null,
  count integer not null check (count >= 0 and count <= 5000),
  coverage public.snapshot_coverage not null default 'full_zone',
  observed_at timestamptz not null,
  reviewer_id uuid references public.profiles(id) on delete set null,
  source_observation_id uuid references public.observations(id) on delete set null,
  reason text not null default 'Routine whole-zone observation',
  is_demo boolean not null default false,
  is_invalidated boolean not null default false,
  created_at timestamptz not null default now()
);

create index snapshots_baseline_idx
  on public.snapshots(zone_id, vehicle_type, observed_at desc, created_at desc)
  where coverage = 'full_zone' and is_invalidated = false;

-- ── Canonical Zone State (server-maintained projection) ────────────────────────

create table public.zone_state (
  zone_id uuid not null references public.zones(id) on delete cascade,
  vehicle_type public.vehicle_type not null,
  authorized_capacity integer,
  estimated_count integer check (estimated_count is null or estimated_count >= 0),
  raw_count integer,
  baseline_id uuid references public.snapshots(id) on delete set null,
  baseline_count integer,
  baseline_observed_at timestamptz,
  arrivals_after_baseline integer not null default 0,
  departures_after_baseline integer not null default 0,
  confidence_label public.confidence_label not null default 'unknown',
  conflict_flag boolean not null default false,
  conflict_reason text,
  version bigint not null default 1,
  updated_at timestamptz not null default now(),
  primary key (zone_id, vehicle_type)
);

-- ── Notices & Operational Alerts ───────────────────────────────────────────────

create table public.notices (
  id uuid primary key default gen_random_uuid(),
  zone_id uuid references public.zones(id) on delete cascade,
  area text,
  notice_type public.notice_type not null default 'advisory',
  title text not null check (char_length(title) between 3 and 140),
  body text not null check (char_length(body) between 3 and 1000),
  effective_from timestamptz not null default now(),
  effective_to timestamptz,
  is_demo boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint notice_valid_window check (effective_to is null or effective_to > effective_from)
);

create index notices_effective_idx on public.notices(effective_from desc, effective_to);

-- ── Session Correction Requests (citizen → operator review) ────────────────────

create table public.correction_requests (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.parking_sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null check (char_length(reason) between 5 and 500),
  status public.correction_status not null default 'pending',
  reviewed_by uuid references public.profiles(id) on delete set null,
  review_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

-- ── Command Receipts (idempotency & replay protection) ─────────────────────────

create table public.command_receipts (
  actor_id uuid not null references public.profiles(id) on delete cascade,
  event_id uuid not null,
  command_type text not null,
  payload_fingerprint text not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (actor_id, event_id)
);

-- ── Append-Only Audit Log ──────────────────────────────────────────────────────

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  entity text not null,
  entity_id text not null,
  action text not null,
  before_summary jsonb,
  after_summary jsonb,
  reason text not null default '',
  created_at timestamptz not null default now()
);

create index audit_log_entity_idx on public.audit_log(entity, entity_id, created_at desc);
create index audit_log_time_idx on public.audit_log(created_at desc);

-- Prevent UPDATE/DELETE on audit_log
create or replace function public.prevent_audit_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'audit_log is append-only';
end;
$$;

create trigger audit_log_immutable
  before update or delete on public.audit_log
  for each row execute function public.prevent_audit_mutation();
