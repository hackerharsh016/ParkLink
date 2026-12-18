import { distanceToZoneMeters, haversineMeters, isValidFix } from '@/domain/geo';
import type { EligibleZone, LocationFix } from '@/domain/types';

// Pure IPEDE Local Inference Engine (SRS FR-14–16, design §6)
// Zero React dependencies — fully testable with fake clocks and synthetic traces.

export type IpedeState =
  | 'IDLE'
  | 'ASSISTING'
  | 'APPROACHING'
  | 'PARK_CANDIDATE'
  | 'PARKED'
  | 'DEPARTURE_CANDIDATE'
  | 'CLOSED';

export interface IpedeConfig {
  targetIntervalMs: number; // default 5000 ms
  requestTimeoutMs: number; // default 8000 ms
  maxAccuracyM: number; // default 15 m
  staleFixMs: number; // default 15000 ms
  gapBreakMs: number; // default 15000 ms
  approachRadiusM: number; // default 120 m
  dwellDurationMs: number; // default 60000 ms (45–90s configurable)
  dwellLowSpeedMps: number; // default 0.83 m/s (~3 km/h)
  dwellMaxDisplacementM: number; // default 12 m
  candidateExpiryMs: number; // default 120000 ms (2 min)
  assistanceTimeoutMs: number; // default 1200000 ms (20 min)
  departureReturnRadiusM: number; // default 20 m
  departureAwayDistanceM: number; // default 40 m
  departureMinMovingFixes: number; // default 3
  maxBufferSize: number; // default 40 fixes
}

export const DEFAULT_IPEDE_CONFIG: IpedeConfig = {
  targetIntervalMs: 5_000,
  requestTimeoutMs: 8_000,
  maxAccuracyM: 15,
  staleFixMs: 15_000,
  gapBreakMs: 15_000,
  approachRadiusM: 120,
  dwellDurationMs: 60_000,
  dwellLowSpeedMps: 3 / 3.6,
  dwellMaxDisplacementM: 12,
  candidateExpiryMs: 2 * 60_000,
  assistanceTimeoutMs: 20 * 60_000,
  departureReturnRadiusM: 20,
  departureAwayDistanceM: 40,
  departureMinMovingFixes: 3,
  maxBufferSize: 40,
};

export interface IpedeCandidate {
  kind: 'arrival' | 'departure';
  zoneId: string;
  zoneName: string;
  zoneCode: string;
  accuracyM: number;
  dwellSeconds: number;
  createdAt: number;
  expiresAt: number;
  evidenceSummary: string;
  isSimulated?: boolean;
}

export interface IpedeMachineState {
  state: IpedeState;
  assistanceId: string | null;
  startedAt: number | null;
  expiresAt: number | null;
  samplingStatus: 'stopped' | 'active' | 'paused' | 'permission_denied' | 'error';
  lastFix: LocationFix | null;
  lastError: string | null;
  buffer: LocationFix[];
  dwellAnchor: { lat: number; lng: number; startedAt: number; zoneId: string } | null;
  approachZoneId: string | null;
  priorMovementObserved: boolean;
  ambiguousZones: string[];
  savedPosition: { lat: number; lng: number } | null;
  activeSessionId: string | null;
  activeZoneId: string | null;
  returnedNearSaved: boolean;
  outwardFixesCount: number;
  candidate: IpedeCandidate | null;
  isMovingLikely: boolean;
}

export type IpedeAction =
  | { type: 'START_ASSISTANCE'; assistanceId: string; now: number; expiresAt?: number }
  | { type: 'STOP_ASSISTANCE'; reason?: string }
  | { type: 'PAUSE_ASSISTANCE'; reason?: string }
  | { type: 'RESUME_ASSISTANCE'; now: number }
  | { type: 'SET_PERMISSION_DENIED' }
  | { type: 'SET_ERROR'; message: string }
  | {
      type: 'FIX_RECEIVED';
      fix: LocationFix;
      now: number;
      zones: EligibleZone[];
      isSimulated?: boolean;
    }
  | { type: 'DISMISS_CANDIDATE' }
  | { type: 'SYNC_SERVER_SESSION'; sessionId: string | null; zoneId: string | null; savedPosition: { lat: number; lng: number } | null }
  | { type: 'SESSION_CLOSED' }
  | { type: 'TICK_EXPIRY'; now: number };

export function createInitialIpedeState(): IpedeMachineState {
  return {
    state: 'IDLE',
    assistanceId: null,
    startedAt: null,
    expiresAt: null,
    samplingStatus: 'stopped',
    lastFix: null,
    lastError: null,
    buffer: [],
    dwellAnchor: null,
    approachZoneId: null,
    priorMovementObserved: false,
    ambiguousZones: [],
    savedPosition: null,
    activeSessionId: null,
    activeZoneId: null,
    returnedNearSaved: false,
    outwardFixesCount: 0,
    candidate: null,
    isMovingLikely: false,
  };
}

function estimateSpeedMps(prev: LocationFix | null, curr: LocationFix): number | null {
  if (curr.speedMps !== null && Number.isFinite(curr.speedMps)) return curr.speedMps;
  if (!prev) return null;
  const dt = (curr.capturedAt - prev.capturedAt) / 1000;
  if (dt <= 0 || dt > 20) return null;
  const dist = haversineMeters(prev.lat, prev.lng, curr.lat, curr.lng);
  return dist / dt;
}

export function ipedeReducer(
  prev: IpedeMachineState,
  action: IpedeAction,
  config: IpedeConfig = DEFAULT_IPEDE_CONFIG
): IpedeMachineState {
  switch (action.type) {
    case 'START_ASSISTANCE': {
      const nextState: IpedeState = prev.activeSessionId ? 'PARKED' : 'ASSISTING';
      return {
        ...prev,
        state: nextState,
        assistanceId: action.assistanceId,
        startedAt: action.now,
        expiresAt: action.expiresAt ?? action.now + config.assistanceTimeoutMs,
        samplingStatus: 'active',
        lastError: null,
        buffer: [],
        dwellAnchor: null,
        approachZoneId: null,
        priorMovementObserved: false,
        ambiguousZones: [],
        returnedNearSaved: false,
        outwardFixesCount: 0,
        candidate: null,
      };
    }

    case 'STOP_ASSISTANCE': {
      // Critical invariant: stopping assistance NEVER closes an active parked session!
      return {
        ...prev,
        state: prev.activeSessionId ? 'PARKED' : 'IDLE',
        assistanceId: null,
        startedAt: null,
        expiresAt: null,
        samplingStatus: 'stopped',
        buffer: [],
        dwellAnchor: null,
        approachZoneId: null,
        priorMovementObserved: false,
        ambiguousZones: [],
        returnedNearSaved: false,
        outwardFixesCount: 0,
        candidate: null,
        lastError: action.reason ?? null,
      };
    }

    case 'PAUSE_ASSISTANCE': {
      // Discard stale motion buffer on background/lock
      return {
        ...prev,
        samplingStatus: 'paused',
        buffer: [],
        dwellAnchor: null,
        priorMovementObserved: false,
        returnedNearSaved: false,
        outwardFixesCount: 0,
        isMovingLikely: false,
        lastError: action.reason ?? null,
      };
    }

    case 'RESUME_ASSISTANCE': {
      if (!prev.assistanceId) return prev;
      if (prev.expiresAt && action.now >= prev.expiresAt) {
        return ipedeReducer(prev, { type: 'STOP_ASSISTANCE', reason: 'Assistance expired' }, config);
      }
      return {
        ...prev,
        samplingStatus: 'active',
        buffer: [],
        dwellAnchor: null,
        lastError: null,
      };
    }

    case 'SET_PERMISSION_DENIED': {
      return {
        ...prev,
        state: prev.activeSessionId ? 'PARKED' : 'IDLE',
        samplingStatus: 'permission_denied',
        buffer: [],
        dwellAnchor: null,
        candidate: null,
        lastError: 'Location permission denied. Manual and QR parking remain available.',
      };
    }

    case 'SET_ERROR': {
      return {
        ...prev,
        samplingStatus: prev.assistanceId ? 'error' : 'stopped',
        lastError: action.message,
      };
    }

    case 'DISMISS_CANDIDATE': {
      return {
        ...prev,
        state: prev.activeSessionId ? 'PARKED' : 'ASSISTING',
        candidate: null,
        dwellAnchor: null,
        returnedNearSaved: false,
        outwardFixesCount: 0,
      };
    }

    case 'SYNC_SERVER_SESSION': {
      if (action.sessionId) {
        return {
          ...prev,
          activeSessionId: action.sessionId,
          activeZoneId: action.zoneId,
          savedPosition: action.savedPosition,
          state: prev.state === 'DEPARTURE_CANDIDATE' ? 'DEPARTURE_CANDIDATE' : 'PARKED',
          // Clear arrival candidates if already parked
          candidate: prev.candidate?.kind === 'arrival' ? null : prev.candidate,
          dwellAnchor: null,
        };
      }
      return {
        ...prev,
        activeSessionId: null,
        activeZoneId: null,
        savedPosition: null,
        returnedNearSaved: false,
        outwardFixesCount: 0,
        candidate: prev.candidate?.kind === 'departure' ? null : prev.candidate,
        state:
          prev.state === 'PARKED' || prev.state === 'DEPARTURE_CANDIDATE'
            ? prev.assistanceId
              ? 'ASSISTING'
              : 'IDLE'
            : prev.state,
      };
    }

    case 'SESSION_CLOSED': {
      return {
        ...createInitialIpedeState(),
        state: 'IDLE',
      };
    }

    case 'TICK_EXPIRY': {
      let next = prev;
      if (prev.candidate && action.now >= prev.candidate.expiresAt) {
        next = {
          ...next,
          candidate: null,
          state: next.activeSessionId ? 'PARKED' : next.assistanceId ? 'ASSISTING' : 'IDLE',
          dwellAnchor: null,
        };
      }
      if (next.expiresAt && action.now >= next.expiresAt) {
        return ipedeReducer(
          next,
          { type: 'STOP_ASSISTANCE', reason: 'Assistance paused after 20 min timeout.' },
          config
        );
      }
      return next;
    }

    case 'FIX_RECEIVED': {
      const { fix, now, zones, isSimulated } = action;
      if (!prev.assistanceId || prev.samplingStatus !== 'active') return prev;
      if (prev.expiresAt && now >= prev.expiresAt) {
        return ipedeReducer(prev, { type: 'STOP_ASSISTANCE', reason: 'Assistance expired' }, config);
      }

      // Reject invalid coordinates
      if (!isValidFix(fix)) {
        return { ...prev, lastError: 'Invalid GPS coordinate ignored.' };
      }

      // Reject stale fix
      if (now - fix.capturedAt > config.staleFixMs) {
        return { ...prev, lastError: 'Stale location fix ignored.' };
      }

      // Reject out-of-order fix
      if (prev.lastFix && fix.capturedAt <= prev.lastFix.capturedAt) {
        return prev;
      }

      // Break continuity after >15s gap (no interpolation across missing data!)
      const hasGap = prev.lastFix !== null && fix.capturedAt - prev.lastFix.capturedAt > config.gapBreakMs;
      const baseBuffer = hasGap ? [] : prev.buffer;
      const prevValid = hasGap ? null : prev.lastFix;

      // Reject poor accuracy (>15m) for candidate inference (keep as lastFix metadata only? No, keep separate error)
      if (fix.accuracyM > config.maxAccuracyM) {
        return {
          ...prev,
          lastFix: fix,
          lastError: `GPS accuracy ${Math.round(fix.accuracyM)}m exceeds ${config.maxAccuracyM}m threshold for inference.`,
          dwellAnchor: hasGap ? null : prev.dwellAnchor,
        };
      }

      const speed = estimateSpeedMps(prevValid, fix);
      const isMovingLikely = speed !== null && speed > 1.8; // > ~6.5 km/h proxy

      const nextBuffer = [...baseBuffer, fix].slice(-config.maxBufferSize);

      // ── DEPARTURE DETECTION BRANCH (when active session exists) ────────────
      if (prev.activeSessionId && prev.savedPosition) {
        const distFromSaved = haversineMeters(
          fix.lat,
          fix.lng,
          prev.savedPosition.lat,
          prev.savedPosition.lng
        );

        let returned = prev.returnedNearSaved;
        let outwardCount = hasGap ? 0 : prev.outwardFixesCount;

        if (!returned && distFromSaved <= config.departureReturnRadiusM) {
          returned = true;
          outwardCount = 0;
        } else if (returned && distFromSaved >= config.departureAwayDistanceM) {
          outwardCount += 1;
        }

        if (returned && outwardCount >= config.departureMinMovingFixes) {
          const zoneMatch = zones.find((z) => z.id === prev.activeZoneId);
          return {
            ...prev,
            state: 'DEPARTURE_CANDIDATE',
            lastFix: fix,
            lastError: null,
            buffer: nextBuffer,
            returnedNearSaved: returned,
            outwardFixesCount: outwardCount,
            isMovingLikely,
            candidate: {
              kind: 'departure',
              zoneId: prev.activeZoneId ?? '',
              zoneName: zoneMatch?.name ?? 'Active parking zone',
              zoneCode: zoneMatch?.code ?? '',
              accuracyM: fix.accuracyM,
              dwellSeconds: 0,
              createdAt: now,
              expiresAt: now + config.candidateExpiryMs,
              evidenceSummary: `Returned within ${config.departureReturnRadiusM}m of saved position, then moved ≥${Math.round(distFromSaved)}m away over ${outwardCount} valid samples.`,
              isSimulated,
            },
          };
        }

        return {
          ...prev,
          state: prev.candidate?.kind === 'departure' ? 'DEPARTURE_CANDIDATE' : 'PARKED',
          lastFix: fix,
          lastError: null,
          buffer: nextBuffer,
          returnedNearSaved: returned,
          outwardFixesCount: outwardCount,
          isMovingLikely,
        };
      }

      // ── ARRIVAL DETECTION BRANCH (no active session) ───────────────────────
      const distances = zones.map((z) => ({
        zone: z,
        distanceM: distanceToZoneMeters(fix.lat, fix.lng, z.geojson, z.segmentBufferM),
      }));

      const matched = distances.filter((d) => d.distanceM <= Math.max(fix.accuracyM, 5));
      const approaching = distances.filter((d) => d.distanceM <= config.approachRadiusM);

      // Ambiguous overlap: require manual selection
      if (matched.length > 1) {
        return {
          ...prev,
          state: 'APPROACHING',
          lastFix: fix,
          lastError: 'Multiple nearby zones overlap your GPS radius — select zone manually.',
          buffer: nextBuffer,
          dwellAnchor: null,
          ambiguousZones: matched.map((m) => m.zone.id),
          isMovingLikely,
        };
      }

      // Check movement toward zone for APPROACHING state
      const priorMovement =
        prev.priorMovementObserved || (speed !== null && speed >= config.dwellLowSpeedMps);

      if (matched.length === 1) {
        const target = matched[0].zone;
        const lowSpeed =
          fix.speedMps !== null ? fix.speedMps < config.dwellLowSpeedMps : true;

        const sameAnchor =
          !hasGap &&
          prev.dwellAnchor &&
          prev.dwellAnchor.zoneId === target.id &&
          haversineMeters(prev.dwellAnchor.lat, prev.dwellAnchor.lng, fix.lat, fix.lng) <=
            config.dwellMaxDisplacementM;

        if (sameAnchor && lowSpeed) {
          const dwellMs = fix.capturedAt - prev.dwellAnchor!.startedAt;
          if (dwellMs >= config.dwellDurationMs) {
            return {
              ...prev,
              state: 'PARK_CANDIDATE',
              lastFix: fix,
              lastError: null,
              buffer: nextBuffer,
              approachZoneId: target.id,
              priorMovementObserved: priorMovement,
              ambiguousZones: [],
              isMovingLikely: false,
              candidate: {
                kind: 'arrival',
                zoneId: target.id,
                zoneName: target.name,
                zoneCode: target.code,
                accuracyM: Math.round(fix.accuracyM * 10) / 10,
                dwellSeconds: Math.round(dwellMs / 1000),
                createdAt: now,
                expiresAt: now + config.candidateExpiryMs,
                evidenceSummary: `${Math.round(dwellMs / 1000)}s stationary inside ${target.code} (±${Math.round(fix.accuracyM)}m GPS)${
                  priorMovement ? ' after prior approach movement.' : ' — confirm you parked (not a traffic stop).'
                }`,
                isSimulated,
              },
            };
          }

          return {
            ...prev,
            state: 'APPROACHING',
            lastFix: fix,
            lastError: null,
            buffer: nextBuffer,
            approachZoneId: target.id,
            priorMovementObserved: priorMovement,
            ambiguousZones: [],
            isMovingLikely: false,
          };
        }

        // Start new dwell anchor
        return {
          ...prev,
          state: 'APPROACHING',
          lastFix: fix,
          lastError: null,
          buffer: nextBuffer,
          approachZoneId: target.id,
          priorMovementObserved: priorMovement,
          ambiguousZones: [],
          isMovingLikely,
          dwellAnchor: lowSpeed
            ? { lat: fix.lat, lng: fix.lng, startedAt: fix.capturedAt, zoneId: target.id }
            : null,
        };
      }

      if (approaching.length > 0) {
        approaching.sort((a, b) => a.distanceM - b.distanceM);
        return {
          ...prev,
          state: 'APPROACHING',
          lastFix: fix,
          lastError: null,
          buffer: nextBuffer,
          approachZoneId: approaching[0].zone.id,
          priorMovementObserved: priorMovement,
          ambiguousZones: [],
          dwellAnchor: null,
          isMovingLikely,
        };
      }

      return {
        ...prev,
        state: 'ASSISTING',
        lastFix: fix,
        lastError: null,
        buffer: nextBuffer,
        approachZoneId: null,
        priorMovementObserved: priorMovement,
        ambiguousZones: [],
        dwellAnchor: null,
        isMovingLikely,
      };
    }

    default:
      return prev;
  }
}
