import { useSyncExternalStore } from 'react';

import { isStoreHydrated, onStoreHydrated } from '../lib/store/store';

const subscribe = (fn: () => void) => onStoreHydrated(fn);

/** True once the persisted store has loaded from disk. */
export function useStoreHydrated(): boolean {
  return useSyncExternalStore(subscribe, isStoreHydrated, isStoreHydrated);
}
