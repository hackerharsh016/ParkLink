import type { LocationFix } from '@/domain/types';

// Explicitly labeled synthetic IPEDE demo traces for testing/demo ONLY (VITE_ENABLE_DEMO_SIMULATION=true).
// Coordinates centered on demo zone DH-DEMO-01 (Dharampeth, Nagpur).

export function buildSimulatedArrivalTrace(startMs = Date.now()): LocationFix[] {
  const baseLat = 21.1406;
  const baseLng = 79.0601;
  return [
    { lat: 21.1397, lng: 79.0601, accuracyM: 7, speedMps: 6.5, capturedAt: startMs },
    { lat: 21.1401, lng: 79.0601, accuracyM: 6, speedMps: 4.0, capturedAt: startMs + 5_000 },
    { lat: baseLat, lng: baseLng, accuracyM: 5, speedMps: 0.4, capturedAt: startMs + 10_000 },
    { lat: baseLat + 0.00001, lng: baseLng, accuracyM: 5, speedMps: 0.2, capturedAt: startMs + 25_000 },
    { lat: baseLat, lng: baseLng + 0.00001, accuracyM: 5, speedMps: 0.1, capturedAt: startMs + 40_000 },
    { lat: baseLat, lng: baseLng, accuracyM: 5, speedMps: 0.1, capturedAt: startMs + 55_000 },
    { lat: baseLat, lng: baseLng, accuracyM: 5, speedMps: 0.0, capturedAt: startMs + 70_000 },
  ];
}
