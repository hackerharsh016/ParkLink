-- ParkLink SRS v1.1 — Migration 0006: Remove Seeded Demo Baseline Snapshots
-- Deletes ONLY the pre-loaded demo baseline snapshots and matching seed observations
-- created by supabase/seed.sql for:
--   • DH-DEMO-01: 8 / 12 cars, 11 / 24 two-wheelers
--   • SB-DEMO-01: 10 / 15 cars (8 min old)
--   • SB-DEMO-02: 5 / 8 cars (25 min old — stale)
--   • SD-DEMO-01: 7 / 20 cars
-- (DH-DEMO-02 has no seeded baseline; recomputed for consistency.)
--
-- Preserves:
--   • All parking zones, capacities, closures, QR tokens, and notices
--   • All real/operator-submitted snapshots (reviewer_id IS NOT NULL)
--   • All real citizen parking sessions and observations
--
-- Idempotent: safe to run multiple times.

begin;

-- 1. Delete ONLY the seeded demo baseline snapshots (delete before observations to respect FK)
delete from public.snapshots s
using public.zones z
where s.zone_id = z.id
  and z.code in ('DH-DEMO-01', 'SB-DEMO-01', 'SB-DEMO-02', 'SD-DEMO-01')
  and s.is_demo = true
  and s.reviewer_id is null
  and s.coverage = 'full_zone'
  and s.reason in (
    'Initial demo baseline (8/12 cars)',
    'Initial demo baseline (11/24 two-wheelers)',
    'Initial demo baseline (estimated age)',
    'Stale demo baseline (25m old)',
    'Initial demo baseline (7/20 cars)'
  );

-- 2. Delete the linked seed_demo snapshot observations (never touches user/operator events)
delete from public.observations o
using public.zones z
where o.zone_id = z.id
  and z.code in ('DH-DEMO-01', 'SB-DEMO-01', 'SB-DEMO-02', 'SD-DEMO-01')
  and o.channel = 'seed_demo'
  and o.source = 'authority_snapshot'
  and o.type = 'snapshot'
  and o.actor_id is null;

-- 3. Recompute canonical zone_state so zones without a new operator snapshot cleanly show Unknown
--    (monotonic version increments and Realtime publishes the update).
do $$
declare
  v_zone record;
begin
  for v_zone in
    select id
    from public.zones
    where code in ('DH-DEMO-01', 'DH-DEMO-02', 'SB-DEMO-01', 'SB-DEMO-02', 'SD-DEMO-01')
  loop
    perform public.recompute_zone_state(v_zone.id, 'car');
    perform public.recompute_zone_state(v_zone.id, 'two_wheeler');
  end loop;
end $$;

commit;
