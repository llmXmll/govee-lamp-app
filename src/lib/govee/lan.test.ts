import { lampLevels, maxSwingsInWindow } from '../engine/flash';
import type { RGB } from '../color';
import { DEFAULT_CAPABILITIES, type LampCapabilities } from './capabilities';
import type { FrameEaser, FrameEaserOptions } from './easing';
import { ARMED_ELSEWHERE, createLanTransport, lanCapabilities, LAN_TRANSPORT_TIMING, type ArmCheck, type LanTransportOptions } from './lan';
import type { LanClient, SendOptions } from './lanClient';
import { a3Upload, brightness as brightnessFrame, encodeLan, fromBase64, razerColors, scene as sceneFrame, segColor, toBase64, toHex, white as whiteFrame, type LanDatagram } from './packets';
import { LampError, type DiscoveredLamp, type Frame, type LampTransport, type TransportCapabilities } from './types';
import { vecBase64, vecHex } from './vectors.testutil';

type CreateEaser = NonNullable<LanTransportOptions['createEaser']>;

const IP = '192.168.1.42';
const DEVICE = 'AA:BB:CC:DD:EE:FF:00:82';
const LAMP: DiscoveredLamp = { ip: IP, device: DEVICE, sku: 'H8076' };

const RED: RGB = { r: 255, g: 0, b: 0 };
const BLUE: RGB = { r: 0, g: 0, b: 255 };
const ORANGE: RGB = { r: 255, g: 140, b: 0 };
const RAINBOW: RGB[] = [
  { r: 255, g: 0, b: 0 },
  { r: 255, g: 127, b: 0 },
  { r: 255, g: 255, b: 0 },
  { r: 0, g: 255, b: 0 },
  { r: 0, g: 0, b: 255 },
  { r: 75, g: 0, b: 130 },
  { r: 148, g: 0, b: 211 },
];

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

interface Sent {
  ip: string;
  d: LanDatagram;
  o: SendOptions;
  at: number;
}

interface Requested {
  d: LanDatagram;
  timeoutMs: number;
  at: number;
}

interface FakeClientOptions {
  /** What a probe of `ip` answers (default: the H8076 at IP). */
  probe?: (ip: string) => DiscoveredLamp | null;
  /** devStatus reply bodies, one per request; null or missing = no reply (resolves null at timeoutMs). */
  devStatus?: (Record<string, unknown> | null)[];
  /** `status` reply bodies, one per status request; null or missing = no reply. */
  status?: (Record<string, unknown> | null)[];
}

function fakeClient(opts: FakeClientOptions = {}) {
  const sent: Sent[] = [];
  const requests: Requested[] = [];
  const cancelled: object[] = [];
  const replies = [...(opts.devStatus ?? [])];
  const statusReplies = [...(opts.status ?? [])];
  const state = { failSends: false, sendDelayMs: 0 };
  const client: LanClient = {
    send: jest.fn((ip: string, d: LanDatagram, o: SendOptions = {}) => {
      sent.push({ ip, d, o, at: Date.now() });
      return new Promise((resolve, reject) => {
        const settle = () => {
          if (state.failSends) reject(new LampError('The lamp did not take the command in time.', 'timeout'));
          else resolve({ queuedMs: state.sendDelayMs });
        };
        if (state.sendDelayMs > 0) setTimeout(settle, state.sendDelayMs);
        else settle();
      });
    }),
    request: jest.fn((_ip: string, d: LanDatagram, timeoutMs: number) => {
      requests.push({ d, timeoutMs, at: Date.now() });
      const cmd = d.cmd === 'status' ? 'status' : 'devStatus';
      const body = (cmd === 'status' ? statusReplies : replies).shift() ?? null;
      return new Promise<LanDatagram | null>((resolve) => {
        if (body) setTimeout(() => resolve({ cmd, data: body }), 10);
        else setTimeout(() => resolve(null), timeoutMs);
      });
    }),
    probe: jest.fn((ip: string) => {
      const answer = opts.probe ? opts.probe(ip) : ip === IP ? LAMP : null;
      return new Promise<DiscoveredLamp | null>((resolve) => setTimeout(() => resolve(answer), answer ? 10 : 1500));
    }),
    listen: () => () => undefined,
    cancel: (owner) => {
      cancelled.push(owner);
    },
    pending: () => 0,
    suspend: async () => undefined,
  };
  return { client, sent, requests, cancelled, state };
}

/** Linear easer with Task 8's contract (admit included), enough to exercise the cadence (not the easing itself). */
function fakeEaser(o: FrameEaserOptions = {}): FrameEaser {
  let shown: Frame | null = null;
  let from: Frame | null = null;
  let target: Frame | null = null;
  let targetAt = 0;
  let intervalMs = 100;
  let pendingFirst = false;
  const same = (a: Frame, b: Frame) =>
    a.brightness === b.brightness && a.colors.every((c, i) => c.r === b.colors[i].r && c.g === b.colors[i].g && c.b === b.colors[i].b);
  const lerp = (a: Frame, b: Frame, t: number): Frame => ({
    colors: a.colors.map((c, i) => ({
      r: Math.round(c.r + (b.colors[i].r - c.r) * t),
      g: Math.round(c.g + (b.colors[i].g - c.g) * t),
      b: Math.round(c.b + (b.colors[i].b - c.b) * t),
    })),
    brightness: Math.round(a.brightness + (b.brightness - a.brightness) * t),
    kelvin: t === 1 ? b.kelvin : undefined,
  });
  return {
    setTarget(frame, tMs) {
      if (!shown) {
        shown = frame;
        pendingFirst = true;
      } else {
        intervalMs = Math.min(2000, Math.max(16, tMs - targetAt));
        from = shown;
      }
      target = frame;
      targetAt = tMs;
    },
    next(tMs) {
      if (pendingFirst) {
        if (o.admit && !o.admit(shown!, tMs)) return null;
        pendingFirst = false;
        return shown;
      }
      if (!shown || !target || !from) return null;
      if (same(shown, target)) return null;
      const p = Math.min(1, Math.max(0, (tMs - targetAt) / intervalMs));
      const candidate = p === 1 ? target : lerp(from, target, p);
      if (o.admit && !o.admit(candidate, tMs)) return null;
      shown = candidate;
      return shown;
    },
    shown: () => shown,
    reset() {
      shown = from = target = null;
      pendingFirst = false;
    },
  };
}

interface FallbackBehaviour {
  /** connect() resolves after this long. */
  connectDelayMs?: number;
  /** The first connect() rejects with this; later ones succeed. */
  connectError?: LampError;
  /** Every write resolves after this long. */
  callDelayMs?: number;
}

function fakeFallback(opts: FallbackBehaviour = {}): LampTransport & { calls: string[]; connects: number; connected: boolean } {
  const calls: string[] = [];
  let failNext = opts.connectError ?? null;
  const after = (ms: number | undefined) => new Promise<void>((resolve) => (ms ? setTimeout(resolve, ms) : resolve()));
  const write = (name: string) =>
    jest.fn(async () => {
      await after(opts.callDelayMs);
      calls.push(name);
    });
  const caps: TransportCapabilities = {
    power: true, brightness: true, color: true, white: true, segmentColors: true, segmentBrightness: true,
    scenes: true, music: true, gradient: true, frameStreaming: false, rawPackets: false, readState: true, maxFps: 0.1, maxFrameHz: 0.1,
  };
  const t = {
    kind: 'cloud' as const,
    capabilities: caps,
    calls,
    connects: 0,
    connected: false,
    async connect() {
      t.connects++;
      await after(opts.connectDelayMs);
      if (failNext) {
        const e = failNext;
        failNext = null;
        throw e;
      }
      t.connected = true;
    },
    async disconnect() {
      calls.push('disconnect');
      t.connected = false;
    },
    isConnected: () => t.connected,
    power: write('power'),
    brightness: write('brightness'),
    color: write('color'),
    white: write('white'),
    segmentColors: write('segmentColors'),
    segmentBrightness: write('segmentBrightness'),
    scene: write('scene'),
    music: write('music'),
    gradient: write('gradient'),
    queryState: jest.fn(async () => null),
  };
  return t;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const hexOf = (d: LanDatagram) => toHex(encodeLan(d));
const items = (d: LanDatagram) => d.data.command as string[];
const ptReals = (sent: Sent[]) => sent.filter((s) => s.d.cmd === 'ptReal');
const cmds = (sent: Sent[]) => sent.map((s) => s.d.cmd);

const frameOf = (colors: RGB[], brightness = 100, kelvin?: number | null): Frame => ({ colors, brightness, kelvin });
const solid = (c: RGB, n = 7) => Array.from({ length: n }, () => ({ ...c }));
/** The first datagram of a stream: the brightness (unknown to the lamp until then) and the whole lamp in one colour. */
const fullLamp = (c: RGB, brightness = 100) => [toBase64(brightnessFrame(brightness)), toBase64(segColor(c, [0, 1, 2, 3, 4, 5, 6]))];

/** Attaches handlers at once so a rejection is never unhandled, and exposes the outcome. */
function track<T>(p: Promise<T>) {
  const t = { settled: false, value: undefined as T | undefined, error: undefined as unknown };
  p.then(
    (v) => {
      t.settled = true;
      t.value = v;
    },
    (e) => {
      t.settled = true;
      t.error = e;
    },
  );
  return t;
}

async function expectLampError(p: Promise<unknown>, code: LampError['code'], message?: string) {
  const t = track(p);
  await jest.advanceTimersByTimeAsync(0);
  expect(t.settled).toBe(true);
  expect(t.error).toBeInstanceOf(LampError);
  expect((t.error as LampError).code).toBe(code);
  if (message) expect((t.error as LampError).message).toBe(message);
}

interface Setup {
  caps?: Partial<LampCapabilities>;
  fallback?: LampTransport | null;
  maxFps?: number;
  client?: ReturnType<typeof fakeClient>;
  device?: string | null;
  createEaser?: (o: FrameEaserOptions) => FrameEaser;
  setTimer?: typeof setTimeout;
  armCheck?: ArmCheck;
}

function build(s: Setup = {}) {
  const caps: LampCapabilities = { ...DEFAULT_CAPABILITIES, kelvin: { ...DEFAULT_CAPABILITIES.kelvin }, ...s.caps };
  const c = s.client ?? fakeClient();
  const t = createLanTransport({
    ip: IP,
    device: s.device,
    client: c.client,
    caps: () => caps,
    maxFps: () => s.maxFps ?? 30,
    fallback: s.fallback ?? null,
    createEaser: s.createEaser,
    setTimer: s.setTimer,
    armCheck: s.armCheck,
  });
  return { t, caps, ...c };
}

async function connected(s: Setup = {}) {
  const b = build(s);
  const p = b.t.connect();
  await jest.advanceTimersByTimeAsync(20);
  await p;
  b.sent.length = 0;
  jest.setSystemTime(0); // tests count from the connection, not from the probe
  return b;
}

/** Replays ptReal datagrams onto a 7-segment model, one sample per datagram. */
function replay(sent: Sent[], start: Frame): { t: number; frame: Frame }[] {
  let colors = start.colors.map((c) => ({ ...c }));
  let brightness = start.brightness;
  const out: { t: number; frame: Frame }[] = [];
  for (const s of ptReals(sent)) {
    for (const item of items(s.d)) {
      const f = fromBase64(item);
      if (f[0] === 0x33 && f[1] === 0x04) brightness = f[2];
      if (f[0] === 0x33 && f[1] === 0x05 && f[2] === 0x15 && f[3] === 0x01) {
        const mask = f[12] | (f[13] << 8);
        colors = colors.map((c, i) => (mask & (1 << i) ? { r: f[4], g: f[5], b: f[6] } : c));
      }
    }
    out.push({ t: s.at, frame: { colors: colors.map((c) => ({ ...c })), brightness } });
  }
  return out;
}

const GATE_MESSAGE = 'Run Lamp Lab once so Lamp Studio knows this lamp takes Wi-Fi frames.';

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(0);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// connect
// ---------------------------------------------------------------------------

describe('connect', () => {
  test('probe answers H8076 -> connected, found set; no answer -> unreachable with the address', async () => {
    const b = build();
    expect(b.t.isConnected()).toBe(false);
    expect(b.t.ip).toBe(IP);
    const p = b.t.connect();
    await jest.advanceTimersByTimeAsync(20);
    await p;
    expect(b.t.isConnected()).toBe(true);
    expect(b.t.found).toEqual(LAMP);

    const silent = build({ client: fakeClient({ probe: () => null }) });
    const c = track(silent.t.connect());
    await jest.advanceTimersByTimeAsync(1500);
    expect(c.error).toBeInstanceOf(LampError);
    expect((c.error as LampError).code).toBe('unreachable');
    expect((c.error as LampError).message).toBe('Nothing answered at 192.168.1.42. Check the address and that LAN Control is on.');
    expect(silent.t.isConnected()).toBe(false);
    expect(silent.t.found).toBeNull();
  });

  test('an H6199 answers -> unsupported naming the model', async () => {
    const b = build({ client: fakeClient({ probe: () => ({ ip: IP, device: DEVICE, sku: 'H6199' }) }) });
    const c = track(b.t.connect());
    await jest.advanceTimersByTimeAsync(20);
    expect((c.error as LampError).code).toBe('unsupported');
    expect((c.error as LampError).message).toBe('That is a Govee H6199. Lamp Studio supports the H8076 floor lamp.');
  });

  test('o.device given and another device answers -> unreachable', async () => {
    const b = build({ device: 'AA:BB:CC:DD:EE:FF:00:11' });
    const c = track(b.t.connect());
    await jest.advanceTimersByTimeAsync(20);
    expect((c.error as LampError).code).toBe('unreachable');
    expect(b.t.isConnected()).toBe(false);

    const same = build({ device: DEVICE.toLowerCase() });
    const ok = same.t.connect();
    await jest.advanceTimersByTimeAsync(20);
    await ok;
    expect(same.t.isConnected()).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// documented JSON commands
// ---------------------------------------------------------------------------

describe('documented commands', () => {
  test('power, brightness, color and white send the lan.datagram vectors; turn on carries pacing afterTurnOnMs = caps.wakeMs', async () => {
    const b = await connected({ caps: { wakeMs: 1200 } });
    await b.t.power(true);
    await b.t.brightness(50);
    await b.t.color(RED);
    await b.t.white(4000);
    expect(b.sent.map((s) => hexOf(s.d))).toEqual([
      vecHex('lan.datagram.turn.on'),
      vecHex('lan.datagram.brightness.50'),
      vecHex('lan.datagram.colorwc.red'),
      vecHex('lan.datagram.colorwc.white4000'),
    ]);
    expect(b.sent[0].o.pacing).toEqual({ afterTurnOnMs: 1200 });
    expect(b.sent.every((s) => s.o.owner === b.t)).toBe(true);
  });

  test('white clamps to caps.kelvin: 9000 -> max; {2700, 6500} and 2200 -> 2700', async () => {
    const b = await connected();
    await b.t.white(9000);
    expect(b.sent[0].d.data).toEqual({ color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 6500 });
    const narrow = await connected({ caps: { kelvin: { min: 2700, max: 6500 } } });
    await narrow.t.white(2200);
    expect(narrow.sent[0].d.data).toEqual({ color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 2700 });
  });

  test('power(true) and color(red) called together: both resolve; turn leaves before colorwc', async () => {
    const b = await connected();
    await Promise.all([b.t.power(true), b.t.color(RED)]);
    expect(cmds(b.sent)).toEqual(['turn', 'colorwc']);
  });
});

// ---------------------------------------------------------------------------
// the lanPtReal gate
// ---------------------------------------------------------------------------

describe('the lanPtReal gate', () => {
  test('lanCapabilities: closed gate without fallback, closed gate with fallback, open gate', () => {
    const closed = lanCapabilities(DEFAULT_CAPABILITIES, null);
    expect(closed).toEqual({
      power: true, brightness: true, color: true, white: true, readState: true,
      segmentColors: false, segmentBrightness: false, scenes: false, music: false, gradient: false,
      frameStreaming: false, rawPackets: false, maxFrameHz: 2, maxFps: 2,
    });
    const withFallback = lanCapabilities(DEFAULT_CAPABILITIES, fakeFallback());
    expect(withFallback).toMatchObject({
      segmentColors: true, segmentBrightness: true, scenes: true, music: true, gradient: true,
      frameStreaming: false, rawPackets: false, maxFrameHz: 0.1, maxFps: 0.1,
    });
    const open = lanCapabilities({ ...DEFAULT_CAPABILITIES, lanPtReal: 'confirmed', maxFrameHz: 25 }, null);
    expect(open).toMatchObject({
      segmentColors: true, segmentBrightness: true, scenes: true, music: true, gradient: true,
      frameStreaming: true, rawPackets: true, maxFrameHz: 25, maxFps: 25,
    });
    expect(lanCapabilities({ ...DEFAULT_CAPABILITIES, lanPtReal: 'confirmed', segmentBrightnessLan: 'unlikely' }, null).segmentBrightness).toBe(false);
    expect(lanCapabilities({ ...DEFAULT_CAPABILITIES, lanPtReal: 'unlikely' }, null).frameStreaming).toBe(false);
  });

  test('unknown, no fallback: segment, scene, music, gradient and raw calls reject unsupported; frameStreaming false, maxFps 2', async () => {
    const b = await connected();
    expect(b.t.capabilities.frameStreaming).toBe(false);
    expect(b.t.capabilities.maxFps).toBe(2);
    // streaming needs Lamp Lab's confirmation first; leaving it is always safe and sends nothing when it was never armed
    await expectLampError(b.t.startStreaming!(), 'unsupported', 'Run Lamp Lab once so Lamp Studio knows this lamp takes DreamView streaming.');
    await b.t.stopStreaming!();
    expect(b.sent).toEqual([]);
    await expectLampError(b.t.segmentColors([{ segments: [0], rgb: RED }]), 'unsupported', GATE_MESSAGE);
    await expectLampError(b.t.segmentBrightness([0], 50), 'unsupported', GATE_MESSAGE);
    await expectLampError(b.t.scene({ code: 22 }), 'unsupported', GATE_MESSAGE);
    await expectLampError(b.t.music({ mode: 1, sensitivity: 50 }), 'unsupported', GATE_MESSAGE);
    await expectLampError(b.t.gradient(true), 'unsupported', GATE_MESSAGE);
    await expectLampError(b.t.raw!([segColor(RED, [0])]), 'unsupported', GATE_MESSAGE);
    // frame() never rejects, and sends no ptReal while the gate is closed
    await b.t.frame!(frameOf(RAINBOW));
    await jest.advanceTimersByTimeAsync(500);
    expect(b.sent).toEqual([]);
  });

  test('unknown with fallback: gated calls go to the fallback (connected once, lazily); documented ones stay on LAN', async () => {
    const fallback = fakeFallback();
    const b = await connected({ fallback });
    expect(fallback.connects).toBe(0);
    expect(b.t.capabilities).toMatchObject({ segmentColors: true, scenes: true, music: true, gradient: true, segmentBrightness: true, maxFps: 0.1, frameStreaming: false });

    const groups = [{ segments: [0, 1], rgb: RED }];
    await b.t.segmentColors(groups);
    expect(fallback.connects).toBe(1);
    expect(fallback.segmentColors).toHaveBeenCalledWith(groups);
    await b.t.segmentBrightness([1, 2], 40);
    expect(fallback.segmentBrightness).toHaveBeenCalledWith([1, 2], 40);
    await b.t.scene({ code: 22 });
    expect(fallback.scene).toHaveBeenCalledWith({ code: 22 });
    const music = { mode: 1, sensitivity: 50 };
    await b.t.music(music);
    expect(fallback.music).toHaveBeenCalledWith(music);
    await b.t.gradient(true);
    expect(fallback.gradient).toHaveBeenCalledWith(true);
    expect(fallback.connects).toBe(1);
    // the cloud has no raw(): still unsupported
    await expectLampError(b.t.raw!([segColor(RED, [0])]), 'unsupported');

    await b.t.power(true);
    await b.t.brightness(50);
    await b.t.color(RED);
    await b.t.white(4000);
    expect(cmds(b.sent)).toEqual(['turn', 'brightness', 'colorwc', 'colorwc']);
    expect(fallback.power).not.toHaveBeenCalled();
    expect(fallback.color).not.toHaveBeenCalled();

    await b.t.disconnect();
    expect(fallback.calls).toContain('disconnect');
  });

  test('the lazy fallback connect counts toward the call; connect plus write over 5000 ms rejects timeout', async () => {
    const quick = fakeFallback({ connectDelayMs: 1000 });
    const a = await connected({ fallback: quick });
    const p1 = track(a.t.scene({ code: 22 }));
    await jest.advanceTimersByTimeAsync(999);
    expect(p1.settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(p1.settled).toBe(true);
    expect(p1.error).toBeUndefined();

    const slow = fakeFallback({ connectDelayMs: 4000, callDelayMs: 2000 });
    const b = await connected({ fallback: slow });
    const p2 = track(b.t.segmentColors([{ segments: [0], rgb: RED }]));
    await jest.advanceTimersByTimeAsync(4999);
    expect(p2.settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(p2.settled).toBe(true);
    expect(p2.error).toBeInstanceOf(LampError);
    expect((p2.error as LampError).code).toBe('timeout');
  });

  test('a failed fallback connect rejects the call with its error and the next call connects again', async () => {
    const fallback = fakeFallback({ connectError: new LampError('The Govee key was refused.', 'auth') });
    const b = await connected({ fallback });
    const p = track(b.t.scene({ code: 22 }));
    await jest.advanceTimersByTimeAsync(0);
    expect((p.error as LampError).code).toBe('auth');
    expect(fallback.connects).toBe(1);
    await b.t.scene({ code: 22 });
    expect(fallback.connects).toBe(2);
    expect(fallback.scene).toHaveBeenCalledTimes(1);
  });

  test('disconnect() leaves alone a fallback this transport did not connect', async () => {
    const fallback = fakeFallback();
    fallback.connected = true;
    const b = await connected({ fallback });
    await b.t.scene({ code: 22 });
    expect(fallback.connects).toBe(0);
    await b.t.disconnect();
    expect(fallback.calls).not.toContain('disconnect');
  });

  test('a lamp with unlikely lanPtReal behaves as unknown', async () => {
    const b = await connected({ caps: { lanPtReal: 'unlikely' } });
    await expectLampError(b.t.scene({ code: 22 }), 'unsupported', GATE_MESSAGE);
    expect(ptReals(b.sent)).toEqual([]);
  });

  test('caps.lanPtReal flips to confirmed at runtime: the next segmentColors is a ptReal; frameStreaming true without reconnect', async () => {
    const b = await connected();
    await expectLampError(b.t.segmentColors([{ segments: [0], rgb: RED }]), 'unsupported');
    b.caps.lanPtReal = 'confirmed';
    expect(b.t.capabilities.frameStreaming).toBe(true);
    expect(b.t.capabilities.maxFps).toBe(20);
    await b.t.segmentColors([{ segments: [0], rgb: RED }]);
    expect(cmds(b.sent)).toEqual(['ptReal']);
    expect(items(b.sent[0].d)).toEqual([toBase64(segColor(RED, [0]))]);
  });
});

// ---------------------------------------------------------------------------
// ptReal paths
// ---------------------------------------------------------------------------

describe('ptReal paths (lanPtReal confirmed)', () => {
  const open = (extra: Partial<LampCapabilities> = {}, s: Omit<Setup, 'caps'> = {}) =>
    connected({ ...s, caps: { lanPtReal: 'confirmed', ...extra } });

  test('segmentColors: one segColor frame per group in one ptReal; indexes >= caps.segments dropped; 14 segments keep 7-13; empty group sends nothing', async () => {
    const b = await open();
    await b.t.segmentColors(RAINBOW.map((rgb, i) => ({ segments: [i], rgb })));
    expect(b.sent).toHaveLength(1);
    expect(items(b.sent[0].d)).toEqual(RAINBOW.map((rgb, i) => toBase64(segColor(rgb, [i]))));
    expect(b.sent[0].o.pacing).toEqual({ ptRealGapMs: 25 }); // the queue's floor: half the 50 ms period

    b.sent.length = 0;
    await b.t.segmentColors([{ segments: [5, 6, 7, 8, 13], rgb: BLUE }]);
    expect(items(b.sent[0].d)).toEqual([toBase64(segColor(BLUE, [5, 6]))]);

    b.sent.length = 0;
    await b.t.segmentColors([{ segments: [9], rgb: BLUE }, { segments: [], rgb: RED }]);
    expect(b.sent).toEqual([]);

    const wide = await open({ segments: 14 });
    await wide.t.segmentColors([{ segments: [7, 8, 13], rgb: BLUE }]);
    expect(items(wide.sent[0].d)).toEqual([toBase64(segColor(BLUE, [7, 8, 13]))]);

    // 14 distinct colours: 12 frames in the first datagram, 2 in the second, both queued at once
    wide.sent.length = 0;
    await wide.t.segmentColors(Array.from({ length: 14 }, (_, i) => ({ segments: [i], rgb: { r: i, g: 0, b: 0 } })));
    expect(wide.sent.map((s) => items(s.d).length)).toEqual([12, 2]);
    expect(wide.sent[1].at).toBe(wide.sent[0].at);
  });

  test('segmentColors with top-to-bottom order maps index 0 to the top segment', async () => {
    const b = await open({ segmentOrder: 'top-to-bottom' });
    await b.t.segmentColors([{ segments: [0], rgb: RED }]);
    expect(items(b.sent[0].d)).toEqual([toBase64(segColor(RED, [6]))]);
  });

  test('scene: firmware 22 is the play frame; library 2461 is the study_2461 datagram; no data -> unsupported', async () => {
    const b = await open();
    await b.t.scene({ code: 22 });
    expect(items(b.sent[0].d)).toEqual([vecBase64('frame.scene.rainbow.22')]);
    await b.t.scene({ code: 2461 });
    expect(hexOf(b.sent[1].d)).toBe(vecHex('lan.datagram.ptReal.study_2461'));
    expect(items(b.sent[1].d)).toHaveLength(3);
    // a SceneRef that carries its own param plays without a catalog entry: A3 upload (type 2) plus the play frame
    const param = 'ARoAAAABAAH//wEAMjICADIB/7oaAAAAAAAAAA==';
    await b.t.scene({ code: 55555, param });
    expect(items(b.sent[2].d)).toEqual([...a3Upload(2, fromBase64(param)), sceneFrame(55555)].map(toBase64));
    await expectLampError(b.t.scene({ code: 55555 }), 'unsupported');
    expect(b.sent).toHaveLength(3);
  });

  test('music: hopping, 75 %, fixed ff8c00 -> the vector; unknown mode -> unsupported', async () => {
    const b = await open();
    await b.t.music({ mode: 4, sensitivity: 75, autoColor: false, rgb: ORANGE });
    expect(items(b.sent[0].d)).toEqual([vecBase64('frame.music.hopping.ff8c00.s75')]);
    await expectLampError(b.t.music({ mode: 9, sensitivity: 50 }), 'unsupported');
    expect(b.sent).toHaveLength(1);
  });

  test('segmentBrightness: [4,5,6] 30 -> the vector; 0 is sent as 1; segmentBrightnessLan unlikely -> fallback or unsupported', async () => {
    const b = await open();
    await b.t.segmentBrightness([4, 5, 6], 30);
    expect(items(b.sent[0].d)).toEqual([vecBase64('frame.segbright.pct30.seg4-6')]);
    await b.t.segmentBrightness([3], 0);
    const f = fromBase64(items(b.sent[1].d)[0]);
    expect(Array.from(f.subarray(0, 7))).toEqual([0x33, 0x05, 0x15, 0x02, 1, 0x08, 0x00]);

    const noLan = await open({ segmentBrightnessLan: 'unlikely' });
    await expectLampError(noLan.t.segmentBrightness([0], 50), 'unsupported');
    expect(noLan.sent).toEqual([]);
    const fallback = fakeFallback();
    const viaCloud = await open({ segmentBrightnessLan: 'unlikely' }, { fallback });
    await viaCloud.t.segmentBrightness([0], 50);
    expect(fallback.segmentBrightness).toHaveBeenCalledWith([0], 50);
    expect(viaCloud.sent).toEqual([]);
  });

  test('gradient(on) -> ptReal [33 a3 01]', async () => {
    const b = await open();
    await b.t.gradient(true);
    const f = fromBase64(items(b.sent[0].d)[0]);
    expect(Array.from(f.subarray(0, 3))).toEqual([0x33, 0xa3, 0x01]);
  });

  test('raw: 12 frames go in one ptReal; 13 -> unsupported "At most 12 frames per send."; a 19-byte frame -> unsupported', async () => {
    const b = await open();
    const twelve = Array.from({ length: 12 }, (_, i) => segColor(RED, [i % 7]));
    await b.t.raw!(twelve);
    expect(items(b.sent[0].d)).toHaveLength(12);
    await expectLampError(b.t.raw!([...twelve, segColor(RED, [0])]), 'unsupported', 'At most 12 frames per send.');
    await expectLampError(b.t.raw!([new Uint8Array(19)]), 'unsupported');
    expect(b.sent).toHaveLength(1);
  });

  test('colorwcLocksPtReal unknown or confirmed: color and white go as whole-lamp ptReal frames, no colour verification; unlikely -> colorwc', async () => {
    for (const verdict of ['unknown', 'confirmed'] as const) {
      const b = await open({ colorwcLocksPtReal: verdict }, { client: fakeClient({ devStatus: [{ onOff: 1, brightness: 100, color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 0 }] }) });
      await b.t.color(RED);
      await b.t.white(4000);
      expect(cmds(b.sent)).toEqual(['ptReal', 'ptReal']);
      expect(items(b.sent[0].d)).toEqual([vecBase64('frame.color.red.all7')]);
      expect(items(b.sent[1].d)).toEqual([vecBase64('frame.white.k4000.all7')]);
      await jest.advanceTimersByTimeAsync(2000);
      expect(b.requests).toEqual([]); // ptReal is optimistic: nothing to verify
      expect(b.sent).toHaveLength(2);
    }
    const locks = await open({ colorwcLocksPtReal: 'unlikely' });
    await locks.t.color(RED);
    expect(hexOf(locks.sent[0].d)).toBe(vecHex('lan.datagram.colorwc.red'));
  });
});

// ---------------------------------------------------------------------------
// cadence and easing
// ---------------------------------------------------------------------------

describe('frame cadence', () => {
  const streaming = (s: Omit<Setup, 'caps'> & { caps?: Partial<LampCapabilities> } = {}) =>
    connected({ ...s, createEaser: s.createEaser ?? fakeEaser, caps: { lanPtReal: 'confirmed', ...s.caps } });

  test('frame(f1) sends f1 at once as one ptReal of diffed groups; f2 100 ms later at 20 Hz -> datagrams every 50 ms, linear, ending on f2', async () => {
    const b = await streaming({ maxFps: 20 });
    const f1 = frameOf(solid(RED));
    const f2 = frameOf(solid(BLUE));
    await b.t.frame!(f1);
    expect(b.sent).toHaveLength(1);
    expect(b.sent[0].at).toBe(0);
    expect(items(b.sent[0].d)).toEqual(fullLamp(RED));

    await jest.advanceTimersByTimeAsync(100);
    await b.t.frame!(f2);
    await jest.advanceTimersByTimeAsync(1000);
    const series = replay(b.sent, f1);
    expect(series.map((s) => s.t)).toEqual([0, 150, 200]);
    expect(series[1].frame.colors[0]).toEqual({ r: 128, g: 0, b: 128 });
    expect(series[2].frame.colors.every((c) => c.r === 0 && c.b === 255)).toBe(true);
    expect(b.sent).toHaveLength(3); // the timer stopped once the easer had nothing more
  });

  test('a changed brightness travels in the same datagram as a 33 04 frame', async () => {
    const b = await streaming({ maxFps: 20 });
    await b.t.frame!(frameOf(solid(RED), 40));
    expect(items(b.sent[0].d)).toEqual([toBase64(brightnessFrame(40)), toBase64(segColor(RED, [0, 1, 2, 3, 4, 5, 6]))]);
    await jest.advanceTimersByTimeAsync(100);
    await b.t.frame!(frameOf(solid(RED), 80));
    await jest.advanceTimersByTimeAsync(1000);
    expect(items(b.sent[b.sent.length - 1].d)).toEqual([toBase64(brightnessFrame(80))]);
  });

  test('a uniform frame with kelvin is one white frame on the whole lamp', async () => {
    const b = await streaming();
    await b.t.frame!(frameOf(solid({ r: 255, g: 213, b: 161 }), 100, 4000));
    expect(items(b.sent[0].d)).toEqual([toBase64(brightnessFrame(100)), toBase64(whiteFrame(4000, [0, 1, 2, 3, 4, 5, 6]))]);
  });

  test('an eased frame of more than 12 frames goes out whole, in two datagrams queued together', async () => {
    const b = await streaming({ maxFps: 20, caps: { segments: 14 } });
    const colors = Array.from({ length: 14 }, (_, i) => ({ r: i * 10, g: 0, b: 0 }));
    await b.t.frame!(frameOf(colors, 55));
    expect(b.sent.map((s) => items(s.d).length)).toEqual([12, 3]);
    expect(b.sent[1].at).toBe(b.sent[0].at);
    expect(items(b.sent[0].d)[0]).toBe(toBase64(brightnessFrame(55)));
  });

  test('rest() ends the keep-fresh timer and the cadence without closing the socket, and is a no-op when idle', async () => {
    const b = await streaming();
    b.t.rest();
    expect(b.sent).toHaveLength(0);
    expect(b.cancelled).toEqual([]);
    await b.t.frame!(frameOf(solid(RED)));
    expect(b.sent).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(1000);
    b.t.rest(); // Lamp Lab or the green check is about to talk to the lamp
    await jest.advanceTimersByTimeAsync(60_000);
    expect(b.sent).toHaveLength(1); // the 30 s keep-fresh resend scheduled before the rest never fires
    expect(b.t.isConnected()).toBe(true);
    expect(b.cancelled).toEqual([]);
    // the next frame starts a fresh stream: the whole lamp, not a diff against the rested frame
    await b.t.frame!(frameOf(solid(BLUE)));
    expect(b.sent).toHaveLength(2);
    expect(items(b.sent[1].d)).toEqual(fullLamp(BLUE));
  });

  test('the keep-fresh resend of a white frame is a white frame', async () => {
    const b = await streaming();
    await b.t.frame!(frameOf(solid({ r: 255, g: 213, b: 161 }), 100, 4000));
    await jest.advanceTimersByTimeAsync(30_000);
    expect(b.sent).toHaveLength(2);
    expect(items(b.sent[1].d)).toEqual(items(b.sent[0].d));
  });

  test('sendHz is caps.maxFrameHz alone (floor 1), whatever maxFps: 20 -> 50 ms; 10 -> 100 ms; the queue floor every cadence ptReal passes is half the period', async () => {
    const fast = await streaming({ maxFps: 60 });
    expect(fast.t.sendHz).toBe(20);
    const f1 = frameOf(solid(RED));
    const f2 = frameOf(solid(BLUE));
    await fast.t.frame!(f1);
    await jest.advanceTimersByTimeAsync(100);
    await fast.t.frame!(f2);
    await jest.advanceTimersByTimeAsync(1000);
    expect(fast.sent.map((s) => s.at)).toEqual([0, 150, 200]);
    expect(fast.sent.every((s) => s.o.pacing?.ptRealGapMs === 25)).toBe(true);

    jest.setSystemTime(0);
    const slow = await streaming({ maxFps: 60, caps: { maxFrameHz: 10 } });
    expect(slow.t.sendHz).toBe(10);
    await slow.t.frame!(f1);
    await jest.advanceTimersByTimeAsync(100);
    await slow.t.frame!(f2);
    await jest.advanceTimersByTimeAsync(1000);
    expect(slow.sent.map((s) => s.at)).toEqual([0, 200]);
    expect(slow.sent.every((s) => s.o.pacing?.ptRealGapMs === 50)).toBe(true);

    const floor = await streaming({ caps: { maxFrameHz: 0.5 } });
    expect(floor.t.sendHz).toBe(1);
    const lowPlayer = await streaming({ maxFps: 1 });
    expect(lowPlayer.t.sendHz).toBe(20); // the player's rate does not slow the cadence
  });

  test('a 10 fps player gets eased datagrams every 50 ms at the default ceiling', async () => {
    const b = await streaming({ maxFps: 10 });
    const black = { r: 0, g: 0, b: 0 };
    await b.t.frame!(frameOf(solid(RED)));
    await jest.advanceTimersByTimeAsync(100);
    await b.t.frame!(frameOf(solid(BLUE)));
    await jest.advanceTimersByTimeAsync(100);
    await b.t.frame!(frameOf(solid(black)));
    await jest.advanceTimersByTimeAsync(1000);
    const series = replay(b.sent, frameOf(solid(RED)));
    expect(series.map((s) => s.t)).toEqual([0, 150, 200, 250, 300]);
    expect(series[1].frame.colors[0]).toEqual({ r: 128, g: 0, b: 128 });
    expect(series[3].frame.colors[0]).toEqual({ r: 0, g: 0, b: 128 });
    expect(series[4].frame.colors[0]).toEqual(black);
  });

  test('the easer is built with admit and sendIntervalMs = 1000 / sendHz, and rebuilt when caps.maxFrameHz changes', async () => {
    const built: FrameEaserOptions[] = [];
    const createEaser: CreateEaser = (o) => {
      built.push(o);
      return fakeEaser(o);
    };
    const b = await streaming({ createEaser });
    await b.t.frame!(frameOf(solid(RED)));
    expect(built).toHaveLength(1);
    expect(built[0].sendIntervalMs).toBe(50);
    expect(typeof built[0].admit).toBe('function');
    b.caps.maxFrameHz = 10;
    await jest.advanceTimersByTimeAsync(100);
    await b.t.frame!(frameOf(solid(BLUE)));
    expect(built).toHaveLength(2);
    expect(built[1].sendIntervalMs).toBe(100);
    await jest.advanceTimersByTimeAsync(100);
    await b.t.frame!(frameOf(solid(RED)));
    expect(built).toHaveLength(2); // unchanged ceiling: the same easer goes on
  });

  test('the default easer (no createEaser) shows the first frame at once and ends on the latest one', async () => {
    const b = await connected({ caps: { lanPtReal: 'confirmed' } });
    await b.t.frame!(frameOf(solid(RED)));
    expect(b.sent).toHaveLength(1);
    expect(b.sent[0].at).toBe(0);
    expect(items(b.sent[0].d)).toEqual(fullLamp(RED));
    await jest.advanceTimersByTimeAsync(100);
    await b.t.frame!(frameOf(solid(BLUE)));
    await jest.advanceTimersByTimeAsync(1000);
    const series = replay(b.sent, frameOf(solid(RED)));
    expect(series[series.length - 1].frame.colors.every((c) => c.b === 255 && c.r === 0)).toBe(true);
  });

  test('a cadence whose easer has nothing to send stops ticking after 2 s instead of running for ever', async () => {
    let asked = 0;
    const createEaser: CreateEaser = () => ({
      setTarget: () => undefined,
      next: () => {
        asked++;
        return null;
      },
      shown: () => frameOf(solid(RED)),
      reset: () => undefined,
    });
    const b = await streaming({ createEaser });
    await b.t.frame!(frameOf(solid(BLUE)));
    await jest.advanceTimersByTimeAsync(10_000);
    expect(asked).toBeGreaterThanOrEqual(40); // ticked through the 2 s hold window
    expect(asked).toBeLessThanOrEqual(42);
    const after = asked;
    await jest.advanceTimersByTimeAsync(10_000);
    expect(asked).toBe(after);
    await b.t.frame!(frameOf(solid(RED))); // a new frame starts the cadence again
    expect(asked).toBe(after + 1);
  });

  test('a scene or music look is recorded in the transport limiter as an opaque look', async () => {
    // the look costs its entry swing now and its exit swing on the first frame after it, so the
    // first second of a strobe that follows has room for 4 of the rule's 6 swings, not 6
    const run = async (withScene: boolean) => {
      const b = await streaming();
      if (withScene) await b.t.scene({ code: 22 });
      for (let i = 0; i < 20; i++) {
        await b.t.frame!(frameOf(solid(i % 2 === 0 ? RED : { r: 0, g: 0, b: 0 })));
        await jest.advanceTimersByTimeAsync(50);
      }
      return ptReals(b.sent).filter((s) => s.at < 1000 && s.at > 0).length;
    };
    const plain = await run(false);
    jest.setSystemTime(0);
    const afterScene = await run(true);
    expect(plain).toBe(6);
    expect(afterScene).toBe(4);
  });

  test('frame() never rejects: a client error is warned once per 10 s and the next frame still goes out', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const b = await streaming({ maxFps: 20 });
    b.state.failSends = true;
    await b.t.frame!(frameOf(solid(RED)));
    await jest.advanceTimersByTimeAsync(0);
    expect(warn).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(100);
    await b.t.frame!(frameOf(solid(BLUE)));
    await jest.advanceTimersByTimeAsync(300);
    expect(b.sent.length).toBeGreaterThanOrEqual(2);
    expect(warn).toHaveBeenCalledTimes(1);

    b.state.failSends = false;
    const before = b.sent.length;
    await jest.advanceTimersByTimeAsync(100);
    await b.t.frame!(frameOf(solid(RED)));
    await jest.advanceTimersByTimeAsync(300);
    expect(b.sent.length).toBeGreaterThan(before);

    b.state.failSends = true;
    await jest.advanceTimersByTimeAsync(10_000);
    await b.t.frame!(frameOf(solid(BLUE)));
    await jest.advanceTimersByTimeAsync(0);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  test('a frame identical to the last shown sends nothing; after 30 s without change the last frame is re-sent once', async () => {
    const b = await streaming();
    const f1 = frameOf(solid(RED));
    await b.t.frame!(f1);
    await jest.advanceTimersByTimeAsync(100);
    await b.t.frame!(frameOf(solid(RED)));
    await jest.advanceTimersByTimeAsync(1000);
    expect(b.sent).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(b.sent).toHaveLength(2);
    expect(items(b.sent[1].d)).toEqual(fullLamp(RED));
    await jest.advanceTimersByTimeAsync(60_000);
    expect(b.sent).toHaveLength(2);
  });

  test('eased datagrams are per-channel monotonic: maxSwingsInWindow of the sent series equals that of [f1, f2]', async () => {
    const b = await streaming({ maxFps: 20 });
    const f1 = frameOf(solid(RED));
    const f2 = frameOf(solid(BLUE), 30);
    await b.t.frame!(f1);
    await jest.advanceTimersByTimeAsync(100);
    await b.t.frame!(f2);
    await jest.advanceTimersByTimeAsync(1000);
    const series = replay(b.sent, f1);
    expect(series.length).toBeGreaterThanOrEqual(3);
    for (const ch of ['r', 'g', 'b'] as const) {
      const sent = series.map((s) => ({ t: s.t, v: lampLevels(s.frame)[ch] }));
      const ends = [{ t: 0, v: lampLevels(f1)[ch] }, { t: 200, v: lampLevels(f2)[ch] }];
      expect(maxSwingsInWindow(sent)).toBe(maxSwingsInWindow(ends));
    }
  });

  test('a saturating strobe with jittered ticks never exceeds the flash rule in what is sent; the lamp holds, then catches up', async () => {
    // deterministic jitter on every timer the transport arms (the cadence and the player's own clock)
    const jitter = [0, 7, -5, 11, -9, 3, -2, 8, -6, 4];
    let n = 0;
    const setTimer: typeof setTimeout = ((fn: () => void, ms: number) => setTimeout(fn, Math.max(1, ms + jitter[n++ % jitter.length]))) as typeof setTimeout;
    const b = await streaming({ maxFps: 20, setTimer });
    const on = frameOf(solid(RED));
    const off = frameOf(solid({ r: 0, g: 0, b: 0 }));
    // the player strobes at 20 fps for 3 s: 60 targets, every one a full swing
    for (let i = 0; i < 60; i++) {
      await b.t.frame!(i % 2 === 0 ? on : off);
      await jest.advanceTimersByTimeAsync(50 + jitter[(i * 3) % jitter.length]);
    }
    await jest.advanceTimersByTimeAsync(1000);
    const series = replay(b.sent, off);
    expect(series.length).toBeGreaterThanOrEqual(6);
    for (const ch of ['r', 'g', 'b'] as const) {
      expect(maxSwingsInWindow(series.map((s) => ({ t: s.t, v: lampLevels(s.frame)[ch] })))).toBeLessThanOrEqual(6);
    }
    // the red channel did strobe at the rule's rate, not stall: at least 6 swings in some second
    expect(maxSwingsInWindow(series.map((s) => ({ t: s.t, v: lampLevels(s.frame).r })))).toBe(6);
    // and the last target (off, index 59) is what the lamp ends on
    expect(lampLevels(series[series.length - 1].frame).r).toBe(0);
  });

  test('a send stuck for over 2 s does not rest the cadence: the pending target still goes out when the send settles', async () => {
    const b = await streaming();
    b.state.sendDelayMs = 2500;
    await b.t.frame!(frameOf(solid(RED)));
    await jest.advanceTimersByTimeAsync(100);
    await b.t.frame!(frameOf(solid(BLUE)));
    await jest.advanceTimersByTimeAsync(2399);
    expect(b.sent).toHaveLength(1); // the first send still holds the queue at 2499 ms
    await jest.advanceTimersByTimeAsync(101);
    expect(b.sent).toHaveLength(2);
    expect(b.sent[1].at).toBe(2500); // the tick right after the send settled
    expect(items(b.sent[1].d)).toEqual([toBase64(segColor(BLUE, [0, 1, 2, 3, 4, 5, 6]))]);
  });

  test('a tick whose previous cadence send is not handed off yet is skipped, not queued', async () => {
    const b = await streaming({ maxFps: 20 });
    b.state.sendDelayMs = 120; // the client queue is slow to hand off
    await b.t.frame!(frameOf(solid(RED)));
    await jest.advanceTimersByTimeAsync(100);
    await b.t.frame!(frameOf(solid(BLUE)));
    await jest.advanceTimersByTimeAsync(1000);
    // each send holds the queue 120 ms: 0 (f1), the tick at 100 dropped, 150 (midpoint), 200 and 250 dropped, 300 the newest frame (f2)
    expect(b.sent.map((s) => s.at)).toEqual([0, 150, 300]);
    expect(b.t.droppedTicks).toBe(3);
    expect(items(b.sent[1].d)).toEqual([toBase64(segColor({ r: 128, g: 0, b: 128 }, [0, 1, 2, 3, 4, 5, 6]))]);
    expect(items(b.sent[2].d)).toEqual([toBase64(segColor(BLUE, [0, 1, 2, 3, 4, 5, 6]))]);
  });

  test('a frame after more than 2 s of silence resets the easer: it shows at once instead of gliding in', async () => {
    const b = await streaming({ maxFps: 20 });
    await b.t.frame!(frameOf(solid(RED)));
    await jest.advanceTimersByTimeAsync(3000);
    await b.t.frame!(frameOf(solid(BLUE)));
    expect(b.sent.map((s) => s.at)).toEqual([0, 3000]);
    expect(items(b.sent[1].d)).toEqual([toBase64(segColor(BLUE, [0, 1, 2, 3, 4, 5, 6]))]);
    await jest.advanceTimersByTimeAsync(3000);
    expect(b.sent).toHaveLength(2);
  });

  test('a look sent outside the stream ends it: the next frame goes out in full', async () => {
    const b = await streaming({ maxFps: 20 });
    await b.t.frame!(frameOf(solid(RED)));
    await b.t.scene({ code: 22 });
    await jest.advanceTimersByTimeAsync(100);
    await b.t.frame!(frameOf(solid(RED)));
    expect(cmds(b.sent)).toEqual(['ptReal', 'ptReal', 'ptReal']);
    expect(items(b.sent[2].d)).toEqual(fullLamp(RED));
  });

  test('calls after disconnect reject unreachable at once; disconnect stops the cadence timer', async () => {
    const b = await streaming({ maxFps: 20 });
    await b.t.frame!(frameOf(solid(RED)));
    await jest.advanceTimersByTimeAsync(100);
    await b.t.frame!(frameOf(solid(BLUE)));
    await jest.advanceTimersByTimeAsync(20);
    await b.t.disconnect();
    const count = b.sent.length;
    await jest.advanceTimersByTimeAsync(5000);
    expect(b.sent).toHaveLength(count);
    expect(b.cancelled).toEqual([b.t]);
    await expectLampError(b.t.brightness(50), 'unreachable');
    await b.t.frame!(frameOf(solid(RED))); // never rejects
    await jest.advanceTimersByTimeAsync(100);
    expect(b.sent).toHaveLength(count);
  });
});

// ---------------------------------------------------------------------------
// verification and state
// ---------------------------------------------------------------------------

describe('verification', () => {
  const stale = { onOff: 1, brightness: 20, color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 0 };

  test('400 ms after the last documented write devStatus is read; a stale reply re-sends the write once, then reads once more and stops', async () => {
    const b = await connected({ client: fakeClient({ devStatus: [stale, stale, stale] }) });
    await b.t.brightness(30);
    await jest.advanceTimersByTimeAsync(200);
    await b.t.brightness(50);
    await jest.advanceTimersByTimeAsync(399);
    expect(b.requests).toEqual([]);
    await jest.advanceTimersByTimeAsync(1);
    expect(b.requests).toHaveLength(1);
    expect(b.requests[0].d).toEqual({ cmd: 'devStatus', data: {} });
    expect(b.requests[0].timeoutMs).toBe(500);
    await jest.advanceTimersByTimeAsync(20); // the stale reply arrives
    expect(cmds(b.sent)).toEqual(['brightness', 'brightness', 'brightness']);
    expect(b.sent[2].d).toEqual(b.sent[1].d);
    await jest.advanceTimersByTimeAsync(400);
    expect(b.requests).toHaveLength(2);
    await jest.advanceTimersByTimeAsync(5000);
    expect(b.requests).toHaveLength(2);
    expect(b.sent).toHaveLength(3);
  });

  test('no devStatus reply: asked twice, nothing re-sent, no error', async () => {
    const b = await connected();
    await b.t.power(true);
    await jest.advanceTimersByTimeAsync(400);
    expect(b.requests).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(500);
    expect(b.requests).toHaveLength(2);
    await jest.advanceTimersByTimeAsync(5000);
    expect(b.requests).toHaveLength(2);
    expect(cmds(b.sent)).toEqual(['turn']);
  });

  test('a matching reply re-sends nothing; Kelvin is compared only when the reply carries one', async () => {
    const b = await connected({
      client: fakeClient({
        devStatus: [
          { onOff: 1, brightness: 50, color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 0 },
        ],
      }),
    });
    await b.t.power(true);
    await b.t.brightness(50);
    await b.t.white(4000);
    await jest.advanceTimersByTimeAsync(1000);
    expect(b.requests).toHaveLength(1);
    expect(cmds(b.sent)).toEqual(['turn', 'brightness', 'colorwc']);
  });

  test('a colour sent by colorwc is checked, but not once a ptReal look followed', async () => {
    const reply = { onOff: 1, brightness: 100, color: { r: 0, g: 0, b: 255 }, colorTemInKelvin: 0 };
    const checked = await connected({ client: fakeClient({ devStatus: [reply, reply] }) });
    await checked.t.color(RED);
    await jest.advanceTimersByTimeAsync(1000);
    expect(cmds(checked.sent)).toEqual(['colorwc', 'colorwc']);

    const painted = await connected({ caps: { lanPtReal: 'confirmed', colorwcLocksPtReal: 'unlikely' }, client: fakeClient({ devStatus: [reply, reply] }) });
    await painted.t.color(RED);
    await painted.t.segmentColors([{ segments: [0], rgb: BLUE }]);
    await jest.advanceTimersByTimeAsync(1000);
    expect(cmds(painted.sent)).toEqual(['colorwc', 'ptReal']);
  });

  test('a cloud look between a colorwc and a brightness touch is not repainted by verification', async () => {
    const fallback = fakeFallback();
    const stale = { onOff: 1, brightness: 50, color: { r: 0, g: 0, b: 255 }, colorTemInKelvin: 0 };
    const b = await connected({ fallback, client: fakeClient({ devStatus: [stale, stale] }) });
    await b.t.color(RED);
    await b.t.scene({ code: 22 });
    await b.t.brightness(50);
    await jest.advanceTimersByTimeAsync(2000);
    expect(cmds(b.sent)).toEqual(['colorwc', 'brightness']);
    expect(fallback.scene).toHaveBeenCalledTimes(1);
  });

  test('verification checks only the writes since the last read: a lamp switched off by hand is not turned back on', async () => {
    const b = await connected({
      client: fakeClient({
        devStatus: [
          { onOff: 1, brightness: 100, color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 0 },
          { onOff: 0, brightness: 50, color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 0 },
        ],
      }),
    });
    await b.t.power(true);
    await jest.advanceTimersByTimeAsync(1000);
    await b.t.brightness(50);
    await jest.advanceTimersByTimeAsync(2000);
    expect(cmds(b.sent)).toEqual(['turn', 'brightness']);
  });

  test('a ptReal look after a colorwc white ends the Kelvin check', async () => {
    const reply = { onOff: 1, brightness: 50, color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 3000 };
    const b = await connected({ caps: { lanPtReal: 'confirmed', colorwcLocksPtReal: 'unlikely' }, client: fakeClient({ devStatus: [reply, reply] }) });
    await b.t.white(4000);
    await b.t.segmentColors([{ segments: [0], rgb: BLUE }]);
    await b.t.brightness(50);
    await jest.advanceTimersByTimeAsync(2000);
    expect(cmds(b.sent)).toEqual(['colorwc', 'ptReal', 'brightness']);
  });

  test('brightness() resolves while a devStatus read is still outstanding', async () => {
    const b = await connected();
    await b.t.brightness(50);
    await jest.advanceTimersByTimeAsync(400);
    expect(b.requests).toHaveLength(1);
    const p = track(b.t.brightness(60));
    await jest.advanceTimersByTimeAsync(0);
    expect(p.settled).toBe(true);
    expect(p.error).toBeUndefined();
  });

  test('queryState: devStatus -> on, brightness, color (or kelvin when non-zero); after a ptReal look only on and brightness; no reply -> null', async () => {
    const b = await connected({
      caps: { lanPtReal: 'confirmed' },
      client: fakeClient({
        devStatus: [
          { onOff: 1, brightness: 70, color: { r: 255, g: 0, b: 0 }, colorTemInKelvin: 0 },
          { onOff: true, brightness: 70, color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 4000 },
          { onOff: 0, brightness: 70, color: { r: 255, g: 0, b: 0 }, colorTemInKelvin: 0 },
          null,
        ],
      }),
    });
    const first = b.t.queryState();
    await jest.advanceTimersByTimeAsync(20);
    expect(await first).toMatchObject({ reachable: true, on: true, brightness: 70, color: RED, kelvin: null, source: 'lan' });

    const second = b.t.queryState();
    await jest.advanceTimersByTimeAsync(20);
    expect(await second).toMatchObject({ on: true, brightness: 70, color: null, kelvin: 4000 });

    await b.t.segmentColors([{ segments: [0], rgb: BLUE }]);
    const third = b.t.queryState();
    await jest.advanceTimersByTimeAsync(20);
    const s = await third;
    expect(s).toMatchObject({ on: false, brightness: 70 });
    expect(s).not.toHaveProperty('color');
    expect(s).not.toHaveProperty('kelvin');

    const none = track(b.t.queryState());
    await jest.advanceTimersByTimeAsync(1500);
    expect(none.settled).toBe(true);
    expect(none.value).toBeNull();
  });

  test('queryState settles by 5000 ms even when the client is slow to give up on each request', async () => {
    const c = fakeClient();
    c.client.request = jest.fn(() => new Promise<LanDatagram | null>((resolve) => setTimeout(() => resolve(null), 4000)));
    const b = await connected({ client: c });
    const p = track(b.t.queryState());
    await jest.advanceTimersByTimeAsync(4999);
    expect(p.settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(p.settled).toBe(true);
    expect(p.value).toBeNull();
  });

  test('a verification read is bounded the same way and a newer write after it is still verified', async () => {
    const c = fakeClient();
    c.client.request = jest.fn(() => new Promise<LanDatagram | null>((resolve) => setTimeout(() => resolve(null), 4000)));
    const b = await connected({ client: c });
    await b.t.brightness(50);
    await jest.advanceTimersByTimeAsync(400);
    expect(c.client.request).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(5000);
    await b.t.brightness(60);
    await jest.advanceTimersByTimeAsync(400);
    expect(c.client.request).toHaveBeenCalledTimes(3);
  });

  test('a colorwc white after a ptReal look makes queryState report the Kelvin again', async () => {
    const reply = { onOff: 1, brightness: 70, color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 4000 };
    const b = await connected({ caps: { lanPtReal: 'confirmed', colorwcLocksPtReal: 'unlikely' }, client: fakeClient({ devStatus: [reply] }) });
    await b.t.segmentColors([{ segments: [0], rgb: BLUE }]);
    await b.t.white(4000);
    const p = b.t.queryState();
    await jest.advanceTimersByTimeAsync(20);
    expect(await p).toMatchObject({ kelvin: 4000, color: null });
  });
});

describe('two instances and disconnect', () => {
  test('two transports for one ip: disconnecting the first leaves the second sending; disconnect twice resolves; timers are per instance', async () => {
    const c = fakeClient();
    const a = await connected({ client: c });
    const b = await connected({ client: c });
    await a.t.disconnect();
    await a.t.disconnect();
    expect(c.cancelled).toEqual([a.t]);
    expect(a.t.isConnected()).toBe(false);
    expect(b.t.isConnected()).toBe(true);
    await b.t.brightness(50);
    expect(cmds(c.sent)).toEqual(['brightness']);
    expect(c.sent[0].o.owner).toBe(b.t);
    await jest.advanceTimersByTimeAsync(400);
    expect(c.requests).toHaveLength(1);
  });

  test('a second instance has its own easer and cadence', async () => {
    const c = fakeClient();
    const a = await connected({ client: c, caps: { lanPtReal: 'confirmed' }, createEaser: fakeEaser, maxFps: 20 });
    const b = await connected({ client: c, caps: { lanPtReal: 'confirmed' }, createEaser: fakeEaser, maxFps: 20 });
    await a.t.frame!(frameOf(solid(RED)));
    await b.t.frame!(frameOf(solid(BLUE)));
    expect(c.sent.map((s) => s.o.owner)).toEqual([a.t, b.t]);
    await a.t.disconnect();
    await jest.advanceTimersByTimeAsync(100);
    await b.t.frame!(frameOf(solid(RED)));
    await jest.advanceTimersByTimeAsync(1000);
    expect(c.sent.slice(2).every((s) => s.o.owner === b.t)).toBe(true);
    expect(c.sent.length).toBeGreaterThan(2);
  });
});

// ---------------------------------------------------------------------------
// razer (DreamView) once Lamp Lab confirmed it
// ---------------------------------------------------------------------------

describe('razer streaming (caps.razer confirmed)', () => {
  const ARM = vecBase64('razer.arm');
  const DISARM = vecBase64('razer.disarm');
  const razerCaps: Partial<LampCapabilities> = { lanPtReal: 'confirmed', razer: 'confirmed', icCount: 14, razerMaxHz: 25 };
  const open = (extra: Partial<LampCapabilities> = {}, s: Omit<Setup, 'caps'> = {}) =>
    connected({ createEaser: fakeEaser, ...s, caps: { ...razerCaps, ...extra } });
  const razers = (sent: Sent[]) => sent.filter((s) => s.d.cmd === 'razer');
  const pt = (s: Sent) => s.d.data.pt as string;
  const b0 = (colors: RGB[]) => toBase64(razerColors(colors));
  const ramp = (n = 14) => Array.from({ length: n }, (_, i) => ({ r: i * 10, g: 0, b: 255 - i * 10 }));

  test('capabilities: frames and segment paints are on, the rate is the 40 a second ceiling, and nothing needs the ptReal gate', async () => {
    const b = await open({ lanPtReal: 'unknown' });
    expect(b.t.capabilities).toMatchObject({ frameStreaming: true, segmentColors: true, maxFps: 40, maxFrameHz: 40, rawPackets: false });
    expect(b.t.sendHz).toBe(40);
  });

  test('the first frame arms, waits out the settle, then sends the brightness and one 14-zone frame; no ptReal at all', async () => {
    const b = await open();
    const colors = ramp();
    await b.t.frame!(frameOf(colors, 80));
    expect(b.sent.map((s) => [s.d.cmd, s.at])).toEqual([['razer', 0]]);
    expect(pt(b.sent[0])).toBe(ARM);
    await jest.advanceTimersByTimeAsync(119);
    expect(b.sent).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(b.sent.slice(1).map((s) => [s.d.cmd, s.at])).toEqual([['brightness', 120], ['razer', 120]]);
    expect(b.sent[1].d.data.value).toBe(80);
    expect(pt(b.sent[2])).toBe(b0(colors));
    expect(b.sent[2].o.pacing).toEqual({ razerGapMs: 13 }); // half the 25 ms period
    expect(ptReals(b.sent)).toEqual([]);
  });

  test('rest() mid-stream: no keep-fresh resend, and the first frame after a long rest sends no second arm', async () => {
    const b = await open();
    await b.t.frame!(frameOf(ramp(), 80));
    await jest.advanceTimersByTimeAsync(1120);
    expect(razers(b.sent).map(pt)).toEqual([ARM, b0(ramp())]);
    b.t.rest();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(razers(b.sent)).toHaveLength(2); // no 30 s keep-fresh of the rested frame
    const n = b.sent.length;
    await b.t.frame!(frameOf(solid(RED, 14), 80));
    await jest.advanceTimersByTimeAsync(200);
    // a second arm would turn the real lamp dark: the channel is still armed, so only the colour goes out
    expect(razers(b.sent.slice(n)).map(pt)).toEqual([b0(solid(RED, 14))]);
  });

  test('later frames are one datagram each, 20 ms apart like the player hands them over; the brightness goes again only when it moves', async () => {
    const b = await open({}, { createEaser: undefined });
    await b.t.frame!(frameOf(solid(RED, 14)));
    await jest.advanceTimersByTimeAsync(120);
    b.sent.length = 0;
    for (let i = 1; i <= 5; i++) {
      await b.t.frame!(frameOf(solid({ r: 255 - i * 40, g: 0, b: i * 40 }, 14), i === 3 ? 60 : 100));
      await jest.advanceTimersByTimeAsync(20);
    }
    const frames = razers(b.sent);
    expect(frames.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < frames.length; i++) expect(frames[i].at - frames[i - 1].at).toBe(20);
    expect(frames.every((s) => pt(s) !== ARM)).toBe(true);
    expect(cmds(b.sent).filter((c) => c === 'brightness').length).toBeLessThanOrEqual(2); // down to 60, back to 100
    expect(ptReals(b.sent)).toEqual([]);
  });

  test('one clock: every frame leaves the moment it is handed over, unchanged, however unevenly the player ticks', async () => {
    const b = await open({}, { createEaser: undefined });
    await b.t.frame!(frameOf(solid(RED, 14)));
    await jest.advanceTimersByTimeAsync(120);
    b.sent.length = 0;
    const handed: { at: number; pt: string }[] = [];
    let at = 120;
    for (const [i, gap] of [33, 41, 29, 33, 52, 20, 33].entries()) {
      await jest.advanceTimersByTimeAsync(gap);
      at += gap;
      const colors = solid({ r: 250 - i * 30, g: i * 9, b: i * 30 }, 14);
      handed.push({ at, pt: b0(colors) });
      await b.t.frame!(frameOf(colors));
    }
    await jest.advanceTimersByTimeAsync(200);
    // no frame of its own in between, none merged, none delayed to a grid
    expect(razers(b.sent).map((s) => ({ at: s.at, pt: pt(s) }))).toEqual(handed);
  });

  test('a frame the lamp already shows is not sent again; the next changed frame leaves the moment it is handed over', async () => {
    // A program that holds its colours for a while (Plasma Blade's first ~150 ms) hands the
    // transport the same frame on every tick: the lamp keeps showing it, so nothing goes out until
    // the colours move, and then at once (no catch-up delay, no stall behind the repeats).
    const b = await open({}, { createEaser: undefined });
    await b.t.frame!(frameOf(solid(RED, 14)));
    await jest.advanceTimersByTimeAsync(120);
    b.sent.length = 0;
    for (let i = 0; i < 6; i++) {
      await jest.advanceTimersByTimeAsync(25);
      await b.t.frame!(frameOf(solid(RED, 14)));
    }
    expect(razers(b.sent)).toEqual([]);
    await jest.advanceTimersByTimeAsync(25);
    await b.t.frame!(frameOf(solid(BLUE, 14)));
    expect(razers(b.sent).map((s) => ({ at: s.at, pt: pt(s) }))).toEqual([{ at: 120 + 7 * 25, pt: b0(solid(BLUE, 14)) }]);
  });

  test('frames handed over while the channel arms: only the newest one is sent after the settle', async () => {
    const b = await open({}, { createEaser: undefined });
    await b.t.frame!(frameOf(solid(RED, 14)));
    await jest.advanceTimersByTimeAsync(40);
    await b.t.frame!(frameOf(solid({ r: 0, g: 255, b: 0 }, 14)));
    await jest.advanceTimersByTimeAsync(40);
    await b.t.frame!(frameOf(solid(BLUE, 14)));
    await jest.advanceTimersByTimeAsync(200);
    expect(razers(b.sent).map(pt)).toEqual([ARM, b0(solid(BLUE, 14))]);
  });

  test('7 painted colours fill 14 zones in pairs; a top-first lamp gets them reversed', async () => {
    const seven = await open({ icCount: 14, segments: 7, razer: 'confirmed' });
    // 14 zones are painted, so the app hands over 14 colours; a short frame is spread
    await seven.t.frame!(frameOf(RAINBOW));
    await jest.advanceTimersByTimeAsync(120);
    expect(pt(razers(seven.sent)[1])).toBe(b0(RAINBOW.flatMap((c) => [c, c])));

    const flipped = await open({ razerOrder: 'top-to-bottom' });
    const colors = ramp();
    await flipped.t.frame!(frameOf(colors));
    await jest.advanceTimersByTimeAsync(120);
    expect(pt(razers(flipped.sent)[1])).toBe(b0([...colors].reverse()));

    const blocks = await open({ icCount: 7 });
    await blocks.t.frame!(frameOf(RAINBOW));
    await jest.advanceTimersByTimeAsync(120);
    expect(pt(razers(blocks.sent)[1])).toBe(b0(RAINBOW));
  });

  test('segmentColors paints over razer: 14 addressable, laid over what shows, re-sent every 30 s while it holds', async () => {
    const b = await open();
    const paint = track(b.t.segmentColors([{ segments: [0, 13], rgb: RED }]));
    await jest.advanceTimersByTimeAsync(120);
    expect(paint.settled).toBe(true);
    expect(paint.error).toBeUndefined();
    const expected = solid({ r: 0, g: 0, b: 0 }, 14);
    expected[0] = RED;
    expected[13] = RED;
    expect(razers(b.sent).map(pt)).toEqual([ARM, b0(expected)]);
    // a second paint keeps the first and needs no new arm
    await b.t.segmentColors([{ segments: [5], rgb: BLUE }]);
    expected[5] = BLUE;
    expect(pt(b.sent[b.sent.length - 1])).toBe(b0(expected));
    expect(razers(b.sent).filter((s) => pt(s) === ARM)).toHaveLength(1);
    b.sent.length = 0;
    await jest.advanceTimersByTimeAsync(60_000);
    expect(razers(b.sent).map(pt)).toEqual([b0(expected), b0(expected)]);
  });

  test('a colour, a white, a scene or power leaves the channel first: the disarm is queued ahead of the look', async () => {
    const b = await open({ colorwcLocksPtReal: 'unlikely' });
    await b.t.frame!(frameOf(ramp()));
    await jest.advanceTimersByTimeAsync(120);
    b.sent.length = 0;
    await b.t.color(RED);
    expect(b.sent.map((s) => (s.d.cmd === 'razer' ? pt(s) : s.d.cmd))).toEqual([DISARM, 'colorwc']);

    // not armed any more: a second look sends no second disarm, and the next frame arms again
    b.sent.length = 0;
    await b.t.white(3000);
    expect(cmds(b.sent)).toEqual(['colorwc']);
    b.sent.length = 0;
    await b.t.frame!(frameOf(ramp()));
    expect(razers(b.sent).map(pt)).toEqual([ARM]);
    await jest.advanceTimersByTimeAsync(120);

    b.sent.length = 0;
    await b.t.power(false);
    expect(b.sent.map((s) => (s.d.cmd === 'razer' ? pt(s) : s.d.cmd))).toEqual(['turn', DISARM]); // off first: no flash of the old look
  });

  test('stopStreaming disarms (Lamp Lab calls it before its run); brightness leaves the channel alone', async () => {
    const b = await open();
    await b.t.frame!(frameOf(ramp()));
    await jest.advanceTimersByTimeAsync(120);
    b.sent.length = 0;
    await b.t.brightness(40);
    expect(cmds(b.sent)).toEqual(['brightness']);
    b.sent.length = 0;
    await b.t.stopStreaming!();
    expect(razers(b.sent).map(pt)).toEqual([DISARM]);
    await b.t.stopStreaming!();
    expect(razers(b.sent)).toHaveLength(1);
  });

  test('a stream that rested a few seconds goes on without a second arm (on the real lamp an arm blanks it until the next frame)', async () => {
    const b = await open();
    await b.t.frame!(frameOf(solid(RED, 14)));
    await jest.advanceTimersByTimeAsync(5000);
    b.sent.length = 0;
    await b.t.frame!(frameOf(solid(BLUE, 14)));
    expect(razers(b.sent).map(pt)).toEqual([b0(solid(BLUE, 14))]);
  });

  test('a stream that rested for more than 30 s sends the arm again with its first frame (a lamp that left the channel recovers)', async () => {
    const b = await open();
    await b.t.frame!(frameOf(solid(RED, 14)));
    await jest.advanceTimersByTimeAsync(40_000);
    b.sent.length = 0;
    await b.t.frame!(frameOf(solid(BLUE, 14)));
    expect(razers(b.sent).map(pt)).toEqual([ARM, b0(solid(BLUE, 14))]);
    expect(b.sent[1].at).toBe(b.sent[0].at); // already armed: no second wait
  });

  describe('direct mode reads the arm state before its first arm (armCheck)', () => {
    const statusPt = (armed: boolean) => ({ onOff: 1, brightness: 100, pt: toBase64(Uint8Array.from([0xbb, 0x00, 0x01, 0xb2, armed ? 1 : 0, 0xbb ^ 0x01 ^ 0xb2 ^ (armed ? 1 : 0)])) });
    const check = (armedHere = false) => {
      const c = { here: armedHere, refused: 0, active: true };
      const armCheck: ArmCheck = {
        active: () => c.active,
        armedHere: () => c.here,
        setArmedHere: (v) => {
          c.here = v;
        },
        onArmedElsewhere: () => {
          c.refused++;
        },
      };
      return { c, armCheck };
    };

    test('armed by someone else (the Mac hub): no arm, no frame, onArmedElsewhere; asked again only after a pause', async () => {
      const { c, armCheck } = check();
      const client = fakeClient({ status: [statusPt(true), statusPt(true), statusPt(false)] });
      const b = await open({}, { client, armCheck });
      void b.t.frame!(frameOf(solid(BLUE, 14), 80));
      await jest.advanceTimersByTimeAsync(200);
      expect(b.requests.map((r) => r.d.cmd)).toEqual(['status']);
      expect(razers(b.sent)).toEqual([]);
      expect(c.refused).toBe(1);
      expect(ARMED_ELSEWHERE).toBe('The Mac hub is driving the lamp.');
      // the player keeps handing frames at 40/s: no status flood, still nothing sent
      for (let i = 0; i < 40; i++) {
        void b.t.frame!(frameOf(solid(RED, 14), 80));
        await jest.advanceTimersByTimeAsync(25);
      }
      expect(b.requests.filter((r) => r.d.cmd === 'status')).toHaveLength(1);
      expect(razers(b.sent)).toEqual([]);
      // after the pause it asks again: still armed, still refused
      await jest.advanceTimersByTimeAsync(LAN_TRANSPORT_TIMING.armCheckRetryMs);
      void b.t.frame!(frameOf(solid(RED, 14), 80));
      await jest.advanceTimersByTimeAsync(50);
      expect(b.requests.filter((r) => r.d.cmd === 'status')).toHaveLength(2);
      expect(razers(b.sent)).toEqual([]);
      expect(c.refused).toBe(2);
      // the hub let go: the next try arms as usual
      await jest.advanceTimersByTimeAsync(LAN_TRANSPORT_TIMING.armCheckRetryMs);
      void b.t.frame!(frameOf(solid(RED, 14), 80));
      await jest.advanceTimersByTimeAsync(200);
      expect(razers(b.sent).map(pt)).toEqual([ARM, b0(solid(RED, 14))]);
      expect(c.here).toBe(true);
    });

    test('not armed: the arm follows the reply, then the usual 120 ms settle; the app marks it armed here', async () => {
      const { c, armCheck } = check();
      const client = fakeClient({ status: [statusPt(false)] });
      const b = await open({}, { client, armCheck });
      void b.t.frame!(frameOf(solid(BLUE, 14), 80));
      await jest.advanceTimersByTimeAsync(10);
      expect(razers(b.sent).map((s) => [pt(s), s.at])).toEqual([[ARM, 10]]);
      await jest.advanceTimersByTimeAsync(120);
      expect(razers(b.sent).map((s) => [pt(s), s.at])).toEqual([[ARM, 10], [b0(solid(BLUE, 14)), 130]]);
      expect(c.here).toBe(true);
      // leaving the channel clears the mark
      await b.t.stopStreaming!();
      expect(c.here).toBe(false);
    });

    test('no hub known (inactive): a lamp that reports armed is armed at once, no status asked', async () => {
      const { c, armCheck } = check();
      c.active = false;
      const client = fakeClient({ status: [statusPt(true)] });
      const b = await open({}, { client, armCheck });
      void b.t.frame!(frameOf(solid(BLUE, 14), 80));
      await jest.advanceTimersByTimeAsync(0);
      expect(b.requests).toEqual([]);
      expect(razers(b.sent).map(pt)).toEqual([ARM]);
      expect(c.refused).toBe(0);
    });

    test('this app armed it (a reconnect inside the app): no status asked, it arms at once', async () => {
      const { armCheck } = check(true);
      const b = await open({}, { armCheck });
      void b.t.frame!(frameOf(solid(BLUE, 14), 80));
      await jest.advanceTimersByTimeAsync(0);
      expect(b.requests).toEqual([]);
      expect(razers(b.sent).map(pt)).toEqual([ARM]);
    });

    test('no answer to status (unknown on this lamp, or a reply skipped mid-stream): asked 3 times, then it arms', async () => {
      const { c, armCheck } = check();
      const b = await open({}, { armCheck });
      void b.t.frame!(frameOf(solid(BLUE, 14), 80));
      const waited = 3 * LAN_TRANSPORT_TIMING.verifyReplyMs + 2 * LAN_TRANSPORT_TIMING.armCheckGapMs;
      await jest.advanceTimersByTimeAsync(waited - 1);
      expect(razers(b.sent)).toEqual([]);
      await jest.advanceTimersByTimeAsync(1);
      expect(b.requests.map((r) => r.d.cmd)).toEqual(['status', 'status', 'status']);
      expect(razers(b.sent).map(pt)).toEqual([ARM]);
      expect(c.refused).toBe(0);
    });

    test('a skipped reply then "armed": still refused (the second ask answers)', async () => {
      const { c, armCheck } = check();
      const client = fakeClient({ status: [null, statusPt(true)] });
      const b = await open({}, { client, armCheck });
      void b.t.frame!(frameOf(solid(BLUE, 14), 80));
      await jest.advanceTimersByTimeAsync(2000);
      expect(razers(b.sent)).toEqual([]);
      expect(c.refused).toBe(1);
    });
  });

  test('without the confirmation nothing razer is ever sent', async () => {
    const b = await connected({ createEaser: fakeEaser, caps: { lanPtReal: 'confirmed', razer: 'unknown', icCount: 14 } });
    await b.t.frame!(frameOf(RAINBOW));
    await b.t.segmentColors([{ segments: [0], rgb: RED }]);
    await jest.advanceTimersByTimeAsync(1000);
    expect(razers(b.sent)).toEqual([]);
    expect(ptReals(b.sent).length).toBeGreaterThan(0);
  });
});
