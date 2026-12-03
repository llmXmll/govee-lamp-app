/**
 * The hub connection as the UI shows it: hub or direct mode, connected, ever connected (for the
 * reconnect banner), owner, people here and the hub's name. Re-renders when any of them changes.
 * Reads src/lib/hub/session.ts, which mode.ts (iPhone) and mode.web.ts (browser) drive.
 */
import { useSyncExternalStore } from 'react';

import { getHubSnapshot, subscribeHubSnapshot, type HubSnapshot } from '@/lib/hub/session';

export function useHubInfo(): HubSnapshot {
  return useSyncExternalStore(subscribeHubSnapshot, getHubSnapshot, getHubSnapshot);
}
