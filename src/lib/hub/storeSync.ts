/**
 * Keeps the app's store in step with the hub's shared data (browser, or the iPhone app in hub mode).
 *
 * - Each `welcome` (also after a reconnect) replaces every shared key (SharedData); `data` patches
 *   replace the keys they carry. Both go straight to setState, never through the actions, so
 *   nothing echoes back to the hub. `settings` arrive without haptics: the device keeps its own.
 * - Shared write actions are wrapped: they apply locally first (instant UI), then call
 *   `store.<action>` with the same arguments; the hub's patch that follows replaces the local copy.
 *   setSettings sends the patch without haptics (nothing at all when only haptics changed).
 * - Per-device keys (chat, onboardingDone, connection, settings.haptics) are never sent and never
 *   overwritten; they stay in the device's own persisted store.
 * - A failed write goes to options.onError; the next welcome or patch puts the hub's data back.
 *
 * Returns unbind: the original actions come back and the hub's messages are no longer applied.
 * Pure: no React Native imports.
 */
import type { StoreApi } from 'zustand';

import type { AppActions, AppStore } from '../store/storeCore';
import type { HubClient } from './client';
import { HUB_METHODS, type HubMethod, type SharedData } from './protocol';

export interface StoreSyncOptions {
  onError?(message: string): void;
}

const FAILED = 'The lamp hub could not save that.';

/** The store actions that are hub methods (protocol.ts keeps the per-device ones out). */
const SHARED_ACTIONS = HUB_METHODS.filter((m) => m.startsWith('store.')).map((m) => m.slice('store.'.length) as keyof AppActions);

export function bindStoreToHub(store: StoreApi<AppStore>, c: HubClient, o: StoreSyncOptions = {}): () => void {
  /** Shared keys from the hub over the local state; local haptics kept. */
  const apply = (data: Partial<SharedData>) => {
    const local = store.getState();
    const { settings, ...rest } = data;
    store.setState({ ...rest, ...(settings && { settings: { ...settings, haptics: local.settings.haptics } }) });
  };

  const send = (method: HubMethod, args: unknown[]) => {
    c.call<void>(method, ...args).catch((e: unknown) => o.onError?.(e instanceof Error && e.message ? e.message : FAILED));
  };

  const originals = Object.fromEntries(SHARED_ACTIONS.map((name) => [name, store.getState()[name]])) as Partial<AppActions>;
  const wrapped = Object.fromEntries(
    SHARED_ACTIONS.map((name) => {
      const original = originals[name] as (...args: unknown[]) => unknown;
      const method = `store.${name}` as HubMethod;
      const fn = (...args: unknown[]) => {
        const result = original(...args);
        if (name === 'setSettings') {
          const { haptics: _haptics, ...patch } = (args[0] ?? {}) as Record<string, unknown>;
          if (Object.keys(patch).length > 0) send(method, [patch]);
        } else if (name !== 'importData' || (result as { ok: boolean }).ok) {
          send(method, args);
        }
        return result;
      };
      return [name, fn];
    }),
  ) as Partial<AppActions>;
  store.setState(wrapped);

  const offs = [c.on('welcome', (m) => apply(m.data)), c.on('data', (m) => apply(m.patch))];

  return () => {
    offs.forEach((off) => off());
    store.setState(originals);
  };
}
