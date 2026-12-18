import type {
  ConfidenceLabel,
  EligibleZone,
  FreshnessStatus,
  LegalStatus,
  OperatingHours,
  SafetyStatus,
} from './types';

export const FRESH_THRESHOLD_MS = 5 * 60 * 1000; // <= 5 min
export const ESTIMATED_THRESHOLD_MS = 15 * 60 * 1000; // > 5 to <= 15 min

/** Compute freshness strictly from baseline.observed_at (app events NEVER reset baseline age). */
export function computeFreshness(
  baselineObservedAt: string | null | undefined,
  nowMs = Date.now()
): FreshnessStatus {
  if (!baselineObservedAt) return 'unknown';
  const ts = Date.parse(baselineObservedAt);
  if (Number.isNaN(ts)) return 'unknown';
  const ageMs = nowMs - ts;
  if (ageMs <= FRESH_THRESHOLD_MS) return 'fresh';
  if (ageMs <= ESTIMATED_THRESHOLD_MS) return 'estimated';
  return 'stale';
}

export interface FusionEvent {
  type: 'arrival' | 'departure';
  observedAtMs: number;
  status: 'accepted' | 'duplicate' | 'late_reconciled' | 'rejected';
  logicalKey?: string; // e.g. `${sessionId}:${type}` for deduplication verification
}

export interface FusionInput {
  capacity: number | null;
  capacityValidated: boolean;
  baseline: {
    count: number;
    observedAtMs: number;
    coverage: 'full_zone' | 'partial';
    invalidated?: boolean;
  } | null;
  events: FusionEvent[];
  nowMs: number;
}

export interface FusionOutput {
  estimatedOccupied: number | null;
  rawCount: number | null;
  publicAvailable: number | null;
  arrivalsAfterBaseline: number;
  departuresAfterBaseline: number;
  freshness: FreshnessStatus;
  confidenceLabel: ConfidenceLabel;
  conflictFlag: boolean;
  conflictReason: string | null;
}

/**
 * Pure reference implementation of the ParkLink Parking Data Fusion Engine (SRS FR-22–27).
 * Mirrors SQL `public.recompute_zone_state` exactly for deterministic unit verification.
 */
export function computeFusionState(input: FusionInput): FusionOutput {
  const { capacity, capacityValidated, baseline, events, nowMs } = input;

  if (
    !baseline ||
    baseline.coverage !== 'full_zone' ||
    baseline.invalidated ||
    capacity === null ||
    !capacityValidated ||
    capacity < 0
  ) {
    return {
      estimatedOccupied: null,
      rawCount: null,
      publicAvailable: null,
      arrivalsAfterBaseline: 0,
      departuresAfterBaseline: 0,
      freshness: 'unknown',
      confidenceLabel: 'unknown',
      conflictFlag: false,
      conflictReason: !capacityValidated
        ? 'No validated class capacity'
        : 'No verified whole-zone baseline',
    };
  }

  const seenKeys = new Set<string>();
  let arrivals = 0;
  let departures = 0;

  for (const ev of events) {
    if (ev.status !== 'accepted') continue;
    // Equal-time boundary explicitly treated as covered by snapshot
    if (ev.observedAtMs <= baseline.observedAtMs) continue;
    if (ev.logicalKey) {
      if (seenKeys.has(ev.logicalKey)) continue;
      seenKeys.add(ev.logicalKey);
    }
    if (ev.type === 'arrival') arrivals += 1;
    else departures += 1;
  }

  const rawCount = baseline.count + arrivals - departures;
  const estimatedOccupied = Math.min(Math.max(rawCount, 0), capacity);

  let conflictFlag = false;
  let conflictReason: string | null = null;
  if (rawCount < 0) {
    conflictFlag = true;
    conflictReason = `Computed raw count ${rawCount} below 0`;
  } else if (rawCount > capacity) {
    conflictFlag = true;
    conflictReason = `Computed raw count ${rawCount} exceeds capacity ${capacity}`;
  } else if (baseline.count > capacity) {
    conflictFlag = true;
    conflictReason = `Baseline count ${baseline.count} exceeds capacity ${capacity}`;
  }

  const freshness = computeFreshness(new Date(baseline.observedAtMs).toISOString(), nowMs);
  let confidenceLabel: ConfidenceLabel;
  if (conflictFlag) confidenceLabel = 'conflict';
  else if (freshness === 'fresh' && arrivals + departures <= 3) confidenceLabel = 'high';
  else if (freshness === 'fresh' || freshness === 'estimated') confidenceLabel = 'medium';
  else confidenceLabel = 'low';

  // Public vacancy MUST be Unknown when stale or conflicted
  const publicAvailable =
    freshness === 'stale' || conflictFlag ? null : Math.max(0, capacity - estimatedOccupied);

  return {
    estimatedOccupied,
    rawCount,
    publicAvailable,
    arrivalsAfterBaseline: arrivals,
    departuresAfterBaseline: departures,
    freshness,
    confidenceLabel,
    conflictFlag,
    conflictReason,
  };
}

/** Operating-hours evaluator matching SQL `public.is_zone_open_at` with overnight support. */
export function isZoneOpenAt(hours: OperatingHours, at: Date): boolean {
  if (hours.always_open) return true;
  const tz = hours.timezone || 'Asia/Kolkata';

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(at);

  const dayStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const hh = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const mm = parts.find((p) => p.type === 'minute')?.value ?? '00';
  const dayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const dow = dayMap[dayStr] ?? 0;
  const current = `${hh === '24' ? '00' : hh}:${mm}`;
  const open = hours.open ?? '00:00';
  const close = hours.close ?? '23:59';
  const days = hours.days ?? [0, 1, 2, 3, 4, 5, 6];

  if (close < open) {
    // Overnight window e.g. 20:00–06:00
    if (current >= open) return days.includes(dow);
    if (current <= close) return days.includes((dow + 6) % 7);
    return false;
  }

  if (!days.includes(dow)) return false;
  return current >= open && current <= close;
}

export function isZoneEligible(params: {
  isPublished: boolean;
  legalStatus: LegalStatus;
  safetyStatus: SafetyStatus;
  isClosed: boolean;
  capacity: number;
  operatingHours: OperatingHours;
  at: Date;
}): boolean {
  return (
    params.isPublished &&
    params.legalStatus === 'approved' &&
    (params.safetyStatus === 'safe' || params.safetyStatus === 'caution') &&
    !params.isClosed &&
    params.capacity > 0 &&
    isZoneOpenAt(params.operatingHours, params.at)
  );
}

/** Rank eligible zones: fresh positive -> estimated positive -> unknown -> full last. */
export function rankEligibleZones(zones: EligibleZone[], nowMs = Date.now()): EligibleZone[] {
  const enriched = zones.map((z) => {
    const freshness = computeFreshness(z.baselineObservedAt, nowMs);
    const unavailablePublic = freshness === 'stale' || z.conflictFlag || z.estimatedAvailable === null;
    return {
      ...z,
      freshness,
      estimatedAvailable: unavailablePublic ? null : z.estimatedAvailable,
      estimatedOccupied: unavailablePublic ? null : z.estimatedOccupied,
    };
  });

  return enriched.sort((a, b) => {
    const bucket = (z: EligibleZone): number => {
      if (z.freshness === 'fresh' && (z.estimatedAvailable ?? 0) > 0) return 1;
      if (z.freshness === 'estimated' && (z.estimatedAvailable ?? 0) > 0) return 2;
      if (z.estimatedAvailable === null) return 3;
      return 4; // known full
    };
    const diff = bucket(a) - bucket(b);
    if (diff !== 0) return diff;
    const distDiff = (a.distanceM ?? 999_999) - (b.distanceM ?? 999_999);
    if (distDiff !== 0) return distDiff;
    return (b.estimatedAvailable ?? 0) - (a.estimatedAvailable ?? 0);
  });
}

export function getRecommendationReason(zone: EligibleZone): string {
  if (zone.conflictFlag) return 'Eligible zone — occupancy under verification';
  if (zone.freshness === 'fresh' && (zone.estimatedAvailable ?? 0) > 0) {
    return 'Approved zone with fresh estimated space';
  }
  if (zone.freshness === 'fresh' && zone.estimatedAvailable === 0) {
    return 'Likely full based on latest estimate';
  }
  if (zone.freshness === 'estimated' && (zone.estimatedAvailable ?? 0) > 0) {
    return 'Approved zone with recent estimate (5–15 min baseline)';
  }
  if (zone.freshness === 'stale') {
    return 'Authorized alternative — baseline is stale';
  }
  return 'Authorized discovery alternative — occupancy unknown';
}
