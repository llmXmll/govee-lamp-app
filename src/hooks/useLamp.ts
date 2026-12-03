/**
 * React hooks over the lamp service. Each re-renders on every change and defaults to the app's
 * `lamp` singleton; tests (and previews) pass their own service.
 *
 * Read the profile (segment count, kelvin and brightness ranges, music modes) through
 * useLampProfile, never `lamp.profile` in render: the React Compiler memoizes a read of an
 * imported object's property as a constant, so a direct read stays at its first value.
 */
import { useCallback, useSyncExternalStore } from 'react';

import type { LampProfile, LampState } from '@/lib/govee/types';
import { lamp, type ConnectionStatus, type LampService } from '@/lib/lamp/service';

/** What the app believes the lamp shows right now (optimistic: updates the moment a control is used). */
export function useLampState(svc: LampService = lamp): LampState {
  const subscribe = useCallback((onChange: () => void) => svc.subscribe(onChange), [svc]);
  const getState = useCallback(() => svc.getState(), [svc]);
  return useSyncExternalStore(subscribe, getState, getState);
}

/** Connection kind, connected / connecting flags, the last error and a human detail. */
export function useConnectionStatus(svc: LampService = lamp): ConnectionStatus {
  const subscribe = useCallback((onChange: () => void) => svc.subscribeStatus(onChange), [svc]);
  const getStatus = useCallback(() => svc.getStatus(), [svc]);
  return useSyncExternalStore(subscribe, getStatus, getStatus);
}

/** The lamp's profile (segment count, ranges); re-renders when it changes (Lamp Lab, the hub's capabilities, hub/direct switch). */
export function useLampProfile(svc: Pick<LampService, 'profile' | 'subscribeProfile'> = lamp): LampProfile {
  const subscribe = useCallback((onChange: () => void) => svc.subscribeProfile(onChange), [svc]);
  const getProfile = useCallback(() => svc.profile, [svc]);
  return useSyncExternalStore(subscribe, getProfile, getProfile);
}
