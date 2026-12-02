import { CLOUD_CAPABILITIES, createCloudTransport } from './cloud';
import { CLOUD_BASE_URL, CLOUD_TIMING, createCloudClient, type CloudCapability } from './cloudClient';
import { H8076_PROFILE } from './profile';
import { findScene } from './scenes';
import type { LampProfile } from './types';

jest.mock('./scenes', () => ({ findScene: jest.fn() }));

const KEY = 'secret-govee-key-0123456789abcdef';
const LAMP = { sku: 'H8076', device: 'AA:BB:CC:DD:EE:FF:00:82', deviceName: 'Floor lamp', type: 'devices.types.light' };
const OTHER = { sku: 'H6076', device: 'AA:BB:CC:DD:EE:FF:00:11', deviceName: 'Strip', type: 'devices.types.light' };
/** The research profile (PROTOCOL.md §8): 7 segments, 2200-6500 K. Task 1 makes H8076_PROFILE say the same. */
const PROFILE: LampProfile = { ...H8076_PROFILE, segments: 7, kelvin: { min: 2200, max: 6500 } };

/** Each test gets its own device id: the per-device queue is module level. */
let n = 0;
const nextDevice = () => `AA:BB:CC:DD:EE:FF:01:${(++n).toString(16).padStart(2, '0').toUpperCase()}`;

interface Recorded {
  url: string;
  body: { payload: { sku: string; device: string; capability?: CloudCapability } } | null;
}

const ok = { code: 200, msg: 'success', capability: { state: { status: 'success' } } };

function harness(opts: { devices?: unknown[]; state?: unknown[]; scenes?: unknown[] } = {}) {
  const requests: Recorded[] = [];
  const fetchFn = jest.fn(async (input: unknown, init?: { body?: string }) => {
    const url = String(input);
    requests.push({ url, body: init?.body ? JSON.parse(init.body) : null });
    let json: unknown = ok;
    if (url.endsWith('/user/devices')) json = { code: 200, message: 'success', data: opts.devices ?? [LAMP] };
    if (url.endsWith('/device/state')) json = { code: 200, msg: 'success', payload: { capabilities: opts.state ?? [] } };
    if (url.endsWith('/device/scenes'))
      json = {
        code: 200,
        msg: 'success',
        payload: {
          capabilities: [
            {
              type: 'devices.capabilities.dynamic_scene',
              instance: 'lightScene',
              parameters: { dataType: 'ENUM', options: opts.scenes ?? [] },
            },
          ],
        },
      };
    return { status: 200, headers: { get: () => null }, json: async () => json };
  });
  const client = createCloudClient({ apiKey: KEY, fetch: fetchFn as unknown as typeof fetch });
  const controls = () => requests.filter((r) => r.url.endsWith('/device/control')).map((r) => r.body!.payload.capability!);
  return { requests, client, fetch: fetchFn as unknown as typeof fetch, controls };
}

/** Connects a transport to a fresh device id (the listed lamp gets that id). */
async function connected(opts: Parameters<typeof harness>[0] = {}) {
  const device = nextDevice();
  const h = harness({ ...opts, devices: opts.devices ?? [{ ...LAMP, device }] });
  const t = createCloudTransport({ apiKey: KEY, client: h.client, profile: PROFILE });
  const c = t.connect();
  await jest.advanceTimersByTimeAsync(0);
  await c;
  return { ...h, t, device };
}

/** Runs one transport call and lets the queue send it right away. */
async function run<T>(p: Promise<T>, ms = 0): Promise<T> {
  p.catch(() => undefined); // the outcome is read by the caller; no unhandled rejection while time passes
  await jest.advanceTimersByTimeAsync(ms);
  return p;
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(findScene).mockReset();
});

afterEach(() => {
  jest.useRealTimers();
});

test('capabilities: everything but frame streaming and raw packets; 0.1 fps', () => {
  expect(CLOUD_CAPABILITIES).toEqual({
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
    readState: true,
    maxFps: 0.1,
    maxFrameHz: 0.1,
  });
  const t = createCloudTransport({ apiKey: KEY });
  expect(t.kind).toBe('cloud');
  expect(t.frame).toBeUndefined();
  expect(t.raw).toBeUndefined();
  expect(t.startStreaming).toBeUndefined();
  expect(t.device).toBeNull();
  expect(t.isConnected()).toBe(false);
});

test('connect picks the H8076 from listDevices (opts.device first)', async () => {
  const second = { ...LAMP, device: nextDevice(), deviceName: 'Bedroom' };
  const h = harness({ devices: [OTHER, LAMP, second] });
  const first = createCloudTransport({ apiKey: KEY, client: h.client });
  await run(first.connect());
  expect(first.device).toBe(LAMP.device);
  expect(first.isConnected()).toBe(true);
  expect(h.requests[0].url).toBe(`${CLOUD_BASE_URL}/user/devices`);

  const chosen = createCloudTransport({ apiKey: KEY, client: h.client, device: second.device.toLowerCase() });
  await run(chosen.connect());
  expect(chosen.device).toBe(second.device);

  const alias = createCloudTransport({ apiKey: KEY, client: harness({ devices: [{ ...LAMP, sku: 'H8076A' }] }).client });
  await run(alias.connect());
  expect(alias.device).toBe(LAMP.device);
});

test('connect with no H8076 in the account rejects not_configured', async () => {
  const h = harness({ devices: [OTHER] });
  const t = createCloudTransport({ apiKey: KEY, client: h.client });
  await expect(run(t.connect())).rejects.toMatchObject({
    code: 'not_configured',
    message: 'No Govee floor lamp in this Govee account.',
  });
  expect(t.isConnected()).toBe(false);
});

test('power, brightness and gradient send powerSwitch, brightness (clamped 1-100) and gradientToggle with the lamp\'s sku and device', async () => {
  const { t, controls, requests, device } = await connected();
  await run(t.power(true));
  expect(requests[1].body?.payload).toMatchObject({ sku: 'H8076', device });
  await jest.advanceTimersByTimeAsync(6000);
  await run(t.brightness(0));
  await jest.advanceTimersByTimeAsync(6000);
  await run(t.brightness(150.4));
  await jest.advanceTimersByTimeAsync(6000);
  await run(t.gradient(false));
  expect(controls()).toEqual([
    { type: 'devices.capabilities.on_off', instance: 'powerSwitch', value: 1 },
    { type: 'devices.capabilities.range', instance: 'brightness', value: 1 },
    { type: 'devices.capabilities.range', instance: 'brightness', value: 100 },
    { type: 'devices.capabilities.toggle', instance: 'gradientToggle', value: 0 },
  ]);
});

test('color({r:255,g:0,b:0}) sends colorRgb 16711680; white(9000) sends colorTemperatureK = profile.kelvin.max', async () => {
  const { t, controls } = await connected();
  await run(t.color({ r: 255, g: 0, b: 0 }));
  await jest.advanceTimersByTimeAsync(6000);
  await run(t.white(9000));
  await jest.advanceTimersByTimeAsync(6000);
  await run(t.white(1000));
  expect(controls()).toEqual([
    { type: 'devices.capabilities.color_setting', instance: 'colorRgb', value: 16711680 },
    { type: 'devices.capabilities.color_setting', instance: 'colorTemperatureK', value: 6500 },
    { type: 'devices.capabilities.color_setting', instance: 'colorTemperatureK', value: 2200 },
  ]);
});

test('segmentColors sends one segmentedColorRgb per group, indexes outside 0..profile.segments-1 dropped', async () => {
  const { t, controls } = await connected();
  const p = t.segmentColors([
    { segments: [0, 1, 7, -1, 2.5], rgb: { r: 0, g: 0, b: 255 } },
    { segments: [6], rgb: { r: 0, g: 255, b: 0 } },
    { segments: [14], rgb: { r: 1, g: 1, b: 1 } },
  ]);
  await jest.advanceTimersByTimeAsync(0);
  await jest.advanceTimersByTimeAsync(6000);
  await p;
  expect(controls()).toEqual([
    { type: 'devices.capabilities.segment_color_setting', instance: 'segmentedColorRgb', value: { segment: [0, 1], rgb: 255 } },
    { type: 'devices.capabilities.segment_color_setting', instance: 'segmentedColorRgb', value: { segment: [6], rgb: 65280 } },
  ]);
});

test('segmentBrightness sends segmentedBrightness with the level clamped 1-100', async () => {
  const { t, controls } = await connected();
  await run(t.segmentBrightness([3, 4, 9], 0));
  expect(controls()).toEqual([
    {
      type: 'devices.capabilities.segment_color_setting',
      instance: 'segmentedBrightness',
      value: { segment: [3, 4], brightness: 1 },
    },
  ]);
});

test('scene uses the id from /device/scenes by name, else SceneRef.cloud, else findScene(code).cloud', async () => {
  const { t, controls, requests } = await connected({
    scenes: [{ name: 'Sunrise', value: { paramId: 1681, id: 1606 } }],
  });
  jest.mocked(findScene).mockImplementation((code) =>
    code === 22 ? { code: 22, name: 'Rainbow', cloud: { id: 7, paramId: 8 } } : undefined,
  );
  // the first call also fetches the scene list, so its write waits one slot
  await run(t.scene({ code: 500, name: 'Sunrise', cloud: { id: 1, paramId: 1 } }), 6000);
  await run(t.scene({ code: 2, cloud: { id: 1245, paramId: 1320 } }), 6000);
  await run(t.scene({ code: 22 }), 6000);
  expect(requests.filter((r) => r.url.endsWith('/device/scenes'))).toHaveLength(1); // fetched once, cached
  expect(controls()).toEqual([
    { type: 'devices.capabilities.dynamic_scene', instance: 'lightScene', value: { id: 1606, paramId: 1681 } },
    { type: 'devices.capabilities.dynamic_scene', instance: 'lightScene', value: { id: 1245, paramId: 1320 } },
    { type: 'devices.capabilities.dynamic_scene', instance: 'lightScene', value: { id: 7, paramId: 8 } },
  ]);
});

test('scene with no cloud id anywhere rejects unsupported; a scene call settles within 5 s', async () => {
  const { t, controls } = await connected();
  await expect(run(t.scene({ code: 4242 }))).rejects.toMatchObject({
    code: 'unsupported',
    message: 'This scene is not available over the Govee cloud.',
  });
  expect(controls()).toEqual([]);

  // the scene list and the write each need a slot: the call still settles within 5 s
  let settled = false;
  const p = t.scene({ code: 1, cloud: { id: 3, paramId: 4 } }).then(() => {
    settled = true;
  });
  await jest.advanceTimersByTimeAsync(5000);
  expect(settled).toBe(true);
  await jest.advanceTimersByTimeAsync(6000);
  await p;
  expect(controls()).toEqual([
    { type: 'devices.capabilities.dynamic_scene', instance: 'lightScene', value: { id: 3, paramId: 4 } },
  ]);
});

test('music -> musicMode {musicMode, sensitivity, autoColor: 1|0, rgb when fixed}', async () => {
  const { t, controls } = await connected();
  await run(t.music({ mode: 2, sensitivity: 60.4 }));
  await jest.advanceTimersByTimeAsync(6000);
  await run(t.music({ mode: 5, sensitivity: 120, autoColor: false, rgb: { r: 0, g: 0, b: 255 } }));
  expect(controls()).toEqual([
    { type: 'devices.capabilities.music_setting', instance: 'musicMode', value: { musicMode: 2, sensitivity: 60, autoColor: 1 } },
    {
      type: 'devices.capabilities.music_setting',
      instance: 'musicMode',
      value: { musicMode: 5, sensitivity: 100, autoColor: 0, rgb: 255 },
    },
  ]);
});

test('queryState -> {on, brightness, color | kelvin}; online false -> rejects unreachable', async () => {
  const cap = (instance: string, value: unknown) => ({ type: 'x', instance, state: { value } });
  const colored = await connected({
    state: [cap('online', true), cap('powerSwitch', 1), cap('brightness', 20), cap('colorRgb', 255), cap('colorTemperatureK', 0)],
  });
  await expect(run(colored.t.queryState())).resolves.toMatchObject({
    reachable: true,
    on: true,
    brightness: 20,
    color: { r: 0, g: 0, b: 255 },
    kelvin: null,
    source: 'cloud',
  });

  const white = await connected({
    state: [cap('online', true), cap('powerSwitch', 0), cap('brightness', 50), cap('colorRgb', 0), cap('colorTemperatureK', 2700)],
  });
  await expect(run(white.t.queryState())).resolves.toMatchObject({ on: false, brightness: 50, color: null, kelvin: 2700 });

  const partial = await connected({ state: [cap('online', true), cap('powerSwitch', 1), cap('brightness', 5)] });
  const got = await run(partial.t.queryState());
  expect(got).toMatchObject({ on: true, brightness: 5 });
  expect(got).not.toHaveProperty('color'); // a partial answer must not clear a known colour
  expect(got).not.toHaveProperty('kelvin');

  const offline = await connected({ state: [cap('online', false), cap('powerSwitch', 1)] });
  await expect(run(offline.t.queryState())).rejects.toMatchObject({ code: 'unreachable' });
});

test('queryState resolves null when no slot opens within 4500 ms', async () => {
  const { t } = await connected();
  await run(t.brightness(10));
  const read = t.queryState();
  await jest.advanceTimersByTimeAsync(CLOUD_TIMING.settleMs);
  await expect(read).resolves.toBeNull();
});

test('disconnect() twice resolves; queued writes are dropped; a second transport for the same device keeps working', async () => {
  const { t, fetch, controls, device } = await connected();
  const second = createCloudTransport({ apiKey: KEY, client: createCloudClient({ apiKey: KEY, fetch }), device });
  await run(second.connect());

  await run(t.brightness(10)); // takes the slot
  const dropped = t.brightness(20);
  const kept = second.power(false);
  await t.disconnect();
  await t.disconnect();
  expect(t.isConnected()).toBe(false);
  await jest.advanceTimersByTimeAsync(6000);
  await expect(dropped).resolves.toBeUndefined();
  await expect(kept).resolves.toBeUndefined();
  expect(controls().map((c) => c.instance)).toEqual(['brightness', 'powerSwitch']);
  await expect(t.brightness(30)).rejects.toMatchObject({ code: 'not_configured' });
});
