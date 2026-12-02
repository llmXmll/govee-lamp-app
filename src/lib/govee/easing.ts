/**
 * Frame easing for the LAN transport (pure: no react-native, no expo, no store).
 *
 * The player hands the transport a frame every `intervalMs` (its tick); the transport sends at
 * `sendHz`, faster than that. Between two player frames every segment channel and the brightness
 * move in equal steps from the frame last sent towards the player's latest frame, arriving exactly
 * when the next player frame is due. So one lost datagram shows at most two eased steps, never a
 * jump, and every eased frame lies on the per-channel straight line between two frames the flash
 * limiter admitted, so easing adds no swing (pinned in easing.test.ts).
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

const DEFAULT_INTERVAL_MS = 100;
const MIN_INTERVAL_MS = 16;
const MAX_INTERVAL_MS = 2000;

/**
 * `intervalMs` is the time between the last two setTarget calls (clamped 16-2000 ms);
 * `defaultIntervalMs` (100) applies before the second target.
 */
export function createFrameEaser(o: { defaultIntervalMs?: number } = {}): FrameEaser {
  const defaultIntervalMs = clamp(o.defaultIntervalMs ?? DEFAULT_INTERVAL_MS, MIN_INTERVAL_MS, MAX_INTERVAL_MS);
  let target: Frame | null = null;
  /** What was shown when the target was set: the line's start. */
  let start: Frame | null = null;
  let shownFrame: Frame | null = null;
  let lastTargetAt = 0;
  let intervalMs = defaultIntervalMs;
  /** shown has not reached target yet (or the target was not sent at all yet). */
  let pending = false;

  const reset = () => {
    target = null;
    start = null;
    shownFrame = null;
    lastTargetAt = 0;
    intervalMs = defaultIntervalMs;
    pending = false;
  };

  return {
    setTarget(frame, tMs) {
      if (target !== null) intervalMs = clamp(tMs - lastTargetAt, MIN_INTERVAL_MS, MAX_INTERVAL_MS);
      lastTargetAt = tMs;
      target = frame;
      if (shownFrame === null || shownFrame.colors.length !== frame.colors.length) {
        // nothing to ease from: show the target at once
        shownFrame = frame;
        start = frame;
        pending = true;
        return;
      }
      start = shownFrame;
      pending = !framesEqual(shownFrame, frame);
    },
    next(tMs) {
      if (!pending || target === null || start === null) return null;
      const u = clamp((tMs - lastTargetAt) / intervalMs, 0, 1);
      const frame = u >= 1 ? target : lerpFrame(start, target, u);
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
