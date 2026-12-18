import {
  LeaveCommandSchema,
  ParkCommandSchema,
  SnapshotFormSchema,
} from '@/domain/schemas';
import type {
  AuditLogRow,
  AuthorityAnalytics,
  AuthorityZone,
  CommandResult,
  EligibleZone,
  LeaveCommand,
  Notice,
  ObservationRow,
  ParkCommand,
  ParkingSession,
  Profile,
  QrResolutionResult,
  Vehicle,
  VehicleType,
  ZoneGeoJson,
} from '@/domain/types';
import {
  enqueueCommand,
  isTransientError,
  listQueuedCommands,
  removeQueuedCommand,
  updateQueuedCommand,
} from './offlineQueue';
import { requireSupabase } from './supabase';

// ── Profile & Vehicles ─────────────────────────────────────────────────────────

export async function fetchMyProfile(): Promise<Profile | null> {
  const sb = requireSupabase();
  const { data: userData } = await sb.auth.getUser();
  if (!userData.user) return null;

  const { data, error } = await sb
    .from('profiles')
    .select('id, display_name, role, locale, created_at')
    .eq('id', userData.user.id)
    .maybeSingle();

  if (error) throw error;
  return data as Profile | null;
}

export async function updateMyDisplayName(displayName: string): Promise<void> {
  const sb = requireSupabase();
  const { data: userData } = await sb.auth.getUser();
  if (!userData.user) throw new Error('UNAUTHENTICATED');

  const { error } = await sb
    .from('profiles')
    .update({ display_name: displayName.trim().slice(0, 60) })
    .eq('id', userData.user.id);
  if (error) throw error;
}

export async function fetchMyVehicles(): Promise<Vehicle[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('vehicles')
    .select('id, owner_id, label, vehicle_type, is_default, created_at')
    .order('is_default', { ascending: false })
    .order('created_at', { ascending: true });

  if (error) throw error;
  return (data ?? []) as Vehicle[];
}

export async function ensureDefaultVehicle(
  userId: string,
  vehicleType: VehicleType
): Promise<Vehicle> {
  const sb = requireSupabase();
  const existing = await fetchMyVehicles();
  const match = existing.find((v) => v.vehicle_type === vehicleType);
  if (match) return match;

  const label = vehicleType === 'car' ? 'My Car' : 'My Two-Wheeler';
  const { data, error } = await sb
    .from('vehicles')
    .insert({
      owner_id: userId,
      label,
      vehicle_type: vehicleType,
      is_default: existing.length === 0,
    })
    .select('id, owner_id, label, vehicle_type, is_default, created_at')
    .single();
  if (error) throw error;
  return data as Vehicle;
}

// ── Discovery & Notices ────────────────────────────────────────────────────────

export async function fetchEligibleZones(params: {
  vehicleType: VehicleType;
  lat?: number | null;
  lng?: number | null;
  query?: string;
}): Promise<EligibleZone[]> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('list_eligible_zones', {
    p_vehicle_type: params.vehicleType,
    p_lat: params.lat ?? null,
    p_lng: params.lng ?? null,
    p_query: params.query?.trim() || null,
  });
  if (error) throw error;
  return ((data ?? []) as EligibleZone[]) ?? [];
}

export interface PublicZoneStateRow {
  zone_id: string;
  vehicle_type: VehicleType;
  authorized_capacity: number | null;
  estimated_count: number | null;
  baseline_count: number | null;
  baseline_observed_at: string | null;
  arrivals_after_baseline: number;
  departures_after_baseline: number;
  confidence_label: string;
  conflict_flag: boolean;
  conflict_reason: string | null;
  version: number;
  updated_at: string;
}

/** Public aggregate zone_state read (allowed by RLS for published approved zones; zero PII). */
export async function fetchPublicZoneStates(
  vehicleType: VehicleType
): Promise<PublicZoneStateRow[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('zone_state')
    .select(
      'zone_id, vehicle_type, authorized_capacity, estimated_count, baseline_count, baseline_observed_at, arrivals_after_baseline, departures_after_baseline, confidence_label, conflict_flag, conflict_reason, version, updated_at'
    )
    .eq('vehicle_type', vehicleType);
  if (error) throw error;
  return (data ?? []) as PublicZoneStateRow[];
}

export interface ZoneActiveCountRow {
  zoneId: string;
  activeCount: number;
}

/**
 * Privacy-safe aggregate count of active confirmed app sessions per eligible zone.
 * Returns zero PII (no user/session/vehicle IDs or positions).
 * Returns [] gracefully if migration 0007 has not been applied yet.
 */
export async function fetchPublicActiveSessionCounts(
  vehicleType: VehicleType
): Promise<ZoneActiveCountRow[]> {
  try {
    const sb = requireSupabase();
    const { data, error } = await sb.rpc('get_zone_active_session_counts', {
      p_vehicle_type: vehicleType,
    });
    if (error) return [];
    return (data ?? []) as ZoneActiveCountRow[];
  } catch {
    return [];
  }
}

export async function fetchActiveNotices(): Promise<Notice[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('notices')
    .select('id, zone_id, area, notice_type, title, body, effective_from, effective_to, is_demo, created_at')
    .order('effective_from', { ascending: false })
    .limit(20);
  if (error) throw error;
  return (data ?? []) as Notice[];
}

export async function startSearchSession(
  userId: string,
  area: string,
  vehicleType: VehicleType
): Promise<string | null> {
  try {
    const sb = requireSupabase();
    const { data, error } = await sb
      .from('search_sessions')
      .insert({ user_id: userId, area, vehicle_type: vehicleType })
      .select('id')
      .single();
    if (error) return null;
    return (data as { id: string }).id;
  } catch {
    return null;
  }
}

// ── Parking Sessions & Offline-Safe Commands ───────────────────────────────────

export async function fetchActiveSession(): Promise<ParkingSession | null> {
  const sb = requireSupabase();
  const { data: userData } = await sb.auth.getUser();
  if (!userData.user) return null;

  const { data, error } = await sb
    .from('parking_sessions')
    .select(
      'id, user_id, vehicle_id, zone_id, vehicle_type, source, channel, status, started_at, ended_at, saved_lat, saved_lng, saved_accuracy_m, search_session_id, version, zones(name, code, area)'
    )
    .eq('user_id', userData.user.id)
    .eq('status', 'active')
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;
  const row = data as Record<string, unknown>;
  const zoneInfo = (row.zones ?? null) as { name?: string; code?: string; area?: string } | null;
  return {
    ...(row as unknown as ParkingSession),
    zone_name: zoneInfo?.name,
    zone_code: zoneInfo?.code,
    zone_area: zoneInfo?.area,
  };
}

export async function fetchSessionHistory(): Promise<ParkingSession[]> {
  const sb = requireSupabase();
  const { data: userData } = await sb.auth.getUser();
  if (!userData.user) return [];

  const { data, error } = await sb
    .from('parking_sessions')
    .select(
      'id, user_id, vehicle_id, zone_id, vehicle_type, source, channel, status, started_at, ended_at, saved_lat, saved_lng, saved_accuracy_m, search_session_id, version, zones(name, code, area)'
    )
    .eq('user_id', userData.user.id)
    .order('started_at', { ascending: false })
    .limit(50);

  if (error) throw error;
  return (data ?? []).map((raw) => {
    const row = raw as Record<string, unknown>;
    const zoneInfo = (row.zones ?? null) as { name?: string; code?: string; area?: string } | null;
    return {
      ...(row as unknown as ParkingSession),
      zone_name: zoneInfo?.name,
      zone_code: zoneInfo?.code,
      zone_area: zoneInfo?.area,
    };
  });
}

async function sendParkRpc(cmd: ParkCommand): Promise<CommandResult> {
  const parsed = ParkCommandSchema.parse(cmd);
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('park_command', {
    p_event_id: parsed.eventId,
    p_zone_id: parsed.zoneId,
    p_vehicle_id: parsed.vehicleId,
    p_vehicle_type: parsed.vehicleType,
    p_source: parsed.source,
    p_observed_at: parsed.observedAt,
    p_channel: parsed.channel ?? 'app',
    p_qr_token: parsed.qrToken ?? null,
    p_evidence: parsed.evidence ?? {},
    p_saved_lat: parsed.savedPosition?.lat ?? null,
    p_saved_lng: parsed.savedPosition?.lng ?? null,
    p_saved_accuracy_m: parsed.savedPosition?.accuracyM ?? null,
    p_search_session_id: parsed.searchSessionId ?? null,
  });
  if (error) throw new Error(error.message);
  return data as CommandResult;
}

async function sendLeaveRpc(cmd: LeaveCommand): Promise<CommandResult> {
  const parsed = LeaveCommandSchema.parse(cmd);
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('leave_command', {
    p_event_id: parsed.eventId,
    p_session_id: parsed.sessionId,
    p_observed_at: parsed.observedAt,
    p_source: parsed.source,
    p_channel: parsed.channel ?? 'app',
  });
  if (error) throw new Error(error.message);
  return data as CommandResult;
}

/** Persist command UUID before transmitting; returns queued flag when transport is offline/transient. */
export async function submitParkCommand(
  userId: string,
  cmd: ParkCommand
): Promise<{ queued: boolean; result?: CommandResult }> {
  await enqueueCommand(userId, { kind: 'park', payload: cmd });
  try {
    const result = await sendParkRpc(cmd);
    await removeQueuedCommand(cmd.eventId);
    return { queued: false, result };
  } catch (err) {
    if (isTransientError(err)) {
      await updateQueuedCommand(cmd.eventId, {
        status: 'pending',
        lastError: 'Offline — queued for sync when reconnected.',
      });
      return { queued: true };
    }
    await removeQueuedCommand(cmd.eventId);
    throw err;
  }
}

export async function submitLeaveCommand(
  userId: string,
  cmd: LeaveCommand
): Promise<{ queued: boolean; result?: CommandResult }> {
  await enqueueCommand(userId, { kind: 'leave', payload: cmd });
  try {
    const result = await sendLeaveRpc(cmd);
    await removeQueuedCommand(cmd.eventId);
    return { queued: false, result };
  } catch (err) {
    if (isTransientError(err)) {
      await updateQueuedCommand(cmd.eventId, {
        status: 'pending',
        lastError: 'Offline — queued for sync when reconnected.',
      });
      return { queued: true };
    }
    await removeQueuedCommand(cmd.eventId);
    throw err;
  }
}

export async function flushOfflineQueue(userId: string): Promise<{
  synced: number;
  conflicts: number;
  remaining: number;
}> {
  const items = await listQueuedCommands(userId);
  let synced = 0;
  let conflicts = 0;

  for (const item of items) {
    if (item.userId !== userId) continue; // Strict account isolation
    if (item.status === 'conflict') {
      conflicts += 1;
      continue;
    }

    try {
      if (item.command.kind === 'park') {
        await sendParkRpc(item.command.payload);
      } else {
        await sendLeaveRpc(item.command.payload);
      }
      await removeQueuedCommand(item.eventId);
      synced += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sync failed';
      if (isTransientError(err)) {
        await updateQueuedCommand(item.eventId, {
          attempts: item.attempts + 1,
          status: 'retrying',
          lastError: message,
        });
        break; // Stop draining on transport failure to preserve order
      } else {
        await updateQueuedCommand(item.eventId, {
          attempts: item.attempts + 1,
          status: 'conflict',
          lastError: message,
        });
        conflicts += 1;
      }
    }
  }

  const remaining = (await listQueuedCommands(userId)).length;
  return { synced, conflicts, remaining };
}

export async function requestSessionCorrection(
  userId: string,
  sessionId: string,
  reason: string
): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.from('correction_requests').insert({
    session_id: sessionId,
    user_id: userId,
    reason: reason.trim(),
  });
  if (error) throw error;
}

// ── QR Resolution ──────────────────────────────────────────────────────────────

export async function resolveQrToken(token: string): Promise<QrResolutionResult> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('resolve_qr_token', {
    p_token: token.trim().toUpperCase(),
  });
  if (error) throw new Error(error.message);
  return data as QrResolutionResult;
}

// ── Authority Operations ───────────────────────────────────────────────────────

export async function fetchAllZonesAuthority(): Promise<AuthorityZone[]> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('list_all_zones_authority');
  if (error) throw new Error(error.message);
  return (data ?? []) as AuthorityZone[];
}

export async function saveAuthorityZone(params: {
  zoneId?: string | null;
  expectedRevision?: number | null;
  code: string;
  name: string;
  area: string;
  addressHint: string;
  geometryType: 'polygon' | 'curb_segment';
  geojson: ZoneGeoJson;
  segmentBufferM: number;
  orientation: 'parallel' | 'perpendicular' | 'angled' | 'lot';
  legalStatus: 'approved' | 'candidate' | 'prohibited' | 'unverified';
  safetyStatus: 'safe' | 'caution' | 'unsafe' | 'unassessed';
  approvalRef?: string;
  accessRestrictions: string;
  operatingHours: Record<string, unknown>;
  isPublished: boolean;
  isDemo: boolean;
  carCapacity: number;
  twoWheelerCapacity: number;
  reason: string;
}): Promise<{ id: string; code: string; revision: number }> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('upsert_zone', {
    p_zone_id: params.zoneId ?? null,
    p_expected_revision: params.expectedRevision ?? null,
    p_code: params.code,
    p_name: params.name,
    p_area: params.area,
    p_address_hint: params.addressHint,
    p_geometry_type: params.geometryType,
    p_geojson: params.geojson,
    p_segment_buffer_m: params.segmentBufferM,
    p_orientation: params.orientation,
    p_legal_status: params.legalStatus,
    p_safety_status: params.safetyStatus,
    p_approval_ref: params.approvalRef ?? null,
    p_access_restrictions: params.accessRestrictions,
    p_operating_hours: params.operatingHours,
    p_is_published: params.isPublished,
    p_is_demo: params.isDemo,
    p_car_capacity: params.carCapacity,
    p_two_wheeler_capacity: params.twoWheelerCapacity,
    p_reason: params.reason,
  });
  if (error) throw new Error(error.message);
  return data as { id: string; code: string; revision: number };
}

export async function toggleZoneClosure(
  zoneId: string,
  isClosed: boolean,
  reason: string
): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.rpc('set_zone_closure', {
    p_zone_id: zoneId,
    p_is_closed: isClosed,
    p_reason: reason,
    p_effective_to: null,
  });
  if (error) throw new Error(error.message);
}

export async function recordAuthoritySnapshot(input: {
  zoneId: string;
  vehicleType: VehicleType;
  count: number;
  coverage: 'full_zone' | 'partial';
  observedAt: string;
  reason: string;
  isCorrection?: boolean;
}): Promise<{
  status: string;
  estimatedCount: number | null;
  zoneStateVersion: number;
  conflictFlag: boolean;
}> {
  const parsed = SnapshotFormSchema.parse(input);
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('record_snapshot', {
    p_event_id: crypto.randomUUID(),
    p_zone_id: parsed.zoneId,
    p_vehicle_type: parsed.vehicleType,
    p_count: parsed.count,
    p_coverage: parsed.coverage,
    p_observed_at: parsed.observedAt,
    p_reason: parsed.reason,
    p_is_correction: parsed.isCorrection,
  });
  if (error) throw new Error(error.message);
  return data as {
    status: string;
    estimatedCount: number | null;
    zoneStateVersion: number;
    conflictFlag: boolean;
  };
}

export async function generateZoneQrToken(zoneId: string): Promise<{
  id: string;
  zoneId: string;
  zoneCode: string;
  zoneName: string;
  token: string;
  version: number;
  hint: string;
}> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('generate_qr_token', { p_zone_id: zoneId });
  if (error) throw new Error(error.message);
  return data as {
    id: string;
    zoneId: string;
    zoneCode: string;
    zoneName: string;
    token: string;
    version: number;
    hint: string;
  };
}

export async function revokeZoneQrToken(tokenId: string, reason: string): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.rpc('revoke_qr_token', {
    p_token_id: tokenId,
    p_reason: reason,
  });
  if (error) throw new Error(error.message);
}

export async function listZoneQrTokens(zoneId: string): Promise<
  Array<{
    id: string;
    zoneId: string;
    hint: string;
    version: number;
    isDemo: boolean;
    createdAt: string;
    revokedAt: string | null;
  }>
> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('list_zone_qr_tokens', { p_zone_id: zoneId });
  if (error) throw new Error(error.message);
  return (data ?? []) as Array<{
    id: string;
    zoneId: string;
    hint: string;
    version: number;
    isDemo: boolean;
    createdAt: string;
    revokedAt: string | null;
  }>;
}

export async function fetchObservationsAuthority(limit = 100): Promise<ObservationRow[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('observations')
    .select(
      'id, event_id, session_id, zone_id, vehicle_type, source, type, channel, observed_at, received_at, evidence_summary, quality_score, status, note'
    )
    .order('observed_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as ObservationRow[];
}

export async function fetchAuditLogAuthority(limit = 100): Promise<AuditLogRow[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('audit_log')
    .select('id, actor_id, entity, entity_id, action, before_summary, after_summary, reason, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as AuditLogRow[];
}

export async function fetchSessionsAuthority(limit = 60): Promise<ParkingSession[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('parking_sessions')
    .select(
      'id, user_id, vehicle_id, zone_id, vehicle_type, source, channel, status, started_at, ended_at, saved_lat, saved_lng, saved_accuracy_m, search_session_id, version, zones(name, code, area)'
    )
    .order('started_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map((raw) => {
    const row = raw as Record<string, unknown>;
    const zoneInfo = (row.zones ?? null) as { name?: string; code?: string; area?: string } | null;
    return {
      ...(row as unknown as ParkingSession),
      zone_name: zoneInfo?.name,
      zone_code: zoneInfo?.code,
      zone_area: zoneInfo?.area,
    };
  });
}

export async function publishAuthorityNotice(input: {
  zoneId?: string | null;
  area?: string | null;
  noticeType: 'closure' | 'restriction' | 'advisory' | 'demo_info';
  title: string;
  body: string;
  effectiveTo?: string | null;
}): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.rpc('publish_notice', {
    p_zone_id: input.zoneId ?? null,
    p_area: input.area ?? null,
    p_notice_type: input.noticeType,
    p_title: input.title,
    p_body: input.body,
    p_effective_from: new Date().toISOString(),
    p_effective_to: input.effectiveTo ?? null,
  });
  if (error) throw new Error(error.message);
}

export async function fetchAuthorityAnalytics(params: {
  area?: string | null;
  vehicleType?: VehicleType | null;
  fromIso?: string;
  toIso?: string;
}): Promise<AuthorityAnalytics> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('get_authority_analytics', {
    p_area: params.area || null,
    p_vehicle_type: params.vehicleType || null,
    p_from: params.fromIso ?? new Date(Date.now() - 7 * 86_400_000).toISOString(),
    p_to: params.toIso ?? new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
  return data as AuthorityAnalytics;
}
