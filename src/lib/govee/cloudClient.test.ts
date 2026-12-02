import { LampError } from './types';
import { CLOUD_BASE_URL, CLOUD_TIMING, cloudError, createCloudClient, type CloudCapability } from './cloudClient';

const KEY = 'secret-govee-key-0123456789abcdef';
const SKU = 'H8076';

/** A unique device id per test: the per-device queue lives at module level. */
let deviceCounter = 0;
const nextDevice = () => `AA:BB:CC:DD:EE:FF:00:${(++deviceCounter).toString(16).padStart(2, '0').toUpperCase()}`;

interface Recorded {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  at: number;
}

type Answer = { status?: number; json?: unknown; headers?: Record<string, string>; delayMs?: number; fail?: Error };

const ok = (extra: Record<string, unknown> = {}) => ({
  code: 200,
  msg: 'success',
  capability: { state: { status: 'success' } },
  ...extra,
});

/** A fetch that records every request and answers from a per-request handler. */
function recorder(answer: (req: Recorded, index: number) => Answer = () => ({ json: ok() })) {
  const requests: Recorded[] = [];
  const fetchFn = jest.fn(async (input: unknown, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
    const req: Recorded = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: init?.headers ?? {},
      body: init?.body ? JSON.parse(init.body) : null,
      at: Date.now(),
    };
    requests.push(req);
    const a = answer(req, requests.length - 1);
    if (a.delayMs) await new Promise((r) => setTimeout(r, a.delayMs));
    if (a.fail) throw a.fail;
    const headers = Object.fromEntries(Object.entries(a.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    return {
      status: a.status ?? 200,
      headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
      json: async () => a.json ?? ok(),
    };
  });
  return { requests, fetch: fetchFn as unknown as typeof fetch };
}

const brightness = (value: number): CloudCapability => ({
  type: 'devices.capabilities.range',
  instance: 'brightness',
  value,
});

let ids = 0;
const client = (fetchFn: typeof fetch) =>
  createCloudClient({ apiKey: KEY, fetch: fetchFn, newRequestId: () => `req-${++ids}` });

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

test('control POSTs {requestId, payload:{sku, device, capability}} to /device/control with both headers', async () => {
  const { requests, fetch } = recorder();
  const device = nextDevice();
  const c = client(fetch);
  const done = c.control(SKU, device, brightness(50));
  await jest.advanceTimersByTimeAsync(0);
  await expect(done).resolves.toBeUndefined();
  expect(requests).toHaveLength(1);
  expect(requests[0].url).toBe(`${CLOUD_BASE_URL}/device/control`);
  expect(requests[0].method).toBe('POST');
  expect(requests[0].headers).toEqual({ 'Govee-API-Key': KEY, 'Content-Type': 'application/json' });
  expect(requests[0].body).toEqual({
    requestId: expect.any(String),
    payload: { sku: SKU, device, capability: brightness(50) },
  });
});

test('two writes to one device are at least 6000 ms apart', async () => {
  const { requests, fetch } = recorder();
  const device = nextDevice();
  const c = client(fetch);
  void c.control(SKU, device, brightness(10));
  const second = c.control(SKU, device, {
    type: 'devices.capabilities.on_off',
    instance: 'powerSwitch',
    value: 1,
  });
  await jest.advanceTimersByTimeAsync(5999);
  expect(requests).toHaveLength(1);
  await jest.advanceTimersByTimeAsync(1);
  expect(requests).toHaveLength(2);
  expect(requests[1].at - requests[0].at).toBeGreaterThanOrEqual(CLOUD_TIMING.minIntervalMs);
  await expect(second).resolves.toBeUndefined();
});

test('50 brightness writes in 1 s -> at most 2 requests, the last one carries the last value', async () => {
  const { requests, fetch } = recorder();
  const device = nextDevice();
  const c = client(fetch);
  const calls: Promise<void>[] = [];
  for (let i = 1; i <= 50; i++) {
    calls.push(c.control(SKU, device, brightness(i)));
    await jest.advanceTimersByTimeAsync(20);
  }
  expect(requests).toHaveLength(1);
  await jest.advanceTimersByTimeAsync(6000);
  expect(requests).toHaveLength(2);
  expect((requests[1].body as { payload: { capability: CloudCapability } }).payload.capability.value).toBe(50);
  await expect(Promise.all(calls)).resolves.toHaveLength(50);
});

test('every control() settles within 4500 ms even while its value waits for a slot', async () => {
  const { requests, fetch } = recorder();
  const device = nextDevice();
  const c = client(fetch);
  void c.control(SKU, device, brightness(1));
  let settled = false;
  const waiting = c.control(SKU, device, brightness(2)).then(() => {
    settled = true;
  });
  await jest.advanceTimersByTimeAsync(CLOUD_TIMING.settleMs - 1);
  expect(settled).toBe(false);
  await jest.advanceTimersByTimeAsync(1);
  await waiting;
  expect(settled).toBe(true);
  expect(requests).toHaveLength(1); // the value is still queued
  await jest.advanceTimersByTimeAsync(1500);
  expect(requests).toHaveLength(2);
});

test('a failure of a value whose caller already resolved rejects the next call once, and that call still goes out', async () => {
  const { requests, fetch } = recorder((_req, i) => (i === 1 ? { status: 401, json: null } : { json: ok() }));
  const device = nextDevice();
  const c = client(fetch);
  void c.control(SKU, device, brightness(1));
  const second = c.control(SKU, device, brightness(2));
  await jest.advanceTimersByTimeAsync(CLOUD_TIMING.settleMs);
  await expect(second).resolves.toBeUndefined(); // settled while still queued
  await jest.advanceTimersByTimeAsync(6000);
  expect(requests).toHaveLength(2); // brightness 2 answered 401 after its caller had settled
  const third = c.control(SKU, device, brightness(3));
  await expect(third).rejects.toMatchObject({ code: 'auth' });
  await jest.advanceTimersByTimeAsync(6000);
  expect(requests).toHaveLength(3); // the rejected call's value is sent all the same
  expect((requests[2].body as { payload: { capability: CloudCapability } }).payload.capability.value).toBe(3);
  const fourth = c.control(SKU, device, brightness(4));
  await jest.advanceTimersByTimeAsync(6000);
  await expect(fourth).resolves.toBeUndefined(); // reported once
  expect(requests).toHaveLength(4);
});

test('a deferred failure older than 15 s is forgotten: the next call is not rejected', async () => {
  const { requests, fetch } = recorder((_req, i) => (i === 1 ? { status: 401, json: null } : { json: ok() }));
  const device = nextDevice();
  const c = client(fetch);
  void c.control(SKU, device, brightness(1));
  void c.control(SKU, device, brightness(2));
  await jest.advanceTimersByTimeAsync(6000);
  expect(requests).toHaveLength(2);
  await jest.advanceTimersByTimeAsync(CLOUD_TIMING.maxWaitMs + 1);
  const later = c.control(SKU, device, brightness(3));
  await jest.advanceTimersByTimeAsync(0);
  await expect(later).resolves.toBeUndefined();
  expect(requests).toHaveLength(3);
});

test('a waiting value that keeps being replaced is not dropped at 15 s; it is dropped 15 s after its last replacement', async () => {
  const { requests, fetch } = recorder((_req, i) =>
    i === 0 ? { status: 429, headers: { 'Retry-After': '100' } } : { json: ok() },
  );
  const device = nextDevice();
  const c = client(fetch);
  await expect(c.control(SKU, device, brightness(1))).rejects.toMatchObject({ code: 'rate_limited' });
  const outcomes: string[] = [];
  for (let i = 0; i < 6; i++) {
    void c.control(SKU, device, brightness(10 + i)).then(
      () => outcomes.push('ok'),
      (e: LampError) => outcomes.push(e.code),
    );
    await jest.advanceTimersByTimeAsync(5000); // 30 s of slider, well past the first tick's 15 s
  }
  expect(outcomes).toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'ok']); // every caller settled at 4500 ms, nothing dropped yet
  await jest.advanceTimersByTimeAsync(CLOUD_TIMING.maxWaitMs - 5000 + 1); // 15 s after the last replacement
  await expect(c.control(SKU, device, brightness(99))).rejects.toMatchObject({ code: 'rate_limited' });
  expect(requests).toHaveLength(1);
});

test('a value still unsent after 15000 ms is dropped and the next call rejects rate_limited', async () => {
  const { requests, fetch } = recorder((_req, i) =>
    i === 0 ? { status: 429, headers: { 'Retry-After': '100' } } : { json: ok() },
  );
  const device = nextDevice();
  const c = client(fetch);
  const first = c.control(SKU, device, brightness(1));
  const second = c.control(SKU, device, brightness(2));
  await jest.advanceTimersByTimeAsync(0);
  await expect(first).rejects.toMatchObject({ code: 'rate_limited' });
  await jest.advanceTimersByTimeAsync(CLOUD_TIMING.settleMs);
  await expect(second).resolves.toBeUndefined(); // settled at 4500 ms, still queued
  await jest.advanceTimersByTimeAsync(CLOUD_TIMING.maxWaitMs + 1);
  expect(requests).toHaveLength(1);
  await expect(c.control(SKU, device, brightness(3))).rejects.toMatchObject({ code: 'rate_limited' });
  await jest.advanceTimersByTimeAsync(100_000);
  expect(requests).toHaveLength(1); // the dropped value never goes out
});

test('429 with Retry-After: 20 pauses the device 20 s; without the header 60 s; Retry-After 99999 -> 3600 s', async () => {
  const cases: { header: string | undefined; pauseMs: number }[] = [
    { header: '20', pauseMs: 20_000 },
    { header: undefined, pauseMs: 60_000 },
    { header: '99999', pauseMs: 3_600_000 },
  ];
  for (const { header, pauseMs } of cases) {
    const { requests, fetch } = recorder((_req, i) =>
      i === 0 ? { status: 429, headers: header ? { 'Retry-After': header } : undefined } : { json: ok() },
    );
    const device = nextDevice();
    const c = client(fetch);
    await expect(c.control(SKU, device, brightness(1))).rejects.toMatchObject({ code: 'rate_limited' });
    // a fresh write every 5 s keeps one value queued; each replacement restarts its 15 s wait
    const t0 = Date.now();
    while (Date.now() - t0 + 5000 < pauseMs) {
      void c.control(SKU, device, brightness(2)).catch(() => undefined);
      await jest.advanceTimersByTimeAsync(5000);
    }
    expect(requests).toHaveLength(1);
    void c.control(SKU, device, brightness(3)).catch(() => undefined);
    await jest.advanceTimersByTimeAsync(pauseMs - (Date.now() - t0) + 1);
    expect(requests).toHaveLength(2);
    expect(requests[1].at - requests[0].at).toBeGreaterThanOrEqual(pauseMs);
  }
});

test('cloudError maps HTTP status and body to LampError codes', () => {
  expect(cloudError(401, null).code).toBe('auth');
  expect(cloudError(429, null).code).toBe('rate_limited');
  expect(cloudError(400, { code: 400, message: 'devices not support this instance' }).code).toBe('unsupported');
  expect(cloudError(400, { code: 400, msg: 'device does not exist' }).code).toBe('not_configured');
  expect(cloudError(400, { code: 400, msg: 'device is offline' }).code).toBe('unreachable');
  expect(cloudError(200, { code: 400, msg: 'Parameter value out of range' }).code).toBe('unsupported');
  expect(cloudError(200, { code: 401, msg: 'invalid key' }).code).toBe('auth');
  expect(cloudError(200, { code: 500, message: 'device offline' }).code).toBe('unreachable');
  expect(cloudError(500, null).code).toBe('unknown');
  expect(cloudError(401, null)).toBeInstanceOf(LampError);
});

test('no error message or console output contains the API key', async () => {
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
    jest.spyOn(console, m).mockImplementation(() => undefined),
  );
  const { fetch } = recorder((_req, i) => {
    switch (i) {
      case 0:
        return { status: 401, json: null };
      case 1:
        return { status: 429 };
      case 2:
        return { fail: new Error(`network down for ${KEY}`) };
      default:
        return { delayMs: 10_000 };
    }
  });
  const c = client(fetch);
  const errors: unknown[] = [];
  for (let i = 0; i < 4; i++) {
    const p = c.control(SKU, nextDevice(), brightness(1)).catch((e) => errors.push(e));
    await jest.advanceTimersByTimeAsync(CLOUD_TIMING.requestTimeoutMs + 1);
    await p;
  }
  expect(errors).toHaveLength(4);
  for (const e of errors) {
    expect(e).toBeInstanceOf(LampError);
    expect(JSON.stringify({ message: (e as Error).message, stack: (e as Error).stack })).not.toContain(KEY);
  }
  for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  spies.forEach((s) => s.mockRestore());
});

test('state() maps capabilities to {instance: state.value}; it returns null if no slot opens within 4500 ms', async () => {
  const { requests, fetch } = recorder((req) =>
    req.url.endsWith('/device/state')
      ? {
          json: {
            code: 200,
            msg: 'success',
            payload: {
              sku: SKU,
              capabilities: [
                { type: 'devices.capabilities.online', instance: 'online', state: { value: true } },
                { type: 'devices.capabilities.on_off', instance: 'powerSwitch', state: { value: 1 } },
                { type: 'devices.capabilities.range', instance: 'brightness', state: { value: 20 } },
                { type: 'devices.capabilities.color_setting', instance: 'colorRgb', state: { value: 255 } },
              ],
            },
          },
        }
      : { json: ok() },
  );
  const device = nextDevice();
  const c = client(fetch);
  const read = c.state(SKU, device);
  await jest.advanceTimersByTimeAsync(0);
  await expect(read).resolves.toEqual({ online: true, powerSwitch: 1, brightness: 20, colorRgb: 255 });
  expect(requests[0].body).toEqual({ requestId: expect.any(String), payload: { sku: SKU, device } });

  // the slot is taken for 6 s: the read gives up at 4500 ms and never goes out
  const blocked = c.state(SKU, device);
  await jest.advanceTimersByTimeAsync(CLOUD_TIMING.settleMs);
  await expect(blocked).resolves.toBeNull();
  await jest.advanceTimersByTimeAsync(10_000);
  expect(requests).toHaveLength(1);
});

test('a request with no answer after 4500 ms rejects timeout', async () => {
  const { fetch } = recorder(() => ({ delayMs: 60_000 }));
  const c = client(fetch);
  const p = c.control(SKU, nextDevice(), brightness(1));
  const outcome = p.then(
    () => 'resolved',
    (e: LampError) => e.code,
  );
  await jest.advanceTimersByTimeAsync(CLOUD_TIMING.requestTimeoutMs - 1);
  await jest.advanceTimersByTimeAsync(1);
  await expect(outcome).resolves.toBe('timeout');
});

test('listDevices GETs /user/devices and returns {sku, device, deviceName}; groups without a string id are skipped', async () => {
  const { requests, fetch } = recorder(() => ({
    json: {
      code: 200,
      message: 'success',
      data: [
        { sku: 'H8076', device: 'AA:BB:CC:DD:EE:FF:00:82', deviceName: 'Floor lamp', type: 'devices.types.light' },
        { sku: 'H6076', device: 12345, deviceName: 'Group' },
      ],
    },
  }));
  const c = client(fetch);
  const list = c.listDevices();
  await jest.advanceTimersByTimeAsync(0);
  await expect(list).resolves.toEqual([{ sku: 'H8076', device: 'AA:BB:CC:DD:EE:FF:00:82', deviceName: 'Floor lamp' }]);
  expect(requests[0]).toMatchObject({ url: `${CLOUD_BASE_URL}/user/devices`, method: 'GET' });
  expect(requests[0].headers['Govee-API-Key']).toBe(KEY);
});

test('scenes() returns the lightScene options; close() drops this client\'s queued writes and leaves another client\'s', async () => {
  const { requests, fetch } = recorder((req) =>
    req.url.endsWith('/device/scenes')
      ? {
          json: {
            code: 200,
            msg: 'success',
            payload: {
              capabilities: [
                {
                  type: 'devices.capabilities.dynamic_scene',
                  instance: 'lightScene',
                  parameters: {
                    dataType: 'ENUM',
                    options: [{ name: 'Sunrise', value: { paramId: 1681, id: 1606 } }],
                  },
                },
              ],
            },
          },
        }
      : { json: ok() },
  );
  const device = nextDevice();
  const a = client(fetch);
  const b = client(fetch);
  const scenes = a.scenes(SKU, device);
  await jest.advanceTimersByTimeAsync(0);
  await expect(scenes).resolves.toEqual([{ name: 'Sunrise', value: { id: 1606, paramId: 1681 } }]);

  const dropped = a.control(SKU, device, brightness(1));
  const kept = b.control(SKU, device, {
    type: 'devices.capabilities.on_off',
    instance: 'powerSwitch',
    value: 1,
  });
  a.close();
  await jest.advanceTimersByTimeAsync(6000);
  expect(requests).toHaveLength(2);
  expect((requests[1].body as { payload: { capability: CloudCapability } }).payload.capability.instance).toBe('powerSwitch');
  await expect(kept).resolves.toBeUndefined();
  await expect(dropped).resolves.toBeUndefined();
});
