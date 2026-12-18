// Centralized UI strings (English baseline; structured for future Marathi/Hindi localization)

export const STRINGS = {
  appName: 'ParkLink',
  tagline: "Nagpur Side-Lane Parking Intelligence Prototype",
  demoBadge: 'Demo data',
  demoBanner:
    'Demonstration dataset for Sitabuldi, Dharampeth & Sadar. Not official Nagpur municipal approval or live occupancy.',
  iotMockBanner: 'Demo UI — integration not connected',
  actions: {
    markParked: 'Mark Parked',
    leaving: 'Leaving',
    startAssistance: 'Start Parking Assistance',
    stopAssistance: 'Stop Assistance',
    scanQr: 'Scan Zone QR',
    manualQrFallback: 'Enter code manually',
    retrySync: 'Retry sync',
    refresh: 'Refresh',
    signIn: 'Sign in',
    signOut: 'Sign out',
  },
  freshness: {
    fresh: 'Fresh baseline',
    estimated: 'Estimated',
    stale: 'Stale — Unknown',
    unknown: 'Unknown occupancy',
  },
  disclaimer:
    'Availability is a partial-coverage estimate from verified baseline counts and confirmed app events — never a guaranteed or reserved space.',
  areas: ['Sitabuldi', 'Dharampeth', 'Sadar'] as const,
} as const;
