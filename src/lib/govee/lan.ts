/**
 * The LAN transport: LampTransport over the paced LAN client (PROTOCOL.md §9.3).
 *
 * - Power, brightness, whole-lamp colour and white are the documented JSON commands (`turn`,
 *   `brightness`, `colorwc`), verified with `devStatus` 400 ms after the last one (§2.5): a stale
 *   reply re-sends the mismatched write once, then one more read, then the state is unconfirmed.
 *   Only the writes made since the last read are checked, and a look sent another way (ptReal, the
 *   cloud) ends the colour and Kelvin checks: devStatus does not report those looks.
 * - Everything else is a `ptReal` frame, behind the `lanPtReal` gate (§1.4 rule 3): until the
 *   capabilities say `'confirmed'` no `ptReal` leaves this transport; segment, scene, music, gradient
 *   and raw calls go to the cloud fallback transport when one is given, else reject `unsupported`.
 * - With the gate open, `frame()` is the eased cadence: the player's frames become the easer's
 *   targets and a timer at `sendHz = max(1, caps.maxFrameHz)` (the lamp's ceiling, not the player's
 *   rate) sends the easer's next frame, diffed against the last one sent into colour groups, one
 *   `ptReal` per tick (§5.4). A transport-owned flash limiter judges exactly what is sent.
 * - Once Lamp Lab confirmed DreamView (`caps.razer`, PROTOCOL.md §5.2-5.3), the frame path and
 *   segment paints leave as `razer` frames instead: one small datagram carries every zone (14 when
 *   Lamp Lab told the ICs apart), at `caps.razerMaxHz`. The channel is armed before the first frame
 *   (arm, 100 ms, stream), a held look is re-sent every 30 s, and any other look (colour, white,
 *   scene, music, raw, power) disarms it first. Brightness goes as the documented `brightness`
 *   command, which the channel survives.  // DEVICE-CHECK L14
 * - With `armCheck` (the iPhone app in direct mode) and while `armCheck.active()` (a hub is known),
 *   the lamp's `status` is read before this transport's first arm (unless this app armed it,
 *   `armCheck.armedHere()`, a marker that survives an app kill): a lamp armed by
 *   someone else (the Mac hub) is not armed again (a second arm blanks it). Nothing razer is sent,
 *   `onArmedElsewhere` fires and `status` is asked again only after armCheckRetryMs. No reply to
 *   armCheckAttempts asks (unknown on the H8076, DEVICE-CHECK L7) arms as before.
 * - The cadence timer keeps the rate against a timeline (a late timer does not push the frames
 *   after it), and the paced queue's floor is half a period, so a late tick is sent, not queued.
 * - Every call settles or rejects within LAN_TIMING.callTimeoutMs (5000 ms).
 *
 * The client, the clock, the timers, the capabilities and the easer factory are injected.
 */
import { clamp, equalRGB, kelvinToRgb, type RGB } from '../color';
import { createFlashLimiter } from '../engine/flash';
import {
  DEFAULT_CAPABILITIES,
  MIN_PT_REAL_GAP_MS,
  MIN_RAZER_GAP_MS,
  paintedSegments,
  ptRealGapMs,
  razerOpen,
  razerZones,
  streamGapMs,
  streamHz,
  type LampCapabilities,
} from './capabilities';
import { createFrameEaser, type FrameEaser, type FrameEaserOptions } from './easing';
import { LAN_TIMING, type LanClient } from './lanClient';
import {
  brightness as brightnessFrame,
  fromBase64,
  gradient as gradientFrame,
  lan,
  music as musicFrame,
  parseDevStatus,
  parseStatusArmed,
  razerArm,
  razerColors,
  razerDisarm,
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

export interface LanTransportOptions {
  ip: string;
  /** The lamp's device id; when given, a lamp with another id at `ip` is not the lamp. */
  device?: string | null;
  /** The paced LAN client (the app passes lanShared's `getLanClient()`, the hub its own). */
  client: LanClient;
  /** Read on every call. Default: the PROTOCOL.md defaults; register.ts passes the store's. */
  caps?: () => LampCapabilities;
  /**
   * settings.maxFps. Not used by the cadence (controller ruling: the send rate is the lamp's
   * `caps.maxFrameHz` alone; the player's rate is `min(settings.maxFps, capabilities.maxFps)` and
   * the easer fills the gaps). Kept for register.ts; Task 11 may drop it.
   */
  maxFps?: () => number;
  /** The cloud transport while the ptReal gate is closed. */
  fallback?: LampTransport | null;
  now?: () => number;
  setTimer?: typeof setTimeout;
  clearTimer?: typeof clearTimeout;
  /** Builds the easer with the transport's `admit` and `sendIntervalMs`. Default: createFrameEaser (easing.ts). */
  createEaser?: (o: FrameEaserOptions) => FrameEaser;
  /** Direct mode on the iPhone: read the lamp's arm state before the first arm (see the header). */
  armCheck?: ArmCheck;
}

/** The iPhone app's guard against a second streamer (the Mac hub) when it drives the lamp directly. */
export interface ArmCheck {
  /** The check runs only while this is true (a hub is known); otherwise arming is exactly as without a hub. */
  active(): boolean;
  /** This app armed the lamp's razer channel (kept across transports: a reconnect is still this app). */
  armedHere(): boolean;
  setArmedHere(armed: boolean): void;
  /** The lamp is armed by someone else: this transport does not stream. */
  onArmedElsewhere(): void;
}

/** Status detail while another streamer (the Mac hub) has the lamp armed. */
export const ARMED_ELSEWHERE = 'The Mac hub is driving the lamp.';

export type LanTransport = LampTransport & {
  readonly ip: string;
  readonly found: DiscoveredLamp | null;
  readonly sendHz: number;
  /** Cadence ticks dropped because the previous cadence send was still queued (§5.4 "drop, don't queue"). */
  readonly droppedTicks: number;
  /**
   * Ends the frame stream and its 30 s keep-fresh timer without touching the socket or the
   * DreamView channel: Lamp Lab and the green check call it before they talk to the lamp through
   * the shared client, so no stale frame of the last program lands mid-probe. A no-op when idle.
   * The next frame() starts a fresh stream (sent in full); it does not re-arm razer, because the
   * channel was never left (a second arm turns the real lamp dark, see rearmAfterMs).
   */
  rest(): void;
};

export const LAN_TRANSPORT_TIMING = {
  /** After the last documented write before devStatus is read (§2.5). */
  verifySettleMs: 400,
  /** Wait for a devStatus reply; asked twice. */
  verifyReplyMs: 500,
  /** A static frame is re-sent once after this long without change (§5.4). */
  keepFreshMs: 30_000,
  /** A frame this long after the previous one starts a new stream: shown at once, not eased in. */
  streamIdleMs: 2000,
  /** The cadence rests after this long without anything to send (longer than a flash-limiter hold can last). */
  cadenceIdleMs: 2000,
  /**
   * A razer stream that rested this long sends the arm again with its next frame. On the real H8076A a
   * second arm turns the lamp dark until the next colour frame, so a short rest never re-arms.
   */
  rearmAfterMs: 30_000,
  /** A razer frame the flash limiter held is tried again after this long. */
  razerHoldRetryMs: 50,
  /** After the razer arm before the first colour frame (§5.3 rule 1: at least 100 ms). */
  armSettleMs: 120,
  /** armCheck: after the lamp was found armed elsewhere, `status` is asked again after this long. */
  armCheckRetryMs: 5000,
  /** armCheck: `status` is asked this many times (a streaming lamp skips about 4 in 10 replies), this far apart, before no reply counts as free. */
  armCheckAttempts: 3,
  armCheckGapMs: 300,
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
  noStreaming: 'Run Lamp Lab once so Lamp Studio knows this lamp takes DreamView streaming.',
  fallbackTimeout: 'The Govee cloud did not take the command in time.',
};

const ptRealOpen = (caps: LampCapabilities) => caps.lanPtReal === 'confirmed';

export function lanCapabilities(caps: LampCapabilities, fallback: LampTransport | null): TransportCapabilities {
  const ptReal = ptRealOpen(caps);
  const razer = razerOpen(caps);
  const viaFallback = fallback !== null;
  const maxFrameHz = razer || ptReal
    ? streamHz(caps)
    : viaFallback
      ? LAN_TRANSPORT_TIMING.fallbackFrameHz
      : LAN_TRANSPORT_TIMING.closedGateFrameHz;
  return {
    power: true,
    brightness: true,
    color: true,
    white: true,
    readState: true,
    segmentColors: razer || ptReal || viaFallback,
    segmentBrightness: (ptReal && caps.segmentBrightnessLan !== 'unlikely') || viaFallback,
    scenes: ptReal || viaFallback,
    music: ptReal || viaFallback,
    gradient: ptReal || viaFallback,
    rawPackets: ptReal,
    frameStreaming: razer || ptReal,
    maxFrameHz,
    maxFps: maxFrameHz,
  };
}

/** The documented values written since the last devStatus read, compared against the next one. */
interface Expected {
  on?: boolean;
  brightness?: number;
  /** Set by colorwc; cleared by white and by any look sent another way (devStatus never reflects those). */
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
  const client = o.client;
  const caps = o.caps ?? (() => DEFAULT_CAPABILITIES);
  const fallback = o.fallback ?? null;
  const now = o.now ?? Date.now;
  const setTimer = o.setTimer ?? setTimeout;
  const clearTimer = o.clearTimer ?? clearTimeout;
  const createEaser = o.createEaser ?? createFrameEaser;
  const wanted = o.device ? normaliseDevice(o.device) : null;

  let connected = false;
  let found: DiscoveredLamp | null = null;
  let fallbackReady: Promise<void> | null = null;
  /** This transport called fallback.connect(): it disconnects it too. */
  let fallbackConnectedHere = false;

  // verification
  let expected: Expected = {};
  let verifyTimer: ReturnType<typeof setTimeout> | null = null;
  let verifyGeneration = 0;
  /** A look sent as ptReal or through the fallback is showing: devStatus does not tell the colour. */
  let otherLookShown = false;
  /** The master brightness last written (documented or in a frame), for the limiter's opaque looks. */
  let brightnessShown = 100;

  // cadence
  /**
   * Judges exactly what the cadence sends: eased frames stay on the straight line between two frames
   * the player's limiter admitted, but a fast send cadence under a strobe could still complete more
   * swings than the rule allows; this limiter holds the lamp on the last frame instead. Its history
   * lives as long as the transport (nothing resets on play or stop), like the player's.
   */
  const limiter = createFlashLimiter();
  let easer: FrameEaser | null = null;
  let easerIntervalMs = 0;
  let lastSent: Frame | null = null;
  let lastFrameAt: number | null = null;
  let cadenceTimer: ReturnType<typeof setTimeout> | null = null;
  let cadenceInFlight = false;
  let droppedTicks = 0;
  /** The player's latest frame; null once the easer shows it (the timer then rests). */
  let target: Frame | null = null;
  /** When the cadence last sent or was handed a frame: a long run of empty ticks rests the timer. */
  let cadenceBusyAt = 0;
  let keepFreshTimer: ReturnType<typeof setTimeout> | null = null;
  let lastWarnAt: number | null = null;

  // razer (DreamView) channel
  /** The arm went out and settled: colour frames render. */
  let armed = false;
  /** The arm in flight (or done); null when the channel is not wanted. */
  let armPromise: Promise<void> | null = null;
  let armGeneration = 0;
  /** The stream rested for a long while: the next frame sends the arm again (it recovers a lamp that left the channel by itself). */
  let rearm = false;
  /** The colours the lamp shows as far as this transport knows, for a partial segment paint over razer. */
  let lookColors: RGB[] | null = null;
  /** When the cadence's latest tick (run or pending) was due on its timeline. */
  let cadenceDueAt: number | null = null;
  /** armCheck: the lamp's status said nobody else armed it (or did not answer); asked once per transport. */
  let armChecked = false;
  /** armCheck: when the lamp was last found armed elsewhere. */
  let armRefusedAt: number | null = null;

  const streamOpen = () => razerOpen(caps()) || ptRealOpen(caps());
  const sendHz = () => streamHz(caps());
  const cadencePeriodMs = () => 1000 / sendHz();
  /** The queue's floor between two frames of the stream: half a period, so an on-time tick never waits. */
  const cadenceGapMs = () => streamGapMs(sendHz(), razerOpen(caps()) ? MIN_RAZER_GAP_MS : MIN_PT_REAL_GAP_MS);
  /** What the app paints: the razer zones when that channel is open, else the ptReal segments. */
  const segmentCount = () => paintedSegments(caps());
  /** A painted index as a ptReal segment bit. Index 0 is the bottom; a top-to-bottom lamp has it at the other end. DEVICE-CHECK L9 */
  const physical = (i: number) => {
    const n = caps().segments;
    const bit = Math.min(n - 1, Math.floor((i * n) / segmentCount()));
    return caps().segmentOrder === 'bottom-to-top' ? bit : n - 1 - bit;
  };
  const inRange = (i: number) => Number.isInteger(i) && i >= 0 && i < segmentCount();
  const allSegments = () => Array.from({ length: segmentCount() }, (_, i) => i);
  /** Every ptReal segment bit of the lamp. */
  const wholeLamp = () => Array.from({ length: caps().segments }, (_, i) => i);
  const delay = (ms: number) => new Promise<void>((resolve) => setTimer(() => resolve(), ms));
  const clampKelvin = (k: number) => clamp(Math.round(k), caps().kelvin.min, caps().kelvin.max);

  const notConnected = () => new LampError(MESSAGES.notConnected, 'unreachable');
  const unsupported = (message: string) => new LampError(message, 'unsupported');

  const transport = {} as LanTransport;

  /** `p`'s outcome, or `onLate()` at `deadline` (a time of `now()`) while `p` is still pending. */
  function byDeadline<T>(p: Promise<T>, deadline: number, onLate: () => T | Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimer(() => Promise.resolve().then(onLate).then(resolve, reject), Math.max(0, deadline - now()));
      p.then(
        (v) => {
          clearTimer(timer);
          resolve(v);
        },
        (e) => {
          clearTimer(timer);
          reject(e);
        },
      );
    });
  }

  // ---------------------------------------------------------------------------
  // documented writes and their verification
  // ---------------------------------------------------------------------------

  function scheduleVerify() {
    if (verifyTimer) clearTimer(verifyTimer);
    verifyGeneration++;
    const generation = verifyGeneration;
    verifyTimer = setTimer(() => {
      verifyTimer = null;
      void verify(generation, 0);
    }, LAN_TRANSPORT_TIMING.verifySettleMs);
  }

  /** devStatus, asked twice at most; null when the lamp did not answer by `deadline` (a time of `now()`). */
  function readDevStatus(deadline: number): Promise<DevStatus | null> {
    const attempts = async (): Promise<DevStatus | null> => {
      for (let attempt = 0; attempt < 2 && now() < deadline; attempt++) {
        const reply = await client.request(ip, lan.devStatus(), Math.min(LAN_TRANSPORT_TIMING.verifyReplyMs, deadline - now()));
        if (reply) return parseDevStatus(reply);
      }
      return null;
    };
    return byDeadline(attempts(), deadline, () => null);
  }

  /** The writes whose value the lamp does not report back. */
  function mismatched(s: DevStatus, e: Expected): LanDatagram[] {
    const out: LanDatagram[] = [];
    if (e.on !== undefined && s.on !== e.on) out.push(lan.turn(e.on));
    if (e.brightness !== undefined && s.brightness !== e.brightness) out.push(lan.brightness(e.brightness));
    if (e.color && !equalRGB(s.color, e.color)) out.push(lan.color(e.color));
    // DEVICE-CHECK L5: whether devStatus echoes the Kelvin; compared only when it reports one
    if (e.kelvin !== undefined && s.kelvin !== 0 && s.kelvin !== e.kelvin) out.push(lan.white(e.kelvin));
    return out;
  }

  /**
   * One verification round for the writes made so far. A newer write while it runs makes it moot
   * (its own round follows and covers these writes too); a settled round forgets the writes it checked.
   */
  async function verify(generation: number, round: number): Promise<void> {
    let status: DevStatus | null;
    try {
      status = await readDevStatus(now() + LAN_TIMING.callTimeoutMs);
    } catch {
      status = null;
    }
    if (!connected || generation !== verifyGeneration) return;
    const checked = expected;
    expected = {};
    if (!status) return; // unconfirmed, not failed
    const repairs = mismatched(status, checked);
    if (repairs.length === 0 || round > 0) return;
    try {
      await Promise.all(repairs.map((d) => client.send(ip, d, { owner: transport, pacing: pacingFor(d) })));
    } catch {
      return;
    }
    if (!connected || generation !== verifyGeneration) return;
    expected = { ...checked, ...expected };
    verifyTimer = setTimer(() => {
      verifyTimer = null;
      void verify(generation, 1);
    }, LAN_TRANSPORT_TIMING.verifySettleMs);
  }

  const pacingFor = (d: LanDatagram) => (d.cmd === 'turn' && d.data.value === 1 ? { afterTurnOnMs: caps().wakeMs } : {});

  /** A documented write: sent in call order, then verified 400 ms after the last one. */
  async function documented(d: LanDatagram, remember: (e: Expected) => void): Promise<void> {
    if (!connected) throw notConnected();
    remember(expected);
    if (d.cmd === 'colorwc') otherLookShown = false; // devStatus tells the colour again
    await client.send(ip, d, { owner: transport, pacing: pacingFor(d) });
    if (connected) scheduleVerify();
  }

  // ---------------------------------------------------------------------------
  // ptReal (behind the gate) and the fallback
  // ---------------------------------------------------------------------------

  /** The only way a ptReal leaves this transport: never while the gate is closed. */
  async function sendPtReal(frames: Uint8Array[], gapMs: number): Promise<void> {
    if (!connected) throw notConnected();
    if (!ptRealOpen(caps())) throw unsupported(MESSAGES.gateClosed);
    if (frames.length === 0) return;
    await client.send(ip, lan.ptReal(frames), { owner: transport, pacing: { ptRealGapMs: gapMs } });
  }

  /**
   * A look the lamp shows that devStatus does not report (ptReal or the cloud): the colour and Kelvin
   * checks end, and the frame stream starts over.
   */
  function otherLook() {
    otherLookShown = true;
    delete expected.color;
    delete expected.kelvin;
    endStream();
  }

  /** A scene or music mode: the transport limiter records it as an opaque look (it goes to the lamp regardless). */
  function opaqueLook() {
    limiter.admitOpaque(brightnessShown / 100, now(), true);
    otherLook();
  }

  /** Frames of app content, 12 per datagram; the datagrams are queued together so the call keeps one 5 s bound. */
  function sendChunks(frames: Uint8Array[], gapMs: number): Promise<void> {
    const datagrams: Promise<void>[] = [];
    for (let i = 0; i < frames.length; i += MAX_FRAMES_PER_PT_REAL) {
      datagrams.push(sendPtReal(frames.slice(i, i + MAX_FRAMES_PER_PT_REAL), gapMs));
    }
    return Promise.all(datagrams).then(() => undefined);
  }

  /** A one-shot look (segments, gradient, segment brightness). */
  async function sendLook(frames: Uint8Array[]): Promise<void> {
    await sendChunks(frames, ptRealGapMs(caps()));
    otherLook();
  }

  // ---------------------------------------------------------------------------
  // razer (DreamView), once Lamp Lab confirmed it
  // ---------------------------------------------------------------------------

  /** armCheck: resolves when this transport may arm; rejects ARMED_ELSEWHERE while someone else has the lamp armed. */
  async function checkArm(): Promise<void> {
    const c = o.armCheck;
    if (!c || !c.active() || armChecked || c.armedHere()) return;
    if (armRefusedAt !== null && now() - armRefusedAt < LAN_TRANSPORT_TIMING.armCheckRetryMs) throw new LampError(ARMED_ELSEWHERE, 'unknown');
    let reply: LanDatagram | null = null;
    for (let i = 0; i < LAN_TRANSPORT_TIMING.armCheckAttempts && !reply; i++) {
      if (i > 0) await delay(LAN_TRANSPORT_TIMING.armCheckGapMs);
      reply = await client.request(ip, lan.status(), LAN_TRANSPORT_TIMING.verifyReplyMs).catch(() => null);
    }
    if (reply && parseStatusArmed(reply) === true && !c.armedHere()) {
      armRefusedAt = now();
      c.onArmedElsewhere();
      throw new LampError(ARMED_ELSEWHERE, 'unknown');
    }
    armChecked = true;
  }

  /** Arms the channel once and waits out the settle; a second caller shares the arm in flight. */
  function ensureArmed(): Promise<void> {
    if (!armPromise) {
      const generation = armGeneration;
      const arming = checkArm()
        .then(() => {
          if (generation !== armGeneration) throw notConnected();
          return client.send(ip, lan.razer(razerArm()), { owner: transport });
        })
        .then(() => {
          o.armCheck?.setArmedHere(true);
          return delay(LAN_TRANSPORT_TIMING.armSettleMs);
        })
        .then(() => {
          if (generation === armGeneration) armed = true;
        });
      armPromise = arming;
      arming.catch(() => {
        if (armPromise === arming) armPromise = null; // not armed: the next frame tries again
      });
    }
    return armPromise;
  }

  /**
   * Leaves the channel before a look sent another way (§5.3 rule 3: such a look ends it on some
   * models and not on others, so the disarm is explicit). The disarm is queued ahead of that look.
   */
  function leaveStream() {
    armGeneration++;
    const wasArming = armPromise !== null;
    armPromise = null;
    armed = false;
    rearm = false;
    if (!wasArming) return;
    endStream();
    if (connected) {
      o.armCheck?.setArmedHere(false);
      void client.send(ip, lan.razer(razerDisarm()), { owner: transport }).catch(warn);
    }
  }

  /** One zone colour per razer zone from the painted colours; zone 0 at the end `razerOrder` says. */
  function zoneColors(colors: RGB[]): RGB[] {
    const zones = razerZones(caps());
    const flip = caps().razerOrder !== 'bottom-to-top';
    return Array.from({ length: zones }, (_, z) => {
      const at = flip ? zones - 1 - z : z;
      return colors[Math.min(colors.length - 1, Math.floor((at * colors.length) / zones))] ?? { r: 0, g: 0, b: 0 };
    });
  }

  /** The datagrams that take the lamp from `lastSent` to `f` over razer: the brightness when it moved, then one colour frame. */
  function razerSends(f: Frame): Promise<unknown>[] {
    const sends: Promise<unknown>[] = [];
    const colors = f.colors.slice(0, segmentCount());
    const brightness = clamp(Math.round(f.brightness), 1, 100);
    if (!lastSent || lastSent.brightness !== brightness) sends.push(client.send(ip, lan.brightness(brightness), { owner: transport }));
    const same = lastSent !== null && lastSent.colors.length === colors.length && colors.every((c, i) => equalRGB(c, lastSent!.colors[i]));
    if (!same) sends.push(client.send(ip, lan.razer(razerColors(zoneColors(colors))), { owner: transport, pacing: { razerGapMs: cadenceGapMs() } }));
    return sends;
  }

  /** A segment paint over razer: the groups laid over what the lamp shows, held until the next look. */
  async function razerLook(groups: SegmentColor[]): Promise<void> {
    const n = segmentCount();
    const base = lookColors && lookColors.length === n ? lookColors : Array.from({ length: n }, () => ({ r: 0, g: 0, b: 0 }));
    const colors = base.map((c) => ({ ...c }));
    for (const g of groups) for (const i of g.segments) if (inRange(i)) colors[i] = { ...g.rgb };
    endStream();
    await ensureArmed();
    if (!connected) throw notConnected();
    const shown: Frame = { colors, brightness: brightnessShown, kelvin: null };
    lastSent = shown; // the brightness is the lamp's own: only the colours go out
    lookColors = colors;
    otherLookShown = true;
    delete expected.color;
    delete expected.kelvin;
    await client.send(ip, lan.razer(razerColors(zoneColors(colors))), { owner: transport });
    armKeepFresh();
  }

  function ensureFallback(): Promise<LampTransport> {
    const f = fallback;
    if (!f) return Promise.reject(unsupported(MESSAGES.gateClosed));
    if (!fallbackReady) {
      if (f.isConnected()) fallbackReady = Promise.resolve();
      else {
        fallbackReady = f.connect().then(() => {
          fallbackConnectedHere = true;
        });
        fallbackReady.catch(() => {
          fallbackReady = null; // not an answer: the next call connects again
        });
      }
    }
    return fallbackReady.then(() => f);
  }

  /**
   * A gated feature: the ptReal route when the gate is open and `lanOk`, else the fallback's same
   * method (its lazy connect included) within one 5000 ms bound, else unsupported.
   */
  async function gated(lanOk: boolean, viaLan: () => Promise<void>, viaFallback: (f: LampTransport) => Promise<void> | undefined, opaque = false): Promise<void> {
    if (!connected) throw notConnected();
    if (ptRealOpen(caps()) && lanOk) return viaLan();
    const deadline = now() + LAN_TIMING.callTimeoutMs;
    const call = ensureFallback().then((f) => {
      const p = viaFallback(f);
      if (!p) throw unsupported(MESSAGES.gateClosed);
      return p;
    });
    await byDeadline(call, deadline, () => {
      throw new LampError(MESSAGES.fallbackTimeout, 'timeout');
    });
    if (opaque) opaqueLook();
    else otherLook();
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

  /** The easer for the current send period; rebuilt when Lamp Lab changes the lamp's ceiling. */
  function currentEaser(): FrameEaser {
    const intervalMs = cadencePeriodMs();
    if (!easer || easerIntervalMs !== intervalMs) {
      easer = createEaser({ admit: (f, t) => limiter.admit(f, t), sendIntervalMs: intervalMs });
      easerIntervalMs = intervalMs;
    }
    return easer;
  }

  function endStream() {
    easer?.reset();
    lastSent = null;
    lastFrameAt = null;
    cadenceInFlight = false;
    target = null;
    cadenceDueAt = null;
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
      if (whole || (lastSent?.kelvin ?? null) !== kelvin) frames.push(whiteFrame(clampKelvin(kelvin), wholeLamp()));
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

  /**
   * A static frame is re-sent after 30 s, in full (§5.4): a lost datagram does not leave a stale
   * lamp for good. Over ptReal once; over razer every 30 s while the look holds (§5.3 rule 2).
   */
  function armKeepFresh() {
    if (keepFreshTimer) clearTimer(keepFreshTimer);
    keepFreshTimer = setTimer(() => {
      keepFreshTimer = null;
      const f = lastSent;
      if (!connected || !f) return;
      if (razerOpen(caps())) {
        if (!armed) return;
        void client.send(ip, lan.razer(razerColors(zoneColors(f.colors))), { owner: transport }).catch(warn);
        armKeepFresh();
        return;
      }
      if (!ptRealOpen(caps())) return;
      lastSent = null;
      const frames = diffFrames(f);
      lastSent = f;
      void sendChunks(frames, cadenceGapMs()).catch(warn);
    }, LAN_TRANSPORT_TIMING.keepFreshMs);
  }

  /** Sends one eased frame (nothing when the lamp shows it already); never throws. */
  function sendEased(f: Frame) {
    const razer = razerOpen(caps());
    const frames = razer ? [] : diffFrames(f);
    const sends = razer ? razerSends(f) : [];
    const shown: Frame = { colors: f.colors.slice(0, segmentCount()), brightness: clamp(Math.round(f.brightness), 1, 100), kelvin: razer ? null : (f.kelvin ?? null) };
    if (frames.length === 0 && sends.length === 0) return;
    lastSent = shown;
    lookColors = shown.colors;
    brightnessShown = shown.brightness;
    otherLookShown = true;
    delete expected.color;
    delete expected.kelvin;
    cadenceInFlight = true;
    cadenceBusyAt = now();
    (razer ? Promise.all(sends).then(() => undefined) : sendChunks(frames, cadenceGapMs())).then(
      () => {
        cadenceInFlight = false;
        if (razer && target !== null) flushRazer(); // a newer frame came while this one was on its way
      },
      (e) => {
        cadenceInFlight = false;
        lastSent = null; // it may not have arrived: the next frame goes out in full
        warn(e);
      },
    );
    armKeepFresh();
  }

  /** The next tick on the timeline: one period after the last due time, or after now when that is already past. */
  function scheduleTick(t: number) {
    const period = cadencePeriodMs();
    const due = cadenceDueAt === null || cadenceDueAt + period <= t ? t + period : cadenceDueAt + period;
    cadenceDueAt = due;
    cadenceTimer = setTimer(tick, Math.max(1, Math.round(due - t)));
  }

  function tick() {
    cadenceTimer = null;
    if (!connected || !streamOpen()) return;
    const t = now();
    if (cadenceInFlight) {
      droppedTicks++; // a send still queued: this tick is dropped, never queued, and the easer is not asked (§5.4)
    } else {
      const e = currentEaser();
      const next = e.next(t);
      if (next !== null) sendEased(next);
      const shown = e.shown();
      if (target && shown && framesEqual(shown, target)) target = null;
    }
    if (target === null) return; // the stream caught up: the timer rests until the next frame()
    // nothing to send for a long while: rest too (not while a send is stuck: the target still has to go out after it)
    if (!cadenceInFlight && t - cadenceBusyAt > LAN_TRANSPORT_TIMING.cadenceIdleMs) return;
    scheduleTick(t);
  }

  /**
   * razer runs on one clock: the player's tick. Its frame, rendered for that very moment, leaves at
   * once and unchanged. (A second cadence here beat against the player's timer: a tick with nothing
   * new, then a double step, which showed as a catch on the real lamp. The lamp applies a
   * razer frame at once and pauses on its own several times a second, so a second easing stage on
   * top only added lag.) The first frame arms the channel and
   * waits out the settle (§5.3 rule 1); the newest frame handed over meanwhile is the one sent.
   */
  function razerFrame() {
    if (armed) flushRazer();
    else
      ensureArmed().then(
        () => {
          if (connected && armed) flushRazer();
        },
        (e) => warn(e),
      );
  }

  /** Sends the newest frame still waiting, unless a send is in flight (it follows that send) or the flash limiter holds it. */
  function flushRazer() {
    if (cadenceTimer !== null) clearTimer(cadenceTimer);
    cadenceTimer = null;
    const f = target;
    if (f === null || !connected || !armed || !razerOpen(caps())) return;
    if (cadenceInFlight) {
      droppedTicks++; // replaced by a newer frame, or sent when the send in flight settles
      return;
    }
    if (!limiter.admit(f, now())) {
      cadenceTimer = setTimer(flushRazer, LAN_TRANSPORT_TIMING.razerHoldRetryMs); // held: the lamp keeps what it shows
      return;
    }
    if (rearm) {
      rearm = false;
      void client.send(ip, lan.razer(razerArm()), { owner: transport }).catch(warn);
    }
    target = null;
    sendEased(f);
  }

  async function frame(f: Frame): Promise<void> {
    if (!connected || !streamOpen()) return; // the gate is closed: the service paints by other calls
    const t = now();
    const e = currentEaser();
    if (lastFrameAt !== null && t - lastFrameAt > LAN_TRANSPORT_TIMING.streamIdleMs) {
      e.reset(); // a new program: no glide in
    }
    if (lastFrameAt !== null && t - lastFrameAt > LAN_TRANSPORT_TIMING.rearmAfterMs) rearm = armed;
    lastFrameAt = t;
    cadenceBusyAt = t;
    target = f;
    if (razerOpen(caps())) {
      razerFrame();
      return;
    }
    e.setTarget(f, t);
    if (cadenceTimer === null) {
      // a rested cadence wakes at once, but never sooner than one period after its last tick was due
      const next = cadenceDueAt === null ? t : cadenceDueAt + cadencePeriodMs();
      if (next - t < 1) {
        cadenceDueAt = t;
        tick();
      } else {
        cadenceDueAt = next;
        cadenceTimer = setTimer(tick, Math.round(next - t));
      }
    }
  }

  // ---------------------------------------------------------------------------
  // the contract
  // ---------------------------------------------------------------------------

  Object.defineProperties(transport, {
    kind: { value: 'lan', enumerable: true },
    ip: { value: ip, enumerable: true },
    found: { get: () => found, enumerable: true },
    sendHz: { get: sendHz, enumerable: true },
    droppedTicks: { get: () => droppedTicks, enumerable: true },
    capabilities: { get: () => lanCapabilities(caps(), fallback), enumerable: true },
  });

  const methods: Omit<LampTransport, 'kind' | 'capabilities'> & Pick<LanTransport, 'rest'> = {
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
      expected = {};
      endStream();
      // the lamp keeps what it shows; a new connection arms again before it streams
      armGeneration++;
      armPromise = null;
      armed = rearm = false;
      lookColors = null;
      const f = fallback;
      fallbackReady = null;
      if (f && fallbackConnectedHere) {
        fallbackConnectedHere = false;
        await f.disconnect().catch(() => undefined);
      }
    },

    isConnected: () => connected,

    async power(on) {
      // `turn` ends the channel on some models (§5.3 rule 3): leave it, before waking and after sleeping (no flash of the old look)
      if (on) leaveStream();
      await documented(lan.turn(on), (e) => {
        e.on = on;
      });
      if (!on) leaveStream();
    },

    brightness: (percent) => {
      const value = clamp(Math.round(percent), 1, 100);
      brightnessShown = value;
      return documented(lan.brightness(value), (e) => {
        e.brightness = value;
      });
    },

    async color(rgb) {
      if (!connected) throw notConnected();
      leaveStream();
      lookColors = allSegments().map(() => ({ ...rgb }));
      // DEVICE-CHECK L10: a colorwc may lock ptReal out; while that is not ruled out, paint with ptReal
      if (ptRealOpen(caps()) && caps().colorwcLocksPtReal !== 'unlikely') {
        await sendPtReal([segColor(rgb, wholeLamp())], ptRealGapMs(caps()));
        otherLook();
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
      leaveStream();
      lookColors = allSegments().map(() => kelvinToRgb(k));
      if (ptRealOpen(caps()) && caps().colorwcLocksPtReal !== 'unlikely') {
        await sendPtReal([whiteFrame(k, wholeLamp())], ptRealGapMs(caps()));
        otherLook();
        return;
      }
      await documented(lan.white(k), (e) => {
        e.kelvin = k;
        delete e.color;
      });
    },

    segmentColors: (groups) => {
      if (connected && razerOpen(caps())) return razerLook(groups);
      return gated(
        true,
        () => sendLook(colorGroupFrames(groups)),
        (f) => f.segmentColors(groups),
      );
    },

    segmentBrightness: (segments, percent) =>
      gated(
        caps().segmentBrightnessLan !== 'unlikely', // DEVICE-CHECK L12
        () => {
          const picked = [...new Set(segments.filter(inRange).map(physical))];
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
          leaveStream();
          lookColors = null;
          const frames = sceneFrames(ref.code, param ? fromBase64(param) : null, catalog?.sceneType ?? 2);
          // an A3 upload and its play frame always go in one datagram, whatever their count (§2.4.6)
          return sendPtReal(frames, ptRealGapMs(caps())).then(opaqueLook);
        },
        (f) => f.scene(ref),
        true,
      ),

    music: (options) =>
      gated(
        true,
        () => {
          const mode = H8076_PROFILE.musicModes.find((m) => m.id === options.mode);
          if (!mode || mode.packetCode === undefined) throw unsupported(MESSAGES.unknownMusicMode);
          const autoColor = options.autoColor ?? options.rgb === undefined;
          leaveStream();
          lookColors = null;
          const f = musicFrame({ packetCode: mode.packetCode, sensitivity: options.sensitivity, rgb: autoColor ? null : options.rgb });
          return sendPtReal([f], ptRealGapMs(caps())).then(opaqueLook);
        },
        (f) => f.music(options),
        true,
      ),

    gradient: (on) =>
      gated(
        true,
        () => sendLook([gradientFrame(on)]),
        (f) => f.gradient(on),
      ),

    frame,

    /** Arms the DreamView channel ahead of the first frame (frames arm it themselves too). */
    async startStreaming() {
      if (!connected) throw notConnected();
      if (!razerOpen(caps())) throw unsupported(MESSAGES.noStreaming);
      await ensureArmed();
    },

    /** Leaves the DreamView channel: the lamp goes back to the look it had before. Lamp Lab calls it before its run. */
    async stopStreaming() {
      leaveStream();
    },

    rest() {
      endStream();
    },

    raw: (packets) =>
      gated(
        true,
        () => {
          if (packets.length > MAX_FRAMES_PER_PT_REAL) throw unsupported(MESSAGES.tooManyFrames);
          if (packets.some((p) => p.length !== 20)) throw unsupported(MESSAGES.badFrame);
          leaveStream();
          return sendPtReal(packets, ptRealGapMs(caps())).then(otherLook);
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
      if (!otherLookShown) {
        // devStatus never reflects a ptReal or cloud look (§2.4.4): then only power and brightness are the lamp's word
        state.kelvin = status.kelvin > 0 ? status.kelvin : null;
        state.color = status.kelvin > 0 ? null : status.color;
      }
      return state;
    },
  };

  Object.assign(transport, methods);
  return transport;
}
