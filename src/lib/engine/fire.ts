/**
 * The fire effect's flame model (pure, deterministic, time-driven): a 1D column of heat over the
 * lamp's segments, read at any time without state, plus a blackbody colour ramp.
 *
 * How it burns. Heat enters at the base and is carried up the lamp while it cools, so a frame is
 * a heat profile falling from the base to the flame's reach. Three things move it:
 *  - Gusts, flares and lulls: one slow noise track scales the whole column (a lull sinks it, a
 *    gust lifts it) and a second, mostly quiet, track adds an occasional flare on top. The whole
 *    lamp breathes together, which is what the walls show.
 *  - Tongues: smooth value noise advected upward (its row is `(y - time / rise)`), so a feature
 *    born at the base rises through the segments and dies at the top: neighbouring segments share
 *    the same tongue (correlated flicker, not independent noise), and the tongues' amplitude
 *    grows with height, so the base is a steady core and the tips lick and die. Two octaves: a wide
 *    slow one (the flame's shape) and a narrow quick one (its licks), the quick one small enough
 *    never to make a swing by itself (flash limit, see render.ts).
 *  - Embers: a steady deep-red floor at the base, so the lamp never goes black where the fire is.
 * Diffusion is the noise's own smoothness (wavelengths of 1.6 and 3.8 segments); cooling is the
 * linear fall of heat with height.
 *
 * Colour: `blackbody(heat)` follows a glowing body from 1000 K (deep ember red, dim) through orange
 * and amber to 2700 K (pale yellow, the lamp's warm white) at full heat; brightness
 * (`flameLevel`) rises with heat but stays high enough at the cool end for the embers to show red. The 15-segment H8076 cannot drive its warm-white LEDs per segment, so the core
 * is the warm white's RGB match; a program's own palette can replace the ramp (sorted dim -> hot).
 *
 * No React Native imports.
 */
import { clamp, kelvinToRgb, type RGB } from '../color';

export interface FlameParams {
  /** Liveliness of the tongues and the size of flares, 0-1. */
  intensity: number;
  /** How far up the lamp the flames reach, 0-1 (1 = the whole lamp). */
  height: number;
  /** The steady ember glow at the base, 0-1. */
  ember: number;
  seed: number;
}

/** Clocks at speed 50, in ms (the renderer scales time by speed / 50). */
export const FLAME_CLOCK = {
  /** Gusts and lulls: the slow envelope of the whole column. */
  gustMs: 2600,
  /** Flares: a second slow track, mostly quiet, occasionally lifting the column. */
  flareMs: 1900,
  /** Wide tongues: how long their pattern takes to change, how long they take to rise one segment, their wavelength in segments. */
  shapeChangeMs: 3000,
  shapeRiseMs: 480,
  shapeWavelength: 3.8,
  /** Narrow licks: the same for the quick octave. */
  lickChangeMs: 700,
  lickRiseMs: 260,
  lickWavelength: 1.6,
} as const;

/** The coals: the lowest part of the column (as a fraction of it) sits at this heat and rises to the hottest zone above. */
const COAL_ZONE = 0.4;
const COAL_HEAT = 0.35;
/** Above this heat the profile bends softly toward 1 (never reaching it). */
const KNEE = 0.8;

/** The heat profile of the flame over m segments (0 = bottom) at `time` ms (speed-50 clock), each 0..1. */
export function flameHeat(p: FlameParams, m: number, time: number, out: Float64Array): void {
  const intensity = clamp(p.intensity, 0, 1);
  const height = clamp(p.height, 0, 1);
  const ember = clamp(p.ember, 0, 1);
  const seed = p.seed | 0;
  const c = FLAME_CLOCK;
  // gusts and lulls (0..1), and flares (mostly 0, up to 1 when the flare track peaks)
  const gust = noise1(seed ^ 0x1b873593, time / c.gustMs);
  const flare = smoothstep(clamp((noise1(seed ^ 0x3c6ef372, time / c.flareMs) - 0.6) / 0.4, 0, 1));
  const env = 0.6 + 0.4 * gust + (0.2 + 0.35 * intensity) * flare;
  // the column's reach now, in segments
  const reach = m * (0.2 + 0.8 * height);
  const column = reach * (0.78 + 0.32 * env);
  const lively = 0.3 + 0.7 * intensity;
  for (let j = 0; j < m; j++) {
    const y = j + 0.5;
    const u = y / column;
    const shape = noise2(seed, time / c.shapeChangeMs, (y - time / c.shapeRiseMs) / c.shapeWavelength) - 0.5;
    const lick = noise2(seed ^ 0x6a09e667, time / c.lickChangeMs, (y - time / c.lickRiseMs) / c.lickWavelength) - 0.5;
    // tongues grow with height up to the reach and die within half a column above it
    const taper = u <= 1 ? 0.25 + 0.75 * u : Math.max(0, 1 - (u - 1) * 2);
    const tongue = (shape * 0.75 + lick * 0.15 * lively) * taper;
    // coals at the base (red, steady), the hottest zone above them, then cooling toward the reach
    const body = u < COAL_ZONE ? COAL_HEAT + (1 - COAL_HEAT) * smoothstep(u / COAL_ZONE) : u < 1 ? 1 - Math.pow((u - COAL_ZONE) / (1 - COAL_ZONE), 2.5) : 0;
    // gusts and flares move the upper column more than the coals
    const envAt = 1 + (env - 1) * (0.45 + 0.55 * Math.min(1, u));
    let heat = envAt * body + tongue * lively;
    const emberHeat = ember * 0.4 * Math.pow(Math.max(0, 1 - y / m), 1.6);
    if (heat < emberHeat) heat = emberHeat;
    // a soft knee instead of a hard clip: a flare brightens the core without flattening it
    if (heat > KNEE) heat = KNEE + (1 - KNEE) * Math.tanh((heat - KNEE) / (1 - KNEE));
    out[j] = heat > 0 ? heat : 0;
  }
}

/** Deterministic noise in [0, 1): one mulberry32 step on a key mixed from seed, time bucket and index. */
export function hash01(seed: number, bucket: number, index: number): number {
  let x = ((seed ^ Math.imul(bucket | 0, 0x9e3779b1) ^ Math.imul(index | 0, 0x85ebca77)) + 0x6d2b79f5) | 0;
  x = Math.imul(x ^ (x >>> 15), x | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
}

/** Smooth 2D value noise in [0, 1]. */
export function noise2(seed: number, x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = smoothstep(x - xi);
  const near = hash01(seed, xi, yi) + (hash01(seed, xi + 1, yi) - hash01(seed, xi, yi)) * fx;
  const far = hash01(seed, xi, yi + 1) + (hash01(seed, xi + 1, yi + 1) - hash01(seed, xi, yi + 1)) * fx;
  return near + (far - near) * smoothstep(y - yi);
}

/** Smooth 1D value noise in [0, 1]: a fixed row of noise2 (callers mix the seed so no tongue shares it). */
export function noise1(seed: number, x: number): number {
  return noise2(seed, x, -7);
}

function smoothstep(x: number): number {
  return x * x * (3 - 2 * x);
}

// ---------------------------------------------------------------------------------------------
// Colour

const RAMP_STEPS = 64;
const RAMP: RGB[] = [];
for (let i = 0; i <= RAMP_STEPS; i++) RAMP.push(blackbodyExact(i / RAMP_STEPS));

/**
 * The colour of a glowing body at `heat` 0..1: 1000 K (deep red) to 2700 K (pale yellow), dimmer
 * when cooler. Channels 0-255, fractional. heat <= 0 is black.
 */
export function blackbody(heat: number): RGB {
  if (!(heat > 0)) return { r: 0, g: 0, b: 0 };
  const x = Math.min(heat, 1) * RAMP_STEPS;
  const i = Math.floor(x);
  if (i >= RAMP_STEPS) return RAMP[RAMP_STEPS];
  const f = x - i;
  const a = RAMP[i];
  const b = RAMP[i + 1];
  return { r: a.r + (b.r - a.r) * f, g: a.g + (b.g - a.g) * f, b: a.b + (b.b - a.b) * f };
}

/**
 * Brightness of the flame at `heat` 0..1 (a factor on the colour): flat at the cool end so the
 * embers glow a visible deep red, rising to 1 at full heat. Shared by the blackbody ramp and a
 * program's own palette.
 */
export function flameLevel(heat: number): number {
  return heat > 0 ? 0.25 + 0.75 * Math.sqrt(Math.min(heat, 1)) : 0;
}

function blackbodyExact(heat: number): RGB {
  if (heat <= 0) return { r: 0, g: 0, b: 0 };
  const k = kelvinToRgb(1000 + 1700 * heat);
  // the coolest embers run deeper red than the 1000 K fit, and the top leans pale yellow, not pink
  const level = flameLevel(heat);
  const redden = 0.25 + 0.75 * heat;
  return { r: k.r * level, g: k.g * level * redden, b: k.b * level * 0.8 };
}
