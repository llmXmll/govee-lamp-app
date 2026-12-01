/**
 * Flash-rate measurement (pure), shared by the renderer tests and the player's frame limiter.
 *
 * A "swing" is one big change of the whole lamp's light on one channel: a run in one direction,
 * between two reversals, whose total change is at least `threshold` (0..1 scale). Small wiggles
 * inside a run do not split it, and changes smaller than the threshold never count. One flash is
 * two swings (up and back down), so WCAG 2.3.1's "at most 3 flashes in any second" is
 * FLASH_RULE.maxSwings = 6 swings per FLASH_RULE.windowMs. A sample that is not a finite number
 * (NaN, Infinity) is skipped: it can neither make a swing nor hide the ones after it.
 */
import type { Frame } from '../govee/types';

/** WCAG 2.3.1: at most 3 flashes in any second; one flash is two swings. */
export const FLASH_RULE = { windowMs: 1000, maxSwings: 6, threshold: 0.25 } as const;

/** Tolerance for floating-point error, so a change of exactly `threshold` counts. */
const EPSILON = 1e-9;

/**
 * Whole-lamp light per channel, 0..1: the mean of channel / 255 over the segments, times
 * brightness / 100. Each number is read as the lamp shows it (channels clamped to 0-255,
 * brightness to 0-100, NaN as 0), so the levels are finite for any frame.
 */
export function lampLevels(frame: Frame): { r: number; g: number; b: number } {
  const n = frame.colors.length;
  if (n === 0) return { r: 0, g: 0, b: 0 };
  let r = 0;
  let g = 0;
  let b = 0;
  for (const c of frame.colors) {
    r += shown(c.r, 255);
    g += shown(c.g, 255);
    b += shown(c.b, 255);
  }
  const scale = shown(frame.brightness, 100) / 100 / (255 * n);
  return { r: r * scale, g: g * scale, b: b * scale };
}

/** A number as the lamp shows it: clamped to 0..max, NaN as 0. */
function shown(value: number, max: number): number {
  return value > 0 ? Math.min(value, max) : 0;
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
  const usable = samples.filter((s) => Number.isFinite(s.t) && Number.isFinite(s.v));
  const times = swingEnds(
    usable.map((s) => s.v),
    threshold,
  ).map((i) => usable[i].t);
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
 * Values that are not finite are skipped.
 */
function swingEnds(values: number[], threshold: number): number[] {
  const ends: number[] = [];
  const size = threshold - EPSILON;
  let started = false; // a finite value seen
  let direction = 0; // +1 rising, -1 falling, 0 not known yet
  let low = 0;
  let high = 0;
  let extreme = 0; // furthest point of the current run
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    if (!started) {
      started = true;
      low = v;
      high = v;
      extreme = v;
    } else if (direction === 0) {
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
