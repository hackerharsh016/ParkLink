import type { LocationFix } from '@/domain/types';

export type PermissionStateLabel = 'granted' | 'denied' | 'prompt' | 'unavailable';

export interface LocationAdapter {
  checkPermission(): Promise<PermissionStateLabel>;
  requestPermission(): Promise<PermissionStateLabel>;
  getCurrentPosition(options?: { timeoutMs?: number; enableHighAccuracy?: boolean }): Promise<LocationFix>;
}

export interface LifecycleAdapter {
  getIsActive(): Promise<boolean>;
  addStateChangeListener(cb: (isActive: boolean) => void): () => void;
}

export type NotificationActionId = 'MARK_PARKED' | 'MARK_LEAVING' | 'OPEN_CONFIRM';

export interface NotificationIntent {
  actionId: NotificationActionId;
  sessionId?: string;
  zoneId?: string;
  userId?: string;
  intentId: string;
}

export interface NotificationAdapter {
  checkPermission(): Promise<PermissionStateLabel>;
  requestPermission(): Promise<PermissionStateLabel>;
  registerActionTypes(): Promise<void>;
  scheduleContextual(params: {
    id: number;
    title: string;
    body: string;
    actionTypeId: 'PARK_ACTIONS' | 'LEAVE_ACTIONS';
    extra: Record<string, string>;
  }): Promise<void>;
  cancel(id: number): Promise<void>;
  cancelAll(): Promise<void>;
  addActionListener(cb: (intent: NotificationIntent) => void): () => void;
}

export interface PersistenceAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface QrScannerAdapter {
  isNativeSupported(): boolean;
  scanWithNative(): Promise<string | null>;
}

export type WidgetPresentationStatus =
  | 'unauthenticated'
  | 'idle'
  | 'parked'
  | 'pending'
  | 'stale';

/** Strictly non-sensitive presentation payload for the Android home-screen widget. */
export interface WidgetPresentationState {
  status: WidgetPresentationStatus;
  zoneName: string;
  zoneCode: string;
  startedAtLabel: string;
  updatedAtLabel: string;
  updatedAtMs: number;
  subtitle: string;
  pendingCount: number;
}

export interface WidgetSyncResult {
  updated: boolean;
  widgetCount: number;
}

export interface WidgetAdapter {
  isSupported(): boolean;
  syncState(state: WidgetPresentationState): Promise<WidgetSyncResult>;
  clearState(): Promise<WidgetSyncResult>;
  getLaunchUrl(): Promise<string | null>;
  addUrlOpenListener(cb: (url: string) => void): () => void;
}
