/**
 * Light Program renderer (pure, deterministic): program + time -> one Frame.
 * Renders every effect in EFFECT_TYPES with layers (bottom first), per-layer segments, opacity,
 * blend modes, keyframes and "$param" references. Same inputs always give the same frame.
 *
 * Conventions (they implement the field descriptions in program.ts):
 * - An effect runs in its layer's own coordinates: local index 0 is the first segment the layer
 *   covers (the bottom of the lamp when `segments` is omitted).
 * - Timing: one cycle lasts 4000 * 50 / speed ms (speed 50 = 4 s, speed 0 = frozen). colorCycle
 *   makes one pass over durationMs at speed 50 (scaled by speed); keyframes follow durationMs as
 *   written. `loop: false` holds the last state of keyframes and colorCycle after one pass.
 * - Randomness (sparkle, fire, aurora) hashes seed + time bucket + segment: no Math.random/Date.
 * - Where an effect has nothing to draw (around a meteor or flame, a strobe when off, wave and chase
 *   without colors[1], segments past the end of colors) the layer below stays visible.
 * - Program brightness is returned as Frame.brightness (the lamp applies it); layer opacity and
 *   keyframe brightness scale colors. Frame.kelvin is set when the whole lamp shows exactly one
 *   white temperature taken from the program's colors.
 */
import {
  BLACK,
  WHITE,
  clamp,
  clampByte,
  hsvToRgb,
  luminance,
  parseColorValue,
  type ParsedColor,
  type RGB,
} from '../color';
import type { Frame } from '../govee/types';
import { EFFECT_TYPES, type Easing, type EffectType, type Layer, type ParamValues, type ProgramSpec } from './program';

/** Ranges of the numeric program fields: normalizeProgram clamps to them, the renderer applies them defensively. */
export const PROGRAM_RANGES = {
  /** speed, intensity, opacity, keyframe brightness */
  percent: { min: 0, max: 100 },
  brightness: { min: 1, max: 100 },
  fps: { min: 1, max: 30 },
  durationMs: { min: 500, max: 600_000 },
} as const;

/** Color used when an effect that needs colors has none. */
export const FALLBACK_COLOR = 'warmwhite';

const NEEDS_COLORS: ReadonlySet<EffectType> = new Set<EffectType>([
  'solid',
  'gradient',
  'breathe',
  'colorCycle',
  'wave',
  'chase',
  'meteor',
  'strobe',
]);

/** False for effects that ignore colors or bring their own (rainbow, fire, aurora, sparkle, segments, keyframes). */
export function effectNeedsColors(effect: EffectType): boolean {
  return NEEDS_COLORS.has(effect);
}

const DEFAULT_SPEED = 50;
const DEFAULT_INTENSITY = 50;
const DEFAULT_OPACITY = 100;
const DEFAULT_DURATION_MS = 10_000;
const DEFAULT_BRIGHTNESS = 100;
/** cycleMs = 4000 * 50 / speed. */
const CYCLE_MS_TIMES_SPEED = 4000 * 50;
/** Twinkle length of sparkle at speed 50. */
const SPARKLE_MS = 1000;
/** Fire at speed 50: how often the flicker changes, in ms. */
const FIRE_FLICKER_MS = 150;
/** Fire at speed 50: how long a flame tongue takes to rise one segment, in ms. */
const FIRE_RISE_MS = 170;

const EFFECTS: ReadonlySet<string> = new Set(EFFECT_TYPES);

type Direction = 'up' | 'down' | 'bounce';
type Blend = NonNullable<Layer['blend']>;
const BLENDS: ReadonlySet<string> = new Set<Blend>(['normal', 'add', 'multiply', 'screen', 'max']);

/** Everything a frame needs besides the layer being drawn. */
interface Ctx {
  program: ProgramSpec;
  params: ParamValues;
  /** ms since the program started, >= 0 */
  t: number;
  durationMs: number;
  loop: boolean;
  /** White temperatures used by this frame (to detect an all-white frame). */
  kelvins: ParsedColor[];
}

/** A layer's fields, resolved and clamped for this frame. */
interface LayerState {
  effect: EffectType;
  /** 0-100 */
  speed: number;
  /** 0-1 */
  intensity: number;
  direction: Direction;
  seed: number;
  /** Resolved colors (unusable ones skipped); empty only for effects that do not need colors. */
  palette: RGB[];
  layer: Layer;
}

/** Color channels 0-255 per segment. */
interface Channels {
  r: Float64Array;
  g: Float64Array;
  b: Float64Array;
}

/** Layer pixels in local coordinates: color plus coverage alpha 0-1. */
interface Pixels extends Channels {
  a: Float64Array;
}

type EffectRenderer = (s: LayerState, m: number, px: Pixels, ctx: Ctx) => void;

/** The program's colors at tMs (ms since it started) for segmentCount segments, bottom first. */
export function renderFrame(program: ProgramSpec, tMs: number, params: ParamValues, segmentCount: number): Frame {
  const n = Number.isFinite(segmentCount) && segmentCount > 0 ? Math.floor(segmentCount) : 0;
  const spec = (isObject(program) ? program : {}) as ProgramSpec;
  const ctx: Ctx = {
    program: spec,
    params: isObject(params) ? params : {},
    t: Number.isFinite(tMs) && tMs > 0 ? tMs : 0,
    durationMs: clamp(
      finiteOr(spec.durationMs, DEFAULT_DURATION_MS),
      PROGRAM_RANGES.durationMs.min,
      PROGRAM_RANGES.durationMs.max,
    ),
    loop: spec.loop !== false,
    kelvins: [],
  };

  const frame: Channels = { r: new Float64Array(n), g: new Float64Array(n), b: new Float64Array(n) };
  const px: Pixels = { r: new Float64Array(n), g: new Float64Array(n), b: new Float64Array(n), a: new Float64Array(n) };
  const layers: unknown[] = Array.isArray(spec.layers) ? spec.layers : [];
  layers.forEach((layer, index) => {
    if (isObject(layer)) drawLayer(layer as Layer, index, n, ctx, px, frame);
  });

  const colors: RGB[] = new Array(n);
  for (let i = 0; i < n; i++) {
    colors[i] = { r: clampByte(frame.r[i]), g: clampByte(frame.g[i]), b: clampByte(frame.b[i]) };
  }
  const brightness = Math.round(
    clamp(
      resolveNumber(spec.brightness, ctx, DEFAULT_BRIGHTNESS),
      PROGRAM_RANGES.brightness.min,
      PROGRAM_RANGES.brightness.max,
    ),
  );
  return { colors, brightness, kelvin: uniformKelvin(colors, ctx.kelvins) };
}

function drawLayer(layer: Layer, index: number, n: number, ctx: Ctx, px: Pixels, frame: Channels): void {
  const opacity = percent(layer.opacity, ctx, DEFAULT_OPACITY) / 100;
  if (opacity <= 0) return;
  const cover = coveredSegments(layer.segments, n);
  const m = cover ? cover.length : n;
  if (m === 0) return;

  const state = layerState(layer, index, ctx);
  px.a.fill(0);
  RENDERERS[state.effect](state, m, px, ctx);

  const blend: Blend = BLENDS.has(layer.blend as string) ? (layer.blend as Blend) : 'normal';
  for (let j = 0; j < m; j++) {
    const alpha = px.a[j] * opacity;
    if (!(alpha > 0)) continue;
    const i = cover ? cover[j] : j;
    frame.r[i] = composite(blend, frame.r[i], px.r[j], alpha);
    frame.g[i] = composite(blend, frame.g[i], px.g[j], alpha);
    frame.b[i] = composite(blend, frame.b[i], px.b[j], alpha);
  }
}

function composite(blend: Blend, below: number, layer: number, alpha: number): number {
  let mixed: number;
  switch (blend) {
    case 'add':
      mixed = Math.min(255, below + layer);
      break;
    case 'multiply':
      mixed = below * (layer / 255);
      break;
    case 'screen':
      mixed = 255 - (255 - below) * (1 - layer / 255);
      break;
    case 'max':
      mixed = Math.max(below, layer);
      break;
    default:
      mixed = layer;
  }
  return alpha >= 1 ? mixed : below + (mixed - below) * alpha;
}

/** Local -> lamp index map for `segments`, or null for the whole lamp. Invalid indexes are skipped. */
function coveredSegments(segments: unknown, n: number): number[] | null {
  if (!Array.isArray(segments)) return null;
  return segments.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < n);
}

function layerState(layer: Layer, index: number, ctx: Ctx): LayerState {
  let effect: EffectType = EFFECTS.has(layer.effect) ? layer.effect : 'solid';
  if (effect === 'keyframes' && usableKeyframes(layer.keyframes).length === 0) effect = 'colorCycle';
  const palette = effect === 'segments' ? [] : resolvePalette(layer.colors, ctx);
  if (palette.length === 0 && effectNeedsColors(effect)) palette.push(trackedColor(FALLBACK_COLOR, ctx) ?? WHITE);
  const direction: Direction = layer.direction === 'down' || layer.direction === 'bounce' ? layer.direction : 'up';
  return {
    effect,
    speed: percent(layer.speed, ctx, DEFAULT_SPEED),
    intensity: percent(layer.intensity, ctx, DEFAULT_INTENSITY) / 100,
    direction,
    seed: Number.isFinite(layer.seed) ? Math.floor(layer.seed as number) | 0 : Math.imul(index + 1, 0x2c1b3c6d),
    palette,
    layer,
  };
}

// ---------------------------------------------------------------------------------------------
// Effects. Each writes every local pixel 0..m-1 (color + alpha).

const RENDERERS: Record<EffectType, EffectRenderer> = {
  solid(s, m, px) {
    for (let j = 0; j < m; j++) put(px, j, s.palette[0]);
  },

  gradient(s, m, px, ctx) {
    const p = s.palette;
    const phase = cyclePhase(ctx.t, s.speed);
    if (m === 1) {
      ramp(px, 0, p, (p.length - 1) * triangle(phase));
      return;
    }
    // Moving gradients scroll a mirrored copy (first..last..first) so there is no seam; at phase 0
    // the lamp shows exactly first (bottom) .. last (top).
    const period = 2 * (m - 1);
    const shift = travel(phase, s.direction) * period;
    for (let j = 0; j < m; j++) {
      let x = mod(j - shift, period);
      if (x > m - 1) x = period - x;
      ramp(px, j, p, (x * (p.length - 1)) / (m - 1));
    }
  },

  rainbow(s, m, px, ctx) {
    const shift = travel(cyclePhase(ctx.t, s.speed), s.direction);
    for (let j = 0; j < m; j++) put(px, j, hsvToRgb({ h: 360 * (j / m - shift), s: 1, v: 1 }));
  },

  breathe(s, m, px, ctx) {
    // Brightest at the start of each breath, darkest halfway; the color changes at the darkest point.
    const cycle = cycleMs(s.speed);
    const phase = cyclePhase(ctx.t, s.speed);
    const breath = Number.isFinite(cycle) ? Math.floor(ctx.t / cycle + 0.5) : 0;
    const level = 1 - (s.intensity * (1 - Math.cos(2 * Math.PI * phase))) / 2;
    const c = s.palette[breath % s.palette.length];
    for (let j = 0; j < m; j++) put(px, j, c, 1, level);
  },

  colorCycle(s, m, px, ctx) {
    const p = s.palette;
    const loopMs = s.speed > 0 ? (ctx.durationMs * DEFAULT_SPEED) / s.speed : Infinity;
    const x = loopPosition(ctx.t / loopMs, ctx.loop) * p.length;
    const i = Math.floor(x);
    for (let j = 0; j < m; j++) {
      if (!ctx.loop && i >= p.length - 1) put(px, j, p[p.length - 1]);
      else blend2(px, j, p[i % p.length], p[(i + 1) % p.length], smoothstep(x - i));
    }
  },

  wave(s, m, px, ctx) {
    const shift = travel(cyclePhase(ctx.t, s.speed), s.direction);
    const [fg] = s.palette;
    const bg = s.palette.length > 1 ? s.palette[1] : null;
    for (let j = 0; j < m; j++) {
      const crest = (1 + Math.cos(2 * Math.PI * (j / m - shift))) / 2;
      const amount = 1 - s.intensity * (1 - crest);
      if (bg) blend2(px, j, bg, fg, amount);
      else put(px, j, fg, amount);
    }
  },

  chase(s, m, px, ctx) {
    const phase = cyclePhase(ctx.t, s.speed);
    const length = m <= 2 ? 1 : 1 + s.intensity * (m - 2);
    const [fg] = s.palette;
    const bg = s.palette.length > 1 ? s.palette[1] : null;
    const bounce = s.direction === 'bounce';
    const start = bounce ? triangle(phase) * Math.max(0, m - length) : phase * m;
    for (let j = 0; j < m; j++) {
      const k = s.direction === 'down' ? m - 1 - j : j;
      let cover = overlap(k, k + 1, start, start + length);
      if (!bounce) cover += overlap(k, k + 1, start - m, start - m + length);
      cover = Math.min(1, cover);
      if (bg) blend2(px, j, bg, fg, cover);
      else put(px, j, fg, cover);
    }
  },

  meteor(s, m, px, ctx) {
    // The head travels from below the lamp until the whole tail has left the top. Frozen (speed 0)
    // it sits about 70 % up so a meteor is visible.
    const tail = 2 + s.intensity * Math.max(0, m - 2);
    const span = m + 1 + tail;
    const start = Math.round(0.7 * m);
    const phase = cyclePhase(ctx.t, s.speed);
    let down = s.direction === 'down';
    let run = phase;
    if (s.direction === 'bounce') {
      down = phase >= 0.5;
      run = down ? 2 * phase - 1 : 2 * phase;
    }
    const head = mod(run * span + start, span);
    const [headColor] = s.palette;
    const tailColor = s.palette.length > 1 ? s.palette[1] : headColor;
    for (let j = 0; j < m; j++) {
      const k = down ? m - 1 - j : j;
      const level = meteorLevel(head - k - 1, head - k, tail);
      blend2(px, j, headColor, tailColor, clamp((head - k - 1.5) / tail, 0, 1), level);
    }
  },

  sparkle(s, m, px, ctx) {
    // colors[0] = background, colors[1..] = twinkle colors (default: white twinkles on black).
    const p = s.palette;
    const bg = p.length > 0 ? p[0] : BLACK;
    const chance = 0.03 + 0.7 * s.intensity;
    const time = scaledTime(ctx.t, s.speed);
    for (let j = 0; j < m; j++) {
      const x = (time + hash01(s.seed, -1, j) * SPARKLE_MS) / SPARKLE_MS;
      const slot = Math.floor(x);
      if (hash01(s.seed ^ 0x5bd1e995, slot, j) >= chance) {
        put(px, j, bg);
        continue;
      }
      const pick = p.length > 1 ? p[1 + Math.floor(hash01(s.seed ^ 0x27d4eb2f, slot, j) * (p.length - 1))] : WHITE;
      blend2(px, j, bg, pick, Math.sin(Math.PI * (x - slot)));
    }
  },

  fire(s, m, px, ctx) {
    // Palette sorted dim -> bright = cool -> hot, so either color order works.
    const heatRamp = [...(s.palette.length > 0 ? s.palette : FIRE_PALETTE)].sort((a, b) => luminance(a) - luminance(b));
    const time = scaledTime(ctx.t, s.speed);
    // Flame height (intensity) sways slowly; it reads its own row of the noise (y = -9).
    const height = m * (0.35 + 0.65 * s.intensity) * (0.9 + 0.2 * noise2(s.seed, time / 400, -9));
    for (let j = 0; j < m; j++) {
      const k = s.direction === 'down' ? m - 1 - j : j;
      const y = k + 0.5;
      // Smooth noise that drifts up the lamp: connected flame tongues, calm at the base, lively at the tips.
      const tongue = noise2(s.seed, time / FIRE_FLICKER_MS, (y - time / FIRE_RISE_MS) / 2.5) - 0.5;
      const heat = clamp(1 - y / height + tongue * 0.8 * (0.25 + 0.75 * Math.min(1, y / height)), 0, 1);
      if (heat <= 0) {
        put(px, j, BLACK, 0);
        continue;
      }
      ramp(px, j, heatRamp, heat * (heatRamp.length - 1));
      px.a[j] = Math.min(1, heat / 0.2);
    }
  },

  strobe(s, m, px, ctx) {
    // A flash every cycle / 6 (speed 100 -> 3 per second at most); half on, half off.
    const period = cycleMs(s.speed) / 6;
    const on = !Number.isFinite(period) || ctx.t % period < period / 2;
    for (let j = 0; j < m; j++) put(px, j, s.palette[0], on ? 1 : 0);
  },

  aurora(s, m, px, ctx) {
    const p = s.palette.length > 0 ? s.palette : AURORA_PALETTE;
    const sec = scaledTime(ctx.t, s.speed) / 1000;
    const phases = [0, 1, 2, 3].map((i) => hash01(s.seed, i, -2) * 2 * Math.PI);
    for (let j = 0; j < m; j++) {
      const y = (s.direction === 'down' ? m - 1 - j : j) / m;
      const hue =
        0.5 +
        0.3 * Math.sin(2 * Math.PI * (0.9 * y + 0.05 * sec) + phases[0]) +
        0.2 * Math.sin(2 * Math.PI * (1.7 * y - 0.08 * sec) + phases[1]);
      const glow =
        0.25 +
        0.75 *
          (0.5 + 0.5 * Math.sin(2 * Math.PI * (1.3 * y + 0.11 * sec) + phases[2])) *
          (0.75 + 0.25 * Math.sin(2 * Math.PI * (2.9 * y - 0.17 * sec) + phases[3]));
      const x = mod(hue * p.length, p.length);
      const i = Math.floor(x);
      blend2(px, j, p[i % p.length], p[(i + 1) % p.length], x - i, 1, glow);
    }
  },

  segments(s, m, px, ctx) {
    const colors: unknown[] = Array.isArray(s.layer.colors) ? s.layer.colors : [];
    for (let j = 0; j < m; j++) {
      if (j >= colors.length) put(px, j, BLACK, 0);
      else put(px, j, trackedColor(colors[j], ctx) ?? BLACK);
    }
  },

  keyframes(s, m, px, ctx) {
    const frames = usableKeyframes(s.layer.keyframes);
    const u = loopPosition(ctx.t / ctx.durationMs, ctx.loop);
    let prev: KeyframeLike | null = null;
    let next: KeyframeLike | null = null;
    let first = frames[0];
    let last = frames[0];
    for (const f of frames) {
      if (f.at <= u && (!prev || f.at >= prev.at)) prev = f;
      if (f.at > u && (!next || f.at < next.at)) next = f;
      if (f.at < first.at) first = f;
      if (f.at >= last.at) last = f;
    }
    let from: KeyframeLike;
    let to: KeyframeLike;
    let k = 0;
    if (ctx.loop) {
      // Before the first keyframe we come from the last one of the previous loop; after the last
      // one we head for the first one of the next loop.
      from = prev ?? last;
      to = next ?? first;
      const fromAt = prev ? from.at : from.at - 1;
      const toAt = next ? to.at : to.at + 1;
      k = ease(from.easing, toAt > fromAt ? clamp((u - fromAt) / (toAt - fromAt), 0, 1) : 0);
    } else {
      // Hold the first keyframe until it starts and the last one once it is reached.
      from = prev ?? first;
      to = prev && next ? next : from;
      if (to !== from) k = ease(from.easing, (u - from.at) / (to.at - from.at));
    }
    const a = resolvePalette(from.colors, ctx);
    const b = resolvePalette(to.colors, ctx);
    const level = (from.brightness + (to.brightness - from.brightness) * k) / 100;
    for (let j = 0; j < m; j++) {
      const ca = spread(a, j, m);
      const cb = spread(b, j, m);
      blend2(px, j, ca, cb, k, 1, level);
    }
  },
};

const FIRE_PALETTE: RGB[] = rgbList(['#5c0400', '#c81a00', '#ff5400', '#ff9a1a', '#ffd25a']);
const AURORA_PALETTE: RGB[] = rgbList(['#00ff9a', '#00d1b2', '#2f80ff', '#7b3dff']);

// ---------------------------------------------------------------------------------------------
// Keyframes

interface KeyframeLike {
  at: number;
  colors: unknown[];
  brightness: number;
  easing: unknown;
}

function usableKeyframes(value: unknown): KeyframeLike[] {
  if (!Array.isArray(value)) return [];
  const out: KeyframeLike[] = [];
  for (const k of value) {
    if (!isObject(k) || !Number.isFinite(k.at) || !Array.isArray(k.colors)) continue;
    out.push({
      at: clamp(k.at as number, 0, 1),
      colors: k.colors,
      brightness: clamp(finiteOr(k.brightness, 100), PROGRAM_RANGES.percent.min, PROGRAM_RANGES.percent.max),
      easing: k.easing,
    });
  }
  return out;
}

function ease(easing: unknown, x: number): number {
  switch (easing as Easing) {
    case 'linear':
      return x;
    case 'easeIn':
      return x * x;
    case 'easeOut':
      return 1 - (1 - x) * (1 - x);
    case 'step':
      return 0;
    default:
      return smoothstep(x);
  }
}

/** Keyframe colors over the layer: one color fills it, several spread bottom -> top. */
function spread(colors: RGB[], j: number, m: number): RGB {
  if (colors.length === 0) return BLACK;
  if (colors.length === 1 || m === 1) return colors[0];
  const x = (j * (colors.length - 1)) / (m - 1);
  const i = Math.min(Math.floor(x), colors.length - 2);
  const f = x - i;
  if (f <= 0) return colors[i];
  if (f >= 1) return colors[i + 1];
  const a = colors[i];
  const b = colors[i + 1];
  return { r: a.r + (b.r - a.r) * f, g: a.g + (b.g - a.g) * f, b: a.b + (b.b - a.b) * f };
}

// ---------------------------------------------------------------------------------------------
// Pixels

/** Sets pixel j to color c times level, with coverage alpha. */
function put(px: Pixels, j: number, c: RGB, alpha = 1, level = 1): void {
  px.r[j] = c.r * level;
  px.g[j] = c.g * level;
  px.b[j] = c.b * level;
  px.a[j] = alpha;
}

/** Sets pixel j to a mix from a (t = 0) to b (t = 1), times level, with coverage alpha. */
function blend2(px: Pixels, j: number, a: RGB, b: RGB, t: number, alpha = 1, level = 1): void {
  px.r[j] = (a.r + (b.r - a.r) * t) * level;
  px.g[j] = (a.g + (b.g - a.g) * t) * level;
  px.b[j] = (a.b + (b.b - a.b) * t) * level;
  px.a[j] = alpha;
}

/** Pixel j from a palette ramp at position x (0 = first color, length - 1 = last). */
function ramp(px: Pixels, j: number, p: RGB[], x: number): void {
  const last = p.length - 1;
  if (x <= 0 || last <= 0) put(px, j, p[0]);
  else if (x >= last) put(px, j, p[last]);
  else {
    const i = Math.floor(x);
    blend2(px, j, p[i], p[i + 1], x - i);
  }
}

/** Average brightness of a meteor over [a, b] (distance behind the head): 1 for the head, then a fading tail. */
function meteorLevel(a: number, b: number, tail: number): number {
  let sum = Math.max(0, Math.min(b, 1) - Math.max(a, 0));
  const lo = Math.max(a, 1);
  const hi = Math.min(b, 1 + tail);
  if (hi > lo) {
    const integral = (x: number) => -(tail / 3) * Math.pow(1 - (x - 1) / tail, 3);
    sum += integral(hi) - integral(lo);
  }
  return sum / (b - a);
}

// ---------------------------------------------------------------------------------------------
// Time and randomness

function cycleMs(speed: number): number {
  return speed > 0 ? CYCLE_MS_TIMES_SPEED / speed : Infinity;
}

/** Position 0..1 in the current cycle; 0 when frozen. */
function cyclePhase(t: number, speed: number): number {
  const cycle = cycleMs(speed);
  return Number.isFinite(cycle) ? (t % cycle) / cycle : 0;
}

/** Elapsed ms as if running at speed 50 (0 when frozen). */
function scaledTime(t: number, speed: number): number {
  return (t * speed) / DEFAULT_SPEED;
}

/** How far a pattern has moved (in cycles) for a direction. */
function travel(phase: number, direction: Direction): number {
  if (direction === 'down') return -phase;
  if (direction === 'bounce') return triangle(phase);
  return phase;
}

/** 0 -> 1 -> 0 over one cycle. */
function triangle(phase: number): number {
  return phase < 0.5 ? 2 * phase : 2 - 2 * phase;
}

/** Position 0..1 in a loop: wraps when looping, stops at 1 otherwise. */
function loopPosition(loops: number, loop: boolean): number {
  if (!Number.isFinite(loops)) return 0;
  return loop ? loops - Math.floor(loops) : Math.min(loops, 1);
}

function smoothstep(x: number): number {
  return x * x * (3 - 2 * x);
}

function overlap(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

function mod(x: number, m: number): number {
  return ((x % m) + m) % m;
}

/** Deterministic noise in [0, 1): one mulberry32 step on a key mixed from seed, time bucket and index. */
function hash01(seed: number, bucket: number, index: number): number {
  let x = ((seed ^ Math.imul(bucket | 0, 0x9e3779b1) ^ Math.imul(index | 0, 0x85ebca77)) + 0x6d2b79f5) | 0;
  x = Math.imul(x ^ (x >>> 15), x | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
}

/** Smooth 2D value noise in [0, 1]. */
function noise2(seed: number, x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = smoothstep(x - xi);
  const near = hash01(seed, xi, yi) + (hash01(seed, xi + 1, yi) - hash01(seed, xi, yi)) * fx;
  const far = hash01(seed, xi, yi + 1) + (hash01(seed, xi + 1, yi + 1) - hash01(seed, xi, yi + 1)) * fx;
  return near + (far - near) * smoothstep(y - yi);
}

// ---------------------------------------------------------------------------------------------
// Values, params and colors

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function finiteOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** A finite number from a number or a numeric string, else null. */
function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '' && !v.startsWith('$')) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function paramValue(ctx: Ctx, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(ctx.params, key) ? ctx.params[key] : undefined;
}

function paramDefault(ctx: Ctx, key: string): unknown {
  const params: unknown[] = Array.isArray(ctx.program.params) ? ctx.program.params : [];
  for (const p of params) if (isObject(p) && p.key === key) return p.default;
  return undefined;
}

/** A NumValue: a number, or "$key" read from params, then the param's default, then `fallback`. */
function resolveNumber(value: unknown, ctx: Ctx, fallback: number): number {
  if (typeof value === 'string' && value.startsWith('$')) {
    const key = value.slice(1);
    return toNumber(paramValue(ctx, key)) ?? toNumber(paramDefault(ctx, key)) ?? fallback;
  }
  return toNumber(value) ?? fallback;
}

function percent(value: unknown, ctx: Ctx, fallback: number): number {
  return clamp(resolveNumber(value, ctx, fallback), PROGRAM_RANGES.percent.min, PROGRAM_RANGES.percent.max);
}

const parsedColors = new Map<string, ParsedColor | null>();

function parseLiteral(v: unknown): ParsedColor | null {
  if (typeof v !== 'string' || v.startsWith('$')) return null;
  let parsed = parsedColors.get(v);
  if (parsed === undefined) {
    if (parsedColors.size > 512) parsedColors.clear();
    parsed = parseColorValue(v);
    parsedColors.set(v, parsed);
  }
  return parsed;
}

/** A ColorValue ("$key" read from params, then the param's default); remembers white temperatures. */
function trackedColor(value: unknown, ctx: Ctx): RGB | null {
  let parsed: ParsedColor | null = null;
  if (typeof value === 'string' && value.startsWith('$')) {
    const key = value.slice(1);
    parsed = parseLiteral(paramValue(ctx, key)) ?? parseLiteral(paramDefault(ctx, key));
  } else {
    parsed = parseLiteral(value);
  }
  if (!parsed) return null;
  if (parsed.kelvin !== null) ctx.kelvins.push(parsed);
  return parsed.rgb;
}

/** Usable colors of a list, in order (unusable entries skipped). */
function resolvePalette(colors: unknown, ctx: Ctx): RGB[] {
  const out: RGB[] = [];
  if (!Array.isArray(colors)) return out;
  for (const c of colors) {
    const rgb = trackedColor(c, ctx);
    if (rgb) out.push(rgb);
  }
  return out;
}

function rgbList(hexes: string[]): RGB[] {
  return hexes.map((h) => parseColorValue(h)?.rgb ?? BLACK);
}

/** The white temperature when every segment shows exactly that white, else null. */
function uniformKelvin(colors: RGB[], kelvins: ParsedColor[]): number | null {
  if (colors.length === 0 || kelvins.length === 0) return null;
  const [c] = colors;
  for (const x of colors) if (x.r !== c.r || x.g !== c.g || x.b !== c.b) return null;
  for (const k of kelvins) if (k.rgb.r === c.r && k.rgb.g === c.g && k.rgb.b === c.b) return k.kelvin;
  return null;
}
