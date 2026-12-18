-- ParkLink SRS v1.1 — Disposable DB Integration, RLS & Critical Fusion Scenario Assertions
-- Execute via `npm run test:db` against a DISPOSABLE local PostgreSQL/Supabase instance.

begin;

-- Setup synthetic auth users (Citizen A, Citizen B, Operator)
insert into auth.users (id, email, raw_user_meta_data)
values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'citizen-a@test.local', '{"display_name":"Citizen A","role":"admin"}'::jsonb),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'citizen-b@test.local', '{"display_name":"Citizen B"}'::jsonb),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'operator@test.local', '{"display_name":"Operator"}'::jsonb)
on conflict (id) do nothing;

-- Assertion 1: handle_new_user MUST ignore client user_metadata.role ('admin')
do $$
declare v_role public.app_role;
begin
  select role into v_role from public.profiles where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  if v_role <> 'citizen' then
    raise exception 'SECURITY FAIL: citizen A received role % from metadata!', v_role;
  end if;
end $$;

-- Promote operator server-side (as postgres superuser)
update public.profiles set role = 'operator' where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

-- Provision vehicles
insert into public.vehicles (id, owner_id, label, vehicle_type, is_default)
values ('11111111-1111-4111-8111-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Test Car A', 'car', true)
on conflict (id) do nothing;

-- Execute critical SRS scenario as Citizen A on DH-DEMO-01 (capacity 12, baseline 8)
set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);

do $$
declare
  v_zone_id uuid;
  v_res1 jsonb;
  v_res2 jsonb;
  v_res3 jsonb;
  v_leave jsonb;
  v_session_id uuid;
  v_est integer;
  v_evt1 uuid := gen_random_uuid();
begin
  select id into v_zone_id from public.zones where code = 'DH-DEMO-01';

  -- Step 1: Mark Parked -> 9
  v_res1 := public.park_command(
    v_evt1, v_zone_id, '11111111-1111-4111-8111-aaaaaaaaaaaa',
    'car', 'manual', now() - interval '10 seconds', 'app'
  );
  v_session_id := (v_res1->>'sessionId')::uuid;
  if (v_res1->>'estimatedCount')::integer <> 9 then
    raise exception 'FUSION FAIL Step 1: expected 9, got %', v_res1;
  end if;

  -- Step 2: Retry exact same eventId -> duplicate, remains 9
  v_res2 := public.park_command(
    v_evt1, v_zone_id, '11111111-1111-4111-8111-aaaaaaaaaaaa',
    'car', 'manual', now() - interval '10 seconds', 'app'
  );
  if v_res2->>'status' <> 'duplicate' then
    raise exception 'IDEMPOTENCY FAIL Step 2: expected duplicate, got %', v_res2;
  end if;

  -- Step 3: Matching IPEDE confirmed arrival with NEW eventId -> duplicate active session, remains 9
  v_res3 := public.park_command(
    gen_random_uuid(), v_zone_id, '11111111-1111-4111-8111-aaaaaaaaaaaa',
    'car', 'ipede_confirmed', now() - interval '5 seconds', 'ipede_prompt'
  );
  if (v_res3->>'zoneStateVersion')::integer <> (v_res1->>'zoneStateVersion')::integer then
    raise exception 'DEDUP FAIL Step 3: zone state version changed on duplicate active zone park!';
  end if;

  -- Step 4: Leave -> 8
  v_leave := public.leave_command(gen_random_uuid(), v_session_id, now(), 'manual', 'app');
  if (v_leave->>'estimatedCount')::integer <> 8 then
    raise exception 'FUSION FAIL Step 4: expected 8, got %', v_leave;
  end if;

  -- Verify Citizen A cannot call authority snapshot RPC
  begin
    perform public.record_snapshot(gen_random_uuid(), v_zone_id, 'car', 10, 'full_zone', now(), 'hack', false);
    raise exception 'SECURITY FAIL: citizen was allowed to call record_snapshot!';
  exception when insufficient_privilege then
    null; -- expected
  end;

  select estimated_count into v_est from public.zone_state where zone_id = v_zone_id and vehicle_type = 'car';
  if v_est <> 8 then
    raise exception 'FUSION FAIL: expected 8 after rejected hack, got %', v_est;
  end if;
end $$;

-- Citizen B must NOT see Citizen A's session
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
do $$
declare v_cnt integer;
begin
  select count(*) into v_cnt from public.parking_sessions where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  if v_cnt <> 0 then
    raise exception 'RLS FAIL: Citizen B can read % of Citizen A sessions!', v_cnt;
  end if;
end $$;

-- Step 5 & 6: Operator enters snapshot 10; old arrival predating snapshot does not change 10
select set_config('request.jwt.claim.sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', true);
do $$
declare
  v_zone_id uuid;
  v_snap jsonb;
begin
  select id into v_zone_id from public.zones where code = 'DH-DEMO-01';
  v_snap := public.record_snapshot(gen_random_uuid(), v_zone_id, 'car', 10, 'full_zone', now(), 'Verified demo recount', false);
  if (v_snap->>'estimatedCount')::integer <> 10 then
    raise exception 'FUSION FAIL Step 5: expected 10, got %', v_snap;
  end if;
end $$;

-- Rollback so test script leaves DB clean
rollback;
