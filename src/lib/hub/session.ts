/**
 * The hub session shared by mode.ts (iPhone app) and mode.web.ts (browser): who this device is to
 * the hub, and the switch of the app's `lamp` and `player` between direct and hub backends.
 *
 * - Identity (per device, never in the synced store): a client id made once with newId('client'),
 *   the person's name (empty until the name prompt sets it; the hub is told "Someone" meanwhile)
 *   and the pairing token the hub gave after the pairing code. Each is kept under its own
 *   AsyncStorage key (localStorage in the browser). A new name reconnects so the hub hears it.
 * - enterHub(url): from direct mode, stops the local player, asks the local transport to stop
 *   streaming and disconnects it, so the phone and the hub never both stream; then the remote lamp
 *   and player take over. The store is bound to the hub and the socket opened only once the local
 *   store has loaded, so persisted data cannot overwrite the hub's snapshot (Ruling I). A failed
 *   remote player call shows in the remote lamp's status. Called again with another url, the old
 *   connection is replaced (the lamp stays remote throughout).
 * - leaveHub(): the local lamp and player come back; nothing connects here (mode.ts does that).
 * - A lost hub is never left by itself: the client keeps reconnecting and the banner shows it.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { findProgram, localPlayer, player } from '../engine/player';
import { H8076_PROFILE } from '../govee/profile';
import { newId } from '../ids';
import { disconnectLamp } from '../lamp/connection';
import { lamp, localLamp } from '../lamp/service';
import { onStoreHydrated, useAppStore } from '../store/store';
import { createHubClient, type HubClient, type HubClientOptions, type HubInfo } from './client';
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

const NO_HUB: HubInfo = { connected: false, everConnected: false, owner: false, people: 0, hubName: null };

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
    identity = { clientId, name: name ?? '', pairToken: pairToken || null };
    return identity;
  })();
  return loadingIdentity;
}

/** Saves the person's name; an open hub connection reconnects so its hello carries the new name. */
export async function setHubName(name: string): Promise<void> {
  const clean = name.trim();
  const current = await getHubIdentity();
  identity = { ...current, name: clean };
  await writeItem(IDENTITY_KEYS.name, clean || null);
  if (active?.connecting === false) {
    active.client.close();
    active.client.connect();
  }
}

/** Saves the pairing token (null forgets it); the next hello presents it. */
export async function setPairToken(token: string | null): Promise<void> {
  const current = await getHubIdentity();
  identity = { ...current, pairToken: token || null };
  await writeItem(IDENTITY_KEYS.pairToken, token || null);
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

/** Stops whatever the phone streams to the lamp and drops the local transport. */
async function stopDirect(): Promise<void> {
  localPlayer.stop();
  try {
    await lamp.getTransport()?.stopStreaming?.();
  } catch {
    // The lamp may already be gone: it is disconnected next either way.
  }
  await disconnectLamp();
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
 * phone drives it directly. Waits at most timeoutMs; a hub that is not connected or does not answer
 * changes nothing. Never rejects.
 */
export async function releaseHub(timeoutMs: number): Promise<void> {
  if (!active || !active.client.getInfo().connected) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    active.client.call<void>('hub.release').catch(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    }),
  ]);
  clearTimeout(timer);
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
