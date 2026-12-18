import { describe, expect, it } from 'vitest';
import type { ParkingSession } from '@/domain/types';
import {
  buildWidgetPresentationState,
  createDeepLinkDeduplicator,
  parseWidgetDeepLink,
  resolveWidgetRoute,
  sanitizeInternalNextPath,
} from '../deepLinks';

const SAMPLE_SESSION: ParkingSession = {
  id: 'sess-secret-uuid-1234',
  user_id: 'user-secret-uuid-5678',
  vehicle_id: 'veh-secret-uuid-9999',
  zone_id: 'zone-uuid-0001',
  zone_name: 'West High Court Lane B (Demo)',
  zone_code: 'DH-DEMO-01',
  zone_area: 'Dharampeth',
  vehicle_type: 'car',
  source: 'manual',
  channel: 'app',
  status: 'active',
  started_at: '2026-12-18T12:00:00.000Z',
  ended_at: null,
  saved_lat: 21.1406,
  saved_lng: 79.0601,
  saved_accuracy_m: 6,
  search_session_id: null,
  version: 2,
};

describe('Widget deep-link parsing & security', () => {
  it('parses valid park, leave, and open widget deep links', () => {
    expect(parseWidgetDeepLink('parklink://widget/park')?.action).toBe('park');
    expect(parseWidgetDeepLink('parklink://widget/leave')?.action).toBe('leave');
    expect(parseWidgetDeepLink('parklink://widget/open')?.action).toBe('open');
    expect(parseWidgetDeepLink('parklink://widget/park/')?.action).toBe('park');
    expect(parseWidgetDeepLink('parklink://widget/leave?ref=home')?.action).toBe('leave');
    expect(parseWidgetDeepLink('parklink://widget')?.action).toBe('open');
  });

  it('rejects invalid schemes, foreign hosts, unknown actions, and malformed strings', () => {
    expect(parseWidgetDeepLink(null)).toBeNull();
    expect(parseWidgetDeepLink('')).toBeNull();
    expect(parseWidgetDeepLink('not a url')).toBeNull();
    expect(parseWidgetDeepLink('https://evil.example/park')).toBeNull();
    expect(parseWidgetDeepLink('javascript:alert(1)')).toBeNull();
    expect(parseWidgetDeepLink('parklink://other/park')).toBeNull();
    expect(parseWidgetDeepLink('parklink://widget/delete-all')).toBeNull();
    expect(parseWidgetDeepLink('parklink://widget/authority')).toBeNull();
  });

  it('routes unauthenticated widget actions through /auth while preserving intended workflow', () => {
    expect(resolveWidgetRoute('park', false)).toBe('/auth?next=%2F&widgetAction=park');
    expect(resolveWidgetRoute('leave', false)).toBe('/auth?next=%2Fsession&widgetAction=leave');
    expect(resolveWidgetRoute('open', false)).toBe('/auth?next=%2F');
  });

  it('routes authenticated widget actions to existing confirmation workflows', () => {
    expect(resolveWidgetRoute('park', true)).toBe('/?widgetAction=park');
    expect(resolveWidgetRoute('leave', true)).toBe('/session?widgetAction=leave');
    expect(resolveWidgetRoute('open', true)).toBe('/');
  });

  it('sanitizes ?next= redirect targets against open redirects', () => {
    expect(sanitizeInternalNextPath('/session')).toBe('/session');
    expect(sanitizeInternalNextPath('/zone/abc-123')).toBe('/zone/abc-123');
    expect(sanitizeInternalNextPath('https://evil.example')).toBe('/');
    expect(sanitizeInternalNextPath('//evil.example')).toBe('/');
    expect(sanitizeInternalNextPath('/authority/zones')).toBe('/');
  });

  it('suppresses duplicate deep-link replays within the sliding window', () => {
    const dedup = createDeepLinkDeduplicator(2_000);
    expect(dedup.shouldHandle('parklink://widget/park', 10_000)).toBe(true);
    expect(dedup.shouldHandle('parklink://widget/park', 10_500)).toBe(false);
    expect(dedup.shouldHandle('PARKLINK://WIDGET/PARK', 11_500)).toBe(false);
    // Different action is allowed immediately
    expect(dedup.shouldHandle('parklink://widget/leave', 11_600)).toBe(true);
    // Same action after window expires is allowed again
    expect(dedup.shouldHandle('parklink://widget/leave', 14_000)).toBe(true);
  });
});

describe('Widget presentation state builder (non-sensitive only)', () => {
  const baseMs = Date.parse('2026-12-18T12:10:00.000Z');

  it('produces unauthenticated state when logged out', () => {
    const s = buildWidgetPresentationState({
      isAuthenticated: false,
      activeSession: SAMPLE_SESSION,
      pendingCount: 2,
      lastSyncedAtMs: baseMs,
      nowMs: baseMs,
    });
    expect(s.status).toBe('unauthenticated');
    expect(s.zoneName).toBe('');
    expect(s.pendingCount).toBe(0);
    expect(s.updatedAtMs).toBe(0);
  });

  it('displays pending (never completed!) when offline commands are queued', () => {
    const s = buildWidgetPresentationState({
      isAuthenticated: true,
      activeSession: null,
      pendingCount: 1,
      lastSyncedAtMs: baseMs,
      nowMs: baseMs,
    });
    expect(s.status).toBe('pending');
    expect(s.pendingCount).toBe(1);
    expect(s.subtitle).toMatch(/queued offline/i);
  });

  it('displays parked state with zone info and strips all secrets/UUIDs/GPS', () => {
    const s = buildWidgetPresentationState({
      isAuthenticated: true,
      activeSession: SAMPLE_SESSION,
      pendingCount: 0,
      lastSyncedAtMs: baseMs,
      nowMs: baseMs + 60_000,
    });
    expect(s.status).toBe('parked');
    expect(s.zoneName).toBe('West High Court Lane B (Demo)');
    expect(s.zoneCode).toBe('DH-DEMO-01');
    expect(s.startedAtLabel).not.toBe('');

    const serialized = JSON.stringify(s);
    expect(serialized).not.toContain(SAMPLE_SESSION.id);
    expect(serialized).not.toContain(SAMPLE_SESSION.user_id);
    expect(serialized).not.toContain(SAMPLE_SESSION.vehicle_id);
    expect(serialized).not.toContain('21.1406');
    expect(serialized).not.toContain('79.0601');
    expect(serialized).not.toContain('service_role');
  });

  it('marks cached parked state stale after 15 minutes', () => {
    const s = buildWidgetPresentationState({
      isAuthenticated: true,
      activeSession: SAMPLE_SESSION,
      pendingCount: 0,
      lastSyncedAtMs: baseMs,
      nowMs: baseMs + 16 * 60_000,
    });
    expect(s.status).toBe('stale');
    expect(s.subtitle).toMatch(/stale/i);
  });

  it('produces idle state when authenticated with no active session', () => {
    const s = buildWidgetPresentationState({
      isAuthenticated: true,
      activeSession: null,
      pendingCount: 0,
      lastSyncedAtMs: baseMs,
      nowMs: baseMs,
    });
    expect(s.status).toBe('idle');
    expect(s.zoneName).toBe('');
  });
});
