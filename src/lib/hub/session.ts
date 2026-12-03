/**
 * The hub session shared by mode.ts (iPhone app) and mode.web.ts (browser): who this device is to
 * the hub, and the switch of the app's `lamp` and `player` between direct and hub backends.
 *
 * - Identity (per device, never in the synced store): a client id made once with newId('client'),
 *   the person's name (empty until the name prompt sets it; the hub is told "Someone" meanwhile)
 *   and the pairing token the hub gave after the pairing code. Each is kept under its own
 *   AsyncStorage key (localStorage in the browser). A new name reconnects so the hub hears it.
 * - enterHub(url): from direct mode, stops the local player, asks the local transport to stop
 *   streaming and disconnects it, so the phone and the hub never both stream (and clears the
 *   phone's own-arm marker, connection.directArmed); then the remote lamp
 *   and player take over. The store is bound to the hub and the socket opened only once the local
 *   store has loaded, so persisted data cannot overwrite the hub's snapshot (Ruling I). A failed
 *   remote player call shows in the remote lamp's status. Called again with another url, the old
 *   connection is replaced (the lamp stays remote throughout).
 * - leaveHub(): the local lamp and player come back; nothing connects here (mode.ts does that).
 * - A lost hub is never left by itself: the client keeps reconnecting and the banner shows it.
 * - For the screens: onHubActivity (who did what, from the others), callHub (hub.pair, ai.ask,
 *   secrets.*) and getHubOrigin (the invite link); they follow whichever hub is active.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { findProgram, localPlayer, player } from '../engine/player';
import { H8076_PROFILE } from '../govee/profile';
import { newId } from '../ids';
import { disconnectLamp } from '../lamp/connection';
import { lamp, localLamp } from '../lamp/service';
import { onStoreHydrated, useAppStore } from '../store/store';
import { createHubClient, NOT_CONNECTED, type HubClient, type HubClientOptions, type HubInfo } from './client';
import type { HubMethod } from './protocol';
import { createRemoteLamp, type RemoteLamp } from './remoteLamp';
import { createRemotePlayer, type RemotePlayer } from './remotePlayer';
import { bindStoreToHub } from './storeSync';

export type HubMode = 'hub' | 'direct';
export type HubSnapshot = HubInfo & { mode: HubMode };

export interface HubIdentity {
  clientId: string;
  /** Empty until the person gives a name. */
  name: string;
  pairToken: string | null;
}

/** What the hub hears as the name while none is stored. */
export const UNNAMED = 'Someone';

export const IDENTITY_KEYS = {
  clientId: 'lampstudio.hub.clientId',
  name: 'lampstudio.hub.name',
  pairToken: 'lampstudio.hub.pairToken',
} as const;

const NO_HUB: HubInfo = { connected: false, everConnected: false, owner: false, people: 0, names: [], hubName: null };

export interface HubSessionDeps {
  createClient?: (o: HubClientOptions) => HubClient;
}

let deps: HubSessionDeps = {};

/** Replaces the client factory (tests). */
export function setHubSessionDeps(next: HubSessionDeps): void {
  deps = next;
}

// ---- identity ----

let identity: HubIdentity | null = null;
let loadingIdentity: Promise<HubIdentity> | null = null;
const identitySubs = new Set<() => void>();

function setIdentity(next: HubIdentity): void {
  identity = next;
  for (const fn of [...identitySubs]) fn();
}

/** The person's name: null until the identity has loaded, '' when none was given yet. */
export const getHubNameSnapshot = (): string | null => identity?.name ?? null;

/** Called when the identity loads or changes (the name prompt, Settings). */
export function subscribeHubIdentity(fn: () => void): () => void {
  identitySubs.add(fn);
  return () => {
    identitySubs.delete(fn);
  };
}

async function readItem(key: string): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(key);
  } catch {
    return null;
  }
}

async function writeItem(key: string, value: string | null): Promise<void> {
  try {
    if (value === null) await AsyncStorage.removeItem(key);
    else await AsyncStorage.setItem(key, value);
  } catch {
    // Storage full or unavailable: the value still holds for this run.
  }
}

/** This device's identity for the hub, loaded once (a client id is made and kept the first time). */
export function getHubIdentity(): Promise<HubIdentity> {
  if (identity) return Promise.resolve(identity);
  loadingIdentity ??= (async () => {
    const [storedId, name, pairToken] = await Promise.all([
      readItem(IDENTITY_KEYS.clientId),
      readItem(IDENTITY_KEYS.name),
      readItem(IDENTITY_KEYS.pairToken),
    ]);
    const clientId = storedId || newId('client');
    if (!storedId) await writeItem(IDENTITY_KEYS.clientId, clientId);
    const loaded = { clientId, name: name ?? '', pairToken: pairToken || null };
    setIdentity(loaded);
    return loaded;
  })();
  return loadingIdentity;
}

/** Saves the person's name; an open hub connection reconnects so its hello carries the new name. */
export async function setHubName(name: string): Promise<void> {
  const clean = name.trim();
  const current = await getHubIdentity();
  setIdentity({ ...current, name: clean });
  await writeItem(IDENTITY_KEYS.name, clean || null);
  reconnect();
}

/** Saves the pairing token (null forgets it); the next hello presents it. */
export async function setPairToken(token: string | null): Promise<void> {
  const current = await getHubIdentity();
  setIdentity({ ...current, pairToken: token || null });
  await writeItem(IDENTITY_KEYS.pairToken, token || null);
}

/**
 * "Pair as owner": gives the hub the 6-digit code from the Mac. The token it answers with is kept
 * on this device and the connection says hello again, so the hub's welcome names this device owner.
 * Rejects with the hub's sentence (a wrong code, too many tries, not connected).
 */
export async function pairAsOwner(code: string): Promise<void> {
  const { token } = await callHub<{ owner: boolean; token: string }>('hub.pair', code.trim());
  await setPairToken(token);
  reconnect();
}

// ---- mode and hub info ----

/** The browser build is always a remote of the hub that serves it. */
let mode: HubMode = Platform.OS === 'web' ? 'hub' : 'direct';
let snapshot: HubSnapshot = { ...NO_HUB, mode };
const snapshotSubs = new Set<() => void>();

function publish(): void {
  snapshot = { ...(active ? active.client.getInfo() : NO_HUB), mode };
  for (const fn of [...snapshotSubs]) fn();
}

export const getHubMode = (): HubMode => mode;

/** True while a hub connection is open (hub mode, socket up). */
export const isHubConnected = (): boolean => active?.client.getInfo().connected ?? false;

/** The hub connection's info and the mode; the same object until something changes. */
export const getHubSnapshot = (): HubSnapshot => snapshot;

export function subscribeHubSnapshot(fn: () => void): () => void {
  snapshotSubs.add(fn);
  return () => {
    snapshotSubs.delete(fn);
  };
}

// ---- switching ----

interface Active {
  url: string;
  client: HubClient;
  remote: RemoteLamp;
  remotePlayer: RemotePlayer;
  /** True until the local store has loaded and the socket was opened. */
  connecting: boolean;
  teardown: (() => void)[];
}

let active: Active | null = null;

/** Hub address of the active connection, or null in direct mode. */
export const getHubUrl = (): string | null => active?.url ?? null;

/** "http://192.168.1.40:8080" for the active hub (the link friends open), or null in direct mode. */
export function getHubOrigin(): string | null {
  const m = active ? /^(wss?):\/\/([^/]+)/.exec(active.url) : null;
  return m ? `${m[1] === 'wss' ? 'https' : 'http'}://${m[2]}` : null;
}

/** One line of what someone else did ("Rahul", "played Blood Moon"). */
export type HubActivity = { who: string; what: string; at: number };

const activitySubs = new Set<(a: HubActivity) => void>();

/** Hears what other people do on the hub, whichever hub is active. Returns an unsubscribe function. */
export function onHubActivity(fn: (a: HubActivity) => void): () => void {
  activitySubs.add(fn);
  return () => {
    activitySubs.delete(fn);
  };
}

/** A call on the active hub; rejects with the hub's own sentence, or NOT_CONNECTED in direct mode. */
export function callHub<T>(method: HubMethod, ...args: unknown[]): Promise<T> {
  return active ? active.client.call<T>(method, ...args) : Promise.reject(new Error(NOT_CONNECTED));
}

/** A new hello on the open connection (a new name, a new pairing token). */
function reconnect(): void {
  if (active?.connecting !== false) return;
  active.client.close();
  active.client.connect();
}

/** Stops whatever the phone streams to the lamp and drops the local transport. */
async function stopDirect(): Promise<void> {
  localPlayer.stop();
  try {
    await lamp.getTransport()?.stopStreaming?.();
  } catch {
    // The lamp may already be gone: it is disconnected next either way.
  }
  await disconnectLamp();
  // The hub drives the lamp from here on: an arm this phone left is no longer its own (lan.ts armCheck).
  if (useAppStore.getState().connection.directArmed) useAppStore.getState().setConnection({ directArmed: false });
}

function closeActive(): void {
  const a = active;
  if (!a) return;
  active = null;
  a.teardown.forEach((fn) => fn());
  a.client.close();
  a.remote.dispose();
  a.remotePlayer.dispose();
}

export async function enterHub(url: string): Promise<void> {
  if (active?.url === url) return;
  const me = await getHubIdentity();
  if (active?.url === url) return;
  if (!active) await stopDirect();

  const create = deps.createClient ?? createHubClient;
  const client = create({
    url,
    clientId: me.clientId,
    name: () => identity?.name || UNNAMED,
    pairToken: () => identity?.pairToken ?? null,
  });
  const remote = createRemoteLamp(client, H8076_PROFILE);
  const remotePlayer = createRemotePlayer(client, {
    findProgram,
    onError: (message) => remote.setStatus({ error: message }),
  });
  const next: Active = { url, client, remote, remotePlayer, connecting: true, teardown: [] };

  closeActive();
  active = next;
  mode = 'hub';
  lamp.use(remote);
  player.use(remotePlayer);
  next.teardown.push(client.subscribeInfo(publish));
  next.teardown.push(client.on('activity', ({ who, what, at }) => [...activitySubs].forEach((fn) => fn({ who, what, at }))));
  next.teardown.push(
    onStoreHydrated(() => {
      if (active !== next || !next.connecting) return; // a later rehydrate calls this again
      next.teardown.push(bindStoreToHub(useAppStore, client, { onError: (message) => remote.setStatus({ error: message }) }));
      next.connecting = false;
      client.connect();
    }),
  );
  publish();
}

/**
 * Asks the hub to let go of the lamp (`hub.release`: it stops its player and disarms) before this
 * phone drives it directly. A hub that is not connected right now is reconnected to at once
 * (reconnectNow, no backoff wait) so the release can still go out. Waits at most timeoutMs in all;
 * a hub that cannot be reached or does not answer changes nothing (direct mode's arm check then
 * keeps the phone from arming over it). Never rejects.
 */
export async function releaseHub(timeoutMs: number): Promise<void> {
  const a = active;
  if (!a) return;
  const client = a.client;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs);
  });
  try {
    if (!client.getInfo().connected) {
      let off: () => void = () => {};
      const connected = new Promise<'connected'>((resolve) => {
        off = client.subscribeInfo((info) => {
          if (info.connected) resolve('connected');
        });
      });
      client.reconnectNow();
      const first = await Promise.race([connected, timeout]);
      off();
      if (first === 'timeout' || active !== a) return;
    }
    await Promise.race([client.call<void>('hub.release').catch(() => undefined), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Back to direct mode: the local lamp and player are in use again (not connected yet). */
export function leaveHub(): void {
  if (!active) return;
  closeActive();
  mode = 'direct';
  lamp.use(localLamp);
  player.use(localPlayer);
  publish();
}
