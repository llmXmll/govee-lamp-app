/**
 * The hub connection as the UI shows it: hub or direct mode, connected, ever connected (for the
 * reconnect banner), owner, people here and the hub's name. Re-renders when any of them changes.
 * Reads src/lib/hub/session.ts, which mode.ts (iPhone) and mode.web.ts (browser) drive.
 */
import { useEffect, useSyncExternalStore } from 'react';

import { getHubIdentity, getHubNameSnapshot, getHubSnapshot, subscribeHubIdentity, subscribeHubSnapshot, type HubSnapshot } from '@/lib/hub/session';

export function useHubInfo(): HubSnapshot {
  return useSyncExternalStore(subscribeHubSnapshot, getHubSnapshot, getHubSnapshot);
}

/** The hub was reached and is gone: the reconnect banner shows and the controls dim. */
export const hubLost = (hub: Pick<HubSnapshot, 'mode' | 'connected' | 'everConnected'>): boolean => hub.mode === 'hub' && hub.everConnected && !hub.connected;

/** The person's name on this device: null while it loads, '' when none was given yet. */
export function useHubName(): string | null {
  useEffect(() => {
    void getHubIdentity();
  }, []);
  return useSyncExternalStore(subscribeHubIdentity, getHubNameSnapshot, getHubNameSnapshot);
}
