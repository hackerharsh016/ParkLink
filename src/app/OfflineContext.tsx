import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { flushOfflineQueue } from '@/services/api';
import { listQueuedCommands, type QueuedCommandItem } from '@/services/offlineQueue';
import { getSupabaseClient } from '@/services/supabase';
import { useAuth } from './AuthContext';

interface OfflineContextValue {
  online: boolean;
  pendingItems: QueuedCommandItem[];
  syncing: boolean;
  lastSyncSummary: string | null;
  triggerSync: () => Promise<void>;
  refreshQueue: () => Promise<void>;
}

const OfflineContext = createContext<OfflineContextValue | null>(null);

export function OfflineProvider({ children }: { children: ReactNode }) {
  const { user, configured } = useAuth();
  const queryClient = useQueryClient();
  const [online, setOnline] = useState(
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [pendingItems, setPendingItems] = useState<QueuedCommandItem[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncSummary, setLastSyncSummary] = useState<string | null>(null);

  const refreshQueue = useCallback(async () => {
    if (!user?.id) {
      setPendingItems([]);
      return;
    }
    const items = await listQueuedCommands(user.id);
    setPendingItems(items);
  }, [user?.id]);

  const triggerSync = useCallback(async () => {
    if (!user?.id || !configured || syncing) return;
    setSyncing(true);
    try {
      const res = await flushOfflineQueue(user.id);
      await refreshQueue();
      if (res.synced > 0) {
        setLastSyncSummary(`Synced ${res.synced} pending action(s).`);
        void queryClient.invalidateQueries({ queryKey: ['activeSession'] });
        void queryClient.invalidateQueries({ queryKey: ['eligibleZones'] });
        void queryClient.invalidateQueries({ queryKey: ['sessionHistory'] });
      } else if (res.conflicts > 0) {
        setLastSyncSummary(`${res.conflicts} action(s) need attention.`);
      }
    } finally {
      setSyncing(false);
    }
  }, [user?.id, configured, syncing, refreshQueue, queryClient]);

  useEffect(() => {
    void refreshQueue();
  }, [refreshQueue]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      void triggerSync();
      void queryClient.invalidateQueries({ queryKey: ['eligibleZones'] });
      void queryClient.invalidateQueries({ queryKey: ['activeSession'] });
    };
    const onOffline = () => setOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [triggerSync, queryClient]);

  // Realtime subscription for sanitized public zone_state & notices (SRS FR-27)
  useEffect(() => {
    if (!configured) return;
    const sb = getSupabaseClient();
    if (!sb) return;

    const channel = sb
      .channel('parklink-public-state')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'zone_state' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['eligibleZones'] });
          void queryClient.invalidateQueries({ queryKey: ['liveZoneStates'] });
          void queryClient.invalidateQueries({ queryKey: ['publicActiveCounts'] });
          void queryClient.invalidateQueries({ queryKey: ['authorityZones'] });
          void queryClient.invalidateQueries({ queryKey: ['authoritySessions'] });
          void queryClient.invalidateQueries({ queryKey: ['authorityAnalytics'] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notices' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['notices'] });
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          void queryClient.invalidateQueries({ queryKey: ['eligibleZones'] });
        }
      });

    return () => {
      void sb.removeChannel(channel);
    };
  }, [configured, queryClient]);

  return (
    <OfflineContext.Provider
      value={{
        online,
        pendingItems,
        syncing,
        lastSyncSummary,
        triggerSync,
        refreshQueue,
      }}
    >
      {children}
    </OfflineContext.Provider>
  );
}

export function useOffline(): OfflineContextValue {
  const ctx = useContext(OfflineContext);
  if (!ctx) throw new Error('useOffline must be used inside OfflineProvider');
  return ctx;
}
