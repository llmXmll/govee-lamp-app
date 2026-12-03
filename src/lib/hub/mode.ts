/**
 * Hub or direct mode, iPhone app (the browser build uses mode.web.ts). Importing this module
 * registers the direct transports (govee/register.ts) and makes each foreground decide again.
 *
 * - startHubMode(): after the store has loaded, with connection.useHub on (per device, default on),
 *   the saved hub address is asked first (SAVED_HUB_TIMEOUT_MS): when it answers, the app becomes a
 *   remote of the hub (session.ts enterHub stops the phone's own stream first). Otherwise the app
 *   drives the lamp directly right away (connectLamp, exactly as without a hub) while the lamp IP's
 *   /24 is swept in the background; a hub found there takes over through enterHub (the phone's
 *   stream stops and its transport disconnects first). The address where the hub answered is saved.
 * - Each foreground decides again (redecideHubMode): a connected hub is kept as it is; otherwise the
 *   same steps run, so a lost hub turns into direct mode only when it no longer answers. When the
 *   app was in hub mode, the saved hub gets SAVED_HUB_RETRY_MS (asked again every
 *   SAVED_HUB_RETRY_GAP_MS; the client's own reconnect also counts) before direct mode starts, and
 *   the reconnect banner stays meanwhile: a Wi-Fi still waking must not start a second streamer.
 *   A hub lost while the app is open is never left by itself: the client keeps reconnecting and
 *   the banner shows it. Direct mode itself reads the lamp's arm state before it arms (lan.ts
 *   armCheck), so it never arms over a hub that is still streaming.
 * - setUseHub(on): the "Use the Mac hub" switch; saved in the connection, then decides again.
 *   Switching it off first asks the hub to let go of the lamp (`hub.release`, at most
 *   RELEASE_TIMEOUT_MS, reconnecting at once when the hub is not connected right now): the hub
 *   stops streaming before the phone starts.
 * - One decision at a time: a call while one runs joins it. A background sweep that finds a hub
 *   after a newer decision started is dropped.
 */
import { setForegroundCheck } from '../govee/register';
import { connectLamp } from '../lamp/connection';
import { lamp } from '../lamp/service';
import { isStoreHydrated, onStoreHydrated, useAppStore } from '../store/store';
import { findHub } from './findHub';
import { HUB_PORT, HUB_WS_PATH } from './protocol';
import { enterHub, getHubMode, isHubConnected, leaveHub, releaseHub, type HubMode } from './session';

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

export interface HubModeOptions {
  /** Kept for later decisions (tests). */
  fetchImpl?: typeof fetch;
  /** Per host in the background sweep (default HUB_SWEEP.timeoutMs). */
  timeoutMs?: number;
}

/** How long the saved hub address gets before direct mode starts. */
export const SAVED_HUB_TIMEOUT_MS = 500;

/** How long a phone that was in hub mode keeps asking the saved hub before direct mode starts. */
export const SAVED_HUB_RETRY_MS = 5000;

/** Between two asks of the saved hub during SAVED_HUB_RETRY_MS. */
export const SAVED_HUB_RETRY_GAP_MS = 500;

/** How long setUseHub(false) waits for the hub to let go of the lamp. */
export const RELEASE_TIMEOUT_MS = 2000;

const hubSocketUrl = (host: string) => `ws://${host}:${HUB_PORT}${HUB_WS_PATH}`;

let started = false;
let options: HubModeOptions = {};
let deciding: Promise<HubMode> | null = null;
/** Bumped by every decision: a background sweep from an older one is dropped. */
let decision = 0;
let sweeping: Promise<void> = Promise.resolve();

const hydrated = () =>
  isStoreHydrated()
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        const off = onStoreHydrated(() => {
          off?.();
          resolve();
        });
      });

async function useFoundHub(host: string): Promise<void> {
  if (useAppStore.getState().connection.hubAddress !== host) useAppStore.getState().setConnection({ hubAddress: host });
  await enterHub(hubSocketUrl(host));
}

/** The /24 sweep alongside direct mode; a hub it finds takes over unless something newer decided. */
function sweepInBackground(id: number, lampIp: string | null): void {
  sweeping = findHub({ saved: null, lampIp, ...options }).then(async (found) => {
    if (!found || id !== decision || deciding || !useAppStore.getState().connection.useHub) return;
    const take = useFoundHub(found).then((): HubMode => 'hub');
    deciding = take.finally(() => {
      deciding = null;
    });
    await take;
  });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The saved hub, asked again until SAVED_HUB_RETRY_MS has passed (a phone that was in hub mode).
 * 'connected' when the hub client's own reconnect got through meanwhile.
 */
async function retrySavedHub(saved: string): Promise<string | 'connected' | null> {
  const end = Date.now() + SAVED_HUB_RETRY_MS;
  for (;;) {
    if (isHubConnected()) return 'connected';
    const found = await findHub({ saved, lampIp: null, fetchImpl: options.fetchImpl, timeoutMs: SAVED_HUB_TIMEOUT_MS });
    if (found) return found;
    if (isHubConnected()) return 'connected';
    const left = end - Date.now();
    if (left <= 0) return null;
    await sleep(Math.min(SAVED_HUB_RETRY_GAP_MS, left));
  }
}

async function decide(first: boolean): Promise<HubMode> {
  const id = ++decision;
  await hydrated();
  const { connection } = useAppStore.getState();
  const wasHub = getHubMode() === 'hub';
  if (connection.useHub) {
    if (wasHub && isHubConnected()) return 'hub';
    if (connection.hubAddress) {
      if (first) lamp.setStatus({ connecting: true, error: null });
      const found = wasHub
        ? await retrySavedHub(connection.hubAddress)
        : await findHub({ saved: connection.hubAddress, lampIp: null, fetchImpl: options.fetchImpl, timeoutMs: SAVED_HUB_TIMEOUT_MS });
      if (found === 'connected') return 'hub';
      if (found) {
        await useFoundHub(found);
        return 'hub';
      }
    }
  }
  leaveHub();
  if (first || wasHub) void connectLamp();
  if (connection.useHub) sweepInBackground(id, connection.ip);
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

/** The "Use the Mac hub" switch (per device). Off while connected: the hub lets go first. */
export async function setUseHub(on: boolean): Promise<HubMode> {
  useAppStore.getState().setConnection({ useHub: on });
  if (!on) await releaseHub(RELEASE_TIMEOUT_MS);
  return redecideHubMode();
}

/** Resolves when the latest background sweep has finished (tests). */
export const hubSweepDone = (): Promise<void> => sweeping;

setForegroundCheck(redecideHubMode);

