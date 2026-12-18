import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Geolocation } from '@capacitor/geolocation';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';
import type {
  LifecycleAdapter,
  LocationAdapter,
  NotificationActionId,
  NotificationAdapter,
  NotificationIntent,
  PermissionStateLabel,
  PersistenceAdapter,
  QrScannerAdapter,
} from './types';
import type { LocationFix } from '@/domain/types';

export type {
  LifecycleAdapter,
  LocationAdapter,
  NotificationActionId,
  NotificationAdapter,
  NotificationIntent,
  PermissionStateLabel,
  PersistenceAdapter,
  QrScannerAdapter,
  WidgetAdapter,
  WidgetPresentationState,
  WidgetPresentationStatus,
  WidgetSyncResult,
} from './types';

export { widgetAdapter } from './widgetPlugin';

export const isNativePlatform = (): boolean => Capacitor.isNativePlatform();

function mapPerm(status: string): PermissionStateLabel {
  if (status === 'granted') return 'granted';
  if (status === 'denied') return 'denied';
  if (status === 'prompt' || status === 'prompt-with-rationale') return 'prompt';
  return 'unavailable';
}

// ── Location Adapter (Capacitor Geolocation / Browser Geolocation) ─────────────

export const locationAdapter: LocationAdapter = {
  async checkPermission() {
    if (isNativePlatform()) {
      const res = await Geolocation.checkPermissions();
      return mapPerm(res.location);
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) return 'unavailable';
    if (navigator.permissions?.query) {
      try {
        const res = await navigator.permissions.query({ name: 'geolocation' });
        return mapPerm(res.state);
      } catch {
        return 'prompt';
      }
    }
    return 'prompt';
  },

  async requestPermission() {
    if (isNativePlatform()) {
      const res = await Geolocation.requestPermissions({ permissions: ['location'] });
      return mapPerm(res.location);
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) return 'unavailable';
    return new Promise<PermissionStateLabel>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        () => resolve('granted'),
        (err) => resolve(err.code === err.PERMISSION_DENIED ? 'denied' : 'prompt'),
        { timeout: 8000, enableHighAccuracy: true }
      );
    });
  },

  async getCurrentPosition(options = {}): Promise<LocationFix> {
    const timeout = options.timeoutMs ?? 8000;
    const enableHighAccuracy = options.enableHighAccuracy ?? true;

    if (isNativePlatform()) {
      const pos = await Geolocation.getCurrentPosition({
        enableHighAccuracy,
        timeout,
        maximumAge: 0,
      });
      return {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracyM: pos.coords.accuracy,
        speedMps: typeof pos.coords.speed === 'number' && pos.coords.speed >= 0 ? pos.coords.speed : null,
        capturedAt: pos.timestamp || Date.now(),
      };
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      throw new Error('GEOLOCATION_UNAVAILABLE');
    }

    return new Promise<LocationFix>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          resolve({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracyM: pos.coords.accuracy,
            speedMps:
              typeof pos.coords.speed === 'number' && pos.coords.speed >= 0
                ? pos.coords.speed
                : null,
            capturedAt: pos.timestamp || Date.now(),
          });
        },
        (err) => {
          if (err.code === err.PERMISSION_DENIED) reject(new Error('PERMISSION_DENIED'));
          else if (err.code === err.TIMEOUT) reject(new Error('TIMEOUT'));
          else reject(new Error('POSITION_UNAVAILABLE'));
        },
        { enableHighAccuracy, timeout, maximumAge: 0 }
      );
    });
  },
};

// ── Lifecycle Adapter (Capacitor App / browser visibilitychange) ───────────────

export const lifecycleAdapter: LifecycleAdapter = {
  async getIsActive() {
    if (isNativePlatform()) {
      const state = await App.getState();
      return state.isActive;
    }
    return typeof document === 'undefined' ? true : document.visibilityState === 'visible';
  },

  addStateChangeListener(cb) {
    if (isNativePlatform()) {
      const handlePromise = App.addListener('appStateChange', ({ isActive }) => {
        cb(isActive);
      });
      return () => {
        void handlePromise.then((h) => h.remove());
      };
    }

    const onVisibility = () => {
      cb(document.visibilityState === 'visible');
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
    };
  },
};

// ── Local Notifications Adapter (Capacitor Local Notifications) ────────────────

export const PARK_NOTIFICATION_ID = 7101;
export const LEAVE_NOTIFICATION_ID = 7102;
export const NOTICE_NOTIFICATION_ID = 7200;

let actionTypesRegistered = false;

export const notificationAdapter: NotificationAdapter = {
  async checkPermission() {
    if (isNativePlatform()) {
      const res = await LocalNotifications.checkPermissions();
      return mapPerm(res.display);
    }
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return mapPerm(Notification.permission);
    }
    return 'unavailable';
  },

  async requestPermission() {
    if (isNativePlatform()) {
      const res = await LocalNotifications.requestPermissions();
      return mapPerm(res.display);
    }
    if (typeof window !== 'undefined' && 'Notification' in window) {
      const perm = await Notification.requestPermission();
      return mapPerm(perm);
    }
    return 'unavailable';
  },

  async registerActionTypes() {
    if (!isNativePlatform() || actionTypesRegistered) return;
    await LocalNotifications.registerActionTypes({
      types: [
        {
          id: 'PARK_ACTIONS',
          actions: [
            { id: 'MARK_PARKED', title: 'Confirm Parked', foreground: true },
            { id: 'OPEN_CONFIRM', title: 'Open App', foreground: true },
          ],
        },
        {
          id: 'LEAVE_ACTIONS',
          actions: [
            { id: 'MARK_LEAVING', title: 'Leaving', foreground: true },
            { id: 'OPEN_CONFIRM', title: 'View Session', foreground: true },
          ],
        },
      ],
    });
    actionTypesRegistered = true;
  },

  async scheduleContextual({ id, title, body, actionTypeId, extra }) {
    if (!isNativePlatform()) {
      // Web fallback: non-persistent Notification only if already granted (no sensitive location)
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
        try {
          new Notification(title, { body });
        } catch {
          // Ignore browsers blocking constructor notifications
        }
      }
      return;
    }

    await this.registerActionTypes();
    await LocalNotifications.schedule({
      notifications: [
        {
          id,
          title,
          body,
          actionTypeId,
          extra,
          smallIcon: 'ic_stat_parklink',
          iconColor: '#087F76',
        },
      ],
    });
  },

  async cancel(id) {
    if (!isNativePlatform()) return;
    await LocalNotifications.cancel({ notifications: [{ id }] });
  },

  async cancelAll() {
    if (!isNativePlatform()) return;
    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length > 0) {
      await LocalNotifications.cancel({
        notifications: pending.notifications.map((n) => ({ id: n.id })),
      });
    }
  },

  addActionListener(cb) {
    if (!isNativePlatform()) return () => {};
    const handlePromise = LocalNotifications.addListener(
      'localNotificationActionPerformed',
      (event) => {
        const extra = (event.notification.extra ?? {}) as Record<string, unknown>;
        const rawAction = event.actionId;
        const actionId: NotificationActionId =
          rawAction === 'MARK_PARKED' || rawAction === 'MARK_LEAVING'
            ? rawAction
            : 'OPEN_CONFIRM';
        const intent: NotificationIntent = {
          actionId,
          sessionId: typeof extra.sessionId === 'string' ? extra.sessionId : undefined,
          zoneId: typeof extra.zoneId === 'string' ? extra.zoneId : undefined,
          userId: typeof extra.userId === 'string' ? extra.userId : undefined,
          intentId:
            typeof extra.intentId === 'string'
              ? extra.intentId
              : `${actionId}-${event.notification.id}-${Date.now()}`,
        };
        cb(intent);
      }
    );
    return () => {
      void handlePromise.then((h) => h.remove());
    };
  },
};

// ── Persistence Adapter (Capacitor Preferences / localStorage) ─────────────────

export const persistenceAdapter: PersistenceAdapter = {
  async getItem(key) {
    if (isNativePlatform()) {
      const { value } = await Preferences.get({ key });
      return value;
    }
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },

  async setItem(key, value) {
    if (isNativePlatform()) {
      await Preferences.set({ key, value });
      return;
    }
    try {
      localStorage.setItem(key, value);
    } catch {
      // Ignore quota errors
    }
  },

  async removeItem(key) {
    if (isNativePlatform()) {
      await Preferences.remove({ key });
      return;
    }
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore
    }
  },
};

// ── QR Scanner Adapter (browser html5-qrcode handles camera on both web & WebView)

export const qrScannerAdapter: QrScannerAdapter = {
  isNativeSupported: () => false,
  async scanWithNative() {
    return null;
  },
};
