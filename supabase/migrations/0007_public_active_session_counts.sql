-- ParkLink SRS v1.1 — Migration 0007: Privacy-Safe Aggregate Active Session Counts
-- Returns ONLY (zone_id, active_count) for approved published zones.
-- Zero PII: no user IDs, no vehicle IDs, no session IDs, no positions, no timestamps.
-- Allows the Citizen Live Parking visual grid to show confirmed live app sessions as
-- green "App #n" blocks when a zone has no whole-zone baseline snapshot yet,
-- while remaining bays stay clearly gray/Unknown (non-app vehicles are invisible).

create or replace function public.get_zone_active_session_counts(
  p_vehicle_type public.vehicle_type
)
returns jsonb
language sql
stable
security definer
set search_path = public, extensions
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'zoneId', sub.zone_id,
      'activeCount', sub.active_count
    )
  ), '[]'::jsonb)
  from (
    select
      z.id as zone_id,
      count(ps.id)::integer as active_count
    from public.zones z
    left join public.parking_sessions ps
      on ps.zone_id = z.id
      and ps.vehicle_type = p_vehicle_type
      and ps.status = 'active'
    where z.is_published = true
      and z.legal_status = 'approved'
      and z.safety_status in ('safe', 'caution')
    group by z.id
  ) sub;
$$;

revoke all on function public.get_zone_active_session_counts(public.vehicle_type) from public;
grant execute on function public.get_zone_active_session_counts(public.vehicle_type) to anon, authenticated;
