-- ParkLink SRS v1.1 — Migration 0004: Discovery, Authority Operations, Analytics & Realtime

-- ── Citizen Discovery: list_eligible_zones ─────────────────────────────────────

create or replace function public.list_eligible_zones(
  p_vehicle_type public.vehicle_type,
  p_lat double precision default null,
  p_lng double precision default null,
  p_query text default null
)
returns jsonb
language sql
stable
security definer
set search_path = public, extensions
as $$
  with base as (
    select
      z.id,
      z.code,
      z.name,
      z.area,
      z.address_hint,
      z.geometry_type,
      ST_AsGeoJSON(z.geom::geometry)::jsonb as geojson,
      ST_Y(ST_Centroid(z.geom::geometry)) as centroid_lat,
      ST_X(ST_Centroid(z.geom::geometry)) as centroid_lng,
      z.segment_buffer_m,
      z.orientation,
      z.legal_status,
      z.safety_status,
      z.approval_ref,
      z.access_restrictions,
      z.operating_hours,
      z.is_demo,
      z.revision,
      zcc.capacity,
      zcc.is_validated as capacity_validated,
      zs.estimated_count,
      zs.baseline_observed_at,
      zs.confidence_label,
      zs.conflict_flag,
      zs.version as state_version,
      public.freshness_from_age(zs.baseline_observed_at, now()) as freshness,
      case
        when p_lat is not null and p_lng is not null then
          round(ST_Distance(z.geom, ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography))::integer
        else null
      end as distance_m
    from public.zones z
    join public.zone_class_capacities zcc
      on zcc.zone_id = z.id and zcc.vehicle_type = p_vehicle_type and zcc.capacity > 0
    left join public.zone_state zs
      on zs.zone_id = z.id and zs.vehicle_type = p_vehicle_type
    where z.is_published = true
      and z.legal_status = 'approved'
      and z.safety_status in ('safe', 'caution')
      and not public.is_zone_currently_closed(z.id, now())
      and public.is_zone_open_at(z.operating_hours, now())
      and (
        p_query is null or trim(p_query) = ''
        or z.name ilike '%' || trim(p_query) || '%'
        or z.area ilike '%' || trim(p_query) || '%'
        or z.address_hint ilike '%' || trim(p_query) || '%'
        or z.code ilike '%' || trim(p_query) || '%'
      )
  ),
  computed as (
    select
      b.*,
      case
        when b.estimated_count is null then null
        when b.conflict_flag is true then null
        when b.freshness = 'stale' then null
        else greatest(0, b.capacity - b.estimated_count)
      end as public_availability
    from base b
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', c.id,
      'code', c.code,
      'name', c.name,
      'area', c.area,
      'addressHint', c.address_hint,
      'geometryType', c.geometry_type,
      'geojson', c.geojson,
      'centroidLat', c.centroid_lat,
      'centroidLng', c.centroid_lng,
      'segmentBufferM', c.segment_buffer_m,
      'orientation', c.orientation,
      'legalStatus', c.legal_status,
      'safetyStatus', c.safety_status,
      'approvalRef', c.approval_ref,
      'accessRestrictions', c.access_restrictions,
      'operatingHours', c.operating_hours,
      'isDemo', c.is_demo,
      'revision', c.revision,
      'vehicleType', p_vehicle_type,
      'capacity', c.capacity,
      'capacityValidated', c.capacity_validated,
      'estimatedOccupied', case when c.public_availability is null then null else c.estimated_count end,
      'estimatedAvailable', c.public_availability,
      'baselineObservedAt', c.baseline_observed_at,
      'freshness', c.freshness,
      'confidenceLabel', coalesce(c.confidence_label, 'unknown'),
      'conflictFlag', coalesce(c.conflict_flag, false),
      'stateVersion', coalesce(c.state_version, 1),
      'distanceM', c.distance_m,
      'distanceType', case when c.distance_m is null then null else 'straight_line' end
    )
    order by
      case
        when c.freshness = 'fresh' and coalesce(c.public_availability, 0) > 0 then 1
        when c.freshness = 'estimated' and coalesce(c.public_availability, 0) > 0 then 2
        when c.public_availability is null then 3
        else 4
      end asc,
      coalesce(c.distance_m, 999999) asc,
      coalesce(c.public_availability, 0) desc
  ), '[]'::jsonb)
  from computed c;
$$;

revoke all on function public.list_eligible_zones(public.vehicle_type, double precision, double precision, text) from public;
grant execute on function public.list_eligible_zones(public.vehicle_type, double precision, double precision, text) to anon, authenticated;

-- ── Authority: upsert_zone (optimistic revision check + audit + history) ───────

create or replace function public.upsert_zone(
  p_zone_id uuid,
  p_expected_revision integer,
  p_code text,
  p_name text,
  p_area text,
  p_address_hint text,
  p_geometry_type public.zone_geometry_type,
  p_geojson jsonb,
  p_segment_buffer_m numeric,
  p_orientation public.parking_orientation,
  p_legal_status public.legal_status,
  p_safety_status public.safety_status,
  p_approval_ref text,
  p_access_restrictions text,
  p_operating_hours jsonb,
  p_is_published boolean,
  p_is_demo boolean,
  p_car_capacity integer,
  p_two_wheeler_capacity integer,
  p_reason text default 'Authority zone update'
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_actor uuid := auth.uid();
  v_geom geography;
  v_zone public.zones%rowtype;
  v_before jsonb := null;
  v_old_car integer;
  v_old_tw integer;
begin
  if not public.is_authority() then
    raise exception 'FORBIDDEN: Authority role required' using errcode = '42501';
  end if;

  -- Enforce legal/safety guard before publishing
  if p_is_published and (p_legal_status <> 'approved' or p_safety_status not in ('safe', 'caution')) then
    raise exception 'INVALID_PUBLISH_STATE: Only approved safe/caution zones may be published to citizens' using errcode = '22023';
  end if;

  v_geom := ST_SetSRID(ST_GeomFromGeoJSON(p_geojson::text), 4326)::geography;
  if not ST_IsValid(v_geom::geometry) then
    raise exception 'INVALID_GEOMETRY: Zone geometry is invalid' using errcode = '22023';
  end if;

  if p_zone_id is null then
    insert into public.zones (
      code, name, area, address_hint, geometry_type, geom, segment_buffer_m,
      orientation, legal_status, safety_status, approval_ref, access_restrictions,
      operating_hours, is_published, is_demo, revision, created_by, updated_by
    ) values (
      upper(trim(p_code)), trim(p_name), trim(p_area), coalesce(p_address_hint, ''),
      p_geometry_type, v_geom, coalesce(p_segment_buffer_m, 4.0),
      p_orientation, p_legal_status, p_safety_status, nullif(trim(coalesce(p_approval_ref, '')), ''),
      coalesce(p_access_restrictions, ''), coalesce(p_operating_hours, '{"timezone":"Asia/Kolkata","always_open":true}'::jsonb),
      coalesce(p_is_published, false), coalesce(p_is_demo, false), 1, v_actor, v_actor
    )
    returning * into v_zone;
  else
    select * into v_zone from public.zones where id = p_zone_id for update;
    if not found then
      raise exception 'ZONE_NOT_FOUND: Zone does not exist' using errcode = '22023';
    end if;

    if p_expected_revision is not null and v_zone.revision <> p_expected_revision then
      raise exception 'REVISION_CONFLICT: Zone was modified by another operator (expected %, current %)', p_expected_revision, v_zone.revision using errcode = '40001';
    end if;

    v_before := jsonb_build_object(
      'name', v_zone.name, 'legal_status', v_zone.legal_status,
      'safety_status', v_zone.safety_status, 'is_published', v_zone.is_published,
      'revision', v_zone.revision
    );

    select capacity into v_old_car from public.zone_class_capacities where zone_id = p_zone_id and vehicle_type = 'car';
    select capacity into v_old_tw from public.zone_class_capacities where zone_id = p_zone_id and vehicle_type = 'two_wheeler';

    update public.zones
    set
      code = upper(trim(p_code)),
      name = trim(p_name),
      area = trim(p_area),
      address_hint = coalesce(p_address_hint, ''),
      geometry_type = p_geometry_type,
      geom = v_geom,
      segment_buffer_m = coalesce(p_segment_buffer_m, 4.0),
      orientation = p_orientation,
      legal_status = p_legal_status,
      safety_status = p_safety_status,
      approval_ref = nullif(trim(coalesce(p_approval_ref, '')), ''),
      access_restrictions = coalesce(p_access_restrictions, ''),
      operating_hours = coalesce(p_operating_hours, '{"timezone":"Asia/Kolkata","always_open":true}'::jsonb),
      is_published = coalesce(p_is_published, false),
      is_demo = coalesce(p_is_demo, false),
      revision = v_zone.revision + 1,
      updated_by = v_actor,
      updated_at = now()
    where id = p_zone_id
    returning * into v_zone;
  end if;

  -- Upsert vehicle class capacities
  insert into public.zone_class_capacities (zone_id, vehicle_type, capacity, is_validated, updated_at)
  values
    (v_zone.id, 'car', greatest(0, coalesce(p_car_capacity, 0)), true, now()),
    (v_zone.id, 'two_wheeler', greatest(0, coalesce(p_two_wheeler_capacity, 0)), true, now())
  on conflict (zone_id, vehicle_type) do update
  set capacity = excluded.capacity, is_validated = true, updated_at = now();

  -- Capacity change invalidates incompatible baseline (SRS/design §9)
  if v_old_car is not null and v_old_car <> greatest(0, coalesce(p_car_capacity, 0)) then
    update public.snapshots
    set is_invalidated = true
    where zone_id = v_zone.id and vehicle_type = 'car' and count > greatest(0, coalesce(p_car_capacity, 0));
  end if;
  if v_old_tw is not null and v_old_tw <> greatest(0, coalesce(p_two_wheeler_capacity, 0)) then
    update public.snapshots
    set is_invalidated = true
    where zone_id = v_zone.id and vehicle_type = 'two_wheeler' and count > greatest(0, coalesce(p_two_wheeler_capacity, 0));
  end if;

  perform public.recompute_zone_state(v_zone.id, 'car');
  perform public.recompute_zone_state(v_zone.id, 'two_wheeler');

  insert into public.zone_revisions (zone_id, revision, actor_id, reason, snapshot)
  values (
    v_zone.id, v_zone.revision, v_actor, coalesce(nullif(trim(p_reason), ''), 'Zone saved'),
    jsonb_build_object(
      'code', v_zone.code, 'name', v_zone.name, 'area', v_zone.area,
      'legal_status', v_zone.legal_status, 'safety_status', v_zone.safety_status,
      'is_published', v_zone.is_published, 'is_closed', v_zone.is_closed,
      'car_capacity', p_car_capacity, 'two_wheeler_capacity', p_two_wheeler_capacity
    )
  );

  insert into public.audit_log (actor_id, entity, entity_id, action, before_summary, after_summary, reason)
  values (
    v_actor, 'zones', v_zone.id::text,
    case when p_zone_id is null then 'create' else 'update' end,
    v_before,
    jsonb_build_object(
      'code', v_zone.code, 'name', v_zone.name, 'legal_status', v_zone.legal_status,
      'safety_status', v_zone.safety_status, 'is_published', v_zone.is_published,
      'revision', v_zone.revision
    ),
    coalesce(nullif(trim(p_reason), ''), 'Zone saved')
  );

  return jsonb_build_object('id', v_zone.id, 'code', v_zone.code, 'revision', v_zone.revision);
end;
$$;

revoke all on function public.upsert_zone(uuid, integer, text, text, text, text, public.zone_geometry_type, jsonb, numeric, public.parking_orientation, public.legal_status, public.safety_status, text, text, jsonb, boolean, boolean, integer, integer, text) from public;
grant execute on function public.upsert_zone(uuid, integer, text, text, text, text, public.zone_geometry_type, jsonb, numeric, public.parking_orientation, public.legal_status, public.safety_status, text, text, jsonb, boolean, boolean, integer, integer, text) to authenticated;

-- ── Authority: list_all_zones_authority ────────────────────────────────────────

create or replace function public.list_all_zones_authority()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  if not public.is_authority() then
    raise exception 'FORBIDDEN: Authority role required' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'id', z.id,
        'code', z.code,
        'name', z.name,
        'area', z.area,
        'addressHint', z.address_hint,
        'geometryType', z.geometry_type,
        'geojson', ST_AsGeoJSON(z.geom::geometry)::jsonb,
        'centroidLat', ST_Y(ST_Centroid(z.geom::geometry)),
        'centroidLng', ST_X(ST_Centroid(z.geom::geometry)),
        'segmentBufferM', z.segment_buffer_m,
        'orientation', z.orientation,
        'legalStatus', z.legal_status,
        'safetyStatus', z.safety_status,
        'approvalRef', z.approval_ref,
        'accessRestrictions', z.access_restrictions,
        'operatingHours', z.operating_hours,
        'isPublished', z.is_published,
        'isClosed', public.is_zone_currently_closed(z.id, now()),
        'isDemo', z.is_demo,
        'revision', z.revision,
        'updatedAt', z.updated_at,
        'carCapacity', coalesce((select capacity from public.zone_class_capacities where zone_id = z.id and vehicle_type = 'car'), 0),
        'twoWheelerCapacity', coalesce((select capacity from public.zone_class_capacities where zone_id = z.id and vehicle_type = 'two_wheeler'), 0),
        'states', coalesce((
          select jsonb_agg(jsonb_build_object(
            'vehicleType', zs.vehicle_type,
            'authorizedCapacity', zs.authorized_capacity,
            'estimatedCount', zs.estimated_count,
            'rawCount', zs.raw_count,
            'baselineCount', zs.baseline_count,
            'baselineObservedAt', zs.baseline_observed_at,
            'freshness', public.freshness_from_age(zs.baseline_observed_at, now()),
            'confidenceLabel', zs.confidence_label,
            'conflictFlag', zs.conflict_flag,
            'conflictReason', zs.conflict_reason,
            'arrivalsAfterBaseline', zs.arrivals_after_baseline,
            'departuresAfterBaseline', zs.departures_after_baseline,
            'version', zs.version
          ))
          from public.zone_state zs where zs.zone_id = z.id
        ), '[]'::jsonb)
      )
      order by z.area, z.name
    )
    from public.zones z
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.list_all_zones_authority() from public;
grant execute on function public.list_all_zones_authority() to authenticated;

-- ── Authority: close / reopen zone ─────────────────────────────────────────────

create or replace function public.set_zone_closure(
  p_zone_id uuid,
  p_is_closed boolean,
  p_reason text,
  p_effective_to timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_zone public.zones%rowtype;
begin
  if not public.is_authority() then
    raise exception 'FORBIDDEN: Authority role required' using errcode = '42501';
  end if;

  select * into v_zone from public.zones where id = p_zone_id for update;
  if not found then
    raise exception 'ZONE_NOT_FOUND: Zone does not exist' using errcode = '22023';
  end if;

  if p_is_closed then
    insert into public.zone_closures (zone_id, effective_from, effective_to, reason, is_active, created_by)
    values (p_zone_id, now(), p_effective_to, trim(p_reason), true, v_actor);

    update public.zones set is_closed = true, revision = revision + 1, updated_by = v_actor, updated_at = now()
    where id = p_zone_id returning * into v_zone;

    -- Publish closure notice automatically
    insert into public.notices (zone_id, area, notice_type, title, body, effective_from, effective_to, is_demo, created_by)
    values (
      p_zone_id, v_zone.area, 'closure',
      'Zone temporarily closed: ' || v_zone.name,
      trim(p_reason),
      now(), p_effective_to, v_zone.is_demo, v_actor
    );
  else
    update public.zone_closures
    set is_active = false, lifted_by = v_actor, lifted_at = now()
    where zone_id = p_zone_id and is_active = true;

    update public.zones set is_closed = false, revision = revision + 1, updated_by = v_actor, updated_at = now()
    where id = p_zone_id returning * into v_zone;
  end if;

  insert into public.audit_log (actor_id, entity, entity_id, action, before_summary, after_summary, reason)
  values (
    v_actor, 'zones', p_zone_id::text,
    case when p_is_closed then 'close' else 'reopen' end,
    jsonb_build_object('is_closed', not p_is_closed),
    jsonb_build_object('is_closed', p_is_closed, 'revision', v_zone.revision),
    trim(p_reason)
  );

  return jsonb_build_object('id', p_zone_id, 'isClosed', p_is_closed, 'revision', v_zone.revision);
end;
$$;

revoke all on function public.set_zone_closure(uuid, boolean, text, timestamptz) from public;
grant execute on function public.set_zone_closure(uuid, boolean, text, timestamptz) to authenticated;

-- ── Authority: generate / revoke / list QR tokens ──────────────────────────────

create or replace function public.generate_qr_token(p_zone_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_actor uuid := auth.uid();
  v_zone public.zones%rowtype;
  v_raw_token text;
  v_hash text;
  v_version integer;
  v_token_id uuid;
begin
  if not public.is_authority() then
    raise exception 'FORBIDDEN: Authority role required' using errcode = '42501';
  end if;

  select * into v_zone from public.zones where id = p_zone_id;
  if not found then
    raise exception 'ZONE_NOT_FOUND: Zone not found' using errcode = '22023';
  end if;

  -- Generate opaque random 16-char token prefixed with PKL- (not a URL!)
  v_raw_token := 'PKL-' || upper(encode(gen_random_bytes(8), 'hex'));
  v_hash := public.hash_qr_token(v_raw_token);

  select coalesce(max(version), 0) + 1 into v_version from public.qr_tokens where zone_id = p_zone_id;

  insert into public.qr_tokens (zone_id, token_hash, token_hint, version, is_demo, created_by)
  values (p_zone_id, v_hash, right(v_raw_token, 4), v_version, v_zone.is_demo, v_actor)
  returning id into v_token_id;

  insert into public.audit_log (actor_id, entity, entity_id, action, after_summary, reason)
  values (
    v_actor, 'qr_tokens', v_token_id::text, 'generate',
    jsonb_build_object('zone_id', p_zone_id, 'zone_code', v_zone.code, 'version', v_version, 'hint', right(v_raw_token, 4)),
    'Generated new QR identity token'
  );

  -- Returned ONCE to operator for printing; DB stores only SHA-256 hash
  return jsonb_build_object(
    'id', v_token_id,
    'zoneId', p_zone_id,
    'zoneCode', v_zone.code,
    'zoneName', v_zone.name,
    'token', v_raw_token,
    'version', v_version,
    'hint', right(v_raw_token, 4)
  );
end;
$$;

create or replace function public.revoke_qr_token(p_token_id uuid, p_reason text default 'Revoked by authority')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_tok public.qr_tokens%rowtype;
begin
  if not public.is_authority() then
    raise exception 'FORBIDDEN: Authority role required' using errcode = '42501';
  end if;

  update public.qr_tokens
  set revoked_at = now(), revoked_by = v_actor
  where id = p_token_id and revoked_at is null
  returning * into v_tok;

  if not found then
    raise exception 'TOKEN_NOT_FOUND: Active token not found' using errcode = '22023';
  end if;

  insert into public.audit_log (actor_id, entity, entity_id, action, after_summary, reason)
  values (v_actor, 'qr_tokens', p_token_id::text, 'revoke', jsonb_build_object('zone_id', v_tok.zone_id, 'hint', v_tok.token_hint), p_reason);

  return jsonb_build_object('id', v_tok.id, 'revokedAt', v_tok.revoked_at);
end;
$$;

create or replace function public.list_zone_qr_tokens(p_zone_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_authority() then
    raise exception 'FORBIDDEN: Authority role required' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', id,
      'zoneId', zone_id,
      'hint', token_hint,
      'version', version,
      'isDemo', is_demo,
      'createdAt', created_at,
      'revokedAt', revoked_at
    ) order by version desc)
    from public.qr_tokens
    where zone_id = p_zone_id
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.generate_qr_token(uuid) from public;
revoke all on function public.revoke_qr_token(uuid, text) from public;
revoke all on function public.list_zone_qr_tokens(uuid) from public;
grant execute on function public.generate_qr_token(uuid) to authenticated;
grant execute on function public.revoke_qr_token(uuid, text) to authenticated;
grant execute on function public.list_zone_qr_tokens(uuid) to authenticated;

-- ── Authority: record_snapshot (whole-zone baseline or correction) ─────────────

create or replace function public.record_snapshot(
  p_event_id uuid,
  p_zone_id uuid,
  p_vehicle_type public.vehicle_type,
  p_count integer,
  p_coverage public.snapshot_coverage,
  p_observed_at timestamptz,
  p_reason text default 'Verified whole-zone observation',
  p_is_correction boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_cap integer;
  v_obs_id uuid;
  v_snap_id uuid;
  v_state public.zone_state%rowtype;
  v_is_demo boolean;
begin
  if not public.is_authority() then
    raise exception 'FORBIDDEN: Authority role required' using errcode = '42501';
  end if;

  if p_observed_at > now() + interval '60 seconds' then
    raise exception 'INVALID_TIMESTAMP: Snapshot observed time cannot be in the future' using errcode = '22023';
  end if;

  select zcc.capacity, z.is_demo
    into v_cap, v_is_demo
  from public.zones z
  left join public.zone_class_capacities zcc
    on zcc.zone_id = z.id and zcc.vehicle_type = p_vehicle_type
  where z.id = p_zone_id;

  if v_cap is null then
    raise exception 'VEHICLE_CLASS_NOT_CONFIGURED: Configure capacity for this vehicle class first' using errcode = '22023';
  end if;

  if p_count < 0 or p_count > v_cap then
    raise exception 'INVALID_COUNT: Count (%) must be between 0 and authorized capacity (%)', p_count, v_cap using errcode = '22023';
  end if;

  if p_is_correction and char_length(trim(coalesce(p_reason, ''))) < 5 then
    raise exception 'REASON_REQUIRED: Corrections require an explanation of at least 5 characters' using errcode = '22023';
  end if;

  -- Idempotency on observation event_id
  if exists (select 1 from public.observations where event_id = p_event_id) then
    select * into v_state from public.zone_state where zone_id = p_zone_id and vehicle_type = p_vehicle_type;
    return jsonb_build_object('status', 'duplicate', 'zoneStateVersion', coalesce(v_state.version, 1));
  end if;

  insert into public.observations (
    event_id, actor_id, zone_id, vehicle_type, source, type, channel,
    observed_at, evidence_summary, quality_score, status, note
  ) values (
    p_event_id, v_actor, p_zone_id, p_vehicle_type,
    case when p_is_correction then 'authority_correction' else 'authority_snapshot' end,
    case when p_is_correction then 'correction' else 'snapshot' end,
    'authority_portal',
    p_observed_at,
    jsonb_build_object('coverage', p_coverage, 'count', p_count, 'capacity', v_cap),
    case when p_coverage = 'full_zone' then 'high' else 'low' end,
    'accepted',
    trim(p_reason)
  )
  returning id into v_obs_id;

  insert into public.snapshots (
    zone_id, vehicle_type, count, coverage, observed_at, reviewer_id,
    source_observation_id, reason, is_demo
  ) values (
    p_zone_id, p_vehicle_type, p_count, p_coverage, p_observed_at, v_actor,
    v_obs_id, trim(p_reason), coalesce(v_is_demo, false)
  )
  returning id into v_snap_id;

  -- Note: recompute picks latest FULL_ZONE snapshot by observed_at, so partial or older snapshots never overwrite a newer baseline
  v_state := public.recompute_zone_state(p_zone_id, p_vehicle_type);

  insert into public.audit_log (actor_id, entity, entity_id, action, after_summary, reason)
  values (
    v_actor, 'snapshots', v_snap_id::text,
    case when p_is_correction then 'correction' else 'snapshot' end,
    jsonb_build_object(
      'zone_id', p_zone_id, 'vehicle_type', p_vehicle_type,
      'count', p_count, 'coverage', p_coverage,
      'observed_at', p_observed_at,
      'resulting_estimate', v_state.estimated_count
    ),
    trim(p_reason)
  );

  return jsonb_build_object(
    'status', 'accepted',
    'snapshotId', v_snap_id,
    'zoneStateVersion', v_state.version,
    'estimatedCount', v_state.estimated_count,
    'baselineObservedAt', v_state.baseline_observed_at,
    'conflictFlag', v_state.conflict_flag
  );
end;
$$;

revoke all on function public.record_snapshot(uuid, uuid, public.vehicle_type, integer, public.snapshot_coverage, timestamptz, text, boolean) from public;
grant execute on function public.record_snapshot(uuid, uuid, public.vehicle_type, integer, public.snapshot_coverage, timestamptz, text, boolean) to authenticated;

-- ── Authority: publish_notice ──────────────────────────────────────────────────

create or replace function public.publish_notice(
  p_zone_id uuid,
  p_area text,
  p_notice_type public.notice_type,
  p_title text,
  p_body text,
  p_effective_from timestamptz default now(),
  p_effective_to timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_notice public.notices%rowtype;
begin
  if not public.is_authority() then
    raise exception 'FORBIDDEN: Authority role required' using errcode = '42501';
  end if;

  insert into public.notices (zone_id, area, notice_type, title, body, effective_from, effective_to, created_by)
  values (p_zone_id, nullif(trim(coalesce(p_area, '')), ''), p_notice_type, trim(p_title), trim(p_body), p_effective_from, p_effective_to, v_actor)
  returning * into v_notice;

  insert into public.audit_log (actor_id, entity, entity_id, action, after_summary, reason)
  values (v_actor, 'notices', v_notice.id::text, 'publish', jsonb_build_object('title', v_notice.title, 'type', v_notice.notice_type), 'Notice published');

  return jsonb_build_object('id', v_notice.id);
end;
$$;

revoke all on function public.publish_notice(uuid, text, public.notice_type, text, text, timestamptz, timestamptz) from public;
grant execute on function public.publish_notice(uuid, text, public.notice_type, text, text, timestamptz, timestamptz) to authenticated;

-- ── Authority: get_authority_analytics (real DB-derived aggregates) ────────────

create or replace function public.get_authority_analytics(
  p_area text default null,
  p_vehicle_type public.vehicle_type default null,
  p_from timestamptz default (now() - interval '7 days'),
  p_to timestamptz default now()
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_zones_by_status jsonb;
  v_freshness jsonb;
  v_sessions jsonb;
  v_occupancy jsonb;
  v_events jsonb;
  v_search_to_park jsonb;
  v_conflicts integer;
begin
  if not public.is_authority() then
    raise exception 'FORBIDDEN: Authority role required' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'total', count(*),
    'approved', count(*) filter (where legal_status = 'approved'),
    'candidate', count(*) filter (where legal_status = 'candidate'),
    'prohibited', count(*) filter (where legal_status = 'prohibited'),
    'unverified', count(*) filter (where legal_status = 'unverified'),
    'closed', count(*) filter (where public.is_zone_currently_closed(id, now())),
    'demo', count(*) filter (where is_demo = true)
  ) into v_zones_by_status
  from public.zones
  where (p_area is null or area = p_area);

  with state_rows as (
    select
      zs.*,
      public.freshness_from_age(zs.baseline_observed_at, now()) as freshness
    from public.zone_state zs
    join public.zones z on z.id = zs.zone_id
    where (p_area is null or z.area = p_area)
      and (p_vehicle_type is null or zs.vehicle_type = p_vehicle_type)
      and z.legal_status = 'approved'
  )
  select
    jsonb_build_object(
      'fresh', count(*) filter (where freshness = 'fresh'),
      'estimated', count(*) filter (where freshness = 'estimated'),
      'stale', count(*) filter (where freshness = 'stale'),
      'unknown', count(*) filter (where freshness = 'unknown'),
      'denominator', count(*)
    ),
    jsonb_build_object(
      'knownZoneClasses', count(*) filter (where estimated_count is not null and not conflict_flag and freshness <> 'stale'),
      'excludedUnknownOrStale', count(*) filter (where estimated_count is null or conflict_flag or freshness = 'stale'),
      'estimatedOccupiedSum', coalesce(sum(estimated_count) filter (where estimated_count is not null and not conflict_flag and freshness <> 'stale'), 0),
      'authorizedCapacitySum', coalesce(sum(authorized_capacity) filter (where estimated_count is not null and not conflict_flag and freshness <> 'stale'), 0)
    ),
    count(*) filter (where conflict_flag = true)::integer
  into v_freshness, v_occupancy, v_conflicts
  from state_rows;

  select jsonb_build_object(
    'active', count(*) filter (where ps.status = 'active'),
    'closed', count(*) filter (where ps.status = 'closed' and ps.started_at between p_from and p_to),
    'totalInWindow', count(*) filter (where ps.started_at between p_from and p_to)
  ) into v_sessions
  from public.parking_sessions ps
  join public.zones z on z.id = ps.zone_id
  where (p_area is null or z.area = p_area)
    and (p_vehicle_type is null or ps.vehicle_type = p_vehicle_type);

  select jsonb_build_object(
    'arrivals', count(*) filter (where o.type = 'arrival'),
    'departures', count(*) filter (where o.type = 'departure'),
    'snapshots', count(*) filter (where o.type = 'snapshot'),
    'corrections', count(*) filter (where o.type = 'correction'),
    'lateReconciled', count(*) filter (where o.status = 'late_reconciled')
  ) into v_events
  from public.observations o
  join public.zones z on z.id = o.zone_id
  where o.observed_at between p_from and p_to
    and (p_area is null or z.area = p_area)
    and (p_vehicle_type is null or o.vehicle_type = p_vehicle_type);

  select jsonb_build_object(
    'sampleCount', count(*),
    'avgSeconds', round(avg(ss.duration_seconds))::integer,
    'medianSeconds', round(percentile_cont(0.5) within group (order by ss.duration_seconds))::integer
  ) into v_search_to_park
  from public.search_sessions ss
  where ss.duration_seconds is not null
    and ss.started_at between p_from and p_to
    and (p_area is null or ss.area = p_area)
    and (p_vehicle_type is null or ss.vehicle_type = p_vehicle_type);

  return jsonb_build_object(
    'windowFrom', p_from,
    'windowTo', p_to,
    'area', p_area,
    'vehicleType', p_vehicle_type,
    'zones', v_zones_by_status,
    'freshness', v_freshness,
    'occupancy', v_occupancy,
    'conflicts', v_conflicts,
    'sessions', v_sessions,
    'events', v_events,
    'searchToPark', v_search_to_park
  );
end;
$$;

revoke all on function public.get_authority_analytics(text, public.vehicle_type, timestamptz, timestamptz) from public;
grant execute on function public.get_authority_analytics(text, public.vehicle_type, timestamptz, timestamptz) to authenticated;

-- ── Admin: set_user_role (audited, admin-only) ─────────────────────────────────

create or replace function public.set_user_role(
  p_user_id uuid,
  p_role public.app_role,
  p_reason text default 'Role updated by administrator'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_old_role public.app_role;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN: Admin role required' using errcode = '42501';
  end if;

  select role into v_old_role from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'USER_NOT_FOUND: Profile does not exist' using errcode = '22023';
  end if;

  update public.profiles set role = p_role, updated_at = now() where id = p_user_id;

  insert into public.audit_log (actor_id, entity, entity_id, action, before_summary, after_summary, reason)
  values (v_actor, 'profiles', p_user_id::text, 'role_change', jsonb_build_object('role', v_old_role), jsonb_build_object('role', p_role), p_reason);

  return jsonb_build_object('userId', p_user_id, 'role', p_role);
end;
$$;

revoke all on function public.set_user_role(uuid, public.app_role, text) from public;
grant execute on function public.set_user_role(uuid, public.app_role, text) to authenticated;

-- ── Realtime publication (sanitized public tables only!) ───────────────────────

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.zone_state;
    alter publication supabase_realtime add table public.notices;
  end if;
exception when duplicate_object then
  null;
end $$;
