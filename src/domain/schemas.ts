import { z } from 'zod';

export const VehicleTypeSchema = z.enum(['car', 'two_wheeler']);
export const LegalStatusSchema = z.enum(['approved', 'candidate', 'prohibited', 'unverified']);
export const SafetyStatusSchema = z.enum(['safe', 'caution', 'unsafe', 'unassessed']);
export const ParkingOrientationSchema = z.enum(['parallel', 'perpendicular', 'angled', 'lot']);

export const OperatingHoursSchema = z.object({
  timezone: z.string().min(1).default('Asia/Kolkata'),
  always_open: z.boolean().default(true),
  open: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  close: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  days: z.array(z.number().int().min(0).max(6)).optional(),
});

export const ParkCommandSchema = z.object({
  eventId: z.string().uuid(),
  zoneId: z.string().uuid(),
  vehicleId: z.string().uuid(),
  vehicleType: VehicleTypeSchema,
  source: z.enum(['manual', 'qr', 'ipede_confirmed']),
  observedAt: z.string().datetime({ offset: true }),
  channel: z.enum(['app', 'notification', 'qr_scan', 'qr_manual', 'ipede_prompt']).optional(),
  qrToken: z.string().min(6).max(64).optional(),
  evidence: z
    .object({
      accuracyM: z.number().min(0).max(5000).optional(),
      dwellSeconds: z.number().int().min(0).max(86400).optional(),
      candidateZoneId: z.string().max(64).optional(),
      gpsMismatchConfirmed: z.boolean().optional(),
    })
    .optional(),
  savedPosition: z
    .object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      accuracyM: z.number().min(0).max(5000).optional(),
    })
    .optional(),
  searchSessionId: z.string().uuid().optional(),
});

export const LeaveCommandSchema = z.object({
  eventId: z.string().uuid(),
  sessionId: z.string().uuid(),
  observedAt: z.string().datetime({ offset: true }),
  source: z.enum(['manual', 'ipede_confirmed']),
  channel: z.enum(['app', 'notification', 'ipede_prompt']).optional(),
});

export const SnapshotFormSchema = z.object({
  zoneId: z.string().uuid('Select a valid parking zone'),
  vehicleType: VehicleTypeSchema,
  count: z.number().int().min(0, 'Count cannot be negative').max(5000),
  coverage: z.enum(['full_zone', 'partial']),
  observedAt: z.string().datetime({ offset: true }),
  reason: z.string().trim().min(3, 'Provide a short reason').max(400),
  isCorrection: z.boolean().default(false),
});

export const ZoneFormSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_-]{3,24}$/, 'Code must be 3–24 uppercase letters, digits, _ or -'),
  name: z.string().trim().min(2, 'Zone name required').max(120),
  area: z.string().trim().min(2, 'Area required').max(60),
  addressHint: z.string().trim().max(240).default(''),
  orientation: ParkingOrientationSchema,
  legalStatus: LegalStatusSchema,
  safetyStatus: SafetyStatusSchema,
  approvalRef: z.string().trim().max(120).optional(),
  accessRestrictions: z.string().trim().max(300).default(''),
  segmentBufferM: z.number().min(1).max(25).default(4),
  carCapacity: z.number().int().min(0).max(5000),
  twoWheelerCapacity: z.number().int().min(0).max(5000),
  isPublished: z.boolean(),
  isDemo: z.boolean().default(true),
  reason: z.string().trim().min(3).max(300).default('Authority zone update'),
});

export const QrTokenInputSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^PKL-[A-Z0-9-]{4,32}$/, 'Enter a ParkLink zone code starting with PKL-');

export const NoticeFormSchema = z.object({
  zoneId: z.string().uuid().nullable().optional(),
  area: z.string().trim().max(60).nullable().optional(),
  noticeType: z.enum(['closure', 'restriction', 'advisory', 'demo_info']),
  title: z.string().trim().min(3).max(140),
  body: z.string().trim().min(3).max(1000),
  effectiveTo: z.string().datetime({ offset: true }).nullable().optional(),
});

export const IotDemoDeviceSchema = z.object({
  name: z.string().trim().min(2, 'Device name is required').max(60),
  deviceType: z.enum(['camera_lpr', 'overhead_sensor', 'lane_counter']),
  protocol: z.enum(['RTSP', 'ONVIF', 'MQTT']),
  endpointPreview: z.string().trim().min(3, 'Enter a mock placeholder URI').max(120),
  zoneLabel: z.string().trim().min(2, 'Select a demo zone label').max(80),
});
