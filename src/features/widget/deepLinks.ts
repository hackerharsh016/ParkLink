import { formatIstTimestamp } from '@/domain/geo';
import type { ParkingSession } from '@/domain/types';
import type { WidgetPresentationState } from '@/platform/types';

export type WidgetAction = 'park' | 'leave' | 'open';

export interface ParsedWidgetDeepLink {
  action: WidgetAction;
  rawUrl: string;
}

const WIDGET_SCHEME = 'parklink:';
const WIDGET_HOST = 'widget';
const STALE_THRESHOLD_MS = 15 * 60 * 1000;

/**
 * Strictly parse ParkLink widget deep links.
 * Rejects arbitrary schemes, foreign hosts, and unknown paths.
 * NOTE: A valid deep link NEVER proves authentication or authorization.
 */
export function parseWidgetDeepLink(rawUrl: string | null | undefined): ParsedWidgetDeepLink | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol.toLowerCase() !== WIDGET_SCHEME) return null;
  if (parsed.hostname.toLowerCase() !== WIDGET_HOST) return null;

  const cleanPath = parsed.pathname.replace(/\/+$/, '').toLowerCase();
  if (cleanPath === '/park') return { action: 'park', rawUrl: trimmed };
  if (cleanPath === '/leave') return { action: 'leave', rawUrl: trimmed };
  if (cleanPath === '/open' || cleanPath === '') return { action: 'open', rawUrl: trimmed };

  return null;
}

/** Resolve safe in-app redirect path for a widget action, preserving auth requirement. */
export function resolveWidgetRoute(action: WidgetAction, isAuthenticated: boolean): string {
  if (!isAuthenticated) {
    const next = action === 'leave' ? '/session' : '/';
    const params = new URLSearchParams({ next });
    if (action === 'park' || action === 'leave') {
      params.set('widgetAction', action);
    }
    return `/auth?${params.toString()}`;
  }

  if (action === 'park') return '/?widgetAction=park';
  if (action === 'leave') return '/session?widgetAction=leave';
  return '/';
}

/** Validate `?next=` redirect targets so auth redirects can never leave the app origin. */
export function sanitizeInternalNextPath(nextPath: string | null | undefined): string {
  if (!nextPath) return '/';
  const trimmed = nextPath.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return '/';
  if (trimmed === '/session' || trimmed === '/history' || trimmed === '/scan' || trimmed === '/') {
    return trimmed;
  }
  if (/^\/zone\/[a-zA-Z0-9-]+$/.test(trimmed)) return trimmed;
  return '/';
}

/**
 * Simple sliding-window deduplicator preventing double handling when Android replays
 * the same launch URL across warm-start, cold-start, or React StrictMode double effects.
 */
export function createDeepLinkDeduplicator(windowMs = 2_000) {
  let lastKey: string | null = null;
  let lastAtMs = 0;

  return {
    shouldHandle(url: string, nowMs = Date.now()): boolean {
      const normalized = url.trim().toLowerCase();
      if (lastKey === normalized && nowMs - lastAtMs < windowMs) {
        return false;
      }
      lastKey = normalized;
      lastAtMs = nowMs;
      return true;
    },
    reset() {
      lastKey = null;
      lastAtMs = 0;
    },
  };
}

/**
 * Build strictly non-sensitive presentation state for SharedPreferences / RemoteViews.
 * Never includes auth tokens, Supabase keys, session UUIDs, user UUIDs, or GPS coordinates.
 */
export function buildWidgetPresentationState(params: {
  isAuthenticated: boolean;
  activeSession: ParkingSession | null | undefined;
  pendingCount: number;
  lastSyncedAtMs: number;
  nowMs?: number;
}): WidgetPresentationState {
  const nowMs = params.nowMs ?? Date.now();
  const updatedAtMs = params.lastSyncedAtMs > 0 ? params.lastSyncedAtMs : nowMs;
  const updatedAtLabel = formatIstTimestamp(new Date(updatedAtMs).toISOString());

  if (!params.isAuthenticated) {
    return {
      status: 'unauthenticated',
      zoneName: '',
      zoneCode: '',
      startedAtLabel: '',
      updatedAtLabel: '',
      updatedAtMs: 0,
      subtitle: 'Sign in to sync parking status',
      pendingCount: 0,
    };
  }

  // Unconfirmed offline commands must NEVER be displayed as completed!
  if (params.pendingCount > 0) {
    return {
      status: 'pending',
      zoneName: params.activeSession?.zone_name ?? '',
      zoneCode: params.activeSession?.zone_code ?? '',
      startedAtLabel: params.activeSession?.started_at
        ? formatIstTimestamp(params.activeSession.started_at)
        : '',
      updatedAtLabel,
      updatedAtMs,
      subtitle: 'Action queued offline — open app to confirm',
      pendingCount: params.pendingCount,
    };
  }

  if (params.activeSession) {
    const isStale = nowMs - updatedAtMs > STALE_THRESHOLD_MS;
    return {
      status: isStale ? 'stale' : 'parked',
      zoneName: params.activeSession.zone_name ?? params.activeSession.zone_code ?? 'Active Zone',
      zoneCode: params.activeSession.zone_code ?? '',
      startedAtLabel: formatIstTimestamp(params.activeSession.started_at),
      updatedAtLabel,
      updatedAtMs,
      subtitle: isStale
        ? 'Status may be stale — open to verify'
        : 'Tap Leaving to confirm departure',
      pendingCount: 0,
    };
  }

  return {
    status: 'idle',
    zoneName: '',
    zoneCode: '',
    startedAtLabel: '',
    updatedAtLabel,
    updatedAtMs,
    subtitle: 'Tap Mark Parked to find a zone',
    pendingCount: 0,
  };
}
