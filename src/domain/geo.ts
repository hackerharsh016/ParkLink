import type { LocationFix, ZoneGeoJson } from './types';

const EARTH_RADIUS_M = 6_371_000;
const DEG_TO_RAD = Math.PI / 180;

/** Geodesic Haversine distance in metres between two WGS84 points. */
export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLng = (lng2 - lng1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG_TO_RAD) *
      Math.cos(lat2 * DEG_TO_RAD) *
      Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Validate finite WGS84 coordinates and sane accuracy. */
export function isValidFix(fix: LocationFix | null | undefined): fix is LocationFix {
  if (!fix) return false;
  return (
    Number.isFinite(fix.lat) &&
    Number.isFinite(fix.lng) &&
    fix.lat >= -90 &&
    fix.lat <= 90 &&
    fix.lng >= -180 &&
    fix.lng <= 180 &&
    Number.isFinite(fix.accuracyM) &&
    fix.accuracyM >= 0 &&
    fix.accuracyM < 10_000 &&
    Number.isFinite(fix.capturedAt) &&
    fix.capturedAt > 0
  );
}

/** Local equirectangular projection in metres relative to an origin (accurate at city scale). */
function projectToLocalMeters(
  lat: number,
  lng: number,
  originLat: number,
  originLng: number
): { x: number; y: number } {
  const x = (lng - originLng) * DEG_TO_RAD * EARTH_RADIUS_M * Math.cos(originLat * DEG_TO_RAD);
  const y = (lat - originLat) * DEG_TO_RAD * EARTH_RADIUS_M;
  return { x, y };
}

/** Ray-casting point-in-polygon check using metre projection. */
export function isPointInPolygon(
  lat: number,
  lng: number,
  ring: number[][]
): boolean {
  if (ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Distance in metres from a point to a polyline segment (used for buffered curb segments). */
export function distancePointToLineSegmentM(
  lat: number,
  lng: number,
  aLng: number,
  aLat: number,
  bLng: number,
  bLat: number
): number {
  const p = projectToLocalMeters(lat, lng, aLat, aLng);
  const b = projectToLocalMeters(bLat, bLng, aLat, aLng);
  const lenSq = b.x * b.x + b.y * b.y;
  if (lenSq === 0) return Math.hypot(p.x, p.y);
  const t = Math.max(0, Math.min(1, (p.x * b.x + p.y * b.y) / lenSq));
  const projX = t * b.x;
  const projY = t * b.y;
  return Math.hypot(p.x - projX, p.y - projY);
}

/** Minimum distance in metres from a WGS84 point to a zone's polygon or curb segment (0 if inside). */
export function distanceToZoneMeters(
  lat: number,
  lng: number,
  geojson: ZoneGeoJson,
  segmentBufferM = 4
): number {
  if (geojson.type === 'Polygon') {
    const ring = geojson.coordinates[0] ?? [];
    if (isPointInPolygon(lat, lng, ring)) return 0;
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < ring.length - 1; i++) {
      const d = distancePointToLineSegmentM(
        lat,
        lng,
        ring[i][0],
        ring[i][1],
        ring[i + 1][0],
        ring[i + 1][1]
      );
      if (d < best) best = d;
    }
    return Number.isFinite(best) ? best : Number.POSITIVE_INFINITY;
  }

  // LineString curb segment with explicit surveyed buffer width
  const coords = geojson.coordinates;
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < coords.length - 1; i++) {
    const d = distancePointToLineSegmentM(
      lat,
      lng,
      coords[i][0],
      coords[i][1],
      coords[i + 1][0],
      coords[i + 1][1]
    );
    if (d < best) best = d;
  }
  if (!Number.isFinite(best)) return Number.POSITIVE_INFINITY;
  return Math.max(0, best - Math.max(1, segmentBufferM));
}

export function getZoneCentroid(geojson: ZoneGeoJson): { lat: number; lng: number } {
  const pts = geojson.type === 'Polygon' ? geojson.coordinates[0] : geojson.coordinates;
  if (!pts || pts.length === 0) return { lat: 21.1458, lng: 79.0882 };
  // Exclude closing duplicate vertex for polygons
  const count =
    geojson.type === 'Polygon' && pts.length > 1 ? pts.length - 1 : pts.length;
  let sumLat = 0;
  let sumLng = 0;
  for (let i = 0; i < count; i++) {
    sumLng += pts[i][0];
    sumLat += pts[i][1];
  }
  return { lat: sumLat / count, lng: sumLng / count };
}

export function formatDistance(meters: number | null | undefined): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) return 'Distance N/A';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatIstTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function formatRelativeAge(iso: string | null | undefined, nowMs = Date.now()): string {
  if (!iso) return 'No baseline';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 'Unknown';
  const diffSec = Math.max(0, Math.round((nowMs - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ${min % 60}m ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

export function buildNavigationUrl(lat: number, lng: number, label?: string): string {
  const encoded = label ? encodeURIComponent(label) : '';
  return `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lng.toFixed(6)}${
    encoded ? `&destination_place_id=` : ''
  }`;
}
