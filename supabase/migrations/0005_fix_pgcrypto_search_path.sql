-- ParkLink SRS v1.1 — Migration 0005: Fix `function digest(text, unknown) does not exist`
-- Cause: In Supabase PostgreSQL, extensions (`pgcrypto`, `postgis`) are installed in the
-- `extensions` schema, while SECURITY DEFINER functions previously pinned `search_path = public`.
-- Fix:
--   1. Replace `digest(..., 'sha256')` with built-in PostgreSQL `sha256(convert_to(..., 'UTF8'))`
--      (byte-for-byte identical SHA-256 hex digest, zero dependency on pgcrypto schema placement).
--   2. Include `extensions` in `search_path` for functions using `gen_random_bytes()` or PostGIS `ST_*`.
-- Safe to run multiple times (fully idempotent).

create or replace function public.hash_qr_token(p_token text)
returns text
language sql
immutable
set search_path = public, extensions
as $$
  select encode(sha256(convert_to(upper(trim(p_token)), 'UTF8')), 'hex');
$$;

revoke all on function public.hash_qr_token(text) from public, anon, authenticated;

alter function public.resolve_qr_token(text) set search_path = public, extensions;
alter function public.list_eligible_zones(public.vehicle_type, double precision, double precision, text) set search_path = public, extensions;
alter function public.list_all_zones_authority() set search_path = public, extensions;
alter function public.generate_qr_token(uuid) set search_path = public, extensions;
alter function public.upsert_zone(uuid, integer, text, text, text, text, public.zone_geometry_type, jsonb, numeric, public.parking_orientation, public.legal_status, public.safety_status, text, text, jsonb, boolean, boolean, integer, integer, text) set search_path = public, extensions;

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

  v_fingerprint := encode(sha256(convert_to(
    concat_ws('|', 'park', p_zone_id::text, p_vehicle_id::text, p_vehicle_type::text, p_source::text, date_trunc('second', p_observed_at)::text),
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

  select * into v_zone
  from public.zones
  where id = p_zone_id
  for share;

  if not found then
    raise exception 'ZONE_NOT_FOUND: Parking zone not found' using errcode = '22023';
  end if;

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

  select * into v_active
  from public.parking_sessions
  where user_id = v_actor and vehicle_id = p_vehicle_id and status = 'active'
  for update;

  if found then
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

  v_clean_evidence := jsonb_strip_nulls(jsonb_build_object(
    'accuracyM', case when (p_evidence->>'accuracyM') ~ '^[0-9]+(\.[0-9]+)?$' then (p_evidence->>'accuracyM')::numeric else null end,
    'dwellSeconds', case when (p_evidence->>'dwellSeconds') ~ '^[0-9]+$' then (p_evidence->>'dwellSeconds')::integer else null end,
    'candidateZoneId', case when (p_evidence->>'candidateZoneId') is not null then left(p_evidence->>'candidateZoneId', 64) else null end,
    'gpsMismatchConfirmed', case when (p_evidence->>'gpsMismatchConfirmed')::boolean is true then true else null end
  ));

  insert into public.parking_sessions (
    user_id, vehicle_id, zone_id, vehicle_type, source, channel, status,
    started_at, saved_lat, saved_lng, saved_accuracy_m, search_session_id
  ) values (
    v_actor, p_vehicle_id, p_zone_id, p_vehicle_type, p_source,
    coalesce(nullif(p_channel, ''), 'app'), 'active',
    p_observed_at, p_saved_lat, p_saved_lng, p_saved_accuracy_m, p_search_session_id
  )
  returning * into v_session;

  if p_search_session_id is not null then
    update public.search_sessions
    set
      linked_session_id = v_session.id,
      duration_seconds = greatest(0, extract(epoch from (p_observed_at - started_at))::integer)
    where id = p_search_session_id
      and user_id = v_actor
      and linked_session_id is null;
  end if;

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
