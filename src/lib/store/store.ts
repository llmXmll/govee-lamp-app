/**
 * The app's persisted data: programs, panels, favorites, ideas, chat, settings, lamp connection.
 * The store itself is built in storeCore.ts (no React Native there, so the Mac hub can reuse it);
 * here it is persisted to AsyncStorage (key "lamp-studio"). Secrets are NOT here (see secrets.ts).
 *
 * Use in React:   const programs = useAppStore((s) => s.programs);
 * Use elsewhere:  useAppStore.getState().addProgram(p)
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { createAppStore } from './storeCore';

export {
  INITIAL_DATA,
  MAX_CHAT_MESSAGES,
  MAX_FPS,
  MAX_RECENT_COLORS,
  MIN_FPS,
  type AppActions,
  type AppStore,
} from './storeCore';

export const useAppStore = createAppStore(AsyncStorage, { onRehydrated: () => markHydrated() });

// zustand's hasHydrated() stays false when loading fails, so keep our own ready flag: a failed
// load marks the store ready with defaults instead of blocking the app forever.
let ready = false;
const hydratedListeners = new Set<() => void>();

function markHydrated(): void {
  ready = true;
  [...hydratedListeners].forEach((fn) => fn());
}

useAppStore.persist.onHydrate(() => {
  ready = false;
});

/** True once persisted data has been loaded, or loading failed and defaults are in use. */
export function isStoreHydrated(): boolean {
  return ready;
}

/** Calls fn once hydration finishes (immediately if it already has). Returns unsubscribe. */
export function onStoreHydrated(fn: () => void): () => void {
  if (ready) fn();
  hydratedListeners.add(fn);
  return () => {
    hydratedListeners.delete(fn);
  };
}
