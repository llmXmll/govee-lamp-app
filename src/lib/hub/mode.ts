/**
 * Hub or direct mode, iPhone app (the browser build uses mode.web.ts). Importing this module
 * registers the direct transports (govee/register.ts) and makes each foreground decide again.
 *
 * - startHubMode(): after the store has loaded, with connection.useHub on (per device, default on)
 *   and the hub answering (findHub: the saved address, then the lamp IP's /24), the app becomes a
 *   remote of the hub (session.ts enterHub stops the phone's own stream first); otherwise it drives
 *   the lamp directly and connects (connectLamp). The address where the hub answered is saved.
 * - Each foreground decides again (redecideHubMode): a connected hub is kept as it is; otherwise the
 *   hub is looked for and only when none answers does the app go direct. A hub lost while the app
 *   is open is never left by itself: the client keeps reconnecting and the banner shows it.
 * - setUseHub(on): the "Use the Mac hub" switch; saved in the connection, then decides again.
 * - One decision at a time: a call while one runs joins it.
 */
import { setForegroundCheck } from '../govee/register';
import { connectLamp } from '../lamp/connection';
import { lamp } from '../lamp/service';
import { isStoreHydrated, onStoreHydrated, useAppStore } from '../store/store';
import { findHub } from './findHub';
import { HUB_PORT, HUB_WS_PATH } from './protocol';
import { enterHub, getHubMode, isHubConnected, leaveHub, type HubMode } from './session';

export {
  getHubIdentity,
  getHubMode,
  getHubSnapshot,
  isHubConnected,
  setHubName,
  setPairToken,
  subscribeHubSnapshot,
  type HubIdentity,
  type HubMode,
  type HubSnapshot,
} from './session';

export interface HubModeOptions {
  /** Kept for later decisions (tests). */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const hubSocketUrl = (host: string) => `ws://${host}:${HUB_PORT}${HUB_WS_PATH}`;

let started = false;
let options: HubModeOptions = {};
let deciding: Promise<HubMode> | null = null;

const hydrated = () =>
  isStoreHydrated()
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        const off = onStoreHydrated(() => {
          off?.();
          resolve();
        });
      });

async function decide(first: boolean): Promise<HubMode> {
  await hydrated();
  const { connection } = useAppStore.getState();
  const wasHub = getHubMode() === 'hub';
  if (connection.useHub) {
    if (wasHub && isHubConnected()) return 'hub';
    // The sweep can take a few seconds: show the lamp as connecting meanwhile.
    if (first) lamp.setStatus({ connecting: true, error: null });
    const found = await findHub({ saved: connection.hubAddress, lampIp: connection.ip, ...options });
    if (found) {
      if (useAppStore.getState().connection.hubAddress !== found) useAppStore.getState().setConnection({ hubAddress: found });
      await enterHub(hubSocketUrl(found));
      return 'hub';
    }
  }
  leaveHub();
  if (first || wasHub) void connectLamp();
  return 'direct';
}

function run(first: boolean): Promise<HubMode> {
  deciding ??= decide(first).finally(() => {
    deciding = null;
  });
  return deciding;
}

/** Decides hub or direct mode and connects accordingly. Never rejects. */
export function startHubMode(o: HubModeOptions = {}): Promise<HubMode> {
  options = { ...options, ...o };
  const first = !started;
  started = true;
  return run(first);
}

/** The foreground check: decides again once startHubMode has run (before that, nothing). */
export function redecideHubMode(): Promise<HubMode> {
  return started ? run(false) : Promise.resolve(getHubMode());
}

/** The "Use the Mac hub" switch (per device). */
export function setUseHub(on: boolean): Promise<HubMode> {
  useAppStore.getState().setConnection({ useHub: on });
  return redecideHubMode();
}

setForegroundCheck(redecideHubMode);

