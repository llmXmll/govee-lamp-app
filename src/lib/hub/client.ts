/**
 * WebSocket client for the lamp hub on the Mac. Used by the browser build and the iPhone app.
 * Pure TypeScript, no React Native imports: WebSocket is injected (default globalThis.WebSocket).
 * A listener (on, subscribeInfo) that throws is logged and the others still run.
 */
import { HubMessageSchema, type ClientMessage, type HubMessage, type HubMethod } from './protocol';

export type HubInfo = {
  connected: boolean;
  everConnected: boolean;
  owner: boolean;
  people: number;
  /** Names of the people here, in joining order (empty when the hub sends none). */
  names: string[];
  hubName: string | null;
};

export type HubClient = {
  connect(): void;
  close(): void;
  /** While reconnecting: opens again now instead of waiting out the backoff. Otherwise nothing. */
  reconnectNow(): void;
  call<T>(method: HubMethod, ...args: unknown[]): Promise<T>;
  getInfo(): HubInfo;
  subscribeInfo(fn: (info: HubInfo) => void): () => void;
  on<K extends HubMessage['t']>(t: K, fn: (m: Extract<HubMessage, { t: K }>) => void): () => void;
};

export type HubClientOptions = {
  url: string;
  name: () => string;
  clientId: string;
  pairToken?: () => string | null;
  WebSocketImpl?: typeof WebSocket;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (h: unknown) => void;
};

export const NOT_CONNECTED = 'Not connected to the lamp hub.';
export const NO_ANSWER = 'The lamp hub did not answer.';
export const CALL_TIMEOUT_MS = 5000;
/** `ai.ask` waits for Claude on the hub: it gets this long instead. */
export const AI_CALL_TIMEOUT_MS = 120_000;
const BACKOFF_MS = [500, 1000, 2000, 4000];
const OPEN = 1;

type Pending = { resolve: (v: never) => void; reject: (e: Error) => void; timer: unknown };

export function createHubClient(o: HubClientOptions): HubClient {
  const setT = o.setTimeout ?? ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms));
  const clearT = o.clearTimeout ?? ((h: unknown) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));

  let info: HubInfo = { connected: false, everConnected: false, owner: false, people: 0, names: [], hubName: null };
  const infoSubs = new Set<(i: HubInfo) => void>();
  const listeners = new Map<string, Set<(m: never) => void>>();
  const pending = new Map<number, Pending>();
  let ws: WebSocket | null = null;
  let wanted = false;
  let attempt = 0;
  let retryTimer: unknown = null;
  let nextId = 1;

  /** Runs one subscriber; a throw is logged so the others still run. */
  const safely = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      console.warn('Lamp hub listener failed:', e);
    }
  };

  const setInfo = (patch: Partial<HubInfo>) => {
    info = { ...info, ...patch };
    [...infoSubs].forEach((fn) => safely(() => fn(info)));
  };

  const failPending = (message: string) => {
    for (const [id, p] of [...pending]) {
      pending.delete(id);
      clearT(p.timer);
      p.reject(new Error(message));
    }
  };

  const emit = (m: HubMessage) => {
    const set = listeners.get(m.t);
    if (set) [...set].forEach((fn) => safely(() => (fn as (m: HubMessage) => void)(m)));
  };

  const send = (m: ClientMessage) => ws?.send(JSON.stringify(m));

  function handle(raw: unknown) {
    if (typeof raw !== 'string') return;
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return;
    }
    const r = HubMessageSchema.safeParse(json);
    if (!r.success) return;
    const m = r.data;
    if (m.t === 'welcome') {
      attempt = 0;
      setInfo({ connected: true, everConnected: true, owner: m.you.owner, people: m.people, names: m.names ?? [], hubName: m.hubName });
    } else if (m.t === 'people') {
      setInfo({ people: m.count, names: m.names ?? [] });
    } else if (m.t === 'result') {
      const p = pending.get(m.id);
      if (p) {
        pending.delete(m.id);
        clearT(p.timer);
        if (m.ok) p.resolve(m.value as never);
        else p.reject(new Error(m.error ?? 'The lamp hub could not do that.'));
      }
    }
    emit(m);
  }

  function open() {
    const Impl = o.WebSocketImpl ?? globalThis.WebSocket;
    const sock = new Impl(o.url);
    ws = sock;
    sock.onopen = () => {
      if (ws !== sock) return;
      const token = o.pairToken?.();
      send({ t: 'hello', clientId: o.clientId, name: o.name(), ...(token ? { pairToken: token } : {}) });
    };
    sock.onmessage = (e: { data: unknown }) => {
      if (ws === sock) handle(e.data);
    };
    sock.onerror = () => {};
    sock.onclose = () => {
      if (ws !== sock) return;
      ws = null;
      failPending(NOT_CONNECTED);
      if (info.connected) setInfo({ connected: false });
      if (wanted) {
        const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)];
        attempt += 1;
        retryTimer = setT(() => {
          retryTimer = null;
          if (wanted && !ws) open();
        }, delay);
      }
    };
  }

  return {
    connect() {
      if (wanted) return;
      wanted = true;
      attempt = 0;
      open();
    },
    reconnectNow() {
      if (!wanted || ws) return;
      if (retryTimer !== null) clearT(retryTimer);
      retryTimer = null;
      open();
    },
    close() {
      wanted = false;
      if (retryTimer !== null) clearT(retryTimer);
      retryTimer = null;
      const sock = ws;
      ws = null;
      failPending(NOT_CONNECTED);
      if (sock) {
        try {
          sock.close();
        } catch {
          // already closed
        }
      }
      if (info.connected) setInfo({ connected: false });
    },
    call<T>(method: HubMethod, ...args: unknown[]) {
      if (!ws || ws.readyState !== OPEN) return Promise.reject(new Error(NOT_CONNECTED));
      const id = nextId++;
      return new Promise<T>((resolve, reject) => {
        const timer = setT(() => {
          if (pending.delete(id)) reject(new Error(NO_ANSWER));
        }, method === 'ai.ask' ? AI_CALL_TIMEOUT_MS : CALL_TIMEOUT_MS);
        pending.set(id, { resolve: resolve as (v: never) => void, reject, timer });
        try {
          send({ t: 'call', id, method, args });
        } catch {
          pending.delete(id);
          clearT(timer);
          reject(new Error(NOT_CONNECTED));
        }
      });
    },
    getInfo: () => info,
    subscribeInfo(fn) {
      infoSubs.add(fn);
      return () => infoSubs.delete(fn);
    },
    on(t, fn) {
      let set = listeners.get(t);
      if (!set) listeners.set(t, (set = new Set()));
      set.add(fn as (m: never) => void);
      return () => {
        set.delete(fn as (m: never) => void);
      };
    },
  };
}
