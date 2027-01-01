import type { LampTransport } from '../govee/types';
import type { HubClient, HubClientOptions } from './client';
import { createFakeHubClient, type FakeHubClient } from './testing/fakeHubClient';
import { DEFAULT_CONNECTION, type LampConnection } from '../store/types';

// mode.ts keeps module state (the mode, the hub connection) and register.ts registers at load:
// every test loads fresh copies.
let mode: typeof import('./mode');
let session: typeof import('./session');
let service: typeof import('../lamp/service');
let conn: typeof import('../lamp/connection');
let store: typeof import('../store/store');
let playerMod: typeof import('../engine/player');
/** The AsyncStorage the fresh modules use (each resetModules makes a new mock with its own data). */
let storage: typeof import('@react-native-async-storage/async-storage').default;

const HUB_JSON = { app: 'lamp-studio-hub', version: 1, name: 'mac' };

/** fetch where only `hubHost` answers /hub.json. */
function hubAt(hubHost: string | null) {
  return jest.fn(async (url: string) => {
    if (hubHost && new URL(url).hostname === hubHost) return { ok: true, json: async () => HUB_JSON };
    throw new Error('Network request failed');
  }) as unknown as typeof fetch & jest.Mock;
}

let clients: { options: HubClientOptions; client: FakeHubClient }[];

beforeEach(async () => {
  jest.resetModules();
  const mocked = jest.requireMock<{ default?: typeof storage } & typeof storage>('@react-native-async-storage/async-storage');
  storage = mocked.default ?? mocked;
  await storage.clear();
  store = jest.requireActual('../store/store');
  service = jest.requireActual('../lamp/service');
  conn = jest.requireActual('../lamp/connection');
  playerMod = jest.requireActual('../engine/player');
  session = jest.requireActual('./session');
  mode = jest.requireActual('./mode');
  clients = [];
  session.setHubSessionDeps({
    createClient: (options: HubClientOptions): HubClient => {
      const client = createFakeHubClient();
      client.connect = jest.fn();
      client.close = jest.fn();
      clients.push({ options, client });
      return client;
    },
  });
  await store.useAppStore.persist.rehydrate();
});

afterEach(() => jest.restoreAllMocks());

function setConnection(patch: Partial<LampConnection>) {
  store.useAppStore.setState({ connection: { ...DEFAULT_CONNECTION, ip: '192.168.1.66', ...patch } });
}

/** A local transport that records the order of calls into `log`. */
function localTransport(log: string[]): LampTransport {
  return {
    kind: 'lan',
    capabilities: { ...STUB_CAPABILITIES },
    isConnected: () => true,
    connect: async () => undefined,
    disconnect: async () => {
      log.push('disconnect');
    },
    stopStreaming: async () => {
      log.push('stopStreaming');
    },
  } as unknown as LampTransport;
}

const STUB_CAPABILITIES = {
  power: true,
  brightness: true,
  color: true,
  white: true,
  segmentColors: true,
  segmentBrightness: true,
  scenes: true,
  music: true,
  gradient: true,
  frameStreaming: true,
  rawPackets: false,
  readState: false,
  maxFps: 30,
  maxFrameHz: 30,
};

describe('startHubMode (iPhone)', () => {
  test('useHub off: direct without fetching, and the lamp connects directly', async () => {
    setConnection({ useHub: false, hubAddress: '192.168.1.40' });
    const fetchImpl = hubAt('192.168.1.40');
    const connect = jest.spyOn(conn, 'connectLamp').mockResolvedValue(service.lamp.getStatus());
    await expect(mode.startHubMode({ fetchImpl })).resolves.toBe('direct');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(service.lamp.isRemote()).toBe(false);
    expect(session.getHubSnapshot().mode).toBe('direct');
  });

  test('no hub answers: direct, the lamp connects directly', async () => {
    setConnection({});
    const connect = jest.spyOn(conn, 'connectLamp').mockResolvedValue(service.lamp.getStatus());
    await expect(mode.startHubMode({ fetchImpl: hubAt(null), timeoutMs: 5 })).resolves.toBe('direct');
    expect(connect).toHaveBeenCalledTimes(1);
    expect(clients).toHaveLength(0);
  });

  test('no saved address: direct at once, the sweep finds the hub and it takes over (address saved)', async () => {
    setConnection({ hubAddress: null });
    const connect = jest.spyOn(conn, 'connectLamp').mockResolvedValue(service.lamp.getStatus());
    await expect(mode.startHubMode({ fetchImpl: hubAt('192.168.1.40'), timeoutMs: 5 })).resolves.toBe('direct');
    expect(connect).toHaveBeenCalledTimes(1);
    await mode.hubSweepDone();
    expect(store.useAppStore.getState().connection.hubAddress).toBe('192.168.1.40');
    expect(clients).toHaveLength(1);
    expect(clients[0]!.options.url).toBe('ws://192.168.1.40:8080/ws');
    expect(clients[0]!.client.connect).toHaveBeenCalledTimes(1);
    expect(service.lamp.isRemote()).toBe(true);
    expect(session.getHubSnapshot()).toMatchObject({ mode: 'hub', connected: true, hubName: 'mac' });
  });

  test('the saved address answers: hub mode at ws://<host>:8080/ws, no direct connect', async () => {
    setConnection({ hubAddress: '192.168.1.40' });
    const connect = jest.spyOn(conn, 'connectLamp');
    await expect(mode.startHubMode({ fetchImpl: hubAt('192.168.1.40'), timeoutMs: 5 })).resolves.toBe('hub');
    expect(connect).not.toHaveBeenCalled();
    expect(clients.map((c) => c.options.url)).toEqual(['ws://192.168.1.40:8080/ws']);
    expect(service.lamp.isRemote()).toBe(true);
  });

  test('no hub answering: connectLamp starts within 700 ms, without waiting for the sweep', async () => {
    jest.useFakeTimers();
    try {
      setConnection({ hubAddress: '192.168.1.40' });
      const fetchImpl = jest.fn(
        (_url: string, init?: { signal?: AbortSignal }) =>
          new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
      ) as unknown as typeof fetch & jest.Mock;
      const connect = jest.spyOn(conn, 'connectLamp').mockResolvedValue(service.lamp.getStatus());
      let decided: string | null = null;
      void mode.startHubMode({ fetchImpl }).then((m) => (decided = m));
      await jest.advanceTimersByTimeAsync(700);
      expect(connect).toHaveBeenCalledTimes(1);
      expect(decided).toBe('direct');
      expect(fetchImpl.mock.calls.length).toBeGreaterThan(1); // the sweep runs alongside
      let swept = false;
      void mode.hubSweepDone().then(() => (swept = true));
      await jest.advanceTimersByTimeAsync(0);
      expect(swept).toBe(false);
      await jest.advanceTimersByTimeAsync(5000);
      expect(swept).toBe(true);
      expect(service.lamp.isRemote()).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  test('direct -> hub: the local stream stops and the transport disconnects before the remote backend is used', async () => {
    const log: string[] = [];
    await service.lamp.setTransport(localTransport(log), 'test');
    const use = jest.spyOn(service.lamp, 'use').mockImplementation(function (this: unknown) {
      log.push('use');
    });
    const playerUse = jest.spyOn(playerMod.player, 'use');
    setConnection({ hubAddress: '192.168.1.40' });
    await mode.startHubMode({ fetchImpl: hubAt('192.168.1.40') });
    expect(log).toEqual(['stopStreaming', 'disconnect', 'use']);
    expect(use).toHaveBeenCalledTimes(1);
    expect(playerUse).toHaveBeenCalledTimes(1);
    expect(service.localLamp.getTransport()).toBeNull();
  });

  test('a lost hub stays hub mode; the next foreground goes direct only when no hub answers', async () => {
    setConnection({ hubAddress: '192.168.1.40' });
    await mode.startHubMode({ fetchImpl: hubAt('192.168.1.40') });
    const client = clients[0]!.client;
    // the hub goes away: the client reports it, nothing switches by itself
    (client.getInfo() as { connected: boolean }).connected = false;
    expect(service.lamp.isRemote()).toBe(true);

    const connect = jest.spyOn(conn, 'connectLamp').mockResolvedValue(service.lamp.getStatus());
    // foreground with the hub back at its address: stays on the same connection
    await mode.startHubMode({ fetchImpl: hubAt('192.168.1.40') });
    expect(clients).toHaveLength(1);
    expect(connect).not.toHaveBeenCalled();
    // foreground with no hub anywhere: direct (after the saved hub's retries), connected directly
    await expect(mode.redecideHubMode()).resolves.toBe('hub'); // same fetch as last time: still answers
    jest.useFakeTimers();
    try {
      const decided = mode.startHubMode({ fetchImpl: hubAt(null), timeoutMs: 5 });
      await jest.advanceTimersByTimeAsync(mode.SAVED_HUB_RETRY_MS + 1000);
      await expect(decided).resolves.toBe('direct');
    } finally {
      jest.useRealTimers();
    }
    expect(client.close).toHaveBeenCalled();
    expect(service.lamp.isRemote()).toBe(false);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  test('a lost hub on foreground: the saved hub is retried for ~5 s in the reconnect banner before going direct', async () => {
    setConnection({ hubAddress: '192.168.1.40' });
    await mode.startHubMode({ fetchImpl: hubAt('192.168.1.40') });
    const client = clients[0]!.client;
    client.setInfo({ connected: false });
    const connect = jest.spyOn(conn, 'connectLamp').mockResolvedValue(service.lamp.getStatus());
    const fetchImpl = hubAt(null);
    jest.useFakeTimers();
    try {
      let decided: string | null = null;
      void mode.startHubMode({ fetchImpl, timeoutMs: 5 }).then((m) => (decided = m));
      await jest.advanceTimersByTimeAsync(mode.SAVED_HUB_RETRY_MS - 500);
      // still trying: hub mode, banner (not connected), no direct connection
      expect(decided).toBeNull();
      expect(session.getHubSnapshot()).toMatchObject({ mode: 'hub', connected: false });
      expect(connect).not.toHaveBeenCalled();
      expect(fetchImpl.mock.calls.length).toBeGreaterThan(3); // retried, not asked once
      await jest.advanceTimersByTimeAsync(1500);
      expect(decided).toBe('direct');
      expect(connect).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  test('a hub that comes back during the retries keeps hub mode; nothing goes direct', async () => {
    setConnection({ hubAddress: '192.168.1.40' });
    await mode.startHubMode({ fetchImpl: hubAt('192.168.1.40') });
    const client = clients[0]!.client;
    client.setInfo({ connected: false });
    const connect = jest.spyOn(conn, 'connectLamp').mockResolvedValue(service.lamp.getStatus());
    jest.useFakeTimers();
    try {
      let decided: string | null = null;
      void mode.startHubMode({ fetchImpl: hubAt(null), timeoutMs: 5 }).then((m) => (decided = m));
      await jest.advanceTimersByTimeAsync(2000);
      expect(decided).toBeNull();
      client.setInfo({ connected: true }); // the client's own reconnect got through
      await jest.advanceTimersByTimeAsync(1000);
      expect(decided).toBe('hub');
      expect(connect).not.toHaveBeenCalled();
      expect(client.close).not.toHaveBeenCalled();
      expect(service.lamp.isRemote()).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  test('setUseHub(false) while the hub is not connected: reconnects briefly to send hub.release, then goes direct', async () => {
    setConnection({ hubAddress: '192.168.1.40' });
    await mode.startHubMode({ fetchImpl: hubAt('192.168.1.40') });
    const client = clients[0]!.client;
    client.setInfo({ connected: false });
    client.reconnectNow = jest.fn(() => {
      setTimeout(() => client.setInfo({ connected: true }), 30);
    });
    const connect = jest.spyOn(conn, 'connectLamp').mockResolvedValue(service.lamp.getStatus());
    const done = mode.setUseHub(false);
    for (let i = 0; i < 20 && !client.calls.some((c) => c.method === 'hub.release'); i++) await new Promise((r) => setTimeout(r, 10));
    expect(client.reconnectNow).toHaveBeenCalled();
    const release = client.calls.find((c) => c.method === 'hub.release');
    expect(release).toBeDefined();
    expect(connect).not.toHaveBeenCalled();
    release!.resolve(undefined);
    await expect(done).resolves.toBe('direct');
    expect(connect).toHaveBeenCalledTimes(1);
  });

  test('setUseHub(false) with a hub that cannot be reached: at most 2 s, then direct (the arm check guards the lamp)', async () => {
    setConnection({ hubAddress: '192.168.1.40' });
    await mode.startHubMode({ fetchImpl: hubAt('192.168.1.40') });
    const client = clients[0]!.client;
    client.setInfo({ connected: false });
    jest.spyOn(conn, 'connectLamp').mockResolvedValue(service.lamp.getStatus());
    jest.useFakeTimers();
    try {
      let decided: string | null = null;
      void mode.setUseHub(false).then((m) => (decided = m));
      await jest.advanceTimersByTimeAsync(1900);
      expect(decided).toBeNull();
      await jest.advanceTimersByTimeAsync(200);
      expect(decided).toBe('direct');
      expect(client.calls.some((c) => c.method === 'hub.release')).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  test('the hub moved: direct while the sweep runs, then the new address is saved and the hub takes over', async () => {
    setConnection({ hubAddress: '192.168.1.40' });
    await mode.startHubMode({ fetchImpl: hubAt('192.168.1.40') });
    (clients[0]!.client.getInfo() as { connected: boolean }).connected = false;
    jest.spyOn(conn, 'connectLamp').mockResolvedValue(service.lamp.getStatus());
    jest.useFakeTimers();
    try {
      const decided = mode.startHubMode({ fetchImpl: hubAt('192.168.1.41'), timeoutMs: 5 });
      await jest.advanceTimersByTimeAsync(mode.SAVED_HUB_RETRY_MS + 1000);
      await expect(decided).resolves.toBe('direct');
      await jest.advanceTimersByTimeAsync(1000);
      await mode.hubSweepDone();
    } finally {
      jest.useRealTimers();
    }
    expect(store.useAppStore.getState().connection.hubAddress).toBe('192.168.1.41');
    expect(clients.map((c) => c.options.url)).toEqual(['ws://192.168.1.40:8080/ws', 'ws://192.168.1.41:8080/ws']);
    expect(clients[0]!.client.close).toHaveBeenCalled();
    expect(service.lamp.isRemote()).toBe(true);
  });

  test('a sweep result after a newer decision is dropped', async () => {
    setConnection({ hubAddress: null });
    jest.spyOn(conn, 'connectLamp').mockResolvedValue(service.lamp.getStatus());
    await mode.startHubMode({ fetchImpl: hubAt('192.168.1.40'), timeoutMs: 5 });
    const pending = mode.hubSweepDone();
    store.useAppStore.getState().setConnection({ useHub: false });
    await mode.redecideHubMode();
    await pending;
    expect(clients).toHaveLength(0);
    expect(service.lamp.isRemote()).toBe(false);
  });

  test('redecideHubMode before startHubMode does nothing (no fetch)', async () => {
    setConnection({ hubAddress: '192.168.1.40' });
    await expect(mode.redecideHubMode()).resolves.toBe('direct');
    expect(clients).toHaveLength(0);
  });

  test('setUseHub(false) in hub mode: the hub lets go first, then the socket closes and the lamp connects directly', async () => {
    setConnection({ hubAddress: '192.168.1.40' });
    await mode.startHubMode({ fetchImpl: hubAt('192.168.1.40') });
    const client = clients[0]!.client;
    const connect = jest.spyOn(conn, 'connectLamp').mockResolvedValue(service.lamp.getStatus());
    const done = mode.setUseHub(false);
    await new Promise((r) => setImmediate(r));
    const release = client.calls.find((c) => c.method === 'hub.release');
    expect(release).toBeDefined();
    expect(client.close).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
    release!.resolve(undefined);
    await expect(done).resolves.toBe('direct');
    expect(client.close).toHaveBeenCalled();
    expect(store.useAppStore.getState().connection.useHub).toBe(false);
    expect(service.lamp.isRemote()).toBe(false);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  test('setUseHub(false): a hub that does not answer hub.release is waited for at most 2 s', async () => {
    setConnection({ hubAddress: '192.168.1.40' });
    await mode.startHubMode({ fetchImpl: hubAt('192.168.1.40') });
    jest.spyOn(conn, 'connectLamp').mockResolvedValue(service.lamp.getStatus());
    jest.useFakeTimers();
    try {
      let decided: string | null = null;
      void mode.setUseHub(false).then((m) => (decided = m));
      await jest.advanceTimersByTimeAsync(1900);
      expect(decided).toBeNull();
      await jest.advanceTimersByTimeAsync(200);
      expect(decided).toBe('direct');
      expect(clients[0]!.client.close).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  test('in hub mode connectLamp() connects nothing directly', async () => {
    setConnection({ hubAddress: '192.168.1.40' });
    await mode.startHubMode({ fetchImpl: hubAt('192.168.1.40') });
    const setTransport = jest.spyOn(service.localLamp, 'setTransport');
    await conn.connectLamp();
    expect(setTransport).not.toHaveBeenCalled();
  });
});

describe('hub identity', () => {
  test('a client id is made once and kept; the name is empty until set ("Someone" meanwhile)', async () => {
    setConnection({ hubAddress: '192.168.1.40' });
    await mode.startHubMode({ fetchImpl: hubAt('192.168.1.40') });
    const first = await mode.getHubIdentity();
    expect(first.clientId).toMatch(/^client-/);
    expect(first.name).toBe('');
    expect(clients[0]!.options.clientId).toBe(first.clientId);
    expect(clients[0]!.options.name()).toBe('Someone');
    expect(await storage.getItem('lampstudio.hub.clientId')).toBe(first.clientId);

    await mode.setHubName(' Rahul ');
    expect(clients[0]!.options.name()).toBe('Rahul');
    expect(clients[0]!.client.close).toHaveBeenCalledTimes(1); // reconnects so the hub hears the name
    expect(clients[0]!.client.connect).toHaveBeenCalledTimes(2);
    await mode.setPairToken('tok-1');
    expect(clients[0]!.options.pairToken?.()).toBe('tok-1');
    expect(await storage.getItem('lampstudio.hub.name')).toBe('Rahul');
    expect(await storage.getItem('lampstudio.hub.pairToken')).toBe('tok-1');
  });

  test('a stored identity is read back as it was', async () => {
    await storage.setItem('lampstudio.hub.clientId', 'client-kept');
    await storage.setItem('lampstudio.hub.name', 'Rahul');
    await storage.setItem('lampstudio.hub.pairToken', 'tok-1');
    await expect(mode.getHubIdentity()).resolves.toEqual({ clientId: 'client-kept', name: 'Rahul', pairToken: 'tok-1' });
  });
});

describe('startHubMode (browser, mode.web.ts)', () => {
  test('always the hub that served the page, at ws(s)://<host>/ws; never connects directly', async () => {
    const web = jest.requireActual<typeof import('./mode.web')>('./mode.web');
    expect(web.pageSocketUrl({ protocol: 'http:', host: 'apurv-mac.local:8080' })).toBe('ws://apurv-mac.local:8080/ws');
    expect(web.pageSocketUrl({ protocol: 'https:', host: 'lamp.example' })).toBe('wss://lamp.example/ws');
    const connect = jest.spyOn(conn, 'connectLamp');
    const location = { protocol: 'http:', host: '192.168.1.40:8080' } as Location;
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'location');
    Object.defineProperty(globalThis, 'location', { value: location, configurable: true });
    try {
      await expect(web.startHubMode()).resolves.toBe('hub');
    } finally {
      if (saved) Object.defineProperty(globalThis, 'location', saved);
      else delete (globalThis as { location?: unknown }).location;
    }
    expect(clients.map((c) => c.options.url)).toEqual(['ws://192.168.1.40:8080/ws']);
    expect(service.lamp.isRemote()).toBe(true);
    await expect(web.redecideHubMode()).resolves.toBe('hub');
    expect(connect).not.toHaveBeenCalled();
  });
});
