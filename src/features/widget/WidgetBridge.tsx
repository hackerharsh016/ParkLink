import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/app/AuthContext';
import { useOffline } from '@/app/OfflineContext';
import { widgetAdapter } from '@/platform';
import { fetchActiveSession } from '@/services/api';
import {
  buildWidgetPresentationState,
  createDeepLinkDeduplicator,
  parseWidgetDeepLink,
  resolveWidgetRoute,
} from './deepLinks';

/**
 * Bridges Capacitor App deep links (`getLaunchUrl` for cold start, `appUrlOpen` for warm start)
 * and synchronizes non-sensitive presentation state to all installed Android home-screen widgets.
 *
 * Security invariants:
 * - Deep links never prove authentication or authorization.
 * - Widget taps always navigate into the standard confirmation UI (never mutate occupancy directly).
 * - Unconfirmed offline commands display as `pending`, never as completed.
 * - Logout clears widget preferences immediately.
 */
export function WidgetBridge() {
  const { configured, loading, user } = useAuth();
  const { pendingItems } = useOffline();
  const navigate = useNavigate();
  const dedupRef = useRef(createDeepLinkDeduplicator(2_000));
  const pendingLaunchUrlRef = useRef<string | null>(null);
  const authReadyRef = useRef(false);
  const isAuthenticatedRef = useRef(false);

  authReadyRef.current = !loading;
  isAuthenticatedRef.current = Boolean(user);

  const activeSessionQuery = useQuery({
    queryKey: ['activeSession', user?.id],
    enabled: configured && Boolean(user),
    queryFn: fetchActiveSession,
  });

  // Handle cold-start & warm-start deep links once auth state is known
  useEffect(() => {
    const dispatchUrl = (url: string) => {
      const parsed = parseWidgetDeepLink(url);
      if (!parsed) return;
      if (!dedupRef.current.shouldHandle(parsed.rawUrl)) return;

      if (!authReadyRef.current) {
        pendingLaunchUrlRef.current = parsed.rawUrl;
        return;
      }
      navigate(resolveWidgetRoute(parsed.action, isAuthenticatedRef.current));
    };

    void widgetAdapter.getLaunchUrl().then((url) => {
      if (url) dispatchUrl(url);
    });

    const unsub = widgetAdapter.addUrlOpenListener(dispatchUrl);
    return unsub;
  }, [navigate]);

  // Flush any deferred cold-start deep link after auth finishes loading
  useEffect(() => {
    if (loading || !pendingLaunchUrlRef.current) return;
    const url = pendingLaunchUrlRef.current;
    pendingLaunchUrlRef.current = null;
    const parsed = parseWidgetDeepLink(url);
    if (!parsed) return;
    navigate(resolveWidgetRoute(parsed.action, Boolean(user)));
  }, [loading, user, navigate]);

  // Synchronize non-sensitive presentation state to all installed Android widgets
  useEffect(() => {
    if (loading) return;
    if (!user) {
      void widgetAdapter.clearState();
      return;
    }

    const lastSyncedAtMs =
      activeSessionQuery.dataUpdatedAt > 0 ? activeSessionQuery.dataUpdatedAt : Date.now();

    const state = buildWidgetPresentationState({
      isAuthenticated: true,
      activeSession: activeSessionQuery.data ?? null,
      pendingCount: pendingItems.length,
      lastSyncedAtMs,
    });

    void widgetAdapter.syncState(state);
  }, [
    loading,
    user,
    activeSessionQuery.data,
    activeSessionQuery.dataUpdatedAt,
    pendingItems.length,
  ]);

  return null;
}
