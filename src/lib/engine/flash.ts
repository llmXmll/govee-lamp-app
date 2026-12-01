/**
 * Flash-rate measurement (pure), shared by the renderer tests and the player's frame limiter.
 *
 * A "swing" is one big change of the whole lamp's light on one channel: a run in one direction,
 * between two reversals, whose total change is at least `threshold` (0..1 scale). Small wiggles
 * inside a run do not split it, and changes smaller than the threshold never count. One flash is
 * two swings (up and back down), so WCAG 2.3.1's "at most 3 flashes in any second" is
 * FLASH_RULE.maxSwings = 6 swings per FLASH_RULE.windowMs.
 */
import type { Frame } from '../govee/types';

/** WCAG 2.3.1: at most 3 flashes in any second; one flash is two swings. */
export const FLASH_RULE = { windowMs: 1000, maxSwings: 6, threshold: 0.25 } as const;

/** Tolerance for floating-point error, so a change of exactly `threshold` counts. */
const EPSILON = 1e-9;

/** Whole-lamp light per channel, 0..1: the mean of channel / 255 over the segments, times brightness / 100. */
export function lampLevels(frame: Frame): { r: number; g: number; b: number } {
  const n = frame.colors.length;
  if (n === 0) return { r: 0, g: 0, b: 0 };
  let r = 0;
  let g = 0;
  let b = 0;
  for (const c of frame.colors) {
    r += c.r;
    g += c.g;
    b += c.b;
  }
  const scale = frame.brightness / 100 / (255 * n);
  return { r: r * scale, g: g * scale, b: b * scale };
}

/** How many swings of at least `threshold` the values make. */
export function countSwings(values: number[], threshold: number = FLASH_RULE.threshold): number {
  return swingEnds(values, threshold).length;
}

/** The most swings that complete inside any window of `windowMs` (samples in time order). */
export function maxSwingsInWindow(
  samples: { t: number; v: number }[],
  windowMs: number = FLASH_RULE.windowMs,
  threshold: number = FLASH_RULE.threshold,
): number {
  const times = swingEnds(
    samples.map((s) => s.v),
    threshold,
  ).map((i) => samples[i].t);
  let best = 0;
  let first = 0;
  for (let last = 0; last < times.length; last++) {
    while (times[last] - times[first] >= windowMs) first++;
    best = Math.max(best, last - first + 1);
  }
  return best;
}

/**
 * Indexes at which a swing completes, i.e. where a run first reaches `threshold` away from where
 * it started (a zigzag with `threshold` as both the size of a swing and the size of a reversal).
 */
function swingEnds(values: number[], threshold: number): number[] {
  const ends: number[] = [];
  if (values.length === 0) return ends;
  const size = threshold - EPSILON;
  let direction = 0; // +1 rising, -1 falling, 0 not known yet
  let low = values[0];
  let high = values[0];
  let extreme = values[0]; // furthest point of the current run
  for (let i = 1; i < values.length; i++) {
    const v = values[i];
    if (direction === 0) {
      low = Math.min(low, v);
      high = Math.max(high, v);
      if (v - low >= size) direction = 1;
      else if (high - v >= size) direction = -1;
      else continue;
      extreme = v;
      ends.push(i);
    } else if (direction > 0 ? v >= extreme : v <= extreme) {
      extreme = v;
    } else if (Math.abs(extreme - v) >= size) {
      direction = -direction;
      extreme = v;
      ends.push(i);
    }
  }
  return ends;
}
