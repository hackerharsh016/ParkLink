-- ParkLink SRS v1.1 — Migration 0002: Row Level Security & Least-Privilege Grants

-- ── Helper role functions (SECURITY DEFINER, fixed search_path) ────────────────

create or replace function public.current_user_role()
returns public.app_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid();
$$;

create or replace function public.is_authority()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.current_user_role() in ('operator', 'admin'), false);
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.current_user_role() = 'admin', false);
$$;

revoke all on function public.current_user_role() from public;
revoke all on function public.is_authority() from public;
revoke all on function public.is_admin() from public;
grant execute on function public.current_user_role() to authenticated;
grant execute on function public.is_authority() to authenticated;
grant execute on function public.is_admin() to authenticated;

-- ── Enable RLS everywhere (deny by default) ────────────────────────────────────

alter table public.profiles enable row level security;
alter table public.vehicles enable row level security;
alter table public.zones enable row level security;
alter table public.zone_class_capacities enable row level security;
alter table public.zone_revisions enable row level security;
alter table public.zone_closures enable row level security;
alter table public.qr_tokens enable row level security;
alter table public.search_sessions enable row level security;
alter table public.parking_sessions enable row level security;
alter table public.observations enable row level security;
alter table public.snapshots enable row level security;
alter table public.zone_state enable row level security;
alter table public.notices enable row level security;
alter table public.correction_requests enable row level security;
alter table public.command_receipts enable row level security;
alter table public.audit_log enable row level security;

-- ── Profiles: read own (or authority reads all), update display_name/locale only ─

create policy profiles_select_self on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_authority());

create policy profiles_update_self_safe on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (
    id = auth.uid()
    and role = (select role from public.profiles where id = auth.uid())
  );

-- ── Vehicles: strictly owner-isolated ──────────────────────────────────────────

create policy vehicles_select_own on public.vehicles
  for select to authenticated
  using (owner_id = auth.uid());

create policy vehicles_insert_own on public.vehicles
  for insert to authenticated
  with check (owner_id = auth.uid());

create policy vehicles_update_own on public.vehicles
  for update to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

create policy vehicles_delete_own on public.vehicles
  for delete to authenticated
  using (owner_id = auth.uid());

-- ── Zones & Capacities: citizens see approved/published/safe (via RPC too); authority sees all

create policy zones_select_public on public.zones
  for select to authenticated, anon
  using (
    (is_published = true and legal_status = 'approved' and safety_status in ('safe', 'caution'))
    or public.is_authority()
  );

create policy capacities_select_visible on public.zone_class_capacities
  for select to authenticated, anon
  using (
    exists (
      select 1 from public.zones z
      where z.id = zone_id
        and (
          (z.is_published = true and z.legal_status = 'approved' and z.safety_status in ('safe', 'caution'))
          or public.is_authority()
        )
    )
  );

create policy zone_revisions_select_authority on public.zone_revisions
  for select to authenticated
  using (public.is_authority());

create policy zone_closures_select_visible on public.zone_closures
  for select to authenticated, anon
  using (
    is_active = true
    or public.is_authority()
  );

-- ── QR Tokens: server-only (token_hash never exposed to clients!) ──────────────

create policy qr_tokens_authority_meta on public.qr_tokens
  for select to authenticated
  using (false); -- Operators read safe metadata via RPC list_zone_qr_tokens

-- ── Search Sessions: owner or authority aggregates via RPC ─────────────────────

create policy search_sessions_select_own on public.search_sessions
  for select to authenticated
  using (user_id = auth.uid());

create policy search_sessions_insert_own on public.search_sessions
  for insert to authenticated
  with check (user_id = auth.uid());

-- ── Parking Sessions: strictly owner or authority (mutations only via RPC) ─────

create policy parking_sessions_select_own_or_auth on public.parking_sessions
  for select to authenticated
  using (user_id = auth.uid() or public.is_authority());

-- ── Observations & Snapshots: authority read-only (writes only via RPC) ────────

create policy observations_select_authority on public.observations
  for select to authenticated
  using (public.is_authority());

create policy snapshots_select_authority on public.snapshots
  for select to authenticated
  using (public.is_authority());

-- ── Zone State: public read for published eligible zones; NO direct client writes

create policy zone_state_select_visible on public.zone_state
  for select to authenticated, anon
  using (
    exists (
      select 1 from public.zones z
      where z.id = zone_id
        and (
          (z.is_published = true and z.legal_status = 'approved' and z.safety_status in ('safe', 'caution'))
          or public.is_authority()
        )
    )
  );

-- ── Notices: readable by all when active, authority reads all ──────────────────

create policy notices_select_visible on public.notices
  for select to authenticated, anon
  using (
    (effective_from <= now() and (effective_to is null or effective_to > now()))
    or public.is_authority()
  );

-- ── Correction requests: citizen creates/reads own, authority reads all ────────

create policy correction_requests_select on public.correction_requests
  for select to authenticated
  using (user_id = auth.uid() or public.is_authority());

create policy correction_requests_insert_own on public.correction_requests
  for insert to authenticated
  with check (user_id = auth.uid() and status = 'pending');

-- ── Command receipts & Audit log: strictly server/authority read ───────────────

create policy command_receipts_select_own on public.command_receipts
  for select to authenticated
  using (actor_id = auth.uid());

create policy audit_log_select_authority on public.audit_log
  for select to authenticated
  using (public.is_authority());

-- ── Explicit privilege lockdown (revoke direct mutation grants from clients) ────

revoke insert, update, delete on public.zones from anon, authenticated;
revoke insert, update, delete on public.zone_class_capacities from anon, authenticated;
revoke insert, update, delete on public.zone_revisions from anon, authenticated;
revoke insert, update, delete on public.zone_closures from anon, authenticated;
revoke all on public.qr_tokens from anon, authenticated;
revoke insert, update, delete on public.parking_sessions from anon, authenticated;
revoke insert, update, delete on public.observations from anon, authenticated;
revoke insert, update, delete on public.snapshots from anon, authenticated;
revoke insert, update, delete on public.zone_state from anon, authenticated;
revoke insert, update, delete on public.notices from anon, authenticated;
revoke insert, update, delete on public.command_receipts from anon, authenticated;
revoke insert, update, delete on public.audit_log from anon, authenticated;
