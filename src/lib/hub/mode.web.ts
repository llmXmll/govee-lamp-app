/**
 * Hub or direct mode, browser build: always a remote of the hub that served the page, at
 * ws(s)://<page host>/ws. Never direct: no direct transport is registered or connected here
 * (govee/register.ts is imported only by mode.ts, the iPhone app's version of this module).
 * A lost hub shows the banner while the client reconnects; nothing else changes.
 */
import { HUB_WS_PATH } from './protocol';
import { enterHub, type HubMode } from './session';

export {
  callHub,
  getHubIdentity,
  getHubMode,
  getHubNameSnapshot,
  getHubOrigin,
  getHubSnapshot,
  isHubConnected,
  onHubActivity,
  pairAsOwner,
  setHubName,
  setPairToken,
  subscribeHubIdentity,
  subscribeHubSnapshot,
  type HubActivity,
  type HubIdentity,
  type HubMode,
  type HubSnapshot,
} from './session';

/** The hub's WebSocket for a page served from `location`. */
export function pageSocketUrl(location: Pick<Location, 'protocol' | 'host'>): string {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${HUB_WS_PATH}`;
}

export async function startHubMode(_o?: unknown): Promise<HubMode> {
  await enterHub(pageSocketUrl(globalThis.location));
  return 'hub';
}

export const redecideHubMode = (): Promise<HubMode> => Promise.resolve('hub');

/** The browser has no direct mode: the switch does not apply. */
export const setUseHub = (_on: boolean): Promise<HubMode> => Promise.resolve('hub');

// The same API as mode.ts, which the typecheck resolves `@/lib/hub/mode` to: checked here.
type NativeApi = Omit<typeof import('./mode'), 'HubModeOptions' | 'hubSweepDone' | 'SAVED_HUB_TIMEOUT_MS' | 'SAVED_HUB_RETRY_MS' | 'SAVED_HUB_RETRY_GAP_MS' | 'RELEASE_TIMEOUT_MS'>;
type WebApi = typeof import('./mode.web');
void (true satisfies (WebApi extends NativeApi ? true : false));
