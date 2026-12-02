/**
 * The LAN transport: LampTransport over the paced LAN client (PROTOCOL.md §9.3).
 *
 * - Power, brightness, whole-lamp colour and white are the documented JSON commands (`turn`,
 *   `brightness`, `colorwc`), verified with `devStatus` 400 ms after the last one (§2.5): a stale
 *   reply re-sends the mismatched write once, then one more read, then the state is unconfirmed.
 * - Everything else is a `ptReal` frame, behind the `lanPtReal` gate (§1.4 rule 3): until the
 *   capabilities say `'confirmed'` no `ptReal` leaves this transport; segment, scene, music, gradient
 *   and raw calls go to the cloud fallback transport when one is given, else reject `unsupported`.
 * - With the gate open, `frame()` is the eased cadence: the player's frames become the easer's
 *   targets and a timer at `sendHz = clamp(maxFps, 1, caps.maxFrameHz)` sends the easer's next
 *   frame, diffed against the last one sent into colour groups, one `ptReal` per tick (§5.4).
 * - `razer` is never sent; `startStreaming`/`stopStreaming` are undefined.  // DEVICE-CHECK L14
 *
 * Pure: the client, the clock, the timers and the capabilities are injected.
 */
import { clamp, equalRGB, type RGB } from '../color';
import { createFlashLimiter } from '../engine/flash';
import { DEFAULT_CAPABILITIES, ptRealGapMs, type LampCapabilities } from './capabilities';
import { LAN_TIMING, type LanClient } from './lanClient';
import { getLanClient } from './lanShared';
import {
  brightness as brightnessFrame,
  fromBase64,
  gradient as gradientFrame,
  lan,
  music as musicFrame,
  parseDevStatus,
  sceneFrames,
  segColor,
  segLevel,
  white as whiteFrame,
  type DevStatus,
  type LanDatagram,
} from './packets';
import { H8076_PROFILE, isSupportedSku } from './profile';
import { findScene } from './scenes';
import {
  LampError,
  type DiscoveredLamp,
  type Frame,
  type LampState,
  type LampTransport,
  type SegmentColor,
  type TransportCapabilities,
} from './types';

// MERGE (Task 8): replace these two declarations with
// `import { createFrameEaser, type FrameEaser, type FrameEaserOptions } from './easing';`
// and make `createFrameEaser` the default of the `createEaser` option. The shapes are Task 8's, verbatim.
export interface FrameEaser {
  /** A new target from the player at tMs. The first target is shown at once (no easing from black). */
  setTarget(frame: Frame, tMs: number): void;
  /** The frame to send at tMs: shown moved towards target so it arrives by lastTargetAt + intervalMs; null when shown === target already. */
  next(tMs: number): Frame | null;
  /** What was last returned by next() (or the first target). */
  shown(): Frame | null;
  reset(): void;
}

export interface FrameEaserOptions {
  defaultIntervalMs?: number;
  /** Judges each frame next() is about to return; false: next() returns null for that tick and the lamp holds. */
  admit?: (frame: Frame, tMs: number) => boolean;
}

/** Until Task 8 merges: every target is shown at once, nothing is eased; `admit` is honoured. */
function passThroughEaser(o: FrameEaserOptions = {}): FrameEaser {
  let shown: Frame | null = null;
  let pending: Frame | null = null;
  return {
    setTarget(frame) {
      pending = frame;
    },
    next(tMs) {
      if (!pending || (o.admit && !o.admit(pending, tMs))) return null;
      shown = pending;
      pending = null;
      return shown;
    },
    shown: () => shown,
    reset() {
      shown = pending = null;
    },
  };
}

export interface LanTransportOptions {
  ip: string;
  /** The lamp's device id; when given, a lamp with another id at `ip` is not the lamp. */
  device?: string | null;
  client?: LanClient;
  /** Read on every call. Default: the PROTOCOL.md defaults; register.ts passes the store's. */
  caps?: () => LampCapabilities;
  /** settings.maxFps, read on every call. Default 30. */
  maxFps?: () => number;
  /** The cloud transport while the ptReal gate is closed. */
  fallback?: LampTransport | null;
  now?: () => number;
  setTimer?: typeof setTimeout;
  clearTimer?: typeof clearTimeout;
  /** Builds the easer with the transport's admit predicate. Default: Task 8's createFrameEaser (see MERGE above). */
  createEaser?: (o: FrameEaserOptions) => FrameEaser;
}

export type LanTransport = LampTransport & { readonly ip: string; readonly found: DiscoveredLamp | null; readonly sendHz: number };

export const LAN_TRANSPORT_TIMING = {
  /** After the last documented write before devStatus is read (§2.5). */
  verifySettleMs: 400,
  /** Wait for a devStatus reply; asked twice. */
  verifyReplyMs: 500,
  /** A static frame is re-sent once after this long without change (§5.4). */
  keepFreshMs: 30_000,
  /** A frame this long after the previous one starts a new stream: shown at once, not eased in. */
  streamIdleMs: 2000,
  /** Between two warnings from frame(). */
  warnEveryMs: 10_000,
  /** The frame path's floor and ceiling when the gate is closed: the service's tick with and without the cloud. */
  closedGateFrameHz: 2,
  fallbackFrameHz: 0.1,
};

/** At most this many frames in one ptReal datagram for content the app builds (§2.4.6). */
export const MAX_FRAMES_PER_PT_REAL = 12;

const MESSAGES = {
  noAnswer: (ip: string) => `Nothing answered at ${ip}. Check the address and that LAN Control is on.`,
  wrongModel: (sku: string) => `That is a Govee ${sku}. Lamp Studio supports the H8076 floor lamp.`,
  otherDevice: (ip: string) => `Another Govee device answered at ${ip}.`,
  notConnected: 'The lamp is not connected over Wi-Fi.',
  gateClosed: 'Run Lamp Lab once so Lamp Studio knows this lamp takes Wi-Fi frames.',
  noSceneData: 'This scene has no Wi-Fi data.',
  unknownMusicMode: 'That music mode does not exist on this lamp.',
  tooManyFrames: 'At most 12 frames per send.',
  badFrame: 'A raw frame is 20 bytes.',
};

const ptRealOpen = (caps: LampCapabilities) => caps.lanPtReal === 'confirmed';

export function lanCapabilities(caps: LampCapabilities, fallback: LampTransport | null): TransportCapabilities {
  const ptReal = ptRealOpen(caps);
  const viaFallback = fallback !== null;
  const maxFrameHz = ptReal
    ? caps.maxFrameHz
    : viaFallback
      ? LAN_TRANSPORT_TIMING.fallbackFrameHz
      : LAN_TRANSPORT_TIMING.closedGateFrameHz;
  return {
    power: true,
    brightness: true,
    color: true,
    white: true,
    readState: true,
    segmentColors: ptReal || viaFallback,
    segmentBrightness: (ptReal && caps.segmentBrightnessLan !== 'unlikely') || viaFallback,
    scenes: ptReal || viaFallback,
    music: ptReal || viaFallback,
    gradient: ptReal || viaFallback,
    rawPackets: ptReal,
    frameStreaming: ptReal,
    maxFrameHz,
    maxFps: maxFrameHz,
  };
}

/** The documented values last written, compared against devStatus. */
interface Expected {
  on?: boolean;
  brightness?: number;
  /** Set by colorwc; cleared by white and by any ptReal look (devStatus never reflects ptReal). */
  color?: RGB;
  kelvin?: number;
}

const normaliseDevice = (device: string) => device.trim().toUpperCase();

function framesEqual(a: Frame, b: Frame): boolean {
  if (a.brightness !== b.brightness || (a.kelvin ?? null) !== (b.kelvin ?? null) || a.colors.length !== b.colors.length) return false;
  return a.colors.every((c, i) => equalRGB(c, b.colors[i]));
}

/** Colour groups of `colors` restricted to `indexes`: one group per distinct colour, in index order. */
function groupColors(colors: RGB[], indexes: number[]): SegmentColor[] {
  const groups: SegmentColor[] = [];
  for (const i of indexes) {
    const rgb = colors[i];
    const group = groups.find((g) => equalRGB(g.rgb, rgb));
    if (group) group.segments.push(i);
    else groups.push({ segments: [i], rgb });
  }
  return groups;
}

export function createLanTransport(o: LanTransportOptions): LanTransport {
  const ip = o.ip;
  const client = o.client ?? getLanClient();
  const caps = o.caps ?? (() => DEFAULT_CAPABILITIES);
  const maxFps = o.maxFps ?? (() => 30);
  const fallback = o.fallback ?? null;
  const now = o.now ?? Date.now;
  const setTimer = o.setTimer ?? setTimeout;
  const clearTimer = o.clearTimer ?? clearTimeout;
  /**
   * Judges exactly what the cadence sends: eased frames stay on the straight line between two frames
   * the player's limiter admitted, but a fast send cadence under a strobe could still complete more
   * swings than the rule allows; this limiter holds the lamp on the last frame instead. Its history
   * lives as long as the transport (nothing resets on play or stop), like the player's.
   */
  const limiter = createFlashLimiter();
  const easer = (o.createEaser ?? passThroughEaser)({ admit: (f, t) => limiter.admit(f, t) });
  const wanted = o.device ? normaliseDevice(o.device) : null;

  let connected = false;
  let found: DiscoveredLamp | null = null;
  let fallbackReady: Promise<void> | null = null;

  // verification
  const expected: Expected = {};
  let verifyTimer: ReturnType<typeof setTimeout> | null = null;
  let verifyGeneration = 0;
  /** A ptReal look followed the last colorwc: devStatus shows the old colour, not what the lamp paints. */
  let ptRealLookShown = false;

  // cadence
  let lastSent: Frame | null = null;
  let lastFrameAt: number | null = null;
  let cadenceTimer: ReturnType<typeof setTimeout> | null = null;
  let cadenceInFlight = false;
  /** The player's latest frame; null once the easer shows it (the timer then rests). */
  let target: Frame | null = null;
  let keepFreshTimer: ReturnType<typeof setTimeout> | null = null;
  let lastWarnAt: number | null = null;

  const sendHz = () => clamp(maxFps(), 1, caps().maxFrameHz);
  const segmentCount = () => caps().segments;
  /** Index 0 is the bottom; a top-to-bottom lamp has it at the other end. DEVICE-CHECK L9 */
  const physical = (i: number) => (caps().segmentOrder === 'bottom-to-top' ? i : segmentCount() - 1 - i);
  const inRange = (i: number) => Number.isInteger(i) && i >= 0 && i < segmentCount();
  const allSegments = () => Array.from({ length: segmentCount() }, (_, i) => i);
  const clampKelvin = (k: number) => clamp(Math.round(k), caps().kelvin.min, caps().kelvin.max);

  const notConnected = () => new LampError(MESSAGES.notConnected, 'unreachable');
  const unsupported = (message: string) => new LampError(message, 'unsupported');

  const transport = {} as LanTransport;

  // ---------------------------------------------------------------------------
  // documented writes and their verification
  // ---------------------------------------------------------------------------

  function scheduleVerify() {
    if (verifyTimer) clearTimer(verifyTimer);
    verifyGeneration++;
    verifyTimer = setTimer(() => {
      verifyTimer = null;
      void verify(0);
    }, LAN_TRANSPORT_TIMING.verifySettleMs);
  }

  /** devStatus, asked twice at most; null when the lamp did not answer by `deadline` (a time of `now()`). */
  async function readDevStatus(deadline: number): Promise<DevStatus | null> {
    for (let attempt = 0; attempt < 2 && now() < deadline; attempt++) {
      const reply = await client.request(ip, lan.devStatus(), Math.min(LAN_TRANSPORT_TIMING.verifyReplyMs, deadline - now()));
      if (reply) return parseDevStatus(reply);
    }
    return null;
  }

  /** The writes whose value the lamp does not report back. */
  function mismatched(s: DevStatus): LanDatagram[] {
    const out: LanDatagram[] = [];
    if (expected.on !== undefined && s.on !== expected.on) out.push(lan.turn(expected.on));
    if (expected.brightness !== undefined && s.brightness !== expected.brightness) out.push(lan.brightness(expected.brightness));
    if (expected.color && !ptRealLookShown && !equalRGB(s.color, expected.color)) out.push(lan.color(expected.color));
    // DEVICE-CHECK L5: whether devStatus echoes the Kelvin; compared only when it reports one
    if (expected.kelvin !== undefined && s.kelvin !== 0 && s.kelvin !== expected.kelvin) out.push(lan.white(expected.kelvin));
    return out;
  }

  async function verify(round: number): Promise<void> {
    const generation = verifyGeneration;
    let status: DevStatus | null;
    try {
      status = await readDevStatus(now() + LAN_TIMING.callTimeoutMs);
    } catch {
      return; // unconfirmed, not failed
    }
    if (!connected || generation !== verifyGeneration || !status) return;
    const repairs = mismatched(status);
    if (repairs.length === 0 || round > 0) return;
    try {
      await Promise.all(repairs.map((d) => client.send(ip, d, { owner: transport, pacing: pacingFor(d) })));
    } catch {
      return;
    }
    if (!connected || generation !== verifyGeneration) return;
    verifyTimer = setTimer(() => {
      verifyTimer = null;
      void verify(1);
    }, LAN_TRANSPORT_TIMING.verifySettleMs);
  }

  const pacingFor = (d: LanDatagram) => (d.cmd === 'turn' && d.data.value === 1 ? { afterTurnOnMs: caps().wakeMs } : {});

  /** A documented write: sent in call order, then verified 400 ms after the last one. */
  async function documented(d: LanDatagram, remember: (e: Expected) => void): Promise<void> {
    if (!connected) throw notConnected();
    remember(expected);
    if (d.cmd === 'colorwc') ptRealLookShown = false; // devStatus tells the colour again
    await client.send(ip, d, { owner: transport, pacing: pacingFor(d) });
    if (connected) scheduleVerify();
  }

  // ---------------------------------------------------------------------------
  // ptReal (behind the gate)
  // ---------------------------------------------------------------------------

  /** The only way a ptReal leaves this transport: never while the gate is closed. */
  async function sendPtReal(frames: Uint8Array[], gapMs: number): Promise<void> {
    if (!connected) throw notConnected();
    if (!ptRealOpen(caps())) throw unsupported(MESSAGES.gateClosed);
    if (frames.length === 0) return;
    await client.send(ip, lan.ptReal(frames), { owner: transport, pacing: { ptRealGapMs: gapMs } });
  }

  /** A look painted with ptReal: devStatus no longer tells the colour, and the frame stream starts over. */
  function ptRealLook() {
    ptRealLookShown = true;
    endStream();
  }

  /** Frames of app content, 12 per datagram; the datagrams are queued together so the call keeps one 5 s bound. */
  function sendChunks(frames: Uint8Array[], gapMs: number): Promise<void> {
    const datagrams: Promise<void>[] = [];
    for (let i = 0; i < frames.length; i += MAX_FRAMES_PER_PT_REAL) {
      datagrams.push(sendPtReal(frames.slice(i, i + MAX_FRAMES_PER_PT_REAL), gapMs));
    }
    return Promise.all(datagrams).then(() => undefined);
  }

  /** A one-shot look (segments, music, gradient, segment brightness). */
  async function sendLook(frames: Uint8Array[]): Promise<void> {
    await sendChunks(frames, ptRealGapMs(caps()));
    ptRealLook();
  }

  function ensureFallback(): Promise<LampTransport> {
    const f = fallback;
    if (!f) return Promise.reject(unsupported(MESSAGES.gateClosed));
    if (!fallbackReady) {
      fallbackReady = f.isConnected() ? Promise.resolve() : f.connect();
      fallbackReady.catch(() => {
        fallbackReady = null;
      });
    }
    return fallbackReady.then(() => f);
  }

  /**
   * A gated feature: the ptReal route when the gate is open and `lanOk`, else the fallback's same
   * method, else unsupported.
   */
  async function gated(lanOk: boolean, viaLan: () => Promise<void>, viaFallback: (f: LampTransport) => Promise<void> | undefined): Promise<void> {
    if (!connected) throw notConnected();
    if (ptRealOpen(caps()) && lanOk) return viaLan();
    const f = await ensureFallback();
    const p = viaFallback(f);
    if (!p) throw unsupported(MESSAGES.gateClosed);
    return p;
  }

  function colorGroupFrames(groups: SegmentColor[]): Uint8Array[] {
    const frames: Uint8Array[] = [];
    for (const g of groups) {
      const segments = g.segments.filter(inRange).map(physical);
      if (segments.length > 0) frames.push(segColor(g.rgb, segments));
    }
    return frames;
  }

  // ---------------------------------------------------------------------------
  // the frame cadence
  // ---------------------------------------------------------------------------

  const cadenceGapMs = () => Math.round(1000 / sendHz());

  function endStream() {
    easer.reset();
    lastSent = null;
    lastFrameAt = null;
    cadenceInFlight = false;
    target = null;
    if (cadenceTimer) clearTimer(cadenceTimer);
    if (keepFreshTimer) clearTimer(keepFreshTimer);
    cadenceTimer = keepFreshTimer = null;
  }

  /** The ptReal frames that take the lamp from `lastSent` to `f`: brightness first, then colour groups (or one white). */
  function diffFrames(f: Frame): Uint8Array[] {
    const n = segmentCount();
    const colors = f.colors.slice(0, n);
    const frames: Uint8Array[] = [];
    const brightness = clamp(Math.round(f.brightness), 1, 100);
    if (!lastSent || lastSent.brightness !== brightness) frames.push(brightnessFrame(brightness));
    const kelvin = f.kelvin ?? null;
    const whole = !lastSent || lastSent.colors.length !== colors.length;
    if (kelvin !== null && colors.length === n && colors.every((c) => equalRGB(c, colors[0]))) {
      if (whole || (lastSent?.kelvin ?? null) !== kelvin) frames.push(whiteFrame(clampKelvin(kelvin), allSegments().map(physical)));
    } else {
      const changed = colors.map((_, i) => i).filter((i) => whole || (lastSent?.kelvin ?? null) !== null || !equalRGB(lastSent!.colors[i], colors[i]));
      frames.push(...colorGroupFrames(groupColors(colors, changed)));
    }
    return frames;
  }

  function warn(e: unknown) {
    const t = now();
    if (lastWarnAt !== null && t - lastWarnAt < LAN_TRANSPORT_TIMING.warnEveryMs) return;
    lastWarnAt = t;
    console.warn(`Lamp Studio: a frame to ${ip} was not sent (${e instanceof Error ? e.message : String(e)})`);
  }

  /** A static frame is re-sent once after 30 s, in full (§5.4): a lost datagram does not leave a stale lamp for good. */
  function armKeepFresh() {
    if (keepFreshTimer) clearTimer(keepFreshTimer);
    keepFreshTimer = setTimer(() => {
      keepFreshTimer = null;
      const f = lastSent;
      if (!connected || !f || !ptRealOpen(caps())) return;
      lastSent = null;
      const frames = diffFrames(f);
      lastSent = f;
      void sendChunks(frames, cadenceGapMs()).catch(warn);
    }, LAN_TRANSPORT_TIMING.keepFreshMs);
  }

  /** Sends one eased frame (nothing when the lamp shows it already); never throws. */
  function sendEased(f: Frame) {
    const frames = diffFrames(f);
    const shown: Frame = { colors: f.colors.slice(0, segmentCount()), brightness: clamp(Math.round(f.brightness), 1, 100), kelvin: f.kelvin ?? null };
    if (frames.length === 0) return;
    lastSent = shown;
    ptRealLookShown = true;
    cadenceInFlight = true;
    sendChunks(frames, cadenceGapMs()).then(
      () => {
        cadenceInFlight = false;
      },
      (e) => {
        cadenceInFlight = false;
        lastSent = null; // it may not have arrived: the next frame goes out in full
        warn(e);
      },
    );
    armKeepFresh();
  }

  function tick() {
    cadenceTimer = null;
    if (!connected || !ptRealOpen(caps())) return;
    // a send still queued: this tick is dropped, never queued, and the easer is not asked (§5.4)
    if (!cadenceInFlight) {
      const next = easer.next(now());
      if (next !== null) sendEased(next);
      const shown = easer.shown();
      if (target && shown && framesEqual(shown, target)) target = null;
    }
    if (target === null) return; // the stream caught up: the timer rests until the next frame()
    cadenceTimer = setTimer(tick, cadenceGapMs());
  }

  async function frame(f: Frame): Promise<void> {
    if (!connected || !ptRealOpen(caps())) return; // the gate is closed: the service paints by other calls
    const t = now();
    if (lastFrameAt !== null && t - lastFrameAt > LAN_TRANSPORT_TIMING.streamIdleMs) easer.reset(); // a new program: no glide in
    lastFrameAt = t;
    target = f;
    easer.setTarget(f, t);
    if (cadenceTimer === null) tick();
  }

  // ---------------------------------------------------------------------------
  // the contract
  // ---------------------------------------------------------------------------

  Object.defineProperties(transport, {
    kind: { value: 'lan', enumerable: true },
    ip: { value: ip, enumerable: true },
    found: { get: () => found, enumerable: true },
    sendHz: { get: sendHz, enumerable: true },
    capabilities: { get: () => lanCapabilities(caps(), fallback), enumerable: true },
  });

  const methods: Omit<LampTransport, 'kind' | 'capabilities' | 'startStreaming' | 'stopStreaming'> = {
    async connect() {
      const lamp = await client.probe(ip, LAN_TIMING.probeTimeoutMs);
      if (!lamp) throw new LampError(MESSAGES.noAnswer(ip), 'unreachable');
      if (!isSupportedSku(lamp.sku)) throw new LampError(MESSAGES.wrongModel(lamp.sku), 'unsupported');
      if (wanted && normaliseDevice(lamp.device) !== wanted) throw new LampError(MESSAGES.otherDevice(ip), 'unreachable');
      found = lamp;
      connected = true;
    },

    async disconnect() {
      if (!connected) return;
      connected = false;
      client.cancel(transport);
      if (verifyTimer) clearTimer(verifyTimer);
      verifyTimer = null;
      endStream();
      const f = fallback;
      if (f && fallbackReady) {
        fallbackReady = null;
        await f.disconnect().catch(() => undefined);
      }
    },

    isConnected: () => connected,

    power: (on) =>
      documented(lan.turn(on), (e) => {
        e.on = on;
      }),

    brightness: (percent) => {
      const value = clamp(Math.round(percent), 1, 100);
      return documented(lan.brightness(value), (e) => {
        e.brightness = value;
      });
    },

    async color(rgb) {
      if (!connected) throw notConnected();
      // DEVICE-CHECK L10: a colorwc may lock ptReal out; while that is not ruled out, paint with ptReal
      if (ptRealOpen(caps()) && caps().colorwcLocksPtReal !== 'unlikely') {
        await sendPtReal([segColor(rgb, allSegments().map(physical))], ptRealGapMs(caps()));
        ptRealLook();
        return;
      }
      await documented(lan.color(rgb), (e) => {
        e.color = { ...rgb };
        delete e.kelvin;
      });
    },

    async white(kelvin) {
      if (!connected) throw notConnected();
      const k = clampKelvin(kelvin);
      if (ptRealOpen(caps()) && caps().colorwcLocksPtReal !== 'unlikely') {
        await sendPtReal([whiteFrame(k, allSegments().map(physical))], ptRealGapMs(caps()));
        ptRealLook();
        return;
      }
      await documented(lan.white(k), (e) => {
        e.kelvin = k;
        delete e.color;
      });
    },

    segmentColors: (groups) =>
      gated(
        true,
        () => sendLook(colorGroupFrames(groups)),
        (f) => f.segmentColors(groups),
      ),

    segmentBrightness: (segments, percent) =>
      gated(
        caps().segmentBrightnessLan !== 'unlikely', // DEVICE-CHECK L12
        () => {
          const picked = segments.filter(inRange).map(physical);
          // level 1-100, never 0 (§3.5.5): the caller paints black for "off"
          return picked.length === 0 ? Promise.resolve() : sendLook([segLevel(clamp(Math.round(percent), 1, 100), picked)]);
        },
        (f) => f.segmentBrightness(segments, percent),
      ),

    scene: (ref) =>
      gated(
        true,
        () => {
          const catalog = findScene(ref.code);
          const param = ref.param ?? catalog?.param;
          if (!param && !catalog) throw unsupported(MESSAGES.noSceneData);
          const frames = sceneFrames(ref.code, param ? fromBase64(param) : null, catalog?.sceneType ?? 2);
          // an A3 upload and its play frame always go in one datagram, whatever their count (§2.4.6)
          return sendPtReal(frames, ptRealGapMs(caps())).then(ptRealLook);
        },
        (f) => f.scene(ref),
      ),

    music: (options) =>
      gated(
        true,
        () => {
          const mode = H8076_PROFILE.musicModes.find((m) => m.id === options.mode);
          if (!mode || mode.packetCode === undefined) throw unsupported(MESSAGES.unknownMusicMode);
          const autoColor = options.autoColor ?? options.rgb === undefined;
          return sendLook([musicFrame({ packetCode: mode.packetCode, sensitivity: options.sensitivity, rgb: autoColor ? null : options.rgb })]);
        },
        (f) => f.music(options),
      ),

    gradient: (on) =>
      gated(
        true,
        () => sendLook([gradientFrame(on)]),
        (f) => f.gradient(on),
      ),

    frame,

    raw: (packets) =>
      gated(
        true,
        () => {
          if (packets.length > MAX_FRAMES_PER_PT_REAL) throw unsupported(MESSAGES.tooManyFrames);
          if (packets.some((p) => p.length !== 20)) throw unsupported(MESSAGES.badFrame);
          return sendPtReal(packets, ptRealGapMs(caps())).then(ptRealLook);
        },
        (f) => f.raw?.(packets),
      ),

    async queryState(): Promise<Partial<LampState> | null> {
      if (!connected) throw notConnected();
      const status = await readDevStatus(now() + LAN_TIMING.callTimeoutMs);
      if (!status) return null;
      const state: Partial<LampState> = {
        reachable: true,
        on: status.on,
        brightness: clamp(status.brightness, 0, 100),
        updatedAt: now(),
        source: 'lan',
      };
      if (!ptRealLookShown) {
        // devStatus never reflects a ptReal look (§2.4.4): then only power and brightness are the lamp's word
        state.kelvin = status.kelvin > 0 ? status.kelvin : null;
        state.color = status.kelvin > 0 ? null : status.color;
      }
      return state;
    },
  };

  Object.assign(transport, methods);
  return transport;
}

