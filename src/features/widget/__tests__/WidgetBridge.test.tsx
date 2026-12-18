import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WidgetBridge } from '../WidgetBridge';

const mocks = vi.hoisted(() => ({
  authState: {
    configured: true,
    loading: false,
    user: null as { id: string } | null,
  },
  offlineState: {
    pendingItems: [] as Array<{ eventId: string }>,
  },
  syncState: vi.fn().mockResolvedValue({ updated: true, widgetCount: 2 }),
  clearState: vi.fn().mockResolvedValue({ updated: true, widgetCount: 2 }),
  getLaunchUrl: vi.fn().mockResolvedValue(null as string | null),
  urlListener: null as null | ((url: string) => void),
  fetchActiveSession: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/app/AuthContext', () => ({
  useAuth: () => mocks.authState,
}));

vi.mock('@/app/OfflineContext', () => ({
  useOffline: () => mocks.offlineState,
}));

vi.mock('@/services/api', () => ({
  fetchActiveSession: () => mocks.fetchActiveSession(),
}));

vi.mock('@/platform', () => ({
  widgetAdapter: {
    isSupported: () => true,
    syncState: mocks.syncState,
    clearState: mocks.clearState,
    getLaunchUrl: mocks.getLaunchUrl,
    addUrlOpenListener: (cb: (url: string) => void) => {
      mocks.urlListener = cb;
      return () => {
        mocks.urlListener = null;
      };
    },
  },
}));

function LocationSpy({ onChange }: { onChange: (val: string) => void }) {
  const loc = useLocation();
  onChange(`${loc.pathname}${loc.search}`);
  return null;
}

function renderBridge() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let current = '/';
  const utils = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/']}>
        <LocationSpy onChange={(v) => (current = v)} />
        <WidgetBridge />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...utils, getLocation: () => current };
}

describe('WidgetBridge (cold start, warm start, auth & state sync)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authState = { configured: true, loading: false, user: null };
    mocks.offlineState = { pendingItems: [] };
    mocks.getLaunchUrl.mockResolvedValue(null);
    mocks.fetchActiveSession.mockResolvedValue(null);
    mocks.urlListener = null;
  });

  it('clears widget state when unauthenticated (logout safety)', async () => {
    renderBridge();
    await waitFor(() => {
      expect(mocks.clearState).toHaveBeenCalledTimes(1);
    });
    expect(mocks.syncState).not.toHaveBeenCalled();
  });

  it('cold start: routes unauthenticated Mark Parked deep link to /auth with preserved workflow', async () => {
    mocks.getLaunchUrl.mockResolvedValue('parklink://widget/park');
    const { getLocation } = renderBridge();

    await waitFor(() => {
      expect(getLocation()).toBe('/auth?next=%2F&widgetAction=park');
    });
  });

  it('warm start: routes authenticated Leaving deep link to /session?widgetAction=leave and deduplicates repeats', async () => {
    mocks.authState = { configured: true, loading: false, user: { id: 'u1' } };
    mocks.fetchActiveSession.mockResolvedValue({
      id: 's1',
      user_id: 'u1',
      vehicle_id: 'v1',
      zone_id: 'z1',
      zone_name: 'Sitabuldi Modi No. 3 Lane (Demo)',
      zone_code: 'SB-DEMO-01',
      zone_area: 'Sitabuldi',
      vehicle_type: 'car',
      source: 'manual',
      channel: 'app',
      status: 'active',
      started_at: new Date().toISOString(),
      ended_at: null,
      saved_lat: null,
      saved_lng: null,
      saved_accuracy_m: null,
      search_session_id: null,
      version: 1,
    });

    const { getLocation } = renderBridge();

    await waitFor(() => {
      expect(mocks.syncState).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'parked',
          zoneCode: 'SB-DEMO-01',
        })
      );
    });

    // Warm start event
    mocks.urlListener?.('parklink://widget/leave');
    await waitFor(() => {
      expect(getLocation()).toBe('/session?widgetAction=leave');
    });

    // Duplicate ignored; invalid deep link ignored
    mocks.urlListener?.('parklink://widget/leave');
    mocks.urlListener?.('https://evil.example/widget/park');
    expect(getLocation()).toBe('/session?widgetAction=leave');
  });

  it('syncs pending status when offline commands are queued', async () => {
    mocks.authState = { configured: true, loading: false, user: { id: 'u1' } };
    mocks.offlineState = { pendingItems: [{ eventId: 'evt-1' }] };

    renderBridge();

    await waitFor(() => {
      expect(mocks.syncState).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'pending',
          pendingCount: 1,
        })
      );
    });
  });
});
