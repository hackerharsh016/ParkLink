import { describe, expect, it } from 'vitest';
import {
  computeFreshness,
  computeFusionState,
  isZoneEligible,
  isZoneOpenAt,
  rankEligibleZones,
} from '../fusion';
import type { EligibleZone } from '../types';

const BASE_TIME = Date.parse('2026-12-18T12:00:00Z');

describe('Parking Data Fusion Engine (SRS FR-22–27 & critical acceptance scenario)', () => {
  it('executes the exact 7-step acceptance scenario: 8/12 -> 9 -> dup 9 -> leave 8 -> snapshot 10 -> old event 10 -> stale Unknown', () => {
    const cap = 12;
    const t0 = BASE_TIME;

    // Initial verified baseline: 8 of 12
    const step0 = computeFusionState({
      capacity: cap,
      capacityValidated: true,
      baseline: { count: 8, observedAtMs: t0, coverage: 'full_zone' },
      events: [],
      nowMs: t0 + 60_000,
    });
    expect(step0.estimatedOccupied).toBe(8);
    expect(step0.publicAvailable).toBe(4);
    expect(step0.freshness).toBe('fresh');

    // Step 1: User marks Parked -> 9
    const step1 = computeFusionState({
      capacity: cap,
      capacityValidated: true,
      baseline: { count: 8, observedAtMs: t0, coverage: 'full_zone' },
      events: [
        { type: 'arrival', observedAtMs: t0 + 30_000, status: 'accepted', logicalKey: 's1:arrival' },
      ],
      nowMs: t0 + 60_000,
    });
    expect(step1.estimatedOccupied).toBe(9);
    expect(step1.publicAvailable).toBe(3);

    // Step 2 & 3: Duplicate submission & matching IPEDE candidate -> remains 9
    const step2And3 = computeFusionState({
      capacity: cap,
      capacityValidated: true,
      baseline: { count: 8, observedAtMs: t0, coverage: 'full_zone' },
      events: [
        { type: 'arrival', observedAtMs: t0 + 30_000, status: 'accepted', logicalKey: 's1:arrival' },
        { type: 'arrival', observedAtMs: t0 + 35_000, status: 'accepted', logicalKey: 's1:arrival' },
        { type: 'arrival', observedAtMs: t0 + 40_000, status: 'duplicate', logicalKey: 's1:arrival' },
      ],
      nowMs: t0 + 60_000,
    });
    expect(step2And3.estimatedOccupied).toBe(9);
    expect(step2And3.arrivalsAfterBaseline).toBe(1);

    // Step 4: User confirms departure -> 8
    const step4 = computeFusionState({
      capacity: cap,
      capacityValidated: true,
      baseline: { count: 8, observedAtMs: t0, coverage: 'full_zone' },
      events: [
        { type: 'arrival', observedAtMs: t0 + 30_000, status: 'accepted', logicalKey: 's1:arrival' },
        { type: 'departure', observedAtMs: t0 + 120_000, status: 'accepted', logicalKey: 's1:departure' },
      ],
      nowMs: t0 + 150_000,
    });
    expect(step4.estimatedOccupied).toBe(8);
    expect(step4.publicAvailable).toBe(4);

    // Step 5 & 6: Newer verified snapshot of 10 + old arrival predating snapshot -> remains 10
    const snapTime = t0 + 180_000;
    const step5And6 = computeFusionState({
      capacity: cap,
      capacityValidated: true,
      baseline: { count: 10, observedAtMs: snapTime, coverage: 'full_zone' },
      events: [
        { type: 'arrival', observedAtMs: t0 + 30_000, status: 'accepted', logicalKey: 's1:arrival' },
        { type: 'arrival', observedAtMs: snapTime, status: 'accepted', logicalKey: 's2:arrival' }, // equal-time boundary covered by snapshot
      ],
      nowMs: snapTime + 60_000,
    });
    expect(step5And6.estimatedOccupied).toBe(10);
    expect(step5And6.publicAvailable).toBe(2);
    expect(step5And6.arrivalsAfterBaseline).toBe(0);

    // Step 7: Baseline becomes stale (>15 min) -> public availability is Unknown
    const step7 = computeFusionState({
      capacity: cap,
      capacityValidated: true,
      baseline: { count: 10, observedAtMs: snapTime, coverage: 'full_zone' },
      events: [],
      nowMs: snapTime + 16 * 60_000,
    });
    expect(step7.freshness).toBe('stale');
    expect(step7.publicAvailable).toBeNull();
    expect(step7.confidenceLabel).toBe('low');
  });

  it('returns Unknown when no valid whole-zone baseline exists (even with app arrivals)', () => {
    const out = computeFusionState({
      capacity: 12,
      capacityValidated: true,
      baseline: null,
      events: [{ type: 'arrival', observedAtMs: BASE_TIME, status: 'accepted', logicalKey: 's1:arrival' }],
      nowMs: BASE_TIME + 1000,
    });
    expect(out.estimatedOccupied).toBeNull();
    expect(out.publicAvailable).toBeNull();
    expect(out.freshness).toBe('unknown');
    expect(out.confidenceLabel).toBe('unknown');
  });

  it('treats partial snapshots as non-baselines', () => {
    const out = computeFusionState({
      capacity: 12,
      capacityValidated: true,
      baseline: { count: 5, observedAtMs: BASE_TIME, coverage: 'partial' },
      events: [],
      nowMs: BASE_TIME + 1000,
    });
    expect(out.estimatedOccupied).toBeNull();
    expect(out.freshness).toBe('unknown');
  });

  it('clamps out-of-range counts, sets conflict flag, and exposes Unknown publicly', () => {
    const over = computeFusionState({
      capacity: 5,
      capacityValidated: true,
      baseline: { count: 5, observedAtMs: BASE_TIME, coverage: 'full_zone' },
      events: [{ type: 'arrival', observedAtMs: BASE_TIME + 10_000, status: 'accepted', logicalKey: 'a1' }],
      nowMs: BASE_TIME + 20_000,
    });
    expect(over.rawCount).toBe(6);
    expect(over.estimatedOccupied).toBe(5);
    expect(over.conflictFlag).toBe(true);
    expect(over.confidenceLabel).toBe('conflict');
    expect(over.publicAvailable).toBeNull();

    const under = computeFusionState({
      capacity: 5,
      capacityValidated: true,
      baseline: { count: 0, observedAtMs: BASE_TIME, coverage: 'full_zone' },
      events: [{ type: 'departure', observedAtMs: BASE_TIME + 10_000, status: 'accepted', logicalKey: 'd1' }],
      nowMs: BASE_TIME + 20_000,
    });
    expect(under.rawCount).toBe(-1);
    expect(under.estimatedOccupied).toBe(0);
    expect(under.conflictFlag).toBe(true);
    expect(under.publicAvailable).toBeNull();
  });

  it('computes freshness boundaries at 5 min and 15 min strictly from baseline time', () => {
    const iso = new Date(BASE_TIME).toISOString();
    expect(computeFreshness(iso, BASE_TIME + 5 * 60_000)).toBe('fresh');
    expect(computeFreshness(iso, BASE_TIME + 5 * 60_000 + 1)).toBe('estimated');
    expect(computeFreshness(iso, BASE_TIME + 15 * 60_000)).toBe('estimated');
    expect(computeFreshness(iso, BASE_TIME + 15 * 60_000 + 1)).toBe('stale');
    expect(computeFreshness(null, BASE_TIME)).toBe('unknown');
  });

  it('evaluates operating hours including overnight IST windows', () => {
    const hours = {
      timezone: 'Asia/Kolkata',
      always_open: false,
      open: '20:00',
      close: '06:00',
      days: [0, 1, 2, 3, 4, 5, 6],
    };
    // 22:00 IST = 16:30 UTC
    expect(isZoneOpenAt(hours, new Date('2026-12-18T16:30:00Z'))).toBe(true);
    // 02:00 IST = 20:30 UTC prev day
    expect(isZoneOpenAt(hours, new Date('2026-12-17T20:30:00Z'))).toBe(true);
    // 12:00 IST = 06:30 UTC
    expect(isZoneOpenAt(hours, new Date('2026-12-18T06:30:00Z'))).toBe(false);
  });

  it('excludes closed, candidate, prohibited, unsafe, and zero-capacity zones', () => {
    const base = {
      isPublished: true,
      legalStatus: 'approved' as const,
      safetyStatus: 'safe' as const,
      isClosed: false,
      capacity: 10,
      operatingHours: { timezone: 'Asia/Kolkata', always_open: true },
      at: new Date(BASE_TIME),
    };
    expect(isZoneEligible(base)).toBe(true);
    expect(isZoneEligible({ ...base, isClosed: true })).toBe(false);
    expect(isZoneEligible({ ...base, legalStatus: 'candidate' })).toBe(false);
    expect(isZoneEligible({ ...base, legalStatus: 'prohibited' })).toBe(false);
    expect(isZoneEligible({ ...base, safetyStatus: 'unsafe' })).toBe(false);
    expect(isZoneEligible({ ...base, isPublished: false })).toBe(false);
    expect(isZoneEligible({ ...base, capacity: 0 })).toBe(false);
  });

  it('ranks fresh positive zones before estimated, unknown, and full zones', () => {
    const makeZone = (overrides: Partial<EligibleZone>): EligibleZone => ({
      id: 'z',
      code: 'Z',
      name: 'Zone',
      area: 'Dharampeth',
      addressHint: '',
      geometryType: 'polygon',
      geojson: { type: 'Polygon', coordinates: [[[79.06, 21.14], [79.07, 21.14], [79.07, 21.15], [79.06, 21.14]]] },
      centroidLat: 21.14,
      centroidLng: 79.06,
      segmentBufferM: 4,
      orientation: 'parallel',
      legalStatus: 'approved',
      safetyStatus: 'safe',
      approvalRef: null,
      accessRestrictions: '',
      operatingHours: { timezone: 'Asia/Kolkata', always_open: true },
      isDemo: true,
      revision: 1,
      vehicleType: 'car',
      capacity: 10,
      capacityValidated: true,
      estimatedOccupied: 5,
      estimatedAvailable: 5,
      baselineObservedAt: new Date(BASE_TIME - 60_000).toISOString(),
      freshness: 'fresh',
      confidenceLabel: 'high',
      conflictFlag: false,
      stateVersion: 1,
      distanceM: 200,
      distanceType: 'straight_line',
      ...overrides,
    });

    const ranked = rankEligibleZones(
      [
        makeZone({ id: 'full', estimatedOccupied: 10, estimatedAvailable: 0, distanceM: 50 }),
        makeZone({ id: 'unknown', baselineObservedAt: null, estimatedOccupied: null, estimatedAvailable: null, freshness: 'unknown', distanceM: 60 }),
        makeZone({ id: 'est', baselineObservedAt: new Date(BASE_TIME - 8 * 60_000).toISOString(), distanceM: 80 }),
        makeZone({ id: 'fresh', baselineObservedAt: new Date(BASE_TIME - 60_000).toISOString(), distanceM: 300 }),
      ],
      BASE_TIME
    );

    expect(ranked.map((z) => z.id)).toEqual(['fresh', 'est', 'unknown', 'full']);
  });
});
