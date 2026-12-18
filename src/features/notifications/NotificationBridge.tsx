import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/app/AuthContext';
import { notificationAdapter, type NotificationIntent } from '@/platform';
import { fetchActiveSession, submitLeaveCommand } from '@/services/api';

// Routes Capacitor Local Notification actions through the canonical command handler.
// Always validates actor, session identity & deduplicates repeated taps.
// Falls back safely to opening the confirmation screen when context is stale or cold-started.
export function NotificationBridge() {
  const { user, configured } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const handledIntentsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!configured) return;

    const unsub = notificationAdapter.addActionListener(async (intent: NotificationIntent) => {
      if (handledIntentsRef.current.has(intent.intentId)) return;
      handledIntentsRef.current.add(intent.intentId);

      // Verify account matches intent if userId was attached
      if (intent.userId && user?.id && intent.userId !== user.id) {
        navigate('/session');
        return;
      }

      if (intent.actionId === 'MARK_LEAVING' && user && intent.sessionId) {
        try {
          const active = await fetchActiveSession();
          if (active && active.id === intent.sessionId) {
            await submitLeaveCommand(user.id, {
              eventId: crypto.randomUUID(),
              sessionId: active.id,
              observedAt: new Date().toISOString(),
              source: 'manual',
              channel: 'notification',
            });
            await notificationAdapter.cancelAll();
            void queryClient.invalidateQueries({ queryKey: ['activeSession'] });
            void queryClient.invalidateQueries({ queryKey: ['eligibleZones'] });
            void queryClient.invalidateQueries({ queryKey: ['sessionHistory'] });
          }
        } catch {
          // Safe fallback: open session screen for manual confirmation
        }
        navigate('/session');
        return;
      }

      if (intent.actionId === 'MARK_PARKED' && intent.zoneId) {
        // Always open zone screen so user confirms explicitly through standard command path
        navigate(`/zone/${intent.zoneId}`);
        return;
      }

      navigate('/session');
    });

    return unsub;
  }, [configured, user, navigate, queryClient]);

  return null;
}
