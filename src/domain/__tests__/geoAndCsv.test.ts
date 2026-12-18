import { describe, expect, it } from 'vitest';
import { distanceToZoneMeters, haversineMeters, isValidFix } from '../geo';
import { buildCsv, sanitizeCsvCell } from '../csv';

describe('Geospatial utilities (metre-based)', () => {
  it('computes accurate geodesic distance in metres', () => {
    // ~111 m per 0.001 degree latitude
    const d = haversineMeters(21.14, 79.06, 21.141, 79.06);
    expect(d).toBeGreaterThan(105);
    expect(d).toBeLessThan(116);
  });

  it('returns 0 when point is inside polygon zone', () => {
    const poly = {
      type: 'Polygon' as const,
      coordinates: [[[79.0598, 21.1404], [79.0604, 21.1404], [79.0604, 21.1408], [79.0598, 21.1408], [79.0598, 21.1404]]],
    };
    expect(distanceToZoneMeters(21.1406, 79.0601, poly)).toBe(0);
    expect(distanceToZoneMeters(21.145, 79.0601, poly)).toBeGreaterThan(400);
  });

  it('applies surveyed buffer width for curb_segment LineString zones', () => {
    const line = {
      type: 'LineString' as const,
      coordinates: [[79.0785, 21.1422], [79.0794, 21.1422]],
    };
    expect(distanceToZoneMeters(21.1422, 79.079, line, 4)).toBe(0);
    expect(distanceToZoneMeters(21.143, 79.079, line, 4)).toBeGreaterThan(80);
  });

  it('rejects invalid coordinates and negative accuracy', () => {
    expect(isValidFix({ lat: 21.14, lng: 79.06, accuracyM: 8, speedMps: null, capturedAt: Date.now() })).toBe(true);
    expect(isValidFix({ lat: 99, lng: 79.06, accuracyM: 8, speedMps: null, capturedAt: Date.now() })).toBe(false);
    expect(isValidFix({ lat: 21.14, lng: 79.06, accuracyM: -1, speedMps: null, capturedAt: Date.now() })).toBe(false);
    expect(isValidFix({ lat: Number.NaN, lng: 79.06, accuracyM: 5, speedMps: null, capturedAt: Date.now() })).toBe(false);
  });
});

describe('CSV escaping & formula neutralization', () => {
  it('neutralizes leading formula trigger characters', () => {
    expect(sanitizeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(sanitizeCsvCell('+cmd|calc')).toBe("'+cmd|calc");
    expect(sanitizeCsvCell('@malicious')).toBe("'@malicious");
    expect(sanitizeCsvCell('-1+2')).toBe("'-1+2");
  });

  it('quotes cells containing commas, quotes, or newlines', () => {
    expect(sanitizeCsvCell('Sitabuldi, "West"')).toBe('"Sitabuldi, ""West"""');
    const csv = buildCsv(['Name', 'Note'], [['Zone A', '=1+1']]);
    expect(csv).toBe("Name,Note\r\nZone A,'=1+1");
  });
});
