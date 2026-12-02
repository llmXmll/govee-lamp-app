/**
 * Frame easing for the LAN transport (pure: no react-native, no expo, no store).
 *
 * The player hands the transport a frame every `intervalMs` (its tick); the transport ticks at
 * `sendHz`. When the transport ticks faster than the player, every segment channel and the
 * brightness move in equal steps from the frame last sent towards the player's latest frame,
 * arriving when the next player frame is due: one lost datagram shows at most two eased steps,
 * never a jump. When the two cadences are about the same (the player's interval is not more than
 * 1.5 send periods) there is nothing to smooth and the target passes through unchanged.
 *
 * Easing does not by itself keep the sent stream inside the flash rule: cut-off glides shift and
 * pack swing completions, so a program the player's limiter throttles can send more swings per
 * second than it admitted. The transport therefore passes `admit`, a flash limiter judging exactly
 * what is sent: a frame it refuses is held (next() returns null, the lamp keeps shown()) and the
 * line goes on at the next tick. A non-swing is always admitted, so a hold can never jam.
 *
 * Time is passed in as `tMs` (one monotonic clock for the easer's life); the module owns no timer.
 */
import { clamp, type RGB } from '../color';
import type { Frame } from './types';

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
  /** The player's interval assumed before it is measured (100 ms); also sets the fresh-target bound. */
  defaultIntervalMs?: number;
  /**
   * Whether `frame` may be sent at tMs (the transport's flash limiter, recording what it admits).
   * False holds the frame: next() returns null and tries again at the next tick.
   */
  admit?: (frame: Frame, tMs: number) => boolean;
  /**
   * The transport's send period (1000 / sendHz). When given it replaces the period inferred from
   * consecutive next() calls in the pass-through rule; absent, inference is the fallback.
   */
  sendIntervalMs?: number;
}

const DEFAULT_INTERVAL_MS = 100;
const MIN_INTERVAL_MS = 16;
const MAX_INTERVAL_MS = 2000;
/** A target interval of at most this many send periods passes through: easing would only add lag. */
const PASS_THROUGH_PERIODS = 1.5;
/** A target after a gap above max(this, 4 x defaultIntervalMs) is fresh: a new look, shown at once. */
const MIN_FRESH_GAP_MS = 250;

/**
 * `intervalMs` is the time between the last two setTarget calls (clamped 16-2000 ms), the same
 * frame handed over again included; `defaultIntervalMs` (100) applies before the second target.
 * A target arriving more than max(4 x defaultIntervalMs, 250 ms) after the previous one is a new
 * look (a tap, Play after a pause): it is shown at once instead of gliding in over the idle time.
 */
export function createFrameEaser(o: FrameEaserOptions = {}): FrameEaser {
  const defaultIntervalMs = clamp(o.defaultIntervalMs ?? DEFAULT_INTERVAL_MS, MIN_INTERVAL_MS, MAX_INTERVAL_MS);
  const freshGapMs = Math.max(4 * defaultIntervalMs, MIN_FRESH_GAP_MS);
  const admit = o.admit;
  const givenSendPeriodMs = o.sendIntervalMs !== undefined && o.sendIntervalMs > 0 ? o.sendIntervalMs : null;
  let target: Frame | null = null;
  /** What was shown when the line to `target` began: its start. */
  let start: Frame | null = null;
  let shownFrame: Frame | null = null;
  /** When the line to `target` began (the setTarget that set it). */
  let lineStartAt = 0;
  /** The last setTarget call, the same frame again included: the player's cadence. */
  let lastSetAt: number | null = null;
  /** The last next() call and the gap between the last two: the transport's cadence. */
  let lastNextAt: number | null = null;
  let sendPeriodMs: number | null = null;
  let intervalMs = defaultIntervalMs;
  /** `target` has not been sent yet. */
  let pending = false;
  /** `target` is a first or fresh look: it goes out as is, with no line from shown(). */
  let fresh = false;

  const reset = () => {
    target = null;
    start = null;
    shownFrame = null;
    lineStartAt = 0;
    lastSetAt = null;
    lastNextAt = null;
    sendPeriodMs = null;
    intervalMs = defaultIntervalMs;
    pending = false;
    fresh = false;
  };

  return {
    setTarget(frame, tMs) {
      const gap = lastSetAt === null ? Infinity : tMs - lastSetAt;
      lastSetAt = tMs;
      if (target !== null && framesEqual(frame, target)) return; // the same frame again: the line goes on
      target = frame;
      lineStartAt = tMs;
      if (shownFrame === null || shownFrame.colors.length !== frame.colors.length || gap > freshGapMs) {
        // shown() becomes the fresh frame once next() sends it; the very first target counts as shown
        if (shownFrame === null) shownFrame = frame;
        start = frame;
        fresh = true;
        pending = true;
        // the transport may have stopped ticking while idle: measure its cadence again
        lastNextAt = null;
        sendPeriodMs = null;
        return;
      }
      intervalMs = clamp(gap, MIN_INTERVAL_MS, MAX_INTERVAL_MS);
      start = shownFrame;
      fresh = false;
      pending = !framesEqual(shownFrame, frame);
    },
    next(tMs) {
      if (lastNextAt !== null && tMs > lastNextAt) sendPeriodMs = tMs - lastNextAt;
      lastNextAt = tMs;
      if (!pending || target === null || start === null || shownFrame === null) return null;
      let frame: Frame;
      if (fresh) {
        frame = target;
      } else {
        const u = clamp((tMs - lineStartAt) / intervalMs, 0, 1);
        const period = givenSendPeriodMs ?? sendPeriodMs;
        const passThrough = period !== null && intervalMs <= PASS_THROUGH_PERIODS * period;
        frame = u >= 1 || passThrough ? target : lerpFrame(start, target, u);
        if (framesEqual(frame, shownFrame)) return null; // nothing new to send yet
      }
      if (admit && !admit(frame, tMs)) return null; // held: the lamp keeps shown()
      fresh = false;
      if (framesEqual(frame, target)) {
        shownFrame = target;
        pending = false;
        return target;
      }
      shownFrame = frame;
      return frame;
    },
    shown: () => shownFrame,
    reset,
  };
}

/**
 * The frame on the per-channel straight line from `from` to `to` at `t` (0..1, clamped): every
 * segment channel and the brightness are rounded with Math.round, so a non-decreasing `t` gives a
 * monotonic series of integers. `kelvin` is `to.kelvin` at t === 1 (the lamp may use its white LEDs
 * for the final frame only), undefined in between. Segments `to` has and `from` lacks start at `to`.
 */
export function lerpFrame(from: Frame, to: Frame, t: number): Frame {
  const u = clamp(t, 0, 1);
  if (u >= 1) return { colors: to.colors.map((c) => ({ ...c })), brightness: to.brightness, kelvin: to.kelvin };
  const colors: RGB[] = to.colors.map((b, i) => {
    const a = from.colors[i] ?? b;
    return { r: step(a.r, b.r, u), g: step(a.g, b.g, u), b: step(a.b, b.b, u) };
  });
  return { colors, brightness: step(from.brightness, to.brightness, u), kelvin: undefined };
}

function step(a: number, b: number, u: number): number {
  return Math.round(a + (b - a) * u);
}

function framesEqual(a: Frame, b: Frame): boolean {
  if (a.brightness !== b.brightness || (a.kelvin ?? null) !== (b.kelvin ?? null)) return false;
  if (a.colors.length !== b.colors.length) return false;
  return a.colors.every((c, i) => c.r === b.colors[i].r && c.g === b.colors[i].g && c.b === b.colors[i].b);
}
