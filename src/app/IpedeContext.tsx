import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getAppEnv } from '@/domain/env';
import type { EligibleZone, LocationFix, ParkingSession } from '@/domain/types';
import { SamplingScheduler } from '@/features/ipede/scheduler';
import { buildSimulatedArrivalTrace } from '@/features/ipede/simulatedTraces';
import {
  createInitialIpedeState,
  DEFAULT_IPEDE_CONFIG,
  ipedeReducer,
  type IpedeMachineState,
} from '@/features/ipede/stateMachine';
import {
  lifecycleAdapter,
  locationAdapter,
  notificationAdapter,
  PARK_NOTIFICATION_ID,
  persistenceAdapter,
  type PermissionStateLabel,
} from '@/platform';
import { useAuth } from './AuthContext';

const CONSENT_KEY_PREFIX = 'parklink_ipede_consent_';
const ASSISTANCE_STATE_PREFIX = 'parklink_ipede_state_';

interface IpedeContextValue {
  machine: IpedeMachineState;
  consentGranted: boolean;
  setConsentGranted: (granted: boolean) => Promise<void>;
  locationPermission: PermissionStateLabel;
  notificationPermission: PermissionStateLabel;
  refreshPermissions: () => Promise<void>;
  requestLocationPermission: () => Promise<PermissionStateLabel>;
  requestNotificationPermission: () => Promise<PermissionStateLabel>;
  startAssistance: (zones: EligibleZone[]) => Promise<void>;
  stopAssistance: (reason?: string) => void;
  dismissCandidate: () => void;
  syncServerSession: (session: ParkingSession | null) => void;
  updateEligibleZones: (zones: EligibleZone[]) => void;
  simulationEnabled: boolean;
  runSimulatedArrivalTrace: (zones: EligibleZone[]) => void;
}

const IpedeContext = createContext<IpedeContextValue | null>(null);

export function IpedeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [machine, dispatch] = useReducer(
    (state: IpedeMachineState, action: Parameters<typeof ipedeReducer>[1]) =>
      ipedeReducer(state, action, DEFAULT_IPEDE_CONFIG),
    undefined,
    createInitialIpedeState
  );
  const [consentGranted, setConsentState] = useState(false);
  const [locationPermission, setLocationPermission] = useState<PermissionStateLabel>('prompt');
  const [notificationPermission, setNotificationPermission] = useState<PermissionStateLabel>('prompt');

  const zonesRef = useRef<EligibleZone[]>([]);
  const schedulerRef = useRef<SamplingScheduler | null>(null);
  const simulationEnabled = getAppEnv().enableDemoSimulation;
  const userKey = user?.id ?? 'anon';

  const refreshPermissions = useCallback(async () => {
    const [loc, notif] = await Promise.all([
      locationAdapter.checkPermission(),
      notificationAdapter.checkPermission(),
    ]);
    setLocationPermission(loc);
    setNotificationPermission(notif);
  }, []);

  useEffect(() => {
    void refreshPermissions();
    void notificationAdapter.registerActionTypes();
  }, [refreshPermissions]);

  // Load persisted consent per account
  useEffect(() => {
    void persistenceAdapter.getItem(`${CONSENT_KEY_PREFIX}${userKey}`).then((val) => {
      setConsentState(val === 'true');
    });
    // Reset IPEDE machine on account change to guarantee isolation
    schedulerRef.current?.stop();
    dispatch({ type: 'STOP_ASSISTANCE' });
  }, [userKey]);

  const setConsentGranted = useCallback(
    async (granted: boolean) => {
      setConsentState(granted);
      await persistenceAdapter.setItem(`${CONSENT_KEY_PREFIX}${userKey}`, String(granted));
      if (!granted) {
        schedulerRef.current?.stop();
        dispatch({ type: 'STOP_ASSISTANCE', reason: 'Assistance consent withdrawn.' });
      }
    },
    [userKey]
  );

  // Persist minimal assistance metadata locally (NO raw GPS trail persisted)
  useEffect(() => {
    const summary = {
      assistanceId: machine.assistanceId,
      state: machine.state,
      startedAt: machine.startedAt,
      expiresAt: machine.expiresAt,
      candidateZoneId: machine.candidate?.zoneId ?? null,
    };
    void persistenceAdapter.setItem(
      `${ASSISTANCE_STATE_PREFIX}${userKey}`,
      JSON.stringify(summary)
    );
  }, [machine.assistanceId, machine.state, machine.startedAt, machine.expiresAt, machine.candidate?.zoneId, userKey]);

  // Notify citizen when candidate arrives (contextual local notification)
  const lastCandidateIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (machine.candidate && machine.candidate.kind === 'arrival') {
      const key = `${machine.candidate.zoneId}-${machine.candidate.createdAt}`;
      if (lastCandidateIdRef.current !== key) {
        lastCandidateIdRef.current = key;
        void notificationAdapter.scheduleContextual({
          id: PARK_NOTIFICATION_ID,
          title: 'Possible parking detected',
          body: `Confirm Parked at ${machine.candidate.zoneName} (${machine.candidate.zoneCode}).`,
          actionTypeId: 'PARK_ACTIONS',
          extra: {
            zoneId: machine.candidate.zoneId,
            userId: user?.id ?? '',
            intentId: key,
          },
        });
      }
    }
  }, [machine.candidate, user?.id]);

  // Periodic candidate/assistance expiry tick
  useEffect(() => {
    const id = window.setInterval(() => {
      dispatch({ type: 'TICK_EXPIRY', now: Date.now() });
    }, 10_000);
    return () => window.clearInterval(id);
  }, []);

  // Pause sampling on app background / screen lock; resume on foreground
  useEffect(() => {
    const unsubscribe = lifecycleAdapter.addStateChangeListener((isActive) => {
      if (!isActive) {
        schedulerRef.current?.stop();
        dispatch({
          type: 'PAUSE_ASSISTANCE',
          reason: 'Detection paused while app is inactive or screen is locked.',
        });
      } else {
        dispatch({ type: 'RESUME_ASSISTANCE', now: Date.now() });
        if (schedulerRef.current && machine.assistanceId) {
          schedulerRef.current.start();
        }
      }
    });
    return unsubscribe;
  }, [machine.assistanceId]);

  // Clean up scheduler on unmount
  useEffect(() => {
    return () => {
      schedulerRef.current?.stop();
    };
  }, []);

  const requestLocationPermission = useCallback(async () => {
    const res = await locationAdapter.requestPermission();
    setLocationPermission(res);
    return res;
  }, []);

  const requestNotificationPermission = useCallback(async () => {
    const res = await notificationAdapter.requestPermission();
    setNotificationPermission(res);
    return res;
  }, []);

  const updateEligibleZones = useCallback((zones: EligibleZone[]) => {
    zonesRef.current = zones;
  }, []);

  const syncServerSession = useCallback((session: ParkingSession | null) => {
    dispatch({
      type: 'SYNC_SERVER_SESSION',
      sessionId: session?.id ?? null,
      zoneId: session?.zone_id ?? null,
      savedPosition:
        session?.saved_lat != null && session?.saved_lng != null
          ? { lat: session.saved_lat, lng: session.saved_lng }
          : null,
    });
  }, []);

  const stopAssistance = useCallback((reason?: string) => {
    schedulerRef.current?.stop();
    dispatch({ type: 'STOP_ASSISTANCE', reason });
  }, []);

  const startAssistance = useCallback(
    async (zones: EligibleZone[]) => {
      zonesRef.current = zones;
      if (!consentGranted) {
        await setConsentGranted(true);
      }

      const perm = await locationAdapter.requestPermission();
      setLocationPermission(perm);
      if (perm !== 'granted') {
        dispatch({ type: 'SET_PERMISSION_DENIED' });
        return;
      }

      schedulerRef.current?.stop();
      dispatch({
        type: 'START_ASSISTANCE',
        assistanceId: crypto.randomUUID(),
        now: Date.now(),
      });

      const scheduler = new SamplingScheduler({
        targetIntervalMs: DEFAULT_IPEDE_CONFIG.targetIntervalMs,
        timeoutMs: DEFAULT_IPEDE_CONFIG.requestTimeoutMs,
        getFix: (timeoutMs) =>
          locationAdapter.getCurrentPosition({ timeoutMs, enableHighAccuracy: true }),
        onFix: (fix: LocationFix) => {
          dispatch({
            type: 'FIX_RECEIVED',
            fix,
            now: Date.now(),
            zones: zonesRef.current,
          });
        },
        onError: (err, retryMs) => {
          if (err.message === 'PERMISSION_DENIED') {
            setLocationPermission('denied');
            dispatch({ type: 'SET_PERMISSION_DENIED' });
          } else {
            dispatch({
              type: 'SET_ERROR',
              message: `Location sample unavailable (${err.message}). Retrying in ${Math.round(
                (retryMs ?? 10000) / 1000
              )}s.`,
            });
          }
        },
      });
      schedulerRef.current = scheduler;
      scheduler.start();
    },
    [consentGranted, setConsentGranted]
  );

  const dismissCandidate = useCallback(() => {
    dispatch({ type: 'DISMISS_CANDIDATE' });
  }, []);

  // Explicitly labeled simulated replay ONLY when VITE_ENABLE_DEMO_SIMULATION=true
  const runSimulatedArrivalTrace = useCallback(
    (zones: EligibleZone[]) => {
      if (!simulationEnabled) return;
      zonesRef.current = zones;
      schedulerRef.current?.stop();
      const startMs = Date.now() - 75_000;
      const trace = buildSimulatedArrivalTrace(startMs);
      dispatch({
        type: 'START_ASSISTANCE',
        assistanceId: `sim-${crypto.randomUUID()}`,
        now: startMs,
        expiresAt: Date.now() + 20 * 60_000,
      });
      for (const fix of trace) {
        dispatch({
          type: 'FIX_RECEIVED',
          fix,
          now: fix.capturedAt + 1_000,
          zones,
          isSimulated: true,
        });
      }
    },
    [simulationEnabled]
  );

  return (
    <IpedeContext.Provider
      value={{
        machine,
        consentGranted,
        setConsentGranted,
        locationPermission,
        notificationPermission,
        refreshPermissions,
        requestLocationPermission,
        requestNotificationPermission,
        startAssistance,
        stopAssistance,
        dismissCandidate,
        syncServerSession,
        updateEligibleZones,
        simulationEnabled,
        runSimulatedArrivalTrace,
      }}
    >
      {children}
    </IpedeContext.Provider>
  );
}

export function useIpede(): IpedeContextValue {
  const ctx = useContext(IpedeContext);
  if (!ctx) throw new Error('useIpede must be used inside IpedeProvider');
  return ctx;
}
