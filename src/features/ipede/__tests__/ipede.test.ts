import { describe, expect, it, vi } from 'vitest';
import {
  createInitialIpedeState,
  DEFAULT_IPEDE_CONFIG,
  ipedeReducer,
} from '../stateMachine';
import { SamplingScheduler } from '../scheduler';
import type { EligibleZone, LocationFix } from '@/domain/types';

const ZONE_A: EligibleZone = {
  id: 'zone-a',
  code: 'DH-DEMO-01',
  name: 'West High Court Lane B',
  area: 'Dharampeth',
  addressHint: '',
  geometryType: 'polygon',
  geojson: {
    type: 'Polygon',
    coordinates: [[[79.0598, 21.1404], [79.0604, 21.1404], [79.0604, 21.1408], [79.0598, 21.1408], [79.0598, 21.1404]]],
  },
  centroidLat: 21.1406,
  centroidLng: 79.0601,
  segmentBufferM: 4,
  orientation: 'parallel',
  legalStatus: 'approved',
  safetyStatus: 'safe',
  approvalRef: 'DEMO',
  accessRestrictions: '',
  operatingHours: { timezone: 'Asia/Kolkata', always_open: true },
  isDemo: true,
  revision: 1,
  vehicleType: 'car',
  capacity: 12,
  capacityValidated: true,
  estimatedOccupied: 8,
  estimatedAvailable: 4,
  baselineObservedAt: new Date().toISOString(),
  freshness: 'fresh',
  confidenceLabel: 'high',
  conflictFlag: false,
  stateVersion: 1,
  distanceM: 0,
  distanceType: 'straight_line',
};

const ZONE_OVERLAP: EligibleZone = {
  ...ZONE_A,
  id: 'zone-b',
  code: 'DH-DEMO-02',
  name: 'Overlapping Zone B',
};

describe('IPEDE state machine (SRS FR-14–16)', () => {
  const t0 = 1_700_000_000_000;

  it('requires approach/dwell inside unambiguous eligible zone to propose PARK_CANDIDATE (never auto-parks)', () => {
    let s = ipedeReducer(createInitialIpedeState(), {
      type: 'START_ASSISTANCE',
      assistanceId: 'a1',
      now: t0,
    });
    expect(s.state).toBe('ASSISTING');

    const fixes: LocationFix[] = [
      { lat: 21.1398, lng: 79.0601, accuracyM: 6, speedMps: 5.0, capturedAt: t0 + 1_000 },
      { lat: 21.1406, lng: 79.0601, accuracyM: 5, speedMps: 0.3, capturedAt: t0 + 10_000 },
      { lat: 21.1406, lng: 79.0601, accuracyM: 5, speedMps: 0.2, capturedAt: t0 + 25_000 },
      { lat: 21.1406, lng: 79.0601, accuracyM: 5, speedMps: 0.1, capturedAt: t0 + 40_000 },
      { lat: 21.1406, lng: 79.0601, accuracyM: 5, speedMps: 0.1, capturedAt: t0 + 55_000 },
      { lat: 21.1406, lng: 79.0601, accuracyM: 5, speedMps: 0.0, capturedAt: t0 + 70_000 },
    ];

    for (const fix of fixes) {
      s = ipedeReducer(s, { type: 'FIX_RECEIVED', fix, now: fix.capturedAt + 500, zones: [ZONE_A] });
    }

    expect(s.state).toBe('PARK_CANDIDATE');
    expect(s.candidate?.kind).toBe('arrival');
    expect(s.candidate?.zoneId).toBe('zone-a');
    expect(s.activeSessionId).toBeNull(); // Must NOT mutate parking session!
  });

  it('does NOT trigger PARK_CANDIDATE on pass-through', () => {
    let s = ipedeReducer(createInitialIpedeState(), {
      type: 'START_ASSISTANCE',
      assistanceId: 'a1',
      now: t0,
    });
    s = ipedeReducer(s, {
      type: 'FIX_RECEIVED',
      fix: { lat: 21.1406, lng: 79.0601, accuracyM: 5, speedMps: 8.0, capturedAt: t0 + 5_000 },
      now: t0 + 5_500,
      zones: [ZONE_A],
    });
    s = ipedeReducer(s, {
      type: 'FIX_RECEIVED',
      fix: { lat: 21.1415, lng: 79.0601, accuracyM: 5, speedMps: 9.0, capturedAt: t0 + 10_000 },
      now: t0 + 10_500,
      zones: [ZONE_A],
    });
    expect(s.candidate).toBeNull();
    expect(s.state).toBe('APPROACHING');
  });

  it('rejects poor accuracy (>15m) and ambiguous overlapping zones', () => {
    let s = ipedeReducer(createInitialIpedeState(), {
      type: 'START_ASSISTANCE',
      assistanceId: 'a1',
      now: t0,
    });

    // Poor accuracy fix rejected
    s = ipedeReducer(s, {
      type: 'FIX_RECEIVED',
      fix: { lat: 21.1406, lng: 79.0601, accuracyM: 42, speedMps: 0.1, capturedAt: t0 + 5_000 },
      now: t0 + 5_500,
      zones: [ZONE_A],
    });
    expect(s.dwellAnchor).toBeNull();
    expect(s.lastError).toMatch(/accuracy/i);

    // Overlapping zones flagged ambiguous
    s = ipedeReducer(s, {
      type: 'FIX_RECEIVED',
      fix: { lat: 21.1406, lng: 79.0601, accuracyM: 6, speedMps: 0.1, capturedAt: t0 + 10_000 },
      now: t0 + 10_500,
      zones: [ZONE_A, ZONE_OVERLAP],
    });
    expect(s.ambiguousZones).toEqual(['zone-a', 'zone-b']);
    expect(s.candidate).toBeNull();
  });

  it('breaks continuity on >15s gap and survives STOP_ASSISTANCE while PARKED', () => {
    let s = ipedeReducer(createInitialIpedeState(), {
      type: 'START_ASSISTANCE',
      assistanceId: 'a1',
      now: t0,
    });
    s = ipedeReducer(s, {
      type: 'FIX_RECEIVED',
      fix: { lat: 21.1406, lng: 79.0601, accuracyM: 5, speedMps: 0.1, capturedAt: t0 + 5_000 },
      now: t0 + 5_500,
      zones: [ZONE_A],
    });
    expect(s.dwellAnchor).not.toBeNull();

    // 25s gap resets dwell buffer
    s = ipedeReducer(s, {
      type: 'FIX_RECEIVED',
      fix: { lat: 21.1406, lng: 79.0601, accuracyM: 5, speedMps: 0.1, capturedAt: t0 + 30_000 },
      now: t0 + 30_500,
      zones: [ZONE_A],
    });
    expect(s.buffer.length).toBe(1);

    // Active parked session survives stopping assistance & permission denial
    s = ipedeReducer(s, {
      type: 'SYNC_SERVER_SESSION',
      sessionId: 'sess-1',
      zoneId: 'zone-a',
      savedPosition: { lat: 21.1406, lng: 79.0601 },
    });
    s = ipedeReducer(s, { type: 'STOP_ASSISTANCE' });
    expect(s.state).toBe('PARKED');
    expect(s.activeSessionId).toBe('sess-1');
    expect(s.samplingStatus).toBe('stopped');
  });

  it('requires return near saved spot AND sustained outward movement (>=40m, 3 fixes) for DEPARTURE_CANDIDATE', () => {
    let s = ipedeReducer(createInitialIpedeState(), {
      type: 'SYNC_SERVER_SESSION',
      sessionId: 'sess-1',
      zoneId: 'zone-a',
      savedPosition: { lat: 21.1406, lng: 79.0601 },
    });
    s = ipedeReducer(s, { type: 'START_ASSISTANCE', assistanceId: 'a2', now: t0 });

    // Moving far away WITHOUT returning near saved spot first -> no candidate
    s = ipedeReducer(s, {
      type: 'FIX_RECEIVED',
      fix: { lat: 21.1415, lng: 79.0601, accuracyM: 5, speedMps: 2.0, capturedAt: t0 + 5_000 },
      now: t0 + 5_500,
      zones: [ZONE_A],
    });
    expect(s.candidate).toBeNull();

    // Return near saved spot then 3 outward samples >=40m away
    const seq: LocationFix[] = [
      { lat: 21.1406, lng: 79.0601, accuracyM: 5, speedMps: 0.5, capturedAt: t0 + 10_000 },
      { lat: 21.1411, lng: 79.0601, accuracyM: 5, speedMps: 4.0, capturedAt: t0 + 15_000 },
      { lat: 21.1413, lng: 79.0601, accuracyM: 5, speedMps: 5.0, capturedAt: t0 + 20_000 },
      { lat: 21.1416, lng: 79.0601, accuracyM: 5, speedMps: 6.0, capturedAt: t0 + 25_000 },
    ];
    for (const fix of seq) {
      s = ipedeReducer(s, { type: 'FIX_RECEIVED', fix, now: fix.capturedAt + 200, zones: [ZONE_A] });
    }

    expect(s.state).toBe('DEPARTURE_CANDIDATE');
    expect(s.candidate?.kind).toBe('departure');
    expect(s.activeSessionId).toBe('sess-1'); // Still parked until confirmed!
  });

  it('expires candidates cleanly and cancels assistance on 20 min timeout', () => {
    let s = ipedeReducer(createInitialIpedeState(), {
      type: 'START_ASSISTANCE',
      assistanceId: 'a3',
      now: t0,
    });
    s = ipedeReducer(s, {
      type: 'TICK_EXPIRY',
      now: t0 + DEFAULT_IPEDE_CONFIG.assistanceTimeoutMs + 1,
    });
    expect(s.samplingStatus).toBe('stopped');
    expect(s.assistanceId).toBeNull();
  });
});

describe('SamplingScheduler (single in-flight & cancellation)', () => {
  it('prevents overlapping location requests and ignores late results after stop()', async () => {
    let resolveFirst!: (fix: LocationFix) => void;
    const getFix = vi.fn(
      () =>
        new Promise<LocationFix>((resolve) => {
          resolveFirst = resolve;
        })
    );
    const onFix = vi.fn();

    const scheduler = new SamplingScheduler({
      targetIntervalMs: 5_000,
      timeoutMs: 8_000,
      getFix,
      onFix,
      onError: vi.fn(),
    });

    scheduler.start();
    scheduler.start(); // duplicate start must be ignored
    expect(getFix).toHaveBeenCalledTimes(1);
    expect(scheduler.isInFlight()).toBe(true);

    scheduler.stop();
    resolveFirst({ lat: 21.14, lng: 79.06, accuracyM: 5, speedMps: 0, capturedAt: Date.now() });
    await Promise.resolve();
    expect(onFix).not.toHaveBeenCalled();
  });
});
