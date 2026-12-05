/**
 * Lamp Lab: the probes that measure what the lamp can really do (PROTOCOL.md §10.2) and turn the
 * answers into runtime capabilities (capabilities.ts). Pure: the client, the clock, the sleeps, the
 * questions and the vectors are injected; no react-native, expo or store imports.
 *
 * Safety (plan Global Constraints "Lamp Lab safety", Review Focus 5):
 * - Probes send only the documented JSON commands (`turn`, `brightness`, `colorwc`, `devStatus`,
 *   `status`), `ptReal` frames from packets.ts, and the named vectors of test_vectors.json. The
 *   `razer` datagrams are `razer.arm`, `razer.disarm`, `razer.b0.zones7_rainbow`,
 *   `razer.b0.zones14_redblue` and, once stripes showed, `B0` colour frames from packets.ts (the
 *   zone-order frame and the rate sweep), sent only by the `streaming` probe, only after the
 *   confirmation sheet, and the lamp is always disarmed afterwards, also on Stop.
 * - The default run streams 5 s per ptReal rate (25 s in all) and 3 s per DreamView rate; every probe cuts itself at
 *   `LAB_TIMING.probeBudgetMs`; a question left unanswered for `questionTimeoutMs` stops the run.
 * - Stop, an abandoned question or a lamp that stops answering (`LAB_SILENCE_LIMIT` unanswered
 *   devStatus reads in a row) ends the run with `result` null: nothing half-measured is kept, and
 *   a probe's fallback values are never written over stored measurements.
 *   The run's finally restores the look the first `devStatus` reported (on, brightness, colour or Kelvin);
 *   the colour goes as a ptReal frame when the gate is confirmed and the colorwc lock-out (L10) is
 *   not ruled out, else as colorwc (§5.4).
 * - Unicast only: everything goes to `deps.ip` through the paced client.
 */
import { BLACK, equalRGB, kelvinToRgb, type RGB } from '../color';
import type { ProgramSpec } from '../engine/program';
import { renderFrame } from '../engine/render';
import type { LampLabProbeId, LampLabProbeResult, LampLabResult, LampLabStatus } from '../store/types';
import { MIN_PT_REAL_GAP_MS, MIN_RAZER_GAP_MS, streamGapMs, type LampCapabilities, type Verdict } from './capabilities';
import type { LanClient, LanPacing } from './lanClient';
import {
  lan,
  music,
  parseDevStatus,
  parseStatusArmed,
  razerColors,
  scene,
  sceneFrames,
  segColor,
  segLevel,
  white as whiteFrame,
  fromBase64,
  type DevStatus,
  type LanDatagram,
} from './packets';
import { findScene } from './scenes';
import type { DiscoveredLamp, Frame, LampProfile, SegmentColor } from './types';

// ---------------------------------------------------------------------------
// Constants and copy
// ---------------------------------------------------------------------------

/** The mockup's probe pattern, rendered at every tick of the rate runs. */
export const LAB_SWEEP_PROGRAM: ProgramSpec = {
  name: 'Lab sweep',
  kind: 'animated',
  layers: [{ effect: 'gradient', colors: ['#ff3040', '#ff8c3c', '#fff4e0', '#ff3040'], speed: 10, direction: 'up' }],
  brightness: 100,
};

export const LAB_RATES_HZ = [10, 20, 30, 45, 60] as const;
export const LAB_RAZER_RATES_HZ = [15, 20, 25, 30] as const;
/** The rates of the DreamView sweep. The lamp bunches frames and jumps above 30 (measured), so the ladder ends there. */
/** The ceiling stored when per-colour frames overload the lamp even at the lowest rate. */
export const LAB_FLOOR_HZ = 5;

/**
 * The probes always address the lamp's 7 base segments (mask 7f 00, PROTOCOL.md §3.3), whatever
 * `deps.profile.segments` says after an earlier run stored 14: the L2a/L8/L9/L10 vectors, the
 * "7 / Fewer / More" question and the at-most-12-frames-per-datagram rule all assume 7.
 */
export const LAB_SEGMENTS = 7;

export const LAB_TIMING = {
  /** Streaming per rate (5 rates: 25 s in all). */
  runPerRateMs: 5000,
  /** DreamView streaming per rate (4 rates: 12 s in all). */
  razerPerRateMs: 3000,
  /** devStatus reply timeout for the reads. */
  readTimeoutMs: 1000,
  /** Between a documented write and its devStatus read (§2.5). */
  settleMs: 400,
  /** A question left open this long counts as Stop. */
  questionTimeoutMs: 120_000,
  /** Every probe ends by then. */
  probeBudgetMs: 60_000,
  /** (skipped + late) / (sent + skipped) above this stalls a rate. */
  stallShare: 0.05,
};

/**
 * Consecutive unanswered `devStatus` reads after which the lamp counts as gone: the run ends with
 * null and nothing is saved (Review Focus 5). `status` is not counted: it is unverified on this
 * lamp (§10.2 L7), so its silence proves nothing.
 */
export const LAB_SILENCE_LIMIT = 3;

export type LabQuestion = { text: string; answers: string[] };

export const LAB_ORDER: LampLabProbeId[] = ['latency', 'color', 'white', 'frameRate', 'segments', 'scenes', 'streaming'];

const QUESTIONS = {
  gate: { text: 'Is the whole lamp green?', answers: ['Yes', 'No'] },
  lock: { text: 'Is the lamp blue now?', answers: ['Yes', 'No, still red'] },
  smooth: { text: 'Did the sweep look smooth?', answers: ['Yes', 'No'] },
  count: { text: 'How many red blocks lit up, one after another?', answers: ['7', 'Fewer', 'More'] },
  bit7: { text: 'Did a new part of the lamp light up just now?', answers: ['Yes', 'No'] },
  fullRed: { text: 'Is the whole lamp red now?', answers: ['Yes', 'No'] },
  order: { text: 'Where is the red block?', answers: ['At the bottom', 'At the top'] },
  dim: { text: 'Did the top part dim for a moment?', answers: ['Yes', 'No'] },
  rainbow: { text: 'Is a rainbow moving on the lamp?', answers: ['Yes', 'No'] },
  study: { text: 'Did a different moving scene start?', answers: ['Yes', 'No'] },
  music: { text: 'Clap or play music. Does the lamp react?', answers: ['Yes', 'No', 'Skip'] },
  stripes7: { text: 'Is the lamp showing a rainbow in seven stripes?', answers: ['Yes', 'No'] },
  stripes14: { text: 'How many red and blue stripes do you see?', answers: ['14', '7', 'Mixed', 'None'] },
  razerOrder: { text: 'One block is red, the rest blue. Where is the red block?', answers: ['At the bottom', 'At the top'] },
  razerSmooth: { text: 'Did that sweep look perfectly smooth?', answers: ['Yes', 'No, it stuttered'] },
} satisfies Record<string, LabQuestion>;

export const LAB_COPY: {
  rows: Record<LampLabProbeId, { title: string; subtitle?: string }>;
  questions: Record<string, LabQuestion>;
  confirmStreaming: string;
  webOnly: string;
  footer: string;
} = {
  rows: {
    latency: { title: 'Latency' },
    color: { title: 'Colour range' },
    white: { title: 'Warm white' },
    frameRate: { title: 'Frame rate ceiling', subtitle: 'Govee app: ~15 fps' },
    segments: { title: 'Segments' },
    scenes: { title: 'Scenes & music' },
    streaming: { title: 'Streaming' },
  },
  questions: QUESTIONS,
  confirmStreaming:
    'DreamView streaming is undocumented on this lamp. Lamp Lab will arm it for about ten seconds and turn it off again. If the lamp gets stuck, switch it off and on at the wall.',
  webOnly: 'Lamp Lab needs the iPhone app and your lamp on Wi-Fi.',
  footer: 'Results are saved. The engine tunes itself to the measured ceiling.',
};

const NEEDS_PTREAL = {
  summary: 'Needs Wi-Fi frames',
  detail: 'The lamp did not take the green test frame. These features use the Govee cloud instead.',
};

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface LampLabDeps {
  client: Pick<LanClient, 'send' | 'request' | 'probe' | 'pending'>;
  ip: string;
  profile: LampProfile;
  caps: LampCapabilities;
  now(): number;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  /** Index into `q.answers`; rejects on abort. */
  ask(q: LabQuestion, signal: AbortSignal): Promise<number>;
  /** The risky-step sheet. */
  confirm(text: string, signal: AbortSignal): Promise<boolean>;
  /** What the lamp is being sent, for the hero; null when nothing is streaming. */
  onFrame?(frame: Frame | null): void;
  /**
   * The look a probe just put on the lamp (7 colours, bottom first, and the brightness), for the
   * hero between streams: the documented colour, white, brightness and power commands and every
   * segment-colour frame. Scenes, music and the razer dialect are not mirrored.
   */
  onLook?(frame: Frame): void;
  /** test_vectors.json lookup by name, injected. */
  vector(name: string): Uint8Array;
}

export type LabProgress = { probe: LampLabProbeId | null; step: string; done: LampLabProbeResult[]; running: boolean };

export interface LampLabRun {
  progress(): LabProgress;
  subscribe(fn: (p: LabProgress) => void): () => void;
  stop(): void;
  /** null when stopped or when 'latency' fails. */
  result: Promise<LampLabResult | null>;
}

// ---------------------------------------------------------------------------
// Run plumbing
// ---------------------------------------------------------------------------

/** Thrown out of every awaited step once the run (Stop, abandoned question) or the probe (budget) is aborted. */
class LabAborted extends Error {
  constructor(public readonly why: 'stop' | 'budget') {
    super(why === 'stop' ? 'Lamp Lab stopped' : 'Lamp Lab probe ran out of time');
    this.name = 'LabAborted';
  }
}

/** What the probes share within one run: the clock, the paced client and what earlier probes found. */
interface Ctx {
  deps: LampLabDeps;
  step(text: string): void;
  throwIfAborted(): void;
  sleep(ms: number): Promise<void>;
  send(d: LanDatagram, pacing?: LanPacing): Promise<{ queuedMs: number }>;
  request(d: LanDatagram, timeoutMs: number): Promise<LanDatagram | null>;
  ask(q: LabQuestion): Promise<number>;
  confirm(text: string): Promise<boolean>;
  ptReal(frames: Uint8Array[], pacing?: LanPacing): Promise<{ queuedMs: number }>;
  readDevStatus(timeoutMs?: number): Promise<DevStatus | null>;
  /** The 7 base segments: [0 .. 6]. */
  all: number[];
  /** The probe budget does not run while a question is open to the user. */
  budget: { pause(): void; resume(): void };
  shared: {
    first: DevStatus | null;
    found: DiscoveredLamp | null;
    wakeMs: number;
    lanPtReal: Verdict;
    /** A probe after latency started: the lamp may differ from its first look and needs the restore. */
    touched: boolean;
    /** Unanswered devStatus reads in a row. */
    silentReads: number;
  };
}

type Probe = (ctx: Ctx) => Promise<LampLabProbeResult>;

const RED: RGB = { r: 255, g: 0, b: 0 };
const GREEN: RGB = { r: 0, g: 255, b: 0 };
const BLUE: RGB = { r: 0, g: 0, b: 255 };

const result = (id: LampLabProbeId, status: LampLabStatus, summary: string, detail: string, data: LampLabProbeResult['data']): LampLabProbeResult => ({
  id,
  status,
  summary,
  detail,
  data,
});

/** Colour groups of a frame: one segColor per distinct colour, in index order (at most one per segment). */
function frameToSegColors(frame: Frame, all: number[]): Uint8Array[] {
  const groups: SegmentColor[] = [];
  for (const i of all) {
    const rgb = frame.colors[i] ?? BLACK;
    const group = groups.find((g) => equalRGB(g.rgb, rgb));
    if (group) group.segments.push(i);
    else groups.push({ segments: [i], rgb });
  }
  return groups.map((g) => segColor(g.rgb, g.segments));
}

/**
 * The raw `colorwc` Kelvin request of the anchor method (§10.2 L5): 2000 and 9000 are outside the
 * range the app sends, so `lan.white` (which clamps) cannot build them. Lamp Lab alone sends these.
 */
const kelvinRequest = (kelvin: number): LanDatagram => ({
  cmd: 'colorwc',
  data: { color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: kelvin }, // DEVICE-CHECK L5
});

// ---------------------------------------------------------------------------
// Probes
// ---------------------------------------------------------------------------

const latency: Probe = async (ctx) => {
  ctx.step('Finding the lamp');
  ctx.shared.found = await ctx.deps.client.probe(ctx.deps.ip);
  ctx.throwIfAborted();
  ctx.step('Timing replies');
  const times: number[] = [];
  const start = ctx.deps.now();
  for (let i = 0; i < 5; i++) {
    const due = start + i * 200;
    if (due > ctx.deps.now()) await ctx.sleep(due - ctx.deps.now());
    const t0 = ctx.deps.now();
    const reply = await ctx.request(lan.devStatus(), LAB_TIMING.readTimeoutMs);
    const status = reply ? parseDevStatus(reply) : null;
    if (status) {
      times.push(ctx.deps.now() - t0);
      if (!ctx.shared.first) ctx.shared.first = status;
    }
  }
  const sorted = [...times].sort((a, b) => a - b);
  const medianMs = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null;
  const data = { medianMs, replies: times.length };
  if (times.length < 3) {
    return result('latency', 'fail', 'No reply from the lamp', `${times.length} of 5 devStatus requests were answered.`, data);
  }
  return result('latency', 'ok', `${medianMs} ms round trip`, `${times.length} of 5 devStatus requests answered; median ${medianMs} ms.`, data);
};

const color: Probe = async (ctx) => {
  ctx.step('Lowest brightness');
  await ctx.send(lan.brightness(1));
  await ctx.sleep(LAB_TIMING.settleMs);
  const low = await ctx.readDevStatus(); // DEVICE-CHECK L2: is 1 % accepted and reported
  ctx.step('Colour read-back');
  await ctx.send(lan.color(RED));
  await ctx.sleep(LAB_TIMING.settleMs);
  const red = await ctx.readDevStatus();
  ctx.step('Wake-up time');
  await ctx.send(lan.turn(false));
  await ctx.sleep(1500);
  await ctx.send(lan.turn(true), { afterTurnOnMs: 0 });
  const t1 = ctx.deps.now();
  let wakeMs: number | null = null; // DEVICE-CHECK L3: the post-power-on wait
  for (let k = 0; wakeMs === null && ctx.deps.now() - t1 < 2500; k++) {
    const due = t1 + k * 100;
    if (due > ctx.deps.now()) await ctx.sleep(due - ctx.deps.now());
    const polledAt = ctx.deps.now();
    const s = await ctx.readDevStatus(300);
    if (s?.on) wakeMs = Math.max(100, Math.ceil((polledAt - t1) / 100) * 100);
  }
  if (wakeMs !== null) ctx.shared.wakeMs = wakeMs;
  await ctx.send(lan.brightness(100));
  // Unmeasured values stay null: a fallback is never saved over a stored measurement.
  const minBrightness = low ? (low.brightness >= 1 && low.brightness <= 100 ? low.brightness : 1) : null;
  const colorEcho = red !== null && equalRGB(red.color, RED);
  const data = { minBrightness, colorEcho, wakeMs };
  if (!low || !red || wakeMs === null) {
    return result('color', 'warn', 'Lamp does not report state', 'devStatus did not answer after brightness 1, colorwc red or turn 1; stored values kept.', data);
  }
  return result('color', 'ok', `16.7M colours · min ${minBrightness}%`, `Brightness 1 read back as ${low.brightness}; red ${colorEcho ? 'echoed' : 'not echoed'}; on after ${wakeMs} ms.`, data);
};

const white: Probe = async (ctx) => {
  // The anchor method of §10.2 L5. DEVICE-CHECK L5
  const readKelvin = async (kelvin: number): Promise<number | null> => {
    await ctx.send(kelvinRequest(kelvin));
    await ctx.sleep(LAB_TIMING.settleMs);
    const s = await ctx.readDevStatus();
    return s ? s.kelvin : null;
  };
  ctx.step('White anchor');
  const anchor = await readKelvin(4000);
  ctx.step('Warmest white');
  const low = await readKelvin(2000);
  await ctx.send(kelvinRequest(4000));
  ctx.step('Coolest white');
  const high = await readKelvin(9000);
  const kelvinEcho = anchor === 4000;
  const bound = (read: number | null, fallback: number) => (kelvinEcho && read !== null && read > 0 && read !== 4000 ? read : fallback);
  const min = bound(low, 2200);
  const max = bound(high, 6500);
  const data = { kelvinEcho, min, max };
  if (!kelvinEcho) {
    return result('white', 'warn', 'White range not reported', `devStatus read ${anchor ?? 'nothing'} after 4000 K; the 2200-6500 K default is kept.`, data);
  }
  return result('white', 'ok', `${min}–${max} K`, `2000 K read back as ${low}, 9000 K as ${high}.`, data);
};

/**
 * Streams the sweep at `hz` for `ms` and returns the phone's own tick counters: `skipped` ticks
 * found the previous frame still queued, `late` frames waited more than a period in the queue.
 * The queue's floor is half a period, so an on-time tick never waits and a late one catches up.
 * `via` 'razer' sends one DreamView frame per tick (`zones` colours, zone 0 at `bottomFirst`'s end).
 */
async function streamSweep(ctx: Ctx, hz: number, ms: number, via: 'ptReal' | 'razer', zones = LAB_SEGMENTS, bottomFirst = true) {
  const { deps, all } = ctx;
  const period = 1000 / hz;
  const pacing: LanPacing =
    via === 'razer' ? { razerGapMs: streamGapMs(hz, MIN_RAZER_GAP_MS) } : { ptRealGapMs: streamGapMs(hz, MIN_PT_REAL_GAP_MS) };
  const counters = { sent: 0, skipped: 0, late: 0 };
  const start = deps.now();
  const inflight: Promise<unknown>[] = [];
  for (let k = 0; ; k++) {
    const due = start + Math.round(k * period);
    if (due - start >= ms) break;
    if (due > deps.now()) await ctx.sleep(due - deps.now());
    ctx.throwIfAborted();
    if (deps.now() - start >= ms) break;
    if (deps.client.pending(deps.ip) > 0) {
      counters.skipped++;
      continue;
    }
    const frame = renderFrame(LAB_SWEEP_PROGRAM, deps.now() - start, {}, zones);
    // the hero draws the 7 blocks
    deps.onFrame?.(zones === LAB_SEGMENTS ? frame : { ...frame, colors: all.map((i) => frame.colors[Math.floor((i * zones) / LAB_SEGMENTS)]!) });
    counters.sent++;
    const sent =
      via === 'razer'
        ? ctx.send(lan.razer(razerColors(bottomFirst ? frame.colors : [...frame.colors].reverse())), pacing)
        : ctx.ptReal(frameToSegColors(frame, all), pacing);
    inflight.push(
      sent.then(
        (receipt) => {
          if (receipt.queuedMs > period) counters.late++;
        },
        () => {
          counters.late++;
        },
      ),
    );
  }
  await Promise.all(inflight);
  ctx.throwIfAborted();
  return counters;
}

const frameRate: Probe = async (ctx) => {
  const { deps, all } = ctx;
  const greenAll = () => ctx.ptReal([segColor(GREEN, all)]);
  const powerCycle = async () => {
    await ctx.send(lan.turn(false));
    await ctx.sleep(1500);
    await ctx.send(lan.turn(true), { afterTurnOnMs: ctx.shared.wakeMs });
  };
  /** egold's per-segment priming: red on seg 0..6, one datagram each, 50 ms apart (§10.2 L10 a). */
  const priming = async () => {
    for (const i of all) {
      await ctx.ptReal([segColor(RED, [i])]);
      await ctx.sleep(50);
    }
  };

  // The ptReal acceptance gate (§10.2 L2a). DEVICE-CHECK L2a
  ctx.step('Green test frame');
  await powerCycle();
  await greenAll();
  let gate = (await ctx.ask(QUESTIONS.gate)) === 0;
  if (!gate) {
    ctx.step('Green test frame, second try');
    await priming();
    await greenAll();
    gate = (await ctx.ask(QUESTIONS.gate)) === 0;
  }
  if (!gate) {
    ctx.shared.lanPtReal = 'unlikely';
    return result('frameRate', 'fail', NEEDS_PTREAL.summary, NEEDS_PTREAL.detail, { lanPtReal: 'unlikely' });
  }
  ctx.shared.lanPtReal = 'confirmed';

  // Does colorwc lock ptReal out (§10.2 L10)? DEVICE-CHECK L10
  ctx.step('Colour lock test');
  await ctx.send(lan.color(RED));
  await ctx.sleep(600);
  await ctx.ptReal([segColor(BLUE, all)]);
  const blueShown = (await ctx.ask(QUESTIONS.lock)) === 0;
  const colorwcLocksPtReal: Verdict = blueShown ? 'unlikely' : 'confirmed';
  if (!blueShown) {
    // Recovery (c) of L10 so the rate runs below reach the lamp.
    ctx.step('Unlocking frames');
    await powerCycle();
    await priming();
  }

  const data: LampLabProbeResult['data'] = { lanPtReal: 'confirmed', colorwcLocksPtReal };
  const stalled: number[] = [];
  let stalledBy: 'phone' | 'lamp' | null = null;
  let best: number | null = null;

  for (const hz of LAB_RATES_HZ) {
    ctx.step(`Streaming at ${hz} fps`);
    const c = await streamSweep(ctx, hz, LAB_TIMING.runPerRateMs, 'ptReal');
    deps.onFrame?.(null);
    ctx.step(`Reading back at ${hz} fps`);
    let readOk = (await ctx.readDevStatus()) !== null;
    if (!readOk) readOk = (await ctx.readDevStatus()) !== null;
    if (!readOk) {
      // Busy or gone? One more read with the lamp idle; a third silence ends the run (LAB_SILENCE_LIMIT).
      ctx.step('Checking the lamp');
      await ctx.sleep(LAB_TIMING.settleMs);
      await ctx.readDevStatus();
    }
    data[`hz${hz}.sent`] = c.sent;
    data[`hz${hz}.skipped`] = c.skipped;
    data[`hz${hz}.late`] = c.late;
    data[`hz${hz}.readOk`] = readOk;
    const attempts = c.sent + c.skipped;
    const share = attempts > 0 ? (c.skipped + c.late) / attempts : 1;
    // Two different stalls: the phone could not keep the rate (its own timers and queue), or the lamp
    // went quiet after the stream (still working through the frames). DEVICE-CHECK L19
    const stall: 'phone' | 'lamp' | null = !readOk ? 'lamp' : share > LAB_TIMING.stallShare ? 'phone' : null;
    if (stall) {
      stalled.push(hz);
      stalledBy = stall;
      data[`hz${hz}.stall`] = stall;
      break;
    }
    best = hz;
  }

  if (best === null) {
    const hz = LAB_RATES_HZ[0];
    const missed = Number(data[`hz${hz}.skipped`]) + Number(data[`hz${hz}.late`]);
    const frames = Number(data[`hz${hz}.sent`]) + Number(data[`hz${hz}.skipped`]);
    if (stalledBy === 'lamp') {
      // The lamp itself fell behind: nothing to replay, and the stored ceiling drops to the floor.
      data.maxFrameHz = LAB_FLOOR_HZ;
      return result('frameRate', 'warn', `Lamp falls behind at ${hz} fps`, `The lamp stopped answering after ${hz} colour frames a second, so it was still working through them. Colour-by-colour frames are capped at ${LAB_FLOOR_HZ} fps; streaming (below) is the fast path.`, data);
    }
    // The phone was late: no lamp ceiling was measured, the stored one stays (nothing to replay).
    return result('frameRate', 'warn', `Phone was late at ${hz} fps`, `The phone sent ${missed} of ${frames} frames late, so this run says nothing about the lamp. Close other apps and run it again; the frame rate ceiling was not changed.`, data);
  }
  ctx.step(`Replay at ${best} fps`);
  await streamSweep(ctx, best, 3000, 'ptReal');
  deps.onFrame?.(null);
  const smooth = (await ctx.ask(QUESTIONS.smooth)) === 0;
  if (!smooth) {
    const i = LAB_RATES_HZ.indexOf(best as (typeof LAB_RATES_HZ)[number]);
    best = LAB_RATES_HZ[Math.max(0, i - 1)];
  }
  data.maxFrameHz = best;
  const dropsAbove = stalled.length > 0 || !smooth;
  const why = stalledBy === 'lamp' ? 'the lamp fell behind' : 'the phone sent late';
  const detail = `Clean up to ${best} fps${stalled.length ? `; at ${stalled[0]} fps ${why}` : ''}${smooth ? '' : '; the sweep did not look smooth'}.`;
  return result('frameRate', dropsAbove ? 'warn' : 'ok', `${best} fps · ${dropsAbove ? 'drops above' : 'no drops'}`, detail, data);
};

const segments: Probe = async (ctx) => {
  const { all, deps } = ctx;
  const black = () => ctx.ptReal([segColor(BLACK, all)]);
  // §10.2 L8: black, then red one segment at a time. DEVICE-CHECK L8
  ctx.step('Counting segments');
  await black();
  for (const i of all) {
    await ctx.sleep(700);
    await ctx.ptReal([segColor(RED, [i])]);
  }
  await ctx.sleep(700);
  const count = await ctx.ask(QUESTIONS.count);
  const blocks: 7 | 'fewer' | 'more' = count === 0 ? 7 : count === 1 ? 'fewer' : 'more';
  ctx.step('Spare segment bits');
  await black();
  await ctx.ptReal([deps.vector('frame.color.red.seg7probe')]);
  const bit7 = (await ctx.ask(QUESTIONS.bit7)) === 0;
  let fullRed = false;
  if (bit7) {
    const upper = Array.from({ length: LAB_SEGMENTS }, (_, i) => i + LAB_SEGMENTS);
    await ctx.ptReal([segColor(BLACK, all), segColor(RED, upper)]);
    fullRed = (await ctx.ask(QUESTIONS.fullRed)) === 0;
  }
  const segmentCount: 7 | 14 = bit7 && fullRed ? 14 : 7;
  // §10.2 L9: segment 0 red, segment 6 blue, one datagram. DEVICE-CHECK L9
  ctx.step('Segment order');
  await ctx.ptReal([deps.vector('seq.order_test.1of2'), deps.vector('seq.order_test.2of2')]);
  const segmentOrder: LampCapabilities['segmentOrder'] = (await ctx.ask(QUESTIONS.order)) === 0 ? 'bottom-to-top' : 'top-to-bottom';
  // §10.2 L12: the top three segments to 30 %. DEVICE-CHECK L12
  ctx.step('Segment brightness');
  await ctx.ptReal([segColor(RED, all)]);
  let dim = false;
  let dimmed = false;
  try {
    dimmed = true;
    await ctx.ptReal([segLevel(30, [4, 5, 6])]);
    await ctx.sleep(2000);
    dim = (await ctx.ask(QUESTIONS.dim)) === 0;
    dimmed = false;
    await ctx.ptReal([segLevel(100, all)]);
  } finally {
    // A Stop while the lamp is dimmed: the L12 restore frame first, then the look (colorwc may not reset levels).
    if (dimmed) await deps.client.send(deps.ip, lan.ptReal([segLevel(100, all)])).catch(() => undefined);
  }
  const segmentBrightnessLan: Verdict = dim ? 'confirmed' : 'unlikely';
  const data = { blocks, segments: segmentCount, segmentOrder, segmentBrightnessLan };
  const summary = segmentCount === 14 ? '14 addressable · 7 pairs' : `7 segments · ${segmentOrder === 'bottom-to-top' ? 'bottom' : 'top'} first`;
  const issues: string[] = [];
  if (blocks !== 7) issues.push(`${blocks === 'fewer' ? 'Fewer' : 'More'} than 7 blocks lit up`);
  if (!dim) issues.push('segment brightness did not show');
  const detail = issues.length ? `${issues.join('; ')}.` : `${blocks} blocks, bit 7 ${bit7 ? 'lit' : 'dark'}, segment 0 at the ${segmentOrder === 'bottom-to-top' ? 'bottom' : 'top'}, segment brightness works.`;
  return result('segments', issues.length ? 'warn' : 'ok', summary, detail, data);
};

const scenes: Probe = async (ctx) => {
  const { all } = ctx;
  // §10.2 L13 and L15. DEVICE-CHECK L13 DEVICE-CHECK L15
  ctx.step('Firmware scene');
  await ctx.ptReal([scene(22)]);
  const rainbow = (await ctx.ask(QUESTIONS.rainbow)) === 0;
  ctx.step('Library scene');
  const study = findScene(2461);
  if (!study) throw new Error('scene 2461 (Study) is missing from the catalog');
  await ctx.ptReal(sceneFrames(study.code, study.param ? fromBase64(study.param) : null, study.sceneType));
  const studyPlays = (await ctx.ask(QUESTIONS.study)) === 0;
  ctx.step('Music mode');
  await ctx.ptReal([music({ packetCode: 0x04, sensitivity: 99 })]);
  const musicAnswer = await ctx.ask(QUESTIONS.music);
  await ctx.ptReal([segColor(RED, all)]);
  // Skip is not a verdict: null leaves the stored musicLan alone.
  const musicLan: Verdict | null = musicAnswer === 0 ? 'confirmed' : musicAnswer === 1 ? 'unlikely' : null;
  const data = { firmwareScenes: rainbow ? 'confirmed' : 'unlikely', libraryScenes: studyPlays ? 'confirmed' : 'unlikely', musicLan } satisfies Record<string, Verdict | null>;
  const failed: string[] = [];
  if (!rainbow) failed.push('Rainbow (firmware scene) did not play');
  if (!studyPlays) failed.push('Study (library scene upload) did not play');
  if (musicAnswer === 1) failed.push('Rhythm music mode did not react');
  if (failed.length) return result('scenes', 'warn', '9 scenes · 101 library', `${failed.join('; ')}.`, data);
  if (musicAnswer === 2) return result('scenes', 'ok', '9 scenes · 101 library', 'Rainbow and Study played. Music not tested.', data);
  return result('scenes', 'ok', '9 scenes · 6 modes', 'Rainbow, Study and the Rhythm music mode all played.', data);
};

const streaming: Probe = async (ctx) => {
  const { deps, all } = ctx;
  // DreamView `razer` (§5.2, §10.2 L14): undocumented on this lamp, behind the sheet. DEVICE-CHECK L14
  if (!(await ctx.confirm(LAB_COPY.confirmStreaming))) {
    return result('streaming', 'skipped', 'Not tested', 'DreamView streaming was not tried.', {});
  }
  const razer = (name: string) => ctx.send(lan.razer(deps.vector(name)));
  let armedRead = false;
  let armed: boolean | null = null;
  let stripes7 = false;
  let stripes14: number | null = null;
  let razerOrder: LampCapabilities['segmentOrder'] | null = null;
  let razerMaxHz: number | null = null;
  const rateData: LampLabProbeResult['data'] = {};
  let armSent = false;
  ctx.step('Arming DreamView');
  await ctx.request(lan.status(), 500);
  try {
    armSent = true;
    await razer('razer.arm');
    await ctx.sleep(500);
    await razer('razer.b0.zones7_rainbow');
    const status = await ctx.request(lan.status(), 500);
    armedRead = status !== null;
    armed = status ? parseStatusArmed(status) : null;
    stripes7 = (await ctx.ask(QUESTIONS.stripes7)) === 0;
    if (stripes7) {
      ctx.step('Counting zones');
      await razer('razer.b0.zones14_redblue');
      stripes14 = await ctx.ask(QUESTIONS.stripes14);
      const zones = stripes14 === 0 ? 2 * LAB_SEGMENTS : LAB_SEGMENTS;
      // Which end is zone 0? The app paints index 0 at the bottom.
      ctx.step('Zone order');
      await ctx.send(lan.razer(razerColors(Array.from({ length: zones }, (_, z) => (z === 0 ? RED : BLUE)))));
      razerOrder = (await ctx.ask(QUESTIONS.razerOrder)) === 0 ? 'bottom-to-top' : 'top-to-bottom';
      // How fast can it go? The phone's counters rule a rate out; the eye rules the rest (the lamp sends nothing back).
      await ctx.send(lan.brightness(100));
      let best: number = LAB_RAZER_RATES_HZ[0];
      for (const hz of LAB_RAZER_RATES_HZ) {
        ctx.step(`Streaming at ${hz} fps`);
        const c = await streamSweep(ctx, hz, LAB_TIMING.razerPerRateMs, 'razer', zones, razerOrder === 'bottom-to-top');
        rateData[`razer${hz}.sent`] = c.sent;
        rateData[`razer${hz}.skipped`] = c.skipped;
        rateData[`razer${hz}.late`] = c.late;
        const attempts = c.sent + c.skipped;
        if (attempts === 0 || (c.skipped + c.late) / attempts > LAB_TIMING.stallShare) break;
        best = hz;
      }
      // Step down until the sweep looks smooth.
      for (;;) {
        ctx.step(`Replay at ${best} fps`);
        await streamSweep(ctx, best, LAB_TIMING.razerPerRateMs, 'razer', zones, razerOrder === 'bottom-to-top');
        const i = LAB_RAZER_RATES_HZ.indexOf(best as (typeof LAB_RAZER_RATES_HZ)[number]);
        if ((await ctx.ask(QUESTIONS.razerSmooth)) === 0 || i <= 0) break;
        best = LAB_RAZER_RATES_HZ[i - 1]!;
      }
      deps.onFrame?.(null);
      razerMaxHz = best;
    }
  } finally {
    // Always disarm once armed, also when the run was stopped mid-probe (Review Focus 5).
    if (armSent) await deps.client.send(deps.ip, lan.razer(deps.vector('razer.disarm'))).catch(() => undefined);
  }
  if (ctx.shared.lanPtReal === 'confirmed') await ctx.ptReal([segColor(RED, all)]);
  const supported = stripes7 || armed === true;
  const icCount = stripes14 === 0 ? 14 : stripes14 === 1 ? 7 : null;
  const data: LampLabProbeResult['data'] = { razer: (supported ? 'confirmed' : 'unlikely') as Verdict, icCount, armedRead, ...rateData };
  if (razerOrder) data.razerOrder = razerOrder;
  if (razerMaxHz !== null) data.razerMaxHz = razerMaxHz;
  if (!supported) return result('streaming', 'ok', 'Streaming: not supported', `No stripes showed${armedRead ? ' and the armed flag stayed off' : '; status did not answer'}.`, data);
  const zones = icCount ? ` · ${icCount} zones` : '';
  const rate = razerMaxHz !== null ? ` · ${razerMaxHz} fps` : '';
  return result('streaming', 'ok', `Streaming: yes${zones}${rate}`, `Seven stripes showed${icCount ? `; ${icCount} zones distinct` : ''}${armed ? '; armed flag read 1' : ''}${razerMaxHz !== null ? `; smooth at ${razerMaxHz} fps` : ''}.`, data);
};

const PROBES: Record<LampLabProbeId, Probe> = { latency, color, white, frameRate, segments, scenes, streaming };

/** Probes whose first step is a ptReal frame: they need the gate (§1.4 rule 3). */
const NEEDS_GATE: ReadonlySet<LampLabProbeId> = new Set<LampLabProbeId>(['segments', 'scenes']);

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

export function startLampLab(deps: LampLabDeps, probes: LampLabProbeId[] = LAB_ORDER): LampLabRun {
  const root = new AbortController();
  const listeners = new Set<(p: LabProgress) => void>();
  let progress: LabProgress = { probe: null, step: '', done: [], running: true };
  const publish = (patch: Partial<LabProgress>) => {
    progress = { ...progress, ...patch };
    for (const fn of [...listeners]) fn(progress);
  };
  const stop = () => root.abort();

  const shared: Ctx['shared'] = { first: null, found: null, wakeMs: deps.caps.wakeMs, lanPtReal: deps.caps.lanPtReal, touched: false, silentReads: 0 };
  /** The lamp stopped answering: the run ends like a Stop. */
  let gone = false;
  const all = Array.from({ length: LAB_SEGMENTS }, (_, i) => i);

  /** `child` aborts when `parent` does; returns the cleanup. */
  const chain = (parent: AbortSignal, child: AbortController): (() => void) => {
    const onAbort = () => child.abort();
    if (parent.aborted) child.abort();
    else parent.addEventListener('abort', onAbort);
    return () => parent.removeEventListener('abort', onAbort);
  };

  /** What the probes have put on the lamp so far, for `deps.onLook`. */
  const look = { colors: all.map(() => BLACK), brightness: 100, on: true };
  const showLook = () => deps.onLook?.({ colors: look.on ? [...look.colors] : all.map(() => BLACK), brightness: look.brightness });
  const mirror = (d: LanDatagram) => {
    if (!deps.onLook) return;
    if (d.cmd === 'turn') {
      look.on = d.data.value === 1;
    } else if (d.cmd === 'brightness' && typeof d.data.value === 'number') {
      look.brightness = d.data.value;
    } else if (d.cmd === 'colorwc') {
      const kelvin = d.data.colorTemInKelvin;
      const rgb = typeof kelvin === 'number' && kelvin > 0 ? kelvinToRgb(kelvin) : (d.data.color as RGB);
      look.colors = all.map(() => ({ r: rgb.r, g: rgb.g, b: rgb.b }));
    } else {
      return;
    }
    showLook();
  };
  /** Segment-colour and segment-white frames (`33 05 15 01 ...`, §3.5.3-4) laid over the look; bits 7-13 are the upper halves of the 7 blocks. */
  const mirrorFrames = (frames: Uint8Array[]) => {
    if (!deps.onLook) return;
    let changed = false;
    for (const f of frames) {
      if (f.length !== 20 || f[0] !== 0x33 || f[1] !== 0x05 || f[2] !== 0x15 || f[3] !== 0x01) continue;
      const kelvin = (f[7]! << 8) | f[8]!;
      const rgb: RGB = kelvin > 0 ? kelvinToRgb(kelvin) : { r: f[4]!, g: f[5]!, b: f[6]! };
      const mask = f[12]! | (f[13]! << 8);
      for (let bit = 0; bit < 2 * LAB_SEGMENTS; bit++) {
        if (mask & (1 << bit)) {
          look.colors[bit % LAB_SEGMENTS] = rgb;
          changed = true;
        }
      }
    }
    if (changed) showLook();
  };

  const makeCtx = (signal: AbortSignal, budget: Ctx['budget']): Ctx => {
    const throwIfAborted = () => {
      if (root.signal.aborted) throw new LabAborted('stop');
      if (signal.aborted) throw new LabAborted('budget');
    };
    /** `p`, or a LabAborted as soon as the probe is aborted: a client call that never settles cannot outlive the budget. */
    const guarded = <T>(p: Promise<T>): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const onAbort = () => reject(new LabAborted(root.signal.aborted ? 'stop' : 'budget'));
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort);
        p.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
      }).then((v) => {
        throwIfAborted();
        return v;
      });
    const sleep = async (ms: number) => {
      throwIfAborted();
      try {
        await deps.sleep(ms, signal);
      } catch {
        // the sleep rejected on abort: the next line names the reason
      }
      throwIfAborted();
    };
    /** `fn` with the question timeout: an unanswered question stops the run. */
    const withQuestionTimeout = async <T>(fn: (s: AbortSignal) => Promise<T>): Promise<T> => {
      throwIfAborted();
      const local = new AbortController();
      const unchain = chain(signal, local);
      const timer = deps.sleep(LAB_TIMING.questionTimeoutMs, local.signal).then(
        () => stop(),
        () => undefined,
      );
      budget.pause();
      try {
        return await fn(local.signal);
      } catch (e) {
        throwIfAborted();
        throw e;
      } finally {
        local.abort();
        unchain();
        await timer;
        budget.resume();
        throwIfAborted();
      }
    };
    const send = (d: LanDatagram, pacing?: LanPacing) => {
      mirror(d);
      return guarded(deps.client.send(deps.ip, d, pacing ? { pacing } : undefined));
    };
    const request = async (d: LanDatagram, timeoutMs: number) => {
      const reply = await guarded(deps.client.request(deps.ip, d, timeoutMs));
      if (d.cmd !== 'devStatus' || !shared.touched) return reply; // latency has its own verdict (replies < 3)
      if (reply) {
        shared.silentReads = 0;
      } else if (++shared.silentReads >= LAB_SILENCE_LIMIT) {
        gone = true;
        publish({ step: 'Lamp stopped answering' });
        stop();
        throwIfAborted();
      }
      return reply;
    };
    return {
      deps,
      all,
      shared,
      budget,
      step: (text) => publish({ step: text }),
      throwIfAborted,
      sleep,
      send,
      request,
      ask: (q) => withQuestionTimeout((s) => deps.ask(q, s)),
      confirm: (text) => withQuestionTimeout((s) => deps.confirm(text, s)),
      ptReal: (frames, pacing) => {
        mirrorFrames(frames);
        return send(lan.ptReal(frames), pacing);
      },
      readDevStatus: async (timeoutMs = LAB_TIMING.readTimeoutMs) => {
        const reply = await request(lan.devStatus(), timeoutMs);
        return reply ? parseDevStatus(reply) : null;
      },
    };
  };

  /** One probe under its budget: the result, or null when the run was stopped. */
  const runProbe = async (id: LampLabProbeId): Promise<LampLabProbeResult | null> => {
    publish({ probe: id, step: '' });
    if (NEEDS_GATE.has(id) && shared.lanPtReal !== 'confirmed') {
      return result(id, 'fail', NEEDS_PTREAL.summary, NEEDS_PTREAL.detail, {});
    }
    if (id !== 'latency') shared.touched = true;
    const probeCtl = new AbortController();
    const unchain = chain(root.signal, probeCtl);
    // The budget counts lamp time only: it is paused while a question is open to the user.
    let remainingMs = LAB_TIMING.probeBudgetMs;
    let armedAt: number | null = null;
    let timer: AbortController | null = null;
    const budget: Ctx['budget'] = {
      resume() {
        if (armedAt !== null) return;
        armedAt = deps.now();
        timer = new AbortController();
        void deps.sleep(remainingMs, timer.signal).then(
          () => probeCtl.abort(),
          () => undefined,
        );
      },
      pause() {
        if (armedAt === null) return;
        remainingMs = Math.max(0, remainingMs - (deps.now() - armedAt));
        armedAt = null;
        timer?.abort();
        timer = null;
      },
    };
    budget.resume();
    try {
      return await PROBES[id](makeCtx(probeCtl.signal, budget));
    } catch (e) {
      if (root.signal.aborted) return null;
      if (e instanceof LabAborted) {
        return result(id, 'fail', 'Ran out of time', `The probe did not finish within ${LAB_TIMING.probeBudgetMs / 1000} seconds of lamp time.`, {});
      }
      return result(id, 'fail', 'Something went wrong', e instanceof Error ? e.message : String(e), {});
    } finally {
      budget.pause();
      unchain();
    }
  };

  /**
   * The colour (or Kelvin) of the first devStatus as one datagram. With the ptReal gate confirmed
   * and the colorwc lock-out not ruled out (§5.4 "never mix in colorwc", §10.2 L10), it is one
   * whole-lamp ptReal frame (the segColor or segment-white frame of packets.ts, the 7 base
   * segments), as the LAN transport's color()/white() send it; otherwise the documented colorwc.
   * `merged` is what the run will store: the finished probes laid over the stored capabilities.
   */
  const restoreColor = (first: DevStatus, merged: LampCapabilities): LanDatagram => {
    const colorwc = first.kelvin > 0 ? lan.white(first.kelvin) : lan.color(first.color);
    if (merged.lanPtReal !== 'confirmed' || merged.colorwcLocksPtReal === 'unlikely') return colorwc;
    try {
      return lan.ptReal([first.kelvin > 0 ? whiteFrame(first.kelvin, all) : segColor(first.color, all)]);
    } catch {
      return colorwc; // no white companion for that Kelvin: the documented command rather than nothing
    }
  };

  /** The look of the first devStatus (on, brightness, colour or Kelvin); off again when the lamp was off. Never throws. */
  const restore = async (done: LampLabProbeResult[]) => {
    const first = shared.first;
    if (!first || !shared.touched) return;
    const ip = deps.ip;
    const quiet = (p: Promise<unknown>) => p.catch(() => undefined);
    // A signed-byte read (200 -> -56, §2.4.4) is not a brightness the lamp had: 100 then.
    const brightness = first.brightness >= 1 && first.brightness <= 100 ? first.brightness : 100;
    if (first.on) await quiet(deps.client.send(ip, lan.turn(true), { pacing: { afterTurnOnMs: shared.wakeMs } }));
    await quiet(deps.client.send(ip, lan.brightness(brightness)));
    await quiet(deps.client.send(ip, restoreColor(first, mergeCapabilities(deps.caps, done, deps.now()))));
    if (!first.on) await quiet(deps.client.send(ip, lan.turn(false)));
  };

  /**
   * A run without the latency probe (a row tapped on its own) still needs the lamp's first look for
   * the restore: one devStatus read, bounded by readTimeoutMs, before the first probe. It is not a
   * silence-counter read (`shared.touched` is still false), and an unanswered one leaves `first`
   * null, as a silent latency probe would.
   */
  const snapshot = async () => {
    if (probes.includes('latency') || root.signal.aborted) return;
    publish({ step: 'Reading the lamp' });
    const reply = await deps.client.request(deps.ip, lan.devStatus(), LAB_TIMING.readTimeoutMs).catch(() => null);
    shared.first = reply ? parseDevStatus(reply) : null;
  };

  const run = async (): Promise<LampLabResult | null> => {
    const startedAt = deps.now();
    const done: LampLabProbeResult[] = [];
    let stopped = false;
    try {
      await snapshot();
      for (const id of probes) {
        const r = await runProbe(id);
        if (r === null) {
          stopped = true;
          break;
        }
        done.push(r);
        publish({ done: [...done] });
        if (id === 'latency' && r.status === 'fail') return null;
      }
    } finally {
      deps.onFrame?.(null);
      await restore(done);
      publish({ probe: null, step: gone ? 'Lamp stopped answering' : '', running: false });
    }
    if (stopped) return null;
    const finishedAt = deps.now();
    const found = shared.found;
    const firmware = found
      ? { bleVersionHard: found.bleVersionHard, bleVersionSoft: found.bleVersionSoft, wifiVersionHard: found.wifiVersionHard, wifiVersionSoft: found.wifiVersionSoft }
      : null;
    return {
      startedAt,
      finishedAt,
      ip: deps.ip,
      sku: found?.sku ?? null,
      firmware,
      probes: done,
      capabilities: mergeCapabilities(deps.caps, done, finishedAt),
    };
  };

  return {
    progress: () => progress,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    stop,
    result: run(),
  };
}

// ---------------------------------------------------------------------------
// Capabilities
// ---------------------------------------------------------------------------

const VERDICTS: readonly Verdict[] = ['unknown', 'confirmed', 'unlikely'];
const VERDICT_FIELDS = ['lanPtReal', 'colorwcLocksPtReal', 'segmentBrightnessLan', 'firmwareScenes', 'libraryScenes', 'musicLan', 'razer'] as const;

const isVerdict = (v: unknown): v is Verdict => VERDICTS.includes(v as Verdict);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * `prev` with the data of every ok/warn probe laid over it; skipped and failed probes change
 * nothing, except that a failed gate (`frameRate` with `lanPtReal` 'unlikely') closes the gate.
 */
export function mergeCapabilities(prev: LampCapabilities, probes: LampLabProbeResult[], at: number): LampCapabilities {
  const next: LampCapabilities = { ...prev, kelvin: { ...prev.kelvin }, measuredAt: at };
  for (const p of probes) {
    const d = p.data;
    if (p.status === 'fail' || p.status === 'skipped') {
      if (p.id === 'frameRate' && d.lanPtReal === 'unlikely') next.lanPtReal = 'unlikely';
      continue;
    }
    if (isNumber(d.maxFrameHz)) next.maxFrameHz = d.maxFrameHz;
    if (isNumber(d.razerMaxHz)) next.razerMaxHz = d.razerMaxHz;
    if (d.razerOrder === 'bottom-to-top' || d.razerOrder === 'top-to-bottom') next.razerOrder = d.razerOrder;
    if (isNumber(d.wakeMs)) next.wakeMs = d.wakeMs;
    if (isNumber(d.minBrightness)) next.minBrightness = d.minBrightness;
    if (d.segments === 7 || d.segments === 14) next.segments = d.segments;
    if (d.segmentOrder === 'bottom-to-top' || d.segmentOrder === 'top-to-bottom') next.segmentOrder = d.segmentOrder;
    if (p.id === 'white' && d.kelvinEcho === true && isNumber(d.min) && isNumber(d.max)) next.kelvin = { min: d.min, max: d.max };
    for (const f of VERDICT_FIELDS) if (isVerdict(d[f])) next[f] = d[f];
    if ('icCount' in d && (d.icCount === null || isNumber(d.icCount))) next.icCount = d.icCount;
  }
  return next;
}
