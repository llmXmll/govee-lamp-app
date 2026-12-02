/**
 * Flash-rate measurement and the player's frame limiter (pure), shared with the renderer tests.
 *
 * A "swing" is one big change of the whole lamp's light on one channel: a run in one direction,
 * between two reversals, whose total change is at least `threshold` (0..1 scale). Small wiggles
 * inside a run do not split it, and changes smaller than the threshold never count. One flash is
 * two swings (up and back down), so WCAG 2.3.1's "at most 3 flashes in any second" is
 * FLASH_RULE.maxSwings = 6 swings per FLASH_RULE.windowMs. A sample that is not a finite number
 * (NaN, Infinity) is skipped: it can neither make a swing nor hide the ones after it.
 */
import { kelvinToRgb } from '../color';
import type { Frame, LampState } from '../govee/types';

/** A flash rule: at most `maxSwings` swings of at least `threshold` (0..1) per channel in any `windowMs`. */
export type FlashRule = { windowMs: number; maxSwings: number; threshold: number };

/** WCAG 2.3.1: at most 3 flashes in any second; one flash is two swings. */
export const FLASH_RULE: Readonly<FlashRule> = { windowMs: 1000, maxSwings: 6, threshold: 0.25 };

/** Tolerance for floating-point error, so a change of exactly `threshold` counts. */
const EPSILON = 1e-9;

/** Whole-lamp light per channel, 0..1. */
export type Levels = { r: number; g: number; b: number };

const DARK: Levels = { r: 0, g: 0, b: 0 };

/**
 * Whole-lamp light per channel, 0..1: the mean of channel / 255 over the segments, times
 * brightness / 100. Each number is read as the lamp shows it (channels clamped to 0-255,
 * brightness to 0-100, NaN as 0), so the levels are finite for any frame.
 */
export function lampLevels(frame: Frame): Levels {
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

/** The part of the lamp state that decides what the lamp shows. */
export type LampLookState = Pick<LampState, 'on' | 'brightness' | 'color' | 'kelvin' | 'segments' | 'scene' | 'music'>;

/**
 * Whole-lamp light per channel (0..1) of a lamp state, as lampLevels reads a frame: a lamp that is
 * off is dark; otherwise segments ?? fill(color, or the kelvin white's RGB) scaled by brightness / 100
 * and, per segment, by `segmentBrightness[i]` / 100 (default 100). A scene or music on the lamp is
 * an opaque lit lamp: brightness / 100 on every channel (its real look is unknown).
 */
export function lampLevelsOfState(
  state: LampLookState,
  segmentCount: number,
  segmentBrightness?: readonly number[],
): Levels {
  if (!state.on) return DARK;
  const brightness = shown(state.brightness, 100) / 100;
  if (state.scene || state.music) return { r: brightness, g: brightness, b: brightness };
  const n = Number.isFinite(segmentCount) && segmentCount > 0 ? Math.floor(segmentCount) : 0;
  if (n === 0) return DARK;
  const fallback = state.color ?? (state.kelvin != null ? kelvinToRgb(state.kelvin) : null);
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < n; i++) {
    const c = state.segments?.[i] ?? fallback;
    if (!c) continue;
    const k = shown(segmentBrightness?.[i] ?? 100, 100) / 100;
    r += shown(c.r, 255) * k;
    g += shown(c.g, 255) * k;
    b += shown(c.b, 255) * k;
  }
  const scale = brightness / (255 * n);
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
  let run = NO_RUN;
  for (let i = 0; i < values.length; i++) {
    const next = stepRun(run, values[i], threshold);
    run = next.run;
    if (next.swing) ends.push(i);
  }
  return ends;
}

/** The swing detector's state on one channel: the run the level is on, between two reversals. */
interface Run {
  /** A finite value seen. */
  started: boolean;
  /** +1 rising, -1 falling, 0 not known yet (no threshold-sized change from the first value). */
  direction: number;
  low: number;
  high: number;
  /** Furthest point of the current run. */
  extreme: number;
}

const NO_RUN: Run = { started: false, direction: 0, low: 0, high: 0, extreme: 0 };

/**
 * Feeds one value to the swing detector: the run after it, and whether it completed a swing (the
 * run first reached `threshold` away from its start). A value that is not finite leaves the run as is.
 * The run is the lamp's physical level over time and is never replaced: an opaque look (a scene, a
 * music mode) is a sample of it too, at its brightness level (see admitOpaque), so a swing that spans
 * the look is counted when it completes, and never before.
 */
function stepRun(run: Run, v: number, threshold: number): { run: Run; swing: boolean } {
  const size = threshold - EPSILON;
  if (!Number.isFinite(v)) return { run, swing: false };
  if (!run.started) return { run: { started: true, direction: 0, low: v, high: v, extreme: v }, swing: false };
  if (run.direction === 0) {
    const low = Math.min(run.low, v);
    const high = Math.max(run.high, v);
    const direction = v - low >= size ? 1 : high - v >= size ? -1 : 0;
    return { run: { ...run, low, high, direction, extreme: v }, swing: direction !== 0 };
  }
  if (run.direction > 0 ? v >= run.extreme : v <= run.extreme) return { run: { ...run, extreme: v }, swing: false };
  if (Math.abs(run.extreme - v) >= size) return { run: { ...run, direction: -run.direction, extreme: v }, swing: true };
  return { run, swing: false };
}

export interface FlashLimiter {
  /**
   * Whether the lamp may show `frame` at `tMs` (one clock for the limiter's whole life). True also
   * records the frame as shown; false leaves no trace: the caller drops or delays the frame.
   */
  admit(frame: Frame, tMs: number): boolean;
  /**
   * The same for whole-lamp levels (e.g. lampLevelsOfState of what a step would leave). With
   * `force`, the change is recorded even when it breaks the rule (it goes to the lamp regardless:
   * nothing reaches the lamp unrecorded); the result still says whether it was within the rule.
   * `stillOpaque`: the change stays inside the scene or music the lamp is showing (its brightness
   * changes), so it is judged by its level but does not leave the look: the exit swing stays pending
   * until a change does. Leaving a look is counted exactly once, whatever happened inside it.
   */
  admitLevels(levels: Levels, tMs: number, force?: boolean, options?: AdmitOptions): boolean;
  /**
   * Whether showing `levels` now would count as a swing on some channel (a change that completes a
   * swing, or any change while an exit from an opaque look is pending); records nothing.
   */
  wouldSwing(levels: Levels): boolean;
  /**
   * Whether the lamp may switch to an opaque look (a scene, a music mode) at `tMs`: a lamp whose
   * real look is unknown, at `level` (brightness / 100) on every channel. True records it as a sample
   * of the physical run (a swing it completes counts) plus one full entry swing on every channel for
   * the look itself, and leaves one exit swing pending: the first change admitted after the look
   * records it on top of its own (a change into or out of a scene or music is a full swing; the record
   * takes the time of the first later value that differs from the exit value, or of the next look,
   * when that falls inside the window: the real move out of the look completes there). False
   * leaves no trace. `force` as for admitLevels.
   */
  admitOpaque(level: number, tMs: number, force?: boolean): boolean;
  /** The swings recorded per channel in the window ending at `tMs` (diagnostics and tests). */
  recorded(tMs: number): Levels;
  /** Forgets the shown frames. */
  reset(): void;
}

export interface AdmitOptions {
  /** The change keeps the lamp in the opaque look it shows (see admitLevels). */
  stillOpaque?: boolean;
}

type Channel = 'r' | 'g' | 'b';
const CHANNELS: Channel[] = ['r', 'g', 'b'];

/**
 * The player's frame limiter for animated programs, per channel of the whole-lamp level
 * (lampLevels; single segments may twinkle freely).
 *
 * Rule: a frame is admitted unless, on some channel, it would complete a swing (see countSwings)
 * when `rule.maxSwings` swings already completed within the trailing `rule.windowMs` of the frames
 * admitted so far, counted as maxSwingsInWindow does. The player asks only for frames it hands to
 * the lamp right away, so the judged history is exactly what the lamp and the preview showed.
 * Rejected frames leave no trace. A frame that completes no swing (within `rule.threshold` of the
 * current run, or further along it) is always admitted, so a run of rejections can never hold the
 * lamp on one frame for good: once the oldest swing leaves the window the next big change goes
 * through, and a program flashing faster than the rule is shown at exactly the rule's rate.
 *
 * `tMs` is one clock for the limiter's whole life (the player uses its absolute clock): the history
 * survives program switches and stops, so restarting or alternating programs is judged like any
 * other change, including the jump from the last frame shown to a new program's first one. Old
 * swings fall out of the window by time alone; nothing resets on play or stop.
 */
export function createFlashLimiter(rule: Readonly<FlashRule> = FLASH_RULE): FlashLimiter {
  let runs: Record<Channel, Run>;
  /** Times at which the admitted frames completed a swing, per channel, inside the window. */
  let ends: Record<Channel, number[]>;
  /**
   * Exit records whose time is not settled yet: the exit stands for the real move out of a look whose
   * real level is not its brightness, and that move completes with the first value out of the look
   * that differs from the exit value (a dim scene left at its real level moves only when the value
   * changes), or with the next look. Until then the record is dated at the exit and counts like any
   * other (it ages out of the window the same way); when the move completes inside the window the
   * record takes that time, so the swing is counted in every window it physically belongs to.
   */
  let exits: Record<Channel, { t: number; value: number }[]>;
  /** An opaque look was the last thing admitted: the next change out of it is a swing too. */
  let exitPending: boolean;
  const reset = () => {
    runs = { r: NO_RUN, g: NO_RUN, b: NO_RUN };
    ends = { r: [], g: [], b: [] };
    exits = { r: [], g: [], b: [] };
    exitPending = false;
  };
  reset();
  const inWindow = <T extends number | { t: number }>(items: T[], tMs: number) =>
    items.filter((it) => tMs - (typeof it === 'number' ? it : it.t) < rule.windowMs);
  const recent = (ch: Channel, tMs: number) => [...inWindow(ends[ch], tMs), ...inWindow(exits[ch], tMs).map((e) => e.t)];
  /** The real move the pending exits on `ch` stand for completes now: they take this time. */
  const settle = (ch: Channel, tMs: number) => {
    ends[ch] = [...inWindow(ends[ch], tMs), ...inWindow(exits[ch], tMs).map(() => tMs)];
    exits[ch] = [];
  };
  const wouldSwing = (levels: Levels): boolean =>
    exitPending || CHANNELS.some((ch) => stepRun(runs[ch], levels[ch], rule.threshold).swing);
  const admitLevels = (levels: Levels, tMs: number, force = false, options: AdmitOptions = {}): boolean => {
    const next = CHANNELS.map((ch) => stepRun(runs[ch], levels[ch], rule.threshold));
    const stillOpaque = options.stillOpaque === true;
    const exit = exitPending && !stillOpaque ? 1 : 0; // a change inside the look is not the exit
    // what the change adds per channel: the swing it completes, plus the exit from an opaque look
    const adds = next.map((n) => (n.swing ? 1 : 0) + exit);
    const blocked = CHANNELS.some((ch, i) => adds[i] > 0 && recent(ch, tMs).length + adds[i] > rule.maxSwings);
    if (blocked && !force) return false;
    CHANNELS.forEach((ch, i) => {
      runs[ch] = next[i].run;
      if (exits[ch].some((e) => e.value !== levels[ch])) settle(ch, tMs);
      ends[ch] = inWindow(ends[ch], tMs);
      exits[ch] = inWindow(exits[ch], tMs);
      if (next[i].swing) ends[ch].push(tMs);
      if (exit > 0) exits[ch].push({ t: tMs, value: levels[ch] });
    });
    if (!stillOpaque) exitPending = false;
    return !blocked;
  };
  return {
    admit: (frame, tMs) => admitLevels(lampLevels(frame), tMs),
    admitLevels,
    wouldSwing,
    admitOpaque(level, tMs, force = false) {
      const blocked = CHANNELS.some((ch) => recent(ch, tMs).length >= rule.maxSwings);
      if (blocked && !force) return false;
      for (const ch of CHANNELS) {
        const next = stepRun(runs[ch], level, rule.threshold); // the physical run goes on through the look
        runs[ch] = next.run;
        settle(ch, tMs); // a new look: the move out of the last one has completed
        ends[ch].push(tMs, ...(next.swing ? [tMs] : [])); // the entry swing, plus the one the level completes
      }
      exitPending = true; // and leaving the look will be one more
      return !blocked;
    },
    recorded: (tMs) => ({ r: recent('r', tMs).length, g: recent('g', tMs).length, b: recent('b', tMs).length }),
    reset,
  };
}

/**
 * The clock the limiter's callers share: monotonic where the platform has one, so a wall-clock leap
 * can neither age the window nor jump an animation. Only differences matter, never the offset.
 */
export function monotonicNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}
