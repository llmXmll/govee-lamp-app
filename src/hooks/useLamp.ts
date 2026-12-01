/**
 * React hooks over the lamp service. Both re-render on every change and default to the app's
 * `lamp` singleton; tests (and previews) pass their own service.
 */
import { useCallback, useSyncExternalStore } from 'react';

import type { LampState } from '@/lib/govee/types';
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
