import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import type {
  WidgetAdapter,
  WidgetPresentationState,
  WidgetSyncResult,
} from './types';

interface ParkingWidgetNativePlugin {
  syncState(state: WidgetPresentationState): Promise<WidgetSyncResult>;
  clearState(): Promise<WidgetSyncResult>;
  getState(): Promise<WidgetPresentationState & { widgetCount: number }>;
}

const ParkingWidgetNative = registerPlugin<ParkingWidgetNativePlugin>('ParkingWidget');

const NO_OP_RESULT: WidgetSyncResult = { updated: false, widgetCount: 0 };

/**
 * Platform adapter for the native Android ParkLink home-screen widget.
 * Web builds receive safe no-op implementations so the shared React app stays unaffected.
 */
export const widgetAdapter: WidgetAdapter = {
  isSupported() {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  },

  async syncState(state: WidgetPresentationState): Promise<WidgetSyncResult> {
    if (!this.isSupported()) return NO_OP_RESULT;
    try {
      return await ParkingWidgetNative.syncState(state);
    } catch {
      return NO_OP_RESULT;
    }
  },

  async clearState(): Promise<WidgetSyncResult> {
    if (!this.isSupported()) return NO_OP_RESULT;
    try {
      return await ParkingWidgetNative.clearState();
    } catch {
      return NO_OP_RESULT;
    }
  },

  async getLaunchUrl(): Promise<string | null> {
    if (!Capacitor.isNativePlatform()) return null;
    try {
      const res = await App.getLaunchUrl();
      return res?.url ?? null;
    } catch {
      return null;
    }
  },

  addUrlOpenListener(cb: (url: string) => void): () => void {
    if (!Capacitor.isNativePlatform()) return () => {};
    const handlePromise = App.addListener('appUrlOpen', (event) => {
      if (event.url) cb(event.url);
    });
    return () => {
      void handlePromise.then((h) => h.remove());
    };
  },
};
