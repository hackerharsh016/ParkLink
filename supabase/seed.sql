-- ParkLink SRS v1.1 — Demonstration Seed Data (CLEARLY LABELED DEMO DATA)
-- These coordinates represent illustrative side-lane parking zones in Sitabuldi, Dharampeth & Sadar (Nagpur).
-- They are NOT official municipal parking approvals or live occupancy readings.

do $$
declare
  v_dh_01 uuid;
  v_dh_02 uuid;
  v_sb_01 uuid;
  v_sb_02 uuid;
  v_sd_01 uuid;
  v_cand  uuid;
  v_proh  uuid;
  v_clos  uuid;
  v_obs_dh uuid;
  v_obs_sb uuid;
  v_obs_sd uuid;
begin
  -- 1. DH-DEMO-01: Primary acceptance-test zone (Capacity: 12 cars, Baseline: 8 cars)
  insert into public.zones (
    code, name, area, address_hint, geometry_type, geom, segment_buffer_m,
    orientation, legal_status, safety_status, approval_ref, access_restrictions,
    operating_hours, is_demo, is_published, is_closed, revision
  ) values (
    'DH-DEMO-01', 'West High Court Lane B (Demo)', 'Dharampeth',
    'Near West High Court Road side lane, Dharampeth (demo fixture)',
    'polygon',
    ST_SetSRID(ST_GeomFromGeoJSON('{"type":"Polygon","coordinates":[[[79.0598,21.1404],[79.0604,21.1404],[79.0604,21.1408],[79.0598,21.1408],[79.0598,21.1404]]]}'), 4326)::geography,
    4.0, 'parallel', 'approved', 'safe', 'DEMO-REF-DH-01', 'No heavy commercial vehicles',
    '{"timezone":"Asia/Kolkata","always_open":true}'::jsonb, true, true, false, 1
  )
  on conflict (code) do update set name = excluded.name
  returning id into v_dh_01;

  insert into public.zone_class_capacities (zone_id, vehicle_type, capacity, is_validated) values
    (v_dh_01, 'car', 12, true),
    (v_dh_01, 'two_wheeler', 24, true)
  on conflict (zone_id, vehicle_type) do update set capacity = excluded.capacity;

  -- Baseline 8/12 for cars
  insert into public.observations (event_id, zone_id, vehicle_type, source, type, channel, observed_at, quality_score, status, note)
  values (gen_random_uuid(), v_dh_01, 'car', 'authority_snapshot', 'snapshot', 'seed_demo', now() - interval '1 minute', 'high', 'accepted', 'Seeded demo baseline: 8 of 12 cars')
  returning id into v_obs_dh;

  insert into public.snapshots (zone_id, vehicle_type, count, coverage, observed_at, source_observation_id, reason, is_demo)
  values (v_dh_01, 'car', 8, 'full_zone', now() - interval '1 minute', v_obs_dh, 'Initial demo baseline (8/12 cars)', true);

  insert into public.snapshots (zone_id, vehicle_type, count, coverage, observed_at, reason, is_demo)
  values (v_dh_01, 'two_wheeler', 11, 'full_zone', now() - interval '2 minutes', 'Initial demo baseline (11/24 two-wheelers)', true);

  -- Demo QR token for DH-DEMO-01: plaintext for hackathon demo ONLY is PKL-DEMO-DH01
  insert into public.qr_tokens (zone_id, token_hash, token_hint, version, is_demo)
  values (v_dh_01, public.hash_qr_token('PKL-DEMO-DH01'), 'DH01', 1, true)
  on conflict (token_hash) do nothing;

  perform public.recompute_zone_state(v_dh_01, 'car');
  perform public.recompute_zone_state(v_dh_01, 'two_wheeler');

  -- 2. DH-DEMO-02: Approved zone with NO baseline (must show Unknown!)
  insert into public.zones (
    code, name, area, address_hint, geometry_type, geom, segment_buffer_m,
    orientation, legal_status, safety_status, approval_ref, access_restrictions,
    operating_hours, is_demo, is_published, is_closed, revision
  ) values (
    'DH-DEMO-02', 'Traffic Park East Pocket (Demo)', 'Dharampeth',
    'Behind Dharampeth extension lane (demo fixture, no baseline yet)',
    'polygon',
    ST_SetSRID(ST_GeomFromGeoJSON('{"type":"Polygon","coordinates":[[[79.0628,21.1391],[79.0634,21.1391],[79.0634,21.1395],[79.0628,21.1395],[79.0628,21.1391]]]}'), 4326)::geography,
    4.0, 'angled', 'approved', 'safe', 'DEMO-REF-DH-02', 'Two-wheelers & compact cars',
    '{"timezone":"Asia/Kolkata","always_open":false,"open":"07:00","close":"23:00","days":[0,1,2,3,4,5,6]}'::jsonb, true, true, false, 1
  )
  on conflict (code) do update set name = excluded.name
  returning id into v_dh_02;

  insert into public.zone_class_capacities (zone_id, vehicle_type, capacity, is_validated) values
    (v_dh_02, 'car', 10, true),
    (v_dh_02, 'two_wheeler', 30, true)
  on conflict (zone_id, vehicle_type) do update set capacity = excluded.capacity;

  perform public.recompute_zone_state(v_dh_02, 'car');
  perform public.recompute_zone_state(v_dh_02, 'two_wheeler');

  -- 3. SB-DEMO-01: Sitabuldi eligible zone with estimated (slightly older) snapshot
  insert into public.zones (
    code, name, area, address_hint, geometry_type, geom, segment_buffer_m,
    orientation, legal_status, safety_status, approval_ref, access_restrictions,
    operating_hours, is_demo, is_published, is_closed, revision
  ) values (
    'SB-DEMO-01', 'Sitabuldi Modi No. 3 Lane (Demo)', 'Sitabuldi',
    'Side lane off Variety Square approach (demo fixture)',
    'polygon',
    ST_SetSRID(ST_GeomFromGeoJSON('{"type":"Polygon","coordinates":[[[79.0802,21.1436],[79.0809,21.1436],[79.0809,21.1440],[79.0802,21.1440],[79.0802,21.1436]]]}'), 4326)::geography,
    4.0, 'parallel', 'approved', 'safe', 'DEMO-REF-SB-01', 'Max 3 hours daytime advisory',
    '{"timezone":"Asia/Kolkata","always_open":true}'::jsonb, true, true, false, 1
  )
  on conflict (code) do update set name = excluded.name
  returning id into v_sb_01;

  insert into public.zone_class_capacities (zone_id, vehicle_type, capacity, is_validated) values
    (v_sb_01, 'car', 15, true),
    (v_sb_01, 'two_wheeler', 40, true)
  on conflict (zone_id, vehicle_type) do update set capacity = excluded.capacity;

  insert into public.observations (event_id, zone_id, vehicle_type, source, type, channel, observed_at, quality_score, status, note)
  values (gen_random_uuid(), v_sb_01, 'car', 'authority_snapshot', 'snapshot', 'seed_demo', now() - interval '8 minutes', 'high', 'accepted', 'Seeded demo baseline: 10 of 15 cars (8m old)')
  returning id into v_obs_sb;

  insert into public.snapshots (zone_id, vehicle_type, count, coverage, observed_at, source_observation_id, reason, is_demo)
  values (v_sb_01, 'car', 10, 'full_zone', now() - interval '8 minutes', v_obs_sb, 'Initial demo baseline (estimated age)', true);

  insert into public.qr_tokens (zone_id, token_hash, token_hint, version, is_demo)
  values (v_sb_01, public.hash_qr_token('PKL-DEMO-SB01'), 'SB01', 1, true)
  on conflict (token_hash) do nothing;

  perform public.recompute_zone_state(v_sb_01, 'car');
  perform public.recompute_zone_state(v_sb_01, 'two_wheeler');

  -- 4. SB-DEMO-02: Sitabuldi curb segment (stale baseline > 15m old)
  insert into public.zones (
    code, name, area, address_hint, geometry_type, geom, segment_buffer_m,
    orientation, legal_status, safety_status, approval_ref, access_restrictions,
    operating_hours, is_demo, is_published, is_closed, revision
  ) values (
    'SB-DEMO-02', 'Jhansi Rani Side Curb (Demo)', 'Sitabuldi',
    'Curb segment near Sitabuldi market west entry (demo fixture)',
    'curb_segment',
    ST_SetSRID(ST_GeomFromGeoJSON('{"type":"LineString","coordinates":[[79.0785,21.1422],[79.0794,21.1426]]}'), 4326)::geography,
    3.5, 'parallel', 'approved', 'caution', 'DEMO-REF-SB-02', 'Keep footpath clear',
    '{"timezone":"Asia/Kolkata","always_open":true}'::jsonb, true, true, false, 1
  )
  on conflict (code) do update set name = excluded.name
  returning id into v_sb_02;

  insert into public.zone_class_capacities (zone_id, vehicle_type, capacity, is_validated) values
    (v_sb_02, 'car', 8, true),
    (v_sb_02, 'two_wheeler', 20, true)
  on conflict (zone_id, vehicle_type) do update set capacity = excluded.capacity;

  insert into public.snapshots (zone_id, vehicle_type, count, coverage, observed_at, reason, is_demo)
  values (v_sb_02, 'car', 5, 'full_zone', now() - interval '25 minutes', 'Stale demo baseline (25m old)', true);

  perform public.recompute_zone_state(v_sb_02, 'car');
  perform public.recompute_zone_state(v_sb_02, 'two_wheeler');

  -- 5. SD-DEMO-01: Sadar eligible zone (fresh baseline)
  insert into public.zones (
    code, name, area, address_hint, geometry_type, geom, segment_buffer_m,
    orientation, legal_status, safety_status, approval_ref, access_restrictions,
    operating_hours, is_demo, is_published, is_closed, revision
  ) values (
    'SD-DEMO-01', 'Residency Road Pocket A (Demo)', 'Sadar',
    'Behind Sadar Mount Road commercial strip (demo fixture)',
    'polygon',
    ST_SetSRID(ST_GeomFromGeoJSON('{"type":"Polygon","coordinates":[[[79.0808,21.1588],[79.0815,21.1588],[79.0815,21.1592],[79.0808,21.1592],[79.0808,21.1588]]]}'), 4326)::geography,
    4.0, 'perpendicular', 'approved', 'safe', 'DEMO-REF-SD-01', 'Marked bays only',
    '{"timezone":"Asia/Kolkata","always_open":true}'::jsonb, true, true, false, 1
  )
  on conflict (code) do update set name = excluded.name
  returning id into v_sd_01;

  insert into public.zone_class_capacities (zone_id, vehicle_type, capacity, is_validated) values
    (v_sd_01, 'car', 20, true),
    (v_sd_01, 'two_wheeler', 35, true)
  on conflict (zone_id, vehicle_type) do update set capacity = excluded.capacity;

  insert into public.observations (event_id, zone_id, vehicle_type, source, type, channel, observed_at, quality_score, status, note)
  values (gen_random_uuid(), v_sd_01, 'car', 'authority_snapshot', 'snapshot', 'seed_demo', now() - interval '2 minutes', 'high', 'accepted', 'Seeded demo baseline: 7 of 20 cars')
  returning id into v_obs_sd;

  insert into public.snapshots (zone_id, vehicle_type, count, coverage, observed_at, source_observation_id, reason, is_demo)
  values (v_sd_01, 'car', 7, 'full_zone', now() - interval '2 minutes', v_obs_sd, 'Initial demo baseline (7/20 cars)', true);

  insert into public.qr_tokens (zone_id, token_hash, token_hint, version, is_demo)
  values (v_sd_01, public.hash_qr_token('PKL-DEMO-SD01'), 'SD01', 1, true)
  on conflict (token_hash) do nothing;

  perform public.recompute_zone_state(v_sd_01, 'car');
  perform public.recompute_zone_state(v_sd_01, 'two_wheeler');

  -- 6. Excluded zones for strict eligibility testing (never shown to citizens!)
  insert into public.zones (
    code, name, area, address_hint, geometry_type, geom, orientation,
    legal_status, safety_status, access_restrictions, is_demo, is_published, is_closed
  ) values
  (
    'DH-CAND-01', 'North Lane Candidate (Internal Review)', 'Dharampeth',
    'Physically wide lane pending legal clearance', 'polygon',
    ST_SetSRID(ST_GeomFromGeoJSON('{"type":"Polygon","coordinates":[[[79.0615,21.1415],[79.0620,21.1415],[79.0620,21.1418],[79.0615,21.1418],[79.0615,21.1415]]]}'), 4326)::geography,
    'parallel', 'candidate', 'safe', 'Awaiting authority approval', true, false, false
  )
  on conflict (code) do update set name = excluded.name
  returning id into v_cand;

  insert into public.zones (
    code, name, area, address_hint, geometry_type, geom, orientation,
    legal_status, safety_status, access_restrictions, is_demo, is_published, is_closed
  ) values
  (
    'SB-PROH-01', 'Sitabuldi Junction No-Parking', 'Sitabuldi',
    'Main carriageway — strictly prohibited', 'polygon',
    ST_SetSRID(ST_GeomFromGeoJSON('{"type":"Polygon","coordinates":[[[79.0820,21.1450],[79.0825,21.1450],[79.0825,21.1453],[79.0820,21.1453],[79.0820,21.1450]]]}'), 4326)::geography,
    'parallel', 'prohibited', 'unsafe', 'Emergency access & main road', true, false, false
  )
  on conflict (code) do update set name = excluded.name
  returning id into v_proh;

  insert into public.zones (
    code, name, area, address_hint, geometry_type, geom, orientation,
    legal_status, safety_status, access_restrictions, is_demo, is_published, is_closed
  ) values
  (
    'SD-CLOS-01', 'Sadar Utility Repair Zone (Closed)', 'Sadar',
    'Temporarily closed for drainage work', 'polygon',
    ST_SetSRID(ST_GeomFromGeoJSON('{"type":"Polygon","coordinates":[[[79.0830,21.1575],[79.0836,21.1575],[79.0836,21.1578],[79.0830,21.1578],[79.0830,21.1575]]]}'), 4326)::geography,
    'parallel', 'approved', 'safe', 'Roadwork closure', true, true, true
  )
  on conflict (code) do update set name = excluded.name
  returning id into v_clos;

  insert into public.zone_class_capacities (zone_id, vehicle_type, capacity, is_validated) values
    (v_cand, 'car', 10, false),
    (v_proh, 'car', 0, true),
    (v_clos, 'car', 14, true),
    (v_clos, 'two_wheeler', 20, true)
  on conflict (zone_id, vehicle_type) do nothing;

  insert into public.zone_closures (zone_id, reason, is_active)
  values (v_clos, 'Demo closure: utility repair work in progress', true);

  -- Demo notice
  insert into public.notices (zone_id, area, notice_type, title, body, effective_from, effective_to, is_demo)
  values (
    null, null, 'demo_info',
    'Prototype Demonstration Data Active',
    'Zones and baseline counts for Sitabuldi, Dharampeth and Sadar are clearly labeled demo fixtures for Junction 2027, not official municipal parking approvals or live Nagpur occupancy.',
    now() - interval '1 hour', now() + interval '30 days', true
  );
end $$;
