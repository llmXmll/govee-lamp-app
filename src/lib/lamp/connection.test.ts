import type { LampTransport, TransportKind } from '../govee/types';
import { DEFAULT_CONNECTION, DEFAULT_SETTINGS, type LampConnection, type Settings } from '../store/types';

// connection.ts keeps module state (factories, the shared attempt, the lamp singleton):
// every test loads fresh copies of the modules (requireActual shares the registry that
// connection.ts itself imports from, so these are the very instances it uses).
let conn: typeof import('./connection');
let service: typeof import('./service');
let store: typeof import('../store/store');
let secrets: typeof import('../store/secrets');
let demo: typeof import('../govee/demo');

beforeEach(() => {
  jest.resetModules();
  conn = jest.requireActual<typeof import('./connection')>('./connection');
  service = jest.requireActual<typeof import('./service')>('./service');
  store = jest.requireActual<typeof import('../store/store')>('../store/store');
  secrets = jest.requireActual<typeof import('../store/secrets')>('../store/secrets');
  demo = jest.requireActual<typeof import('../govee/demo')>('../govee/demo');
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

function seedStore(settings: Partial<Settings> = {}, connection: Partial<LampConnection> = {}) {
  store.useAppStore.setState({
    settings: { ...DEFAULT_SETTINGS, ...settings },
    connection: { ...DEFAULT_CONNECTION, ...connection },
  });
}

/** An in-memory lamp that reports itself as `kind`. */
function fakeTransport(kind: TransportKind, overrides: Partial<LampTransport> = {}): LampTransport {
  return { ...demo.createDemoTransport({ latencyMs: 0 }), kind, ...overrides };
}

async function flushPromises() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

test('demo is registered when the module loads', () => {
  expect(conn.hasTransportFactory('demo')).toBe(true);
  expect(conn.hasTransportFactory('lan')).toBe(false);
});

test('hasRealTransport(): false in this build (demo only); true once a lan or cloud factory registers', () => {
  expect(conn.hasRealTransport()).toBe(false);
  conn.registerTransportFactory('cloud', async () => null);
  expect(conn.hasRealTransport()).toBe(true);
});

test('auto: lan factory returns null, cloud not registered -> demo connected; detail "Demo lamp (not your real lamp)"', async () => {
  const lan = jest.fn(async () => null);
  conn.registerTransportFactory('lan', lan);

  const status = await conn.connectLamp();
  expect(lan).toHaveBeenCalledTimes(1);
  expect(status).toEqual({
    kind: 'demo',
    connected: true,
    connecting: false,
    error: null,
    detail: 'Demo lamp (not your real lamp)',
  });
  expect(service.lamp.getStatus()).toEqual(status);
  expect(service.lamp.getTransport()?.kind).toBe('demo');
});

test('auto: lan factory throws -> next kinds tried', async () => {
  conn.registerTransportFactory('lan', async () => {
    throw new Error('Lamp not found on Wi-Fi');
  });
  conn.registerTransportFactory('cloud', async () => fakeTransport('cloud'));

  const status = await conn.connectLamp();
  expect(status).toMatchObject({ kind: 'cloud', connected: true, error: null, detail: 'Govee cloud' });
});

test('auto: a transport that fails to connect -> next kinds tried', async () => {
  conn.registerTransportFactory('lan', async () =>
    fakeTransport('lan', {
      connect: async () => {
        throw new Error('No route to the lamp');
      },
    }),
  );

  const status = await conn.connectLamp();
  expect(status).toMatchObject({ kind: 'demo', connected: true, error: null });
});

test('auto: if all fail status.error is the last error and the old transport is dropped', async () => {
  await conn.connectLamp();
  const previous = service.lamp.getTransport();
  expect(previous?.isConnected()).toBe(true);

  conn.registerTransportFactory('lan', async () => {
    throw new Error('LAN failed');
  });
  conn.registerTransportFactory('cloud', async () => {
    throw new Error('Cloud failed');
  });
  conn.registerTransportFactory('demo', async () => {
    throw new Error('Demo failed');
  });

  const status = await conn.connectLamp();
  expect(status).toEqual({ kind: null, connected: false, connecting: false, error: 'Demo failed', detail: null });
  expect(service.lamp.getTransport()).toBeNull();
  expect(previous?.isConnected()).toBe(false);
});

test('specific preference "lan" tries only lan', async () => {
  seedStore({ transportPreference: 'lan' }, { ip: '192.168.1.42' });
  const demoFactory = jest.fn(async () => fakeTransport('demo'));
  conn.registerTransportFactory('demo', demoFactory);
  conn.registerTransportFactory('lan', async () => fakeTransport('lan'));

  expect(await conn.connectLamp()).toMatchObject({
    kind: 'lan',
    connected: true,
    detail: '192.168.1.42 over Wi-Fi',
  });

  conn.registerTransportFactory('lan', async () => null);
  const status = await conn.connectLamp();
  expect(status).toMatchObject({ kind: null, connected: false, connecting: false });
  expect(status.error).toBeTruthy();
  expect(demoFactory).not.toHaveBeenCalled();
});

test('factories get the stored connection, settings and the Govee key', async () => {
  const key = 'govee-key-123';
  jest.spyOn(secrets, 'getSecret').mockImplementation(async (name) => (name === 'goveeApiKey' ? key : null));
  seedStore({ maxFps: 20 }, { ip: '10.0.0.7', device: 'AA:BB:CC:DD', sku: 'H8076' });
  const lan = jest.fn(async () => null);
  conn.registerTransportFactory('lan', lan);

  await conn.connectLamp();
  expect(lan).toHaveBeenCalledWith({
    connection: { ...DEFAULT_CONNECTION, ip: '10.0.0.7', device: 'AA:BB:CC:DD', sku: 'H8076' },
    settings: { ...DEFAULT_SETTINGS, maxFps: 20 },
    secrets: { goveeApiKey: 'govee-key-123' },
  });
});

test('concurrent connectLamp() calls share one attempt', async () => {
  seedStore({ transportPreference: 'lan' }, { ip: '192.168.1.42' });
  const lan = jest.fn(async () => fakeTransport('lan'));
  conn.registerTransportFactory('lan', lan);

  const [a, b] = await Promise.all([conn.connectLamp(), conn.connectLamp()]);
  expect(lan).toHaveBeenCalledTimes(1);
  expect(a).toEqual(b);

  await conn.connectLamp(); // once settled, a new call starts a new attempt
  expect(lan).toHaveBeenCalledTimes(2);
});

test('connectLamp never rejects', async () => {
  jest.spyOn(secrets, 'getSecret').mockRejectedValue(new Error('Keychain locked'));
  conn.registerTransportFactory('lan', async () => {
    throw 'not an Error object';
  });
  await expect(conn.connectLamp()).resolves.toMatchObject({ kind: 'demo', connected: true });

  conn.registerTransportFactory('demo', async () => {
    throw new Error('Demo failed');
  });
  await expect(conn.connectLamp()).resolves.toMatchObject({ connected: false, error: 'Demo failed' });
});

test('connecting is true while trying, and an old error is cleared', async () => {
  let release: () => void = () => {};
  conn.registerTransportFactory(
    'lan',
    () =>
      new Promise<null>((resolve) => {
        release = () => resolve(null);
      }),
  );
  service.lamp.setStatus({ error: 'Old error' });

  const attempt = conn.connectLamp();
  await flushPromises();
  expect(service.lamp.getStatus()).toMatchObject({ connecting: true, error: null });

  release();
  expect(await attempt).toMatchObject({ kind: 'demo', connected: true, connecting: false });
});

test('a lan factory that moves the stored ip (a sweep found the lamp elsewhere) -> status.detail shows the new ip', async () => {
  seedStore({ transportPreference: 'lan' }, { ip: '192.168.1.42', device: 'AA:BB:CC:DD' });
  conn.registerTransportFactory('lan', async () => {
    store.useAppStore.getState().setConnection({ ip: '192.168.1.77', lastSeenAt: Date.now() });
    return fakeTransport('lan');
  });

  const status = await conn.connectLamp();
  expect(status).toMatchObject({ kind: 'lan', connected: true, detail: '192.168.1.77 over Wi-Fi' });
});

test('describeTransport("lan", {ip:"192.168.1.42",...}) -> "192.168.1.42 over Wi-Fi"', () => {
  const at: LampConnection = { ...DEFAULT_CONNECTION, ip: '192.168.1.42' };
  expect(conn.describeTransport('lan', at)).toBe('192.168.1.42 over Wi-Fi');
  expect(conn.describeTransport('cloud', at)).toBe('Govee cloud');
  expect(conn.describeTransport('ble', at)).toBe('Bluetooth');
  expect(conn.describeTransport('demo', at)).toBe('Demo lamp (not your real lamp)');
});

test('disconnectLamp drops the transport', async () => {
  await conn.connectLamp();
  const transport = service.lamp.getTransport();

  await conn.disconnectLamp();
  expect(transport?.isConnected()).toBe(false);
  expect(service.lamp.getTransport()).toBeNull();
  expect(service.lamp.getStatus()).toMatchObject({ kind: null, connected: false, connecting: false, error: null });
});

test('disconnectLamp during a connect attempt ends disconnected', async () => {
  seedStore({ transportPreference: 'lan' }, { ip: '192.168.1.42' });
  const lan = fakeTransport('lan');
  let release: () => void = () => {};
  conn.registerTransportFactory(
    'lan',
    () =>
      new Promise<LampTransport>((resolve) => {
        release = () => resolve(lan);
      }),
  );

  const attempt = conn.connectLamp();
  await flushPromises();
  const disconnected = conn.disconnectLamp();
  release();
  await Promise.all([attempt, disconnected]);

  expect(service.lamp.getTransport()).toBeNull();
  expect(lan.isConnected()).toBe(false);
  expect(service.lamp.getStatus()).toMatchObject({ kind: null, connected: false, connecting: false });
});

test('reconnecting to the demo lamp keeps what it shows', async () => {
  const blue = { r: 0, g: 0, b: 255 };
  await conn.connectLamp();
  await service.lamp.setColor(blue);

  await conn.disconnectLamp();
  await conn.connectLamp();
  expect(service.lamp.getTransport()?.kind).toBe('demo');
  expect(service.lamp.getState().color).toEqual(blue);
});

test('a hung connect is given up after CONNECT_TIMEOUT_MS and disconnected; the next kind is tried', async () => {
  jest.useFakeTimers();
  expect(conn.CONNECT_TIMEOUT_MS).toBe(8000);
  const disconnect = jest.fn(async () => {});
  conn.registerTransportFactory('lan', async () =>
    fakeTransport('lan', { connect: () => new Promise<void>(() => {}), disconnect }),
  );

  const attempt = conn.connectLamp();
  await jest.advanceTimersByTimeAsync(conn.CONNECT_TIMEOUT_MS - 1);
  expect(service.lamp.getStatus()).toMatchObject({ connecting: true, connected: false });
  await jest.advanceTimersByTimeAsync(1000);
  expect(await attempt).toMatchObject({ kind: 'demo', connected: true });
  expect(disconnect).toHaveBeenCalledTimes(1);
});

test('a factory that never settles is given up too, and a transport it delivers late is disconnected', async () => {
  jest.useFakeTimers();
  const disconnect = jest.fn(async () => {});
  let deliver: (t: LampTransport) => void = () => {};
  conn.registerTransportFactory(
    'lan',
    () =>
      new Promise<LampTransport>((resolve) => {
        deliver = resolve;
      }),
  );

  const attempt = conn.connectLamp();
  await jest.advanceTimersByTimeAsync(conn.CONNECT_TIMEOUT_MS + 1000);
  expect(await attempt).toMatchObject({ kind: 'demo', connected: true });

  deliver(fakeTransport('lan', { disconnect }));
  await flushPromises();
  expect(disconnect).toHaveBeenCalledTimes(1);
  expect(service.lamp.getTransport()?.kind).toBe('demo');
});

test('disconnectLamp does not wait for a hung attempt, and the next connectLamp starts afresh', async () => {
  jest.useFakeTimers();
  seedStore({ transportPreference: 'lan' }, { ip: '192.168.1.42' });
  const lan = jest.fn(() => new Promise<LampTransport | null>(() => {}));
  conn.registerTransportFactory('lan', lan);
  void conn.connectLamp();
  await flushPromises();

  let disconnected = false;
  void conn.disconnectLamp().then(() => {
    disconnected = true;
  });
  await flushPromises();
  expect(disconnected).toBe(true);
  expect(service.lamp.getStatus()).toMatchObject({ connected: false, connecting: false });

  void conn.connectLamp();
  await flushPromises();
  expect(lan).toHaveBeenCalledTimes(2);
});

test('a transport whose connect throws is disconnected', async () => {
  const disconnect = jest.fn(async () => {});
  conn.registerTransportFactory('lan', async () =>
    fakeTransport('lan', {
      connect: async () => {
        throw new Error('No route to the lamp');
      },
      disconnect,
    }),
  );
  await conn.connectLamp();
  expect(disconnect).toHaveBeenCalledTimes(1);
});

test('disconnectLamp cancels a running sequence', async () => {
  jest.useFakeTimers();
  const running = service.lamp.run({
    kind: 'sequence',
    steps: [
      { kind: 'color', color: '#ff0000' },
      { kind: 'wait', ms: 60_000 },
      { kind: 'color', color: '#00ff00' },
    ],
  });
  await jest.advanceTimersByTimeAsync(1000);

  await conn.disconnectLamp();
  await jest.advanceTimersByTimeAsync(60_000);
  await running;
  expect(service.lamp.getState().color).toEqual({ r: 255, g: 0, b: 0 });
});
