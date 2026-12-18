// ParkLink SRS v1.1 — Shared Domain Types

export type AppRole = 'citizen' | 'operator' | 'admin';
export type VehicleType = 'car' | 'two_wheeler';
export type LegalStatus = 'approved' | 'candidate' | 'prohibited' | 'unverified';
export type SafetyStatus = 'safe' | 'caution' | 'unsafe' | 'unassessed';
export type ParkingOrientation = 'parallel' | 'perpendicular' | 'angled' | 'lot';
export type ZoneGeometryType = 'polygon' | 'curb_segment';
export type SessionStatus = 'active' | 'closed';
export type EventSource =
  | 'manual'
  | 'qr'
  | 'ipede_confirmed'
  | 'authority_snapshot'
  | 'authority_correction';
export type CitizenEventSource = 'manual' | 'qr' | 'ipede_confirmed';
export type FreshnessStatus = 'fresh' | 'estimated' | 'stale' | 'unknown';
export type ConfidenceLabel = 'high' | 'medium' | 'low' | 'unknown' | 'conflict';
export type SnapshotCoverage = 'full_zone' | 'partial';
export type NoticeType = 'closure' | 'restriction' | 'advisory' | 'demo_info';

export interface OperatingHours {
  timezone: string;
  always_open: boolean;
  open?: string; // HH:MM
  close?: string; // HH:MM
  days?: number[]; // 0=Sun..6=Sat
}

export interface GeoJsonPolygon {
  type: 'Polygon';
  coordinates: number[][][];
}

export interface GeoJsonLineString {
  type: 'LineString';
  coordinates: number[][];
}

export type ZoneGeoJson = GeoJsonPolygon | GeoJsonLineString;

export interface Profile {
  id: string;
  display_name: string;
  role: AppRole;
  locale: string;
  created_at: string;
}

export interface Vehicle {
  id: string;
  owner_id: string;
  label: string;
  vehicle_type: VehicleType;
  is_default: boolean;
  created_at: string;
}

export interface EligibleZone {
  id: string;
  code: string;
  name: string;
  area: string;
  addressHint: string;
  geometryType: ZoneGeometryType;
  geojson: ZoneGeoJson;
  centroidLat: number;
  centroidLng: number;
  segmentBufferM: number;
  orientation: ParkingOrientation;
  legalStatus: LegalStatus;
  safetyStatus: SafetyStatus;
  approvalRef: string | null;
  accessRestrictions: string;
  operatingHours: OperatingHours;
  isDemo: boolean;
  revision: number;
  vehicleType: VehicleType;
  capacity: number;
  capacityValidated: boolean;
  estimatedOccupied: number | null;
  estimatedAvailable: number | null;
  baselineObservedAt: string | null;
  freshness: FreshnessStatus;
  confidenceLabel: ConfidenceLabel;
  conflictFlag: boolean;
  stateVersion: number;
  distanceM: number | null;
  distanceType: 'straight_line' | null;
}

export interface AuthorityZoneStateSummary {
  vehicleType: VehicleType;
  authorizedCapacity: number | null;
  estimatedCount: number | null;
  rawCount: number | null;
  baselineCount: number | null;
  baselineObservedAt: string | null;
  freshness: FreshnessStatus;
  confidenceLabel: ConfidenceLabel;
  conflictFlag: boolean;
  conflictReason: string | null;
  arrivalsAfterBaseline: number;
  departuresAfterBaseline: number;
  version: number;
}

export interface AuthorityZone {
  id: string;
  code: string;
  name: string;
  area: string;
  addressHint: string;
  geometryType: ZoneGeometryType;
  geojson: ZoneGeoJson;
  centroidLat: number;
  centroidLng: number;
  segmentBufferM: number;
  orientation: ParkingOrientation;
  legalStatus: LegalStatus;
  safetyStatus: SafetyStatus;
  approvalRef: string | null;
  accessRestrictions: string;
  operatingHours: OperatingHours;
  isPublished: boolean;
  isClosed: boolean;
  isDemo: boolean;
  revision: number;
  updatedAt: string;
  carCapacity: number;
  twoWheelerCapacity: number;
  states: AuthorityZoneStateSummary[];
}

export interface ParkingSession {
  id: string;
  user_id: string;
  vehicle_id: string;
  zone_id: string;
  zone_name?: string;
  zone_code?: string;
  zone_area?: string;
  vehicle_type: VehicleType;
  source: CitizenEventSource;
  channel: string;
  status: SessionStatus;
  started_at: string;
  ended_at: string | null;
  saved_lat: number | null;
  saved_lng: number | null;
  saved_accuracy_m: number | null;
  search_session_id: string | null;
  version: number;
}

export interface Notice {
  id: string;
  zone_id: string | null;
  area: string | null;
  notice_type: NoticeType;
  title: string;
  body: string;
  effective_from: string;
  effective_to: string | null;
  is_demo: boolean;
  created_at: string;
}

export interface ObservationRow {
  id: string;
  event_id: string;
  session_id: string | null;
  zone_id: string;
  vehicle_type: VehicleType;
  source: EventSource;
  type: 'arrival' | 'departure' | 'snapshot' | 'correction';
  channel: string;
  observed_at: string;
  received_at: string;
  evidence_summary: Record<string, unknown>;
  quality_score: string;
  status: 'accepted' | 'duplicate' | 'late_reconciled' | 'rejected';
  note: string;
}

export interface AuditLogRow {
  id: string;
  actor_id: string | null;
  entity: string;
  entity_id: string;
  action: string;
  before_summary: Record<string, unknown> | null;
  after_summary: Record<string, unknown> | null;
  reason: string;
  created_at: string;
}

export interface AuthorityAnalytics {
  windowFrom: string;
  windowTo: string;
  area: string | null;
  vehicleType: VehicleType | null;
  zones: {
    total: number;
    approved: number;
    candidate: number;
    prohibited: number;
    unverified: number;
    closed: number;
    demo: number;
  };
  freshness: {
    fresh: number;
    estimated: number;
    stale: number;
    unknown: number;
    denominator: number;
  };
  occupancy: {
    knownZoneClasses: number;
    excludedUnknownOrStale: number;
    estimatedOccupiedSum: number;
    authorizedCapacitySum: number;
  };
  conflicts: number;
  sessions: {
    active: number;
    closed: number;
    totalInWindow: number;
  };
  events: {
    arrivals: number;
    departures: number;
    snapshots: number;
    corrections: number;
    lateReconciled: number;
  };
  searchToPark: {
    sampleCount: number;
    avgSeconds: number | null;
    medianSeconds: number | null;
  };
}

export interface LocationFix {
  lat: number;
  lng: number;
  accuracyM: number;
  speedMps: number | null;
  capturedAt: number; // epoch ms
}

export interface ParkCommand {
  eventId: string;
  zoneId: string;
  vehicleId: string;
  vehicleType: VehicleType;
  source: CitizenEventSource;
  observedAt: string;
  channel?: 'app' | 'notification' | 'qr_scan' | 'qr_manual' | 'ipede_prompt';
  qrToken?: string;
  evidence?: {
    accuracyM?: number;
    dwellSeconds?: number;
    candidateZoneId?: string;
    gpsMismatchConfirmed?: boolean;
  };
  savedPosition?: { lat: number; lng: number; accuracyM?: number };
  searchSessionId?: string;
}

export interface LeaveCommand {
  eventId: string;
  sessionId: string;
  observedAt: string;
  source: 'manual' | 'ipede_confirmed';
  channel?: 'app' | 'notification' | 'ipede_prompt';
}

export interface CommandResult {
  status: 'accepted' | 'duplicate';
  observationStatus?: 'accepted' | 'late_reconciled';
  sessionId: string;
  zoneStateVersion: number;
  estimatedCount?: number | null;
  conflictFlag?: boolean;
  message?: string;
}

export interface QrResolutionResult {
  valid: boolean;
  code?: 'TOKEN_NOT_FOUND' | 'TOKEN_REVOKED';
  message?: string;
  eligible?: boolean;
  ineligibleReason?: string | null;
  isDemo?: boolean;
  zone?: {
    id: string;
    code: string;
    name: string;
    area: string;
    addressHint: string;
    legalStatus: LegalStatus;
    safetyStatus: SafetyStatus;
    accessRestrictions: string;
    operatingHours: OperatingHours;
    isClosed: boolean;
    isDemo: boolean;
    centroidLat: number;
    centroidLng: number;
    capacities: Array<{
      vehicleType: VehicleType;
      capacity: number;
      isValidated: boolean;
    }>;
  };
}
