-- ParkLink SRS v1.1 — Migration 0003: Transactional Parking Data Fusion Engine & Commands

-- ── Helpers ────────────────────────────────────────────────────────────────────

create or replace function public.is_zone_open_at(p_hours jsonb, p_at timestamptz)
returns boolean
language plpgsql
immutable
as $$
declare
  v_tz text := coalesce(p_hours->>'timezone', 'Asia/Kolkata');
  v_always boolean := coalesce((p_hours->>'always_open')::boolean, true);
  v_local timestamp;
  v_dow integer;
  v_open_time time;
  v_close_time time;
  v_cur_time time;
  v_days jsonb;
begin
  if v_always then
    return true;
  end if;

  v_local := p_at at time zone v_tz;
  v_dow := extract(dow from v_local)::integer; -- 0=Sun..6=Sat
  v_cur_time := v_local::time;
  v_open_time := coalesce((p_hours->>'open')::time, '00:00'::time);
  v_close_time := coalesce((p_hours->>'close')::time, '23:59'::time);
  v_days := coalesce(p_hours->'days', '[0,1,2,3,4,5,6]'::jsonb);

  -- Handle overnight windows (e.g., 20:00 - 06:00)
  if v_close_time < v_open_time then
    if v_cur_time >= v_open_time then
      return v_days @> to_jsonb(v_dow);
    elsif v_cur_time <= v_close_time then
      return v_days @> to_jsonb((v_dow + 6) % 7);
    else
      return false;
    end if;
  end if;

  if not (v_days @> to_jsonb(v_dow)) then
    return false;
  end if;

  return v_cur_time >= v_open_time and v_cur_time <= v_close_time;
end;
$$;

create or replace function public.is_zone_currently_closed(p_zone_id uuid, p_at timestamptz)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.zones z
    where z.id = p_zone_id and z.is_closed = true
  ) or exists (
    select 1 from public.zone_closures c
    where c.zone_id = p_zone_id
      and c.is_active = true
      and c.effective_from <= p_at
      and (c.effective_to is null or c.effective_to > p_at)
  );
$$;

create or replace function public.freshness_from_age(p_baseline_observed_at timestamptz, p_at timestamptz)
returns public.freshness_status
language plpgsql
immutable
as $$
declare
  v_age_seconds double precision;
begin
  if p_baseline_observed_at is null then
    return 'unknown';
  end if;
  v_age_seconds := extract(epoch from (p_at - p_baseline_observed_at));
  if v_age_seconds <= 300 then
    return 'fresh';
  elsif v_age_seconds <= 900 then
    return 'estimated';
  else
    return 'stale';
  end if;
end;
$$;

-- ── Authoritative Fusion Recomputation ─────────────────────────────────────────
-- Formula (SRS FR-24 / design §9):
--   No valid baseline OR no validated capacity -> Unknown (estimated_count = NULL)
--   raw = baseline.count + arrivals_after_baseline - departures_after_baseline
--   estimated = clamp(raw, 0, capacity)
--   conflict = raw < 0 OR raw > capacity OR contradictory observation
-- Equal-time boundary: events with observed_at <= baseline.observed_at are NOT counted.

create or replace function public.recompute_zone_state(
  p_zone_id uuid,
  p_vehicle_type public.vehicle_type
)
returns public.zone_state
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capacity integer;
  v_capacity_valid boolean;
  v_baseline public.snapshots%rowtype;
  v_has_baseline boolean := false;
  v_arrivals integer := 0;
  v_departures integer := 0;
  v_raw integer;
  v_estimated integer;
  v_conflict boolean := false;
  v_conflict_reason text := null;
  v_confidence public.confidence_label := 'unknown';
  v_freshness public.freshness_status;
  v_state public.zone_state%rowtype;
begin
  -- Lock target zone_state row (insert stub if missing)
  insert into public.zone_state (zone_id, vehicle_type, version)
  values (p_zone_id, p_vehicle_type, 0)
  on conflict (zone_id, vehicle_type) do nothing;

  select * into v_state
  from public.zone_state
  where zone_id = p_zone_id and vehicle_type = p_vehicle_type
  for update;

  select zcc.capacity, zcc.is_validated
    into v_capacity, v_capacity_valid
  from public.zone_class_capacities zcc
  where zcc.zone_id = p_zone_id and zcc.vehicle_type = p_vehicle_type;

  -- Latest valid whole-zone baseline by observed_at
  select * into v_baseline
  from public.snapshots s
  where s.zone_id = p_zone_id
    and s.vehicle_type = p_vehicle_type
    and s.coverage = 'full_zone'
    and s.is_invalidated = false
  order by s.observed_at desc, s.created_at desc, s.id desc
  limit 1;

  v_has_baseline := found;

  if not v_has_baseline or v_capacity is null or v_capacity_valid is not true then
    update public.zone_state
    set
      authorized_capacity = v_capacity,
      estimated_count = null,
      raw_count = null,
      baseline_id = case when v_has_baseline then v_baseline.id else null end,
      baseline_count = case when v_has_baseline then v_baseline.count else null end,
      baseline_observed_at = case when v_has_baseline then v_baseline.observed_at else null end,
      arrivals_after_baseline = 0,
      departures_after_baseline = 0,
      confidence_label = 'unknown',
      conflict_flag = false,
      conflict_reason = case
        when v_capacity is null or v_capacity_valid is not true then 'No validated class capacity'
        else 'No verified whole-zone baseline'
      end,
      version = v_state.version + 1,
      updated_at = now()
    where zone_id = p_zone_id and vehicle_type = p_vehicle_type
    returning * into v_state;

    return v_state;
  end if;

  -- Count strictly AFTER baseline.observed_at (equal-time treated as covered by snapshot)
  select
    count(*) filter (where o.type = 'arrival'),
    count(*) filter (where o.type = 'departure')
    into v_arrivals, v_departures
  from public.observations o
  where o.zone_id = p_zone_id
    and o.vehicle_type = p_vehicle_type
    and o.status = 'accepted'
    and o.observed_at > v_baseline.observed_at;

  v_raw := v_baseline.count + v_arrivals - v_departures;
  v_estimated := least(greatest(v_raw, 0), v_capacity);

  if v_raw < 0 then
    v_conflict := true;
    v_conflict_reason := format('Computed raw count %s below 0 (baseline %s + %s - %s)', v_raw, v_baseline.count, v_arrivals, v_departures);
  elsif v_raw > v_capacity then
    v_conflict := true;
    v_conflict_reason := format('Computed raw count %s exceeds capacity %s', v_raw, v_capacity);
  elsif v_baseline.count > v_capacity then
    v_conflict := true;
    v_conflict_reason := format('Baseline count %s exceeds current capacity %s', v_baseline.count, v_capacity);
  end if;

  v_freshness := public.freshness_from_age(v_baseline.observed_at, now());

  if v_conflict then
    v_confidence := 'conflict';
  elsif v_freshness = 'fresh' and (v_arrivals + v_departures) <= 3 then
    v_confidence := 'high';
  elsif v_freshness in ('fresh', 'estimated') then
    v_confidence := 'medium';
  else
    v_confidence := 'low';
  end if;

  update public.zone_state
  set
    authorized_capacity = v_capacity,
    estimated_count = v_estimated,
    raw_count = v_raw,
    baseline_id = v_baseline.id,
    baseline_count = v_baseline.count,
    baseline_observed_at = v_baseline.observed_at,
    arrivals_after_baseline = v_arrivals,
    departures_after_baseline = v_departures,
    confidence_label = v_confidence,
    conflict_flag = v_conflict,
    conflict_reason = v_conflict_reason,
    version = v_state.version + 1,
    updated_at = now()
  where zone_id = p_zone_id and vehicle_type = p_vehicle_type
  returning * into v_state;

  return v_state;
end;
$$;

revoke all on function public.recompute_zone_state(uuid, public.vehicle_type) from public, anon, authenticated;

-- ── Helper: hash QR token ──────────────────────────────────────────────────────

create or replace function public.hash_qr_token(p_token text)
returns text
language sql
immutable
set search_path = public, extensions
as $$
  select encode(sha256(convert_to(upper(trim(p_token)), 'UTF8')), 'hex');
$$;

revoke all on function public.hash_qr_token(text) from public, anon, authenticated;

-- ── RPC: resolve_qr_token ──────────────────────────────────────────────────────

create or replace function public.resolve_qr_token(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
  v_token public.qr_tokens%rowtype;
  v_zone public.zones%rowtype;
  v_closed boolean;
  v_open boolean;
  v_eligible boolean;
  v_reason text := null;
  v_caps jsonb;
begin
  if auth.uid() is null then
    raise exception 'UNAUTHENTICATED: Sign in required' using errcode = '28000';
  end if;

  if p_token is null or char_length(trim(p_token)) < 6 then
    raise exception 'INVALID_TOKEN: Token format is invalid' using errcode = '22023';
  end if;

  v_hash := public.hash_qr_token(p_token);

  select * into v_token
  from public.qr_tokens
  where token_hash = v_hash;

  if not found then
    return jsonb_build_object(
      'valid', false,
      'code', 'TOKEN_NOT_FOUND',
      'message', 'QR code is not recognized by ParkLink.'
    );
  end if;

  if v_token.revoked_at is not null then
    return jsonb_build_object(
      'valid', false,
      'code', 'TOKEN_REVOKED',
      'message', 'This QR code has been revoked by the authority.'
    );
  end if;

  select * into v_zone
  from public.zones
  where id = v_token.zone_id;

  v_closed := public.is_zone_currently_closed(v_zone.id, now());
  v_open := public.is_zone_open_at(v_zone.operating_hours, now());
  v_eligible := v_zone.is_published
    and v_zone.legal_status = 'approved'
    and v_zone.safety_status in ('safe', 'caution')
    and not v_closed
    and v_open;

  if not v_zone.is_published or v_zone.legal_status <> 'approved' then
    v_reason := 'Zone is not currently approved for citizen parking.';
  elsif v_zone.safety_status not in ('safe', 'caution') then
    v_reason := 'Zone is marked unsafe or unassessed.';
  elsif v_closed then
    v_reason := 'Zone is temporarily closed.';
  elsif not v_open then
    v_reason := 'Zone is currently outside operating hours.';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'vehicleType', zcc.vehicle_type,
    'capacity', zcc.capacity,
    'isValidated', zcc.is_validated
  )), '[]'::jsonb)
  into v_caps
  from public.zone_class_capacities zcc
  where zcc.zone_id = v_zone.id;

  return jsonb_build_object(
    'valid', true,
    'eligible', v_eligible,
    'ineligibleReason', v_reason,
    'isDemo', v_token.is_demo or v_zone.is_demo,
    'zone', jsonb_build_object(
      'id', v_zone.id,
      'code', v_zone.code,
      'name', v_zone.name,
      'area', v_zone.area,
      'addressHint', v_zone.address_hint,
      'legalStatus', v_zone.legal_status,
      'safetyStatus', v_zone.safety_status,
      'accessRestrictions', v_zone.access_restrictions,
      'operatingHours', v_zone.operating_hours,
      'isClosed', v_closed,
      'isDemo', v_zone.is_demo,
      'centroidLat', ST_Y(ST_Centroid(v_zone.geom::geometry)),
      'centroidLng', ST_X(ST_Centroid(v_zone.geom::geometry)),
      'capacities', v_caps
    )
  );
end;
$$;

revoke all on function public.resolve_qr_token(text) from public;
grant execute on function public.resolve_qr_token(text) to authenticated;

-- ── RPC: park_command (atomic, idempotent, server-authoritative) ───────────────

create or replace function public.park_command(
  p_event_id uuid,
  p_zone_id uuid,
  p_vehicle_id uuid,
  p_vehicle_type public.vehicle_type,
  p_source public.event_source,
  p_observed_at timestamptz,
  p_channel text default 'app',
  p_qr_token text default null,
  p_evidence jsonb default '{}'::jsonb,
  p_saved_lat double precision default null,
  p_saved_lng double precision default null,
  p_saved_accuracy_m numeric default null,
  p_search_session_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_actor uuid := auth.uid();
  v_fingerprint text;
  v_existing_receipt public.command_receipts%rowtype;
  v_vehicle public.vehicles%rowtype;
  v_zone public.zones%rowtype;
  v_cap public.zone_class_capacities%rowtype;
  v_active public.parking_sessions%rowtype;
  v_session public.parking_sessions%rowtype;
  v_qr public.qr_tokens%rowtype;
  v_latest_baseline timestamptz;
  v_obs_status public.observation_status := 'accepted';
  v_state public.zone_state%rowtype;
  v_result jsonb;
  v_clean_evidence jsonb;
begin
  if v_actor is null then
    raise exception 'UNAUTHENTICATED: Sign in required' using errcode = '28000';
  end if;

  if p_source not in ('manual', 'qr', 'ipede_confirmed') then
    raise exception 'INVALID_SOURCE: Unsupported event source' using errcode = '22023';
  end if;

  if p_observed_at > now() + interval '60 seconds' then
    raise exception 'INVALID_TIMESTAMP: Observed time cannot be in the future' using errcode = '22023';
  end if;

  if p_observed_at < now() - interval '24 hours' then
    raise exception 'INVALID_TIMESTAMP: Observed time is older than 24 hours' using errcode = '22023';
  end if;

  -- Deterministic payload fingerprint for idempotency check (built-in sha256 — no pgcrypto schema dependency)
  v_fingerprint := encode(sha256(convert_to(
    concat_ws('|', 'park', p_zone_id::text, p_vehicle_id::text, p_vehicle_type::text, p_source::text, date_trunc('second', p_observed_at)::text),
    'UTF8'
  )), 'hex');

  -- Lock order step 1: check command receipt
  select * into v_existing_receipt
  from public.command_receipts
  where actor_id = v_actor and event_id = p_event_id;

  if found then
    if v_existing_receipt.payload_fingerprint <> v_fingerprint then
      raise exception 'IDEMPOTENCY_CONFLICT: eventId reused with different payload' using errcode = '40001';
    end if;
    return v_existing_receipt.result || jsonb_build_object('status', 'duplicate');
  end if;

  -- Lock order step 2: lock vehicle row to serialize concurrent park requests
  select * into v_vehicle
  from public.vehicles
  where id = p_vehicle_id and owner_id = v_actor
  for update;

  if not found then
    raise exception 'FORBIDDEN: Vehicle does not belong to current user' using errcode = '42501';
  end if;

  if v_vehicle.vehicle_type <> p_vehicle_type then
    raise exception 'VEHICLE_TYPE_MISMATCH: Selected vehicle class does not match vehicle record' using errcode = '22023';
  end if;

  -- Lock order step 3: lock zone row
  select * into v_zone
  from public.zones
  where id = p_zone_id
  for share;

  if not found then
    raise exception 'ZONE_NOT_FOUND: Parking zone not found' using errcode = '22023';
  end if;

  -- Revalidate QR token at commit time (including offline replay)
  if p_source = 'qr' then
    if p_qr_token is null or char_length(trim(p_qr_token)) < 6 then
      raise exception 'INVALID_QR: QR token is required for QR parking' using errcode = '22023';
    end if;

    select * into v_qr
    from public.qr_tokens
    where token_hash = public.hash_qr_token(p_qr_token);

    if not found or v_qr.revoked_at is not null then
      raise exception 'QR_REVOKED: QR code is invalid or revoked' using errcode = '22023';
    end if;

    if v_qr.zone_id <> p_zone_id then
      raise exception 'QR_ZONE_MISMATCH: QR code does not match selected zone' using errcode = '22023';
    end if;
  end if;

  -- Check if user/vehicle already has an active session
  select * into v_active
  from public.parking_sessions
  where user_id = v_actor and vehicle_id = p_vehicle_id and status = 'active'
  for update;

  if found then
    -- If already actively parked in the SAME zone, treat as idempotent duplicate arrival (never double count!)
    if v_active.zone_id = p_zone_id then
      select * into v_state
      from public.zone_state
      where zone_id = p_zone_id and vehicle_type = p_vehicle_type;

      v_result := jsonb_build_object(
        'status', 'duplicate',
        'sessionId', v_active.id,
        'zoneStateVersion', coalesce(v_state.version, 1),
        'message', 'Already actively parked in this zone.'
      );

      insert into public.command_receipts (actor_id, event_id, command_type, payload_fingerprint, result)
      values (v_actor, p_event_id, 'park', v_fingerprint, v_result)
      on conflict (actor_id, event_id) do nothing;

      return v_result;
    end if;

    raise exception 'ACTIVE_SESSION_EXISTS: End your current parking session before starting a new one' using errcode = '23505';
  end if;

  -- Check zone eligibility at observed/commit time
  if not v_zone.is_published or v_zone.legal_status <> 'approved' then
    raise exception 'ZONE_NOT_ELIGIBLE: Zone is not approved for parking' using errcode = '42501';
  end if;

  if v_zone.safety_status not in ('safe', 'caution') then
    raise exception 'ZONE_UNSAFE: Zone is not cleared for parking safety' using errcode = '42501';
  end if;

  if public.is_zone_currently_closed(p_zone_id, now()) then
    raise exception 'ZONE_CLOSED: Zone is temporarily closed' using errcode = '23514';
  end if;

  if not public.is_zone_open_at(v_zone.operating_hours, p_observed_at) then
    raise exception 'ZONE_OUTSIDE_HOURS: Zone is outside operating hours' using errcode = '23514';
  end if;

  select * into v_cap
  from public.zone_class_capacities
  where zone_id = p_zone_id and vehicle_type = p_vehicle_type;

  if not found or v_cap.capacity <= 0 then
    raise exception 'VEHICLE_CLASS_NOT_ALLOWED: This vehicle type is not permitted in this zone' using errcode = '23514';
  end if;

  -- Sanitize minimal evidence summary (no continuous trail allowed)
  v_clean_evidence := jsonb_strip_nulls(jsonb_build_object(
    'accuracyM', case when (p_evidence->>'accuracyM') ~ '^[0-9]+(\.[0-9]+)?$' then (p_evidence->>'accuracyM')::numeric else null end,
    'dwellSeconds', case when (p_evidence->>'dwellSeconds') ~ '^[0-9]+$' then (p_evidence->>'dwellSeconds')::integer else null end,
    'candidateZoneId', case when (p_evidence->>'candidateZoneId') is not null then left(p_evidence->>'candidateZoneId', 64) else null end,
    'gpsMismatchConfirmed', case when (p_evidence->>'gpsMismatchConfirmed')::boolean is true then true else null end
  ));

  -- Create canonical parking session
  insert into public.parking_sessions (
    user_id, vehicle_id, zone_id, vehicle_type, source, channel, status,
    started_at, saved_lat, saved_lng, saved_accuracy_m, search_session_id
  ) values (
    v_actor, p_vehicle_id, p_zone_id, p_vehicle_type, p_source,
    coalesce(nullif(p_channel, ''), 'app'), 'active',
    p_observed_at, p_saved_lat, p_saved_lng, p_saved_accuracy_m, p_search_session_id
  )
  returning * into v_session;

  -- Link search session if owned by actor
  if p_search_session_id is not null then
    update public.search_sessions
    set
      linked_session_id = v_session.id,
      duration_seconds = greatest(0, extract(epoch from (p_observed_at - started_at))::integer)
    where id = p_search_session_id
      and user_id = v_actor
      and linked_session_id is null;
  end if;

  -- Check whether observed_at is at/before the latest valid baseline (late reconciliation rule)
  select s.observed_at into v_latest_baseline
  from public.snapshots s
  where s.zone_id = p_zone_id
    and s.vehicle_type = p_vehicle_type
    and s.coverage = 'full_zone'
    and s.is_invalidated = false
  order by s.observed_at desc, s.created_at desc, s.id desc
  limit 1;

  if v_latest_baseline is not null and p_observed_at <= v_latest_baseline then
    v_obs_status := 'late_reconciled';
  else
    v_obs_status := 'accepted';
  end if;

  insert into public.observations (
    event_id, actor_id, session_id, zone_id, vehicle_type, source, type,
    channel, observed_at, evidence_summary, quality_score, status, note
  ) values (
    p_event_id, v_actor, v_session.id, p_zone_id, p_vehicle_type, p_source, 'arrival',
    coalesce(nullif(p_channel, ''), 'app'), p_observed_at, v_clean_evidence,
    case when p_source = 'qr' then 'high' else 'standard' end,
    v_obs_status,
    case when v_obs_status = 'late_reconciled' then 'Observed at or before verified baseline snapshot; recorded without altering current count.' else '' end
  );

  v_state := public.recompute_zone_state(p_zone_id, p_vehicle_type);

  v_result := jsonb_build_object(
    'status', 'accepted',
    'observationStatus', v_obs_status,
    'sessionId', v_session.id,
    'zoneStateVersion', v_state.version,
    'estimatedCount', v_state.estimated_count,
    'conflictFlag', v_state.conflict_flag
  );

  insert into public.command_receipts (actor_id, event_id, command_type, payload_fingerprint, result)
  values (v_actor, p_event_id, 'park', v_fingerprint, v_result);

  return v_result;
end;
$$;

revoke all on function public.park_command(uuid, uuid, uuid, public.vehicle_type, public.event_source, timestamptz, text, text, jsonb, double precision, double precision, numeric, uuid) from public;
grant execute on function public.park_command(uuid, uuid, uuid, public.vehicle_type, public.event_source, timestamptz, text, text, jsonb, double precision, double precision, numeric, uuid) to authenticated;

-- ── RPC: leave_command (atomic, idempotent, allowed even after zone closure) ───

create or replace function public.leave_command(
  p_event_id uuid,
  p_session_id uuid,
  p_observed_at timestamptz,
  p_source public.event_source default 'manual',
  p_channel text default 'app'
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_actor uuid := auth.uid();
  v_fingerprint text;
  v_existing_receipt public.command_receipts%rowtype;
  v_session public.parking_sessions%rowtype;
  v_latest_baseline timestamptz;
  v_obs_status public.observation_status := 'accepted';
  v_state public.zone_state%rowtype;
  v_result jsonb;
begin
  if v_actor is null then
    raise exception 'UNAUTHENTICATED: Sign in required' using errcode = '28000';
  end if;

  if p_source not in ('manual', 'ipede_confirmed') then
    raise exception 'INVALID_SOURCE: Unsupported departure source' using errcode = '22023';
  end if;

  if p_observed_at > now() + interval '60 seconds' then
    raise exception 'INVALID_TIMESTAMP: Observed time cannot be in the future' using errcode = '22023';
  end if;

  if p_observed_at < now() - interval '24 hours' then
    raise exception 'INVALID_TIMESTAMP: Observed time is older than 24 hours' using errcode = '22023';
  end if;

  v_fingerprint := encode(sha256(convert_to(
    concat_ws('|', 'leave', p_session_id::text, p_source::text, date_trunc('second', p_observed_at)::text),
    'UTF8'
  )), 'hex');

  select * into v_existing_receipt
  from public.command_receipts
  where actor_id = v_actor and event_id = p_event_id;

  if found then
    if v_existing_receipt.payload_fingerprint <> v_fingerprint then
      raise exception 'IDEMPOTENCY_CONFLICT: eventId reused with different payload' using errcode = '40001';
    end if;
    return v_existing_receipt.result || jsonb_build_object('status', 'duplicate');
  end if;

  select * into v_session
  from public.parking_sessions
  where id = p_session_id and user_id = v_actor
  for update;

  if not found then
    raise exception 'FORBIDDEN: Parking session not found for current user' using errcode = '42501';
  end if;

  -- Already closed? Return idempotent duplicate result without emitting second departure!
  if v_session.status = 'closed' then
    select * into v_state
    from public.zone_state
    where zone_id = v_session.zone_id and vehicle_type = v_session.vehicle_type;

    v_result := jsonb_build_object(
      'status', 'duplicate',
      'sessionId', v_session.id,
      'zoneStateVersion', coalesce(v_state.version, 1),
      'message', 'Session is already closed.'
    );

    insert into public.command_receipts (actor_id, event_id, command_type, payload_fingerprint, result)
    values (v_actor, p_event_id, 'leave', v_fingerprint, v_result)
    on conflict (actor_id, event_id) do nothing;

    return v_result;
  end if;

  if p_observed_at < v_session.started_at then
    raise exception 'INVALID_TIMESTAMP: Departure time cannot precede arrival time' using errcode = '22023';
  end if;

  update public.parking_sessions
  set
    status = 'closed',
    ended_at = p_observed_at,
    version = version + 1,
    updated_at = now()
  where id = v_session.id;

  select s.observed_at into v_latest_baseline
  from public.snapshots s
  where s.zone_id = v_session.zone_id
    and s.vehicle_type = v_session.vehicle_type
    and s.coverage = 'full_zone'
    and s.is_invalidated = false
  order by s.observed_at desc, s.created_at desc, s.id desc
  limit 1;

  if v_latest_baseline is not null and p_observed_at <= v_latest_baseline then
    v_obs_status := 'late_reconciled';
  else
    v_obs_status := 'accepted';
  end if;

  insert into public.observations (
    event_id, actor_id, session_id, zone_id, vehicle_type, source, type,
    channel, observed_at, quality_score, status, note
  ) values (
    p_event_id, v_actor, v_session.id, v_session.zone_id, v_session.vehicle_type,
    p_source, 'departure', coalesce(nullif(p_channel, ''), 'app'),
    p_observed_at, 'standard', v_obs_status,
    case when v_obs_status = 'late_reconciled' then 'Observed at or before verified baseline snapshot; recorded without altering current count.' else '' end
  );

  v_state := public.recompute_zone_state(v_session.zone_id, v_session.vehicle_type);

  v_result := jsonb_build_object(
    'status', 'accepted',
    'observationStatus', v_obs_status,
    'sessionId', v_session.id,
    'zoneStateVersion', v_state.version,
    'estimatedCount', v_state.estimated_count,
    'conflictFlag', v_state.conflict_flag
  );

  insert into public.command_receipts (actor_id, event_id, command_type, payload_fingerprint, result)
  values (v_actor, p_event_id, 'leave', v_fingerprint, v_result);

  return v_result;
end;
$$;

revoke all on function public.leave_command(uuid, uuid, timestamptz, public.event_source, text) from public;
grant execute on function public.leave_command(uuid, uuid, timestamptz, public.event_source, text) to authenticated;
