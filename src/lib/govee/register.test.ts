import { AppState } from 'react-native';

import { DEFAULT_CAPABILITIES } from './capabilities';
import type { CloudTransport, CloudTransportOptions } from './cloud';
import type { LanTransport, LanTransportOptions } from './lan';
import { LAN_TIMING } from './lanClient';
import { toBase64 } from './packets';
import { LampError, type DiscoveredLamp, type LampTransport, type SegmentColor } from './types';
import { DEFAULT_CONNECTION, DEFAULT_SETTINGS, type LampConnection, type Settings } from '../store/types';

// register.ts subscribes at module load (AppState, the store) and registers into connection.ts's
// module-level factory map: every test loads fresh copies, like connection.test.ts.
let reg: typeof import('./register');
let conn: typeof import('../lamp/connection');
let service: typeof import('../lamp/service');
let store: typeof import('../store/store');
let setup: typeof import('../lamp/setup');

function load() {
  reg = jest.requireActual<typeof import('./register')>('./register');
}

beforeEach(() => {
  jest.resetModules();
  conn = jest.requireActual<typeof import('../lamp/connection')>('../lamp/connection');
  service = jest.requireActual<typeof import('../lamp/service')>('../lamp/service');
  store = jest.requireActual<typeof import('../store/store')>('../store/store');
  setup = jest.requireActual<typeof import('../lamp/setup')>('../lamp/setup');
  store.useAppStore.setState({
    connection: DEFAULT_CONNECTION,
    settings: DEFAULT_SETTINGS,
    capabilities: DEFAULT_CAPABILITIES,
  });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const LAMP: DiscoveredLamp = { ip: '192.168.1.42', device: 'AA:BB:CC:DD:EE:FF:00:11', sku: 'H8076' };

function ctx(connection: Partial<LampConnection> = {}, key: string | null = null, settings: Partial<Settings> = {}) {
  return {
    connection: { ...DEFAULT_CONNECTION, ...connection },
    settings: { ...DEFAULT_SETTINGS, ...settings },
    secrets: { goveeApiKey: key },
  };
}

/** A LampTransport that records nothing but reports itself as `kind`. */
function stub(kind: LampTransport['kind'], extra: Record<string, unknown> = {}): LampTransport {
  const noop = async () => undefined;
  return {
    kind,
    capabilities: {
      power: true,
      brightness: true,
      color: true,
      white: true,
      segmentColors: true,
      segmentBrightness: true,
      scenes: true,
      music: true,
      gradient: true,
      frameStreaming: false,
      rawPackets: false,
      readState: false,
      maxFps: 1,
      maxFrameHz: 1,
    },
    connect: noop,
    disconnect: noop,
    isConnected: () => true,
    power: noop,
    brightness: noop,
    color: noop,
    white: noop,
    segmentColors: noop,
    segmentBrightness: noop,
    scene: noop,
    music: noop,
    gradient: noop,
    queryState: async () => null,
    ...extra,
  };
}

/** Fakes for every LAN factory dependency; `lanOptions` / `cloudOptions` capture what was built. */
function lanDeps(overrides: Partial<import('./register').LanFactoryDeps> = {}) {
  const lanOptions: LanTransportOptions[] = [];
  const cloudOptions: CloudTransportOptions[] = [];
  const deps: import('./register').LanFactoryDeps = {
    isLanAvailable: () => true,
    probeLamp: jest.fn(async () => LAMP),
    discoverLamps: jest.fn(async () => []),
    createLanTransport: jest.fn((o: LanTransportOptions) => {
      lanOptions.push(o);
      return stub('lan', { ip: o.ip, found: null, sendHz: 1, droppedTicks: 0 }) as LanTransport;
    }),
    createCloudTransport: jest.fn((o: CloudTransportOptions) => {
      cloudOptions.push(o);
      return stub('cloud', { device: o.device ?? null }) as CloudTransport;
    }),
    ...overrides,
  };
  return { deps, lanOptions, cloudOptions };
}

describe('lanFactory', () => {
  test('no IP or LAN unavailable -> null', async () => {
    load();
    const { deps } = lanDeps();
    await expect(reg.lanFactory(deps)(ctx())).resolves.toBeNull();
    await expect(reg.lanFactory({ ...deps, isLanAvailable: () => false })(ctx({ ip: LAMP.ip }))).resolves.toBeNull();
    expect(deps.probeLamp).not.toHaveBeenCalled();
  });

  test('probe answers at the stored IP -> a LAN transport for that IP whose caps() reads the store and maxFps() reads settings', async () => {
    load();
    const { deps, lanOptions } = lanDeps();
    const t = await reg.lanFactory(deps)(ctx({ ip: LAMP.ip, device: LAMP.device }));
    expect(t?.kind).toBe('lan');
    expect(deps.probeLamp).toHaveBeenCalledWith(LAMP.ip, reg.LAN_FACTORY_TIMING.probeMs);
    expect(deps.discoverLamps).not.toHaveBeenCalled();
    expect(lanOptions).toHaveLength(1);
    const o = lanOptions[0]!;
    expect(o.ip).toBe(LAMP.ip);
    expect(o.device).toBe(LAMP.device);
    expect(o.caps?.().segments).toBe(7);
    store.useAppStore.getState().setCapabilities({ segments: 14 });
    expect(o.caps?.().segments).toBe(14);
    expect(o.maxFps?.()).toBe(30);
    store.useAppStore.getState().setSettings({ maxFps: 12 });
    expect(o.maxFps?.()).toBe(12);
  });

  describe('direct mode arm check (lan.ts armCheck with the store)', () => {
    const statusPt = (armed: boolean) => ({ cmd: 'status', data: { onOff: 1, brightness: 100, pt: toBase64(Uint8Array.from([0xbb, 0, 1, 0xb2, armed ? 1 : 0, 0])) } });
    const RAZER_CAPS = { lanPtReal: 'confirmed' as const, razer: 'confirmed' as const, icCount: 14 as const };
    /** A real LAN transport with register's armCheck, on a fake LAN client whose lamp reports `armed`. */
    async function direct(armed: boolean) {
      const { deps, lanOptions } = lanDeps();
      await reg.lanFactory(deps)(ctx({ ip: LAMP.ip, device: LAMP.device }));
      const sent: string[] = [];
      const requests: string[] = [];
      const client = {
        send: jest.fn(async (_ip: string, d: { cmd: string }) => {
          sent.push(d.cmd);
          return { queuedMs: 0 };
        }),
        request: jest.fn(async (_ip: string, d: { cmd: string }) => {
          requests.push(d.cmd);
          return d.cmd === 'status' ? statusPt(armed) : null;
        }),
        probe: jest.fn(async () => LAMP),
        listen: () => () => undefined,
        cancel: () => undefined,
        pending: () => 0,
        suspend: async () => undefined,
      };
      const lanMod = jest.requireActual<typeof import('./lan')>('./lan');
      const t = lanMod.createLanTransport({ ...lanOptions[0]!, client: client as never, caps: () => ({ ...DEFAULT_CAPABILITIES, ...RAZER_CAPS }), fallback: null });
      await t.connect();
      return { t, sent, requests, armCheck: lanOptions[0]!.armCheck! };
    }
    const frame = { colors: Array.from({ length: 14 }, () => ({ r: 255, g: 0, b: 0 })), brightness: 80 };
    const settle = async () => {
      for (let i = 0; i < 5; i++) await jest.advanceTimersByTimeAsync(200);
    };

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('(a) no hub known: a lamp that reports armed is armed at once, no status asked (direct mode as before the hub)', async () => {
      load();
      store.useAppStore.getState().setConnection({ hubAddress: null });
      const d = await direct(true);
      void d.t.frame!(frame);
      await jest.advanceTimersByTimeAsync(0);
      expect(d.requests.filter((c) => c === 'status')).toEqual([]);
      expect(d.sent[0]).toBe('razer');
      await settle();
      expect(service.lamp.getStatus().detail).not.toBe('The Mac hub is driving the lamp.');
    });

    test('(b) hub known and this phone armed the lamp in an earlier process (persisted marker): it streams', async () => {
      load();
      // a fresh process: the marker comes back from the persisted store (iOS killed the app mid-stream)
      const mocked = jest.requireMock<{ default?: { setItem(k: string, v: string): Promise<void> } }>('@react-native-async-storage/async-storage');
      const storage = (mocked.default ?? mocked) as { setItem(k: string, v: string): Promise<void> };
      await storage.setItem('lamp-studio', JSON.stringify({ state: { connection: { ip: LAMP.ip, hubAddress: '192.168.1.40', directArmed: true } }, version: 1 }));
      await store.useAppStore.persist.rehydrate();
      expect(store.useAppStore.getState().connection).toMatchObject({ hubAddress: '192.168.1.40', directArmed: true });
      const d = await direct(true);
      void d.t.frame!(frame);
      await settle();
      expect(d.sent.filter((c) => c === 'razer').length).toBeGreaterThanOrEqual(2); // arm + frame
      expect(service.lamp.getStatus().detail).not.toBe('The Mac hub is driving the lamp.');
    });

    test('(c) hub known, no own marker, lamp armed: refused with the detail, nothing razer sent', async () => {
      load();
      store.useAppStore.getState().setConnection({ hubAddress: '192.168.1.40', directArmed: false });
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined); // "a frame was not sent (The Mac hub ...)"
      const d = await direct(true);
      void d.t.frame!(frame);
      await settle();
      expect(d.requests).toContain('status');
      expect(d.sent.filter((c) => c === 'razer')).toEqual([]);
      expect(service.lamp.getStatus().detail).toBe('The Mac hub is driving the lamp.');
      expect(warn).toHaveBeenCalled();
    });

    test('the own-arm marker is persisted in the per-device connection: set on arm, cleared on disarm', async () => {
      load();
      store.useAppStore.getState().setConnection({ hubAddress: '192.168.1.40', directArmed: false });
      const d = await direct(false);
      void d.t.frame!(frame);
      await settle();
      expect(store.useAppStore.getState().connection.directArmed).toBe(true);
      expect(d.armCheck.armedHere()).toBe(true);
      await d.t.stopStreaming!();
      expect(store.useAppStore.getState().connection.directArmed).toBe(false);
    });
  });

  test('a Govee key in ctx.secrets -> the LAN transport gets a cloud fallback; no key -> fallback null', async () => {
    load();
    const { deps, lanOptions, cloudOptions } = lanDeps();
    await reg.lanFactory(deps)(ctx({ ip: LAMP.ip, device: LAMP.device }, 'key-1'));
    expect(lanOptions[0]!.fallback?.kind).toBe('cloud');
    expect(cloudOptions).toEqual([{ apiKey: 'key-1', device: LAMP.device }]);

    await reg.lanFactory(deps)(ctx({ ip: LAMP.ip }, null));
    expect(lanOptions[1]!.fallback).toBeNull();
    expect(cloudOptions).toHaveLength(1);
  });

  test('no answer, device known, sweep finds the same device at .77 -> setConnection({ip: ".77", lastSeenAt}) and a transport for .77', async () => {
    load();
    jest.useFakeTimers();
    jest.setSystemTime(1_700_000_000_000);
    const moved: DiscoveredLamp = { ...LAMP, ip: '192.168.1.77', device: 'aabbccddeeff0011' };
    const { deps, lanOptions } = lanDeps({
      probeLamp: jest.fn(async () => null),
      discoverLamps: jest.fn(async () => [{ ip: '192.168.1.9', device: '11:22:33:44:55:66:77:88', sku: 'H8076' }, moved]),
    });
    store.useAppStore.getState().setConnection({ ip: LAMP.ip, device: LAMP.device, sku: 'H8076', lastSeenAt: 1 });

    const t = await reg.lanFactory(deps)(ctx({ ip: LAMP.ip, device: LAMP.device }));
    expect(deps.discoverLamps).toHaveBeenCalledWith({ timeoutMs: reg.LAN_FACTORY_TIMING.sweepMs });
    expect(t?.kind).toBe('lan');
    expect(lanOptions[0]!.ip).toBe('192.168.1.77');
    expect(store.useAppStore.getState().connection).toMatchObject({
      ip: '192.168.1.77',
      device: LAMP.device,
      lastSeenAt: 1_700_000_000_000,
    });
  });

  test('another Govee device answers at the stored IP -> the sweep finds the lamp by device id', async () => {
    load();
    const { deps, lanOptions } = lanDeps({
      probeLamp: jest.fn(async () => ({ ip: LAMP.ip, device: '11:22:33:44:55:66:77:88', sku: 'H6199' })),
      discoverLamps: jest.fn(async () => [{ ...LAMP, ip: '192.168.1.80' }]),
    });
    await reg.lanFactory(deps)(ctx({ ip: LAMP.ip, device: LAMP.device }));
    expect(lanOptions[0]!.ip).toBe('192.168.1.80');
  });

  test('no stored device and a non-H8076 answers at the stored IP -> no transport for that IP, otherSku rejected', async () => {
    load();
    const { deps, lanOptions } = lanDeps({
      probeLamp: jest.fn(async () => ({ ip: LAMP.ip, device: '11:22:33:44:55:66:77:88', sku: 'H6199' })),
    });
    const err = await reg.lanFactory(deps)(ctx({ ip: LAMP.ip })).catch((e: unknown) => e);
    expect((err as Error).name).toBe('LampError');
    expect((err as LampError).code).toBe('unsupported');
    expect((err as LampError).message).toBe(setup.SETUP_COPY.otherSku('H6199'));
    expect(lanOptions).toHaveLength(0);
    expect(deps.discoverLamps).not.toHaveBeenCalled(); // no device id to sweep for

    // No stored device and the floor lamp answers: that is the lamp.
    const ok = lanDeps();
    const t = await reg.lanFactory(ok.deps)(ctx({ ip: LAMP.ip }));
    expect(t?.kind).toBe('lan');
    expect(ok.lanOptions[0]!.ip).toBe(LAMP.ip);
  });

  test('no answer and not found -> rejects unreachable with SETUP_COPY.noAnswer(ip)', async () => {
    load();
    const { deps } = lanDeps({ probeLamp: jest.fn(async () => null) });
    const err = await reg.lanFactory(deps)(ctx({ ip: LAMP.ip, device: LAMP.device })).catch((e: unknown) => e);
    // The modules were reloaded: compare by name, not by the test file's own LampError class.
    expect((err as Error).name).toBe('LampError');
    expect((err as LampError).code).toBe('unreachable');
    expect((err as LampError).message).toBe(setup.SETUP_COPY.noAnswer(LAMP.ip));
    expect(deps.discoverLamps).toHaveBeenCalledTimes(1);

    // No device known: nothing to sweep for.
    const err2 = await reg.lanFactory(deps)(ctx({ ip: LAMP.ip })).catch((e: unknown) => e);
    expect((err2 as LampError).message).toBe(setup.SETUP_COPY.noAnswer(LAMP.ip));
    expect(deps.discoverLamps).toHaveBeenCalledTimes(1);
  });

  test('a permission_denied sweep rejects as it is (the setup copy explains it)', async () => {
    load();
    const denied = new LampError('denied', 'permission_denied');
    const { deps } = lanDeps({ probeLamp: jest.fn(async () => null), discoverLamps: jest.fn(async () => Promise.reject(denied)) });
    await expect(reg.lanFactory(deps)(ctx({ ip: LAMP.ip, device: LAMP.device }))).rejects.toBe(denied);
  });

  test('probe + sweep fit inside CONNECT_TIMEOUT_MS (8000)', async () => {
    load();
    jest.useFakeTimers();
    const { probeMs, sweepMs } = reg.LAN_FACTORY_TIMING;
    expect(probeMs).toBe(1500);
    expect(sweepMs).toBe(4000);
    // The factory's probe and sweep, then the transport's own connect() probe, within one kind's budget.
    expect(probeMs + sweepMs + LAN_TIMING.probeTimeoutMs).toBeLessThanOrEqual(conn.CONNECT_TIMEOUT_MS);

    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const { deps } = lanDeps({
      probeLamp: jest.fn(async (_ip: string, timeoutMs: number) => {
        await wait(timeoutMs);
        return null;
      }),
      discoverLamps: jest.fn(async (o: { timeoutMs?: number }) => {
        await wait(o.timeoutMs ?? 0);
        return [{ ...LAMP, ip: '192.168.1.77' }];
      }),
    });
    let settled = false;
    const p = reg.lanFactory(deps)(ctx({ ip: LAMP.ip, device: LAMP.device })).then((t) => {
      settled = true;
      return t;
    });
    await jest.advanceTimersByTimeAsync(probeMs + sweepMs - 1);
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
    expect((await p)?.kind).toBe('lan');
  });
});

describe('cloudFactory', () => {
  test('no key -> null; key -> cloud transport with ctx.secrets.goveeApiKey and connection.device', async () => {
    load();
    const { deps, cloudOptions } = lanDeps();
    const factory = reg.cloudFactory({ createCloudTransport: deps.createCloudTransport });
    await expect(factory(ctx({ device: LAMP.device }, null))).resolves.toBeNull();
    expect(cloudOptions).toHaveLength(0);
    const t = await factory(ctx({ device: LAMP.device }, 'key-2'));
    expect(t?.kind).toBe('cloud');
    expect(cloudOptions).toEqual([{ apiKey: 'key-2', device: LAMP.device }]);
  });

  test('a multi-colour paint routed to the cloud keeps at most 3 groups, the ones with most segments', async () => {
    load();
    const seen: SegmentColor[][] = [];
    const { deps } = lanDeps({
      createCloudTransport: jest.fn(
        () =>
          stub('cloud', {
            device: 'dev',
            segmentColors: async (groups: SegmentColor[]) => {
              seen.push(groups);
            },
          }) as CloudTransport,
      ),
    });
    const t = (await reg.cloudFactory({ createCloudTransport: deps.createCloudTransport })(ctx({}, 'k')))!;
    expect((t as CloudTransport).device).toBe('dev');
    const red = { r: 255, g: 0, b: 0 };
    const groups: SegmentColor[] = [
      { segments: [0], rgb: red },
      { segments: [1, 2], rgb: red },
      { segments: [3], rgb: red },
      { segments: [4, 5, 6], rgb: red },
      { segments: [7], rgb: red },
    ];
    await t.segmentColors(groups);
    // All red: the omitted segments 3 and 7 are equally near every kept colour and join the first kept group.
    expect(seen).toEqual([[{ segments: [0, 3, 7], rgb: red }, groups[1], groups[3]]]);
    expect(reg.MAX_CLOUD_GROUPS).toBe(3);
    // Three or fewer groups pass untouched.
    await t.segmentColors(groups.slice(0, 3));
    expect(seen[1]).toEqual(groups.slice(0, 3));
  });

  test('7 distinct colours -> 3 groups covering all 7 segments; each omitted segment lands on the nearest kept colour', () => {
    const red = { r: 255, g: 0, b: 0 };
    const green = { r: 0, g: 255, b: 0 };
    const blue = { r: 0, g: 0, b: 255 };
    const groups: SegmentColor[] = [
      { segments: [0], rgb: red },
      { segments: [1], rgb: green },
      { segments: [2], rgb: blue },
      { segments: [3], rgb: { r: 200, g: 0, b: 0 } }, // nearest red
      { segments: [4], rgb: { r: 0, g: 200, b: 30 } }, // nearest green
      { segments: [5], rgb: { r: 0, g: 0, b: 180 } }, // nearest blue
      { segments: [6], rgb: { r: 255, g: 120, b: 0 } }, // nearest red
    ];
    // Equal sizes: the first three groups are kept, in their order, and every other segment moves to one of them.
    expect(reg.dominantGroups(groups)).toEqual([
      { segments: [0, 3, 6], rgb: red },
      { segments: [1, 4], rgb: green },
      { segments: [2, 5], rgb: blue },
    ]);
    // The caller's groups are not mutated.
    expect(groups[0]!.segments).toEqual([0]);
    // Larger groups win and keep their order; a dropped group's segments follow its colour, not its position.
    const sized: SegmentColor[] = [
      { segments: [0], rgb: { r: 10, g: 0, b: 0 } }, // dropped -> nearest is red (group 3)
      { segments: [1, 2], rgb: green },
      { segments: [3, 4], rgb: blue },
      { segments: [5, 6], rgb: red },
    ];
    expect(reg.dominantGroups(sized)).toEqual([
      { segments: [1, 2], rgb: green },
      { segments: [3, 4], rgb: blue },
      { segments: [5, 6, 0], rgb: red },
    ]);
  });
});

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

// Review Focus 1: the lamp got a new address while the app was open or in the background.
describe('onForeground', () => {
  const MOVED: DiscoveredLamp = { ...LAMP, ip: '192.168.1.77' };

  function connectedOverLan() {
    load();
    store.useAppStore.getState().setConnection({ ip: LAMP.ip, device: LAMP.device, sku: LAMP.sku });
    service.lamp.setStatus({ kind: 'lan', connected: true, connecting: false, error: null });
    const refresh = jest.spyOn(service.lamp, 'refresh').mockResolvedValue(undefined);
    const connect = jest.spyOn(conn, 'connectLamp').mockResolvedValue(service.lamp.getStatus());
    return { refresh, connect };
  }

  test('the lamp still answers at its address: no sweep, no reconnect, the state is refreshed', async () => {
    const { refresh, connect } = connectedOverLan();
    const probeLamp = jest.fn(async () => LAMP);
    const discoverLamps = jest.fn(async () => [MOVED]);
    await reg.onForeground({ isLanAvailable: () => true, probeLamp, discoverLamps });
    expect(probeLamp).toHaveBeenCalledWith(LAMP.ip, reg.LAN_FACTORY_TIMING.probeMs);
    expect(discoverLamps).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(store.useAppStore.getState().connection.ip).toBe(LAMP.ip);
  });

  test('silent at the old address, found by device id at a new one: the stored IP follows and the lamp reconnects', async () => {
    const { refresh, connect } = connectedOverLan();
    const discoverLamps = jest.fn(async () => [{ ...MOVED, device: 'aabbccddeeff0011' }]);
    await reg.onForeground({ isLanAvailable: () => true, probeLamp: async () => null, discoverLamps });
    expect(discoverLamps).toHaveBeenCalledWith({ timeoutMs: reg.LAN_FACTORY_TIMING.sweepMs });
    expect(store.useAppStore.getState().connection.ip).toBe(MOVED.ip);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled(); // the new transport refreshes itself
  });

  test('another Govee device now sits at the old address: the sweep still finds the lamp', async () => {
    const { connect } = connectedOverLan();
    const stranger: DiscoveredLamp = { ip: LAMP.ip, device: '11:22:33:44:55:66:77:88', sku: 'H6159' };
    await reg.onForeground({ isLanAvailable: () => true, probeLamp: async () => stranger, discoverLamps: async () => [MOVED] });
    expect(store.useAppStore.getState().connection.ip).toBe(MOVED.ip);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  test('the lamp is nowhere (switched off, Wi-Fi still waking): nothing changes, no drop to the demo lamp', async () => {
    const { refresh, connect } = connectedOverLan();
    await reg.onForeground({ isLanAvailable: () => true, probeLamp: async () => null, discoverLamps: async () => [] });
    expect(connect).not.toHaveBeenCalled();
    expect(store.useAppStore.getState().connection.ip).toBe(LAMP.ip);
    expect(service.lamp.getStatus()).toMatchObject({ kind: 'lan', connected: true });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  test('a sweep that fails (no Wi-Fi yet) never rejects and still refreshes', async () => {
    const { refresh, connect } = connectedOverLan();
    const discoverLamps = jest.fn(async () => {
      throw new LampError('Connect your phone to your home Wi-Fi first.', 'unreachable');
    });
    await expect(reg.onForeground({ isLanAvailable: () => true, probeLamp: async () => null, discoverLamps })).resolves.toBeUndefined();
    expect(connect).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  test('not on Wi-Fi control (demo or cloud): no probe, only the refresh', async () => {
    const { refresh } = connectedOverLan();
    service.lamp.setStatus({ kind: 'demo', connected: true });
    const probeLamp = jest.fn(async () => null);
    await reg.onForeground({ isLanAvailable: () => true, probeLamp, discoverLamps: async () => [MOVED] });
    expect(probeLamp).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  test('the foreground check runs first: in hub mode no probe, no reconnect, no direct refresh', async () => {
    const { refresh, connect } = connectedOverLan();
    const order: string[] = [];
    reg.setForegroundCheck(async () => {
      order.push('check');
      return 'hub';
    });
    const probeLamp = jest.fn(async () => null);
    await reg.onForeground({ isLanAvailable: () => true, probeLamp, discoverLamps: async () => [MOVED] });
    expect(order).toEqual(['check']);
    expect(probeLamp).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();

    // direct (no hub answered): the usual check follows; a failing check counts as direct too
    reg.setForegroundCheck(async () => {
      order.push('check');
      return 'direct';
    });
    const answering = jest.fn(async () => {
      order.push('probe');
      return LAMP;
    });
    await reg.onForeground({ isLanAvailable: () => true, probeLamp: answering, discoverLamps: async () => [] });
    expect(order).toEqual(['check', 'check', 'probe']);
    reg.setForegroundCheck(async () => {
      throw new Error('boom');
    });
    await expect(reg.onForeground({ isLanAvailable: () => true, probeLamp: answering, discoverLamps: async () => [] })).resolves.toBeUndefined();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  test('two returns in a row share one check', async () => {
    connectedOverLan();
    const probeLamp = jest.fn(async () => LAMP);
    const deps = { isLanAvailable: () => true, probeLamp, discoverLamps: async () => [] };
    await Promise.all([reg.onForeground(deps), reg.onForeground(deps)]);
    expect(probeLamp).toHaveBeenCalledTimes(1);
  });
});

describe('registerGoveeTransports', () => {
  test('twice registers once; hasTransportFactory("lan") and ("cloud") true', () => {
    const register = jest.spyOn(conn, 'registerTransportFactory');
    const subscribe = jest.spyOn(store.useAppStore, 'subscribe');
    const appState = jest.spyOn(AppState, 'addEventListener');
    load(); // registers at module load
    expect(conn.hasTransportFactory('lan')).toBe(true);
    expect(conn.hasTransportFactory('cloud')).toBe(true);
    expect(conn.hasRealTransport()).toBe(true);
    const calls = register.mock.calls.length;
    reg.registerGoveeTransports();
    reg.registerGoveeTransports();
    expect(register.mock.calls.length).toBe(calls);
    expect(register.mock.calls.map((c) => c[0]).sort()).toEqual(['cloud', 'lan']);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(appState).toHaveBeenCalledTimes(1);
  });

  test('AppState active -> lamp.refresh()', async () => {
    const appState = jest.spyOn(AppState, 'addEventListener');
    const refresh = jest.spyOn(service.lamp, 'refresh').mockResolvedValue(undefined);
    load();
    const handler = appState.mock.calls.find((c) => c[0] === 'change')?.[1] as (s: string) => void;
    expect(handler).toBeDefined();
    handler('background');
    await flush();
    expect(refresh).not.toHaveBeenCalled();
    handler('active');
    await flush();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  test('setCapabilities({segments: 14}) -> lamp.setProfile called with segments 14', () => {
    const setProfile = jest.spyOn(service.lamp, 'setProfile');
    load();
    expect(setProfile).toHaveBeenCalledTimes(1); // once at load, from the store's capabilities
    expect(setProfile.mock.calls[0]![0].segments).toBe(7);
    store.useAppStore.getState().setCapabilities({ segments: 14 });
    expect(setProfile).toHaveBeenCalledTimes(2);
    expect(setProfile.mock.calls[1]![0]).toMatchObject({ sku: 'H8076', segments: 14 });
    expect(service.lamp.profile.segments).toBe(14);
    // Another slice changing does not touch the profile.
    store.useAppStore.getState().setSettings({ maxFps: 5 });
    expect(setProfile).toHaveBeenCalledTimes(2);
  });
});
