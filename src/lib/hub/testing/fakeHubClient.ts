/** A HubClient stand-in for tests: `emit` delivers a hub message, `calls` records every call. */
import type { HubClient, HubInfo } from '../client';
import type { HubMessage, HubMethod, SharedData, WirePlayerState } from '../protocol';
import { DEFAULT_CAPABILITIES } from '../../govee/capabilities';
import { INITIAL_LAMP_STATE, INITIAL_STATUS } from '../../lamp/service';
import { INITIAL_DATA } from '../../store/storeCore';

type Call = { method: HubMethod; args: unknown[]; resolve(v: unknown): void; reject(e: Error): void };

export type FakeHubClient = HubClient & {
  calls: Call[];
  emit(m: HubMessage): void;
  listenerCount(): number;
  /** Changes the info and tells its subscribers (a hub that drops or comes back). */
  setInfo(patch: Partial<HubInfo>): void;
};

export function createFakeHubClient(): FakeHubClient {
  const listeners = new Map<string, Set<(m: never) => void>>();
  const calls: Call[] = [];
  let info: HubInfo = { connected: true, everConnected: true, owner: false, people: 1, names: [], hubName: 'mac' };
  const infoSubs = new Set<(i: HubInfo) => void>();
  return {
    calls,
    connect() {},
    close() {},
    reconnectNow() {},
    call<T>(method: HubMethod, ...args: unknown[]) {
      return new Promise<T>((resolve, reject) => {
        calls.push({ method, args, resolve: resolve as (v: unknown) => void, reject });
      });
    },
    getInfo: () => info,
    subscribeInfo(fn) {
      infoSubs.add(fn);
      return () => infoSubs.delete(fn);
    },
    setInfo(patch) {
      info = { ...info, ...patch };
      [...infoSubs].forEach((fn) => fn(info));
    },
    on(t, fn) {
      let set = listeners.get(t);
      if (!set) listeners.set(t, (set = new Set()));
      set.add(fn as (m: never) => void);
      return () => {
        set.delete(fn as (m: never) => void);
      };
    },
    emit(m) {
      listeners.get(m.t)?.forEach((fn) => (fn as (m: HubMessage) => void)(m));
    },
    listenerCount: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
  };
}

export const IDLE_WIRE_PLAYER: WirePlayerState = {
  programId: null,
  programName: null,
  startedBy: null,
  playing: false,
  params: {},
  startedAt: null,
  fps: 0,
};

const { haptics: _haptics, ...sharedSettings } = INITIAL_DATA.settings;

export const SHARED_DATA: SharedData = {
  settings: sharedSettings,
  capabilities: DEFAULT_CAPABILITIES,
  lampLab: null,
  favorites: [],
  programs: [],
  panels: [],
  ideas: [],
  recentColors: [],
};

export function welcomeMessage(over: Partial<Extract<HubMessage, { t: 'welcome' }>> = {}): HubMessage {
  return {
    t: 'welcome',
    you: { clientId: 'c1', owner: false },
    people: 1,
    lamp: INITIAL_LAMP_STATE,
    status: { ...INITIAL_STATUS, kind: 'lan', connected: true },
    player: IDLE_WIRE_PLAYER,
    data: SHARED_DATA,
    hubName: 'mac',
    ...over,
  };
}
