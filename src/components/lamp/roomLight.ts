/**
 * The corner-room light model behind RoomLamp: a port of the Red collection preview page's
 * `createScene` (docs/design/mockup.html carries the same code), parametrised by the segment count.
 *
 * A corner at night: two white walls meeting at x = 0 and z = 0, a dark varnished floor, a ceiling
 * at 2.4 m. The lamp stands 30 cm out of the corner on the room's diagonal; its segments face the
 * corner, so most light washes the walls. Light falls off with distance and angle, a bounce term
 * fills the room and the floor mirrors the walls faintly (Fresnel, jittered rays). Lighting is
 * linear in the segment colours, so `lightMatrix` precomputes a per-pixel weight per segment and
 * `shadeRoom` turns any lamp frame into an image as one weighted sum (the web renderer). The Skia
 * shader (RoomLamp.tsx) evaluates the same model per pixel on the GPU from the same `camera`,
 * `lampGeometry`, `linearLights` and `exposureFor`: keep the constants here and in the SkSL equal.
 *
 * Pure: no React Native imports.
 */
import type { RGB } from '@/lib/color';

export type Vec3 = [number, number, number];

/** Room and lamp measures in metres. */
export const ROOM = {
  size: 2.4,
  lampX: 0.3,
  lampZ: 0.3,
  lampH: 1.52,
  poleR: 0.022,
  /** The light bar spans heights seg0..seg1, split evenly between the segments. */
  seg0: 0.14,
  seg1: 1.46,
  /** Bounce light: a fraction of each segment's light that fills the room. */
  bounce: 0.1,
  /** The eye: 3 m out along the diagonal, 95 cm up. */
  eye: [3 * Math.SQRT1_2, 0.95, 3 * Math.SQRT1_2] as Vec3,
  /** Pixel-sum peak that maps to this linear value before the tone map. */
  exposureTarget: 2.8,
} as const;

/** The diffuser's forward direction: toward the corner. */
const DIR_X = -Math.SQRT1_2;
const DIR_Z = -Math.SQRT1_2;
/** Surface normals and albedo per surface kind: 0 left wall, 1 right wall, 2 floor, 3 ceiling. */
const NORMAL: Vec3[] = [
  [1, 0, 0],
  [0, 0, 1],
  [0, 1, 0],
  [0, -1, 0],
];
const ALBEDO = [0.82, 0.82, 0.3, 0.85];
/** Surface colour: warm white walls and ceiling, dark wood floor. */
const TINT: Vec3[] = [
  [1, 0.98, 0.95],
  [1, 0.98, 0.95],
  [1, 0.74, 0.58],
  [1, 1, 1],
];
/** Jitter of the floor's mirror rays (a soft, not a perfect, mirror). */
const JITTER: [number, number][] = [
  [0, 0],
  [1, 0.3],
  [-0.8, 0.7],
  [0.3, -1],
  [-0.5, -0.6],
];
/** Sub-pixel ray offsets used at surface edges. */
const SUB: [number, number][] = [
  [0.25, 0.25],
  [0.75, 0.25],
  [0.25, 0.75],
  [0.75, 0.75],
];
/** Faint cool night ambient (linear, per surface albedo) so the room still reads when the lamp is dark. */
const AMBIENT: Vec3 = [0.0026, 0.003, 0.0043];

// ---------- colour maths ----------

/** sRGB byte -> linear light. */
export const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const s = i / 255;
  LIN[i] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}
// Filmic curve 1 - e^-x, then sRGB, as one table indexed by sqrt(x) (fine steps in the dark).
const TONE_N = 4096;
const TONE_MAX = 10;
const TONE = new Float32Array(TONE_N + 1);
for (let k = 0; k <= TONE_N; k++) {
  const y = 1 - Math.exp(-TONE_MAX * (k / TONE_N) * (k / TONE_N));
  TONE[k] = 255 * (y <= 0.0031308 ? y * 12.92 : 1.055 * Math.pow(y, 1 / 2.4) - 0.055);
}
/** Linear light -> display byte (0-255, fractional) through the filmic curve. */
export function tone(x: number): number {
  if (!(x > 0)) return 0;
  if (x >= TONE_MAX) return TONE[TONE_N];
  return TONE[(Math.sqrt(x / TONE_MAX) * TONE_N) | 0];
}
/** Direct view of an emitter: linear light -> [r, g, b] bytes; hot cores spill toward orange, not pink. */
export function toneRGB(r: number, g: number, b: number, spill: number): [number, number, number] {
  const mx = Math.max(r, g, b);
  if (mx > 1) {
    const s = (mx - 1) * spill;
    r += s;
    g += 0.42 * s;
    b += 0.12 * s;
  }
  return [tone(r) | 0, tone(g) | 0, tone(b) | 0];
}
/** Deterministic noise in [0, 1) for pixel dither. */
export function hash01(n: number): number {
  let x = Math.imul((n | 0) ^ 0x5bd1e995, 0x27d4eb2d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x165667b1);
  x ^= x >>> 13;
  return (x >>> 0) / 4294967296;
}

// ---------- the lamp's light ----------

/** sRGB byte -> linear light, without the table: runs on the UI thread too. */
export function toLinear(byte: number): number {
  'worklet';
  const s = Math.min(255, Math.max(0, byte)) / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/**
 * Segment colours x brightness as linear light, n * 3 numbers (r, g, b per segment, 0 = bottom),
 * times `gain` (the exposure). Off, or brightness 0, is all zero. A worklet: the Skia shader's
 * uniforms derive from it on the UI thread when a player drives the lamp.
 */
export function linearLights(colors: RGB[], brightness: number, on: boolean, gain = 1): Float32Array {
  'worklet';
  const out = new Float32Array(colors.length * 3);
  if (!on) return out;
  const b = (gain * Math.min(100, Math.max(0, brightness))) / 100;
  if (b <= 0) return out;
  for (let s = 0; s < colors.length; s++) {
    const c = colors[s];
    out[s * 3] = b * toLinear(c.r);
    out[s * 3 + 1] = b * toLinear(c.g);
    out[s * 3 + 2] = b * toLinear(c.b);
  }
  return out;
}

/** Linear light -> display value 0..1 through the filmic curve, table-free: runs on the UI thread. */
export function tone01(x: number): number {
  'worklet';
  if (!(x > 0)) return 0;
  const y = 1 - Math.exp(-x);
  return y <= 0.0031308 ? y * 12.92 : 1.055 * Math.pow(y, 1 / 2.4) - 0.055;
}
/** `toneRGB` as 0..1 values, for the shader's uniforms (UI thread). */
export function toneRGB01(r: number, g: number, b: number, spill: number): [number, number, number] {
  'worklet';
  const mx = Math.max(r, g, b);
  if (mx > 1) {
    const s = (mx - 1) * spill;
    r += s;
    g += 0.42 * s;
    b += 0.12 * s;
  }
  return [tone01(r), tone01(g), tone01(b)];
}

/** The shader takes at most this many segments (the H8076 has 7, or 14 after Lamp Lab). */
export const MAX_SEGMENTS = 15;

/**
 * The per-frame, per-segment terms of the lamp body (the page's drawLamp colours), toned once per
 * frame instead of once per pixel: bloom and haze colours, the bar's edge and hot core, the pole's
 * backlit edges (15 RGB triples each, 0..1, unlit segments zero), the 16 segment boundaries on
 * screen (bottom of segment 0 upward; beyond n the top repeats), the floor streak's and the foot
 * rim's colour. `lights` is `linearLights(...)` (any length: missing segments are unlit, extra
 * ones ignored). A worklet.
 */
export function segmentTerms(lights: ArrayLike<number>, n: number, geo: LampGeometry) {
  'worklet';
  const bloom = new Array<number>(MAX_SEGMENTS * 3).fill(0);
  const haze = new Array<number>(MAX_SEGMENTS * 3).fill(0);
  const edge = new Array<number>(MAX_SEGMENTS * 3).fill(0);
  const core = new Array<number>(MAX_SEGMENTS * 3).fill(0);
  const back = new Array<number>(MAX_SEGMENTS * 3).fill(0);
  const count = Math.min(n, MAX_SEGMENTS, geo.seg.length);
  const put = (out: number[], i: number, c: [number, number, number]) => {
    out[i * 3] = c[0];
    out[i * 3 + 1] = c[1];
    out[i * 3 + 2] = c[2];
  };
  for (let i = 0; i < count; i++) {
    const r = i * 3 + 2 < lights.length ? lights[i * 3] : 0;
    const g = i * 3 + 2 < lights.length ? lights[i * 3 + 1] : 0;
    const b = i * 3 + 2 < lights.length ? lights[i * 3 + 2] : 0;
    put(edge, i, toneRGB01(r * 1.1 + 0.004, g * 1.1 + 0.004, b * 1.1 + 0.005, 0.15));
    put(core, i, toneRGB01(r * 2.2 + 0.006, g * 2.2 + 0.006, b * 2.2 + 0.007, 0.3));
    put(back, i, toneRGB01(r * 0.5, g * 0.5, b * 0.5, 0.1));
    if (r + g + b < 0.0005) continue; // the page skips the glow of an unlit segment
    put(bloom, i, toneRGB01(r * 0.9, g * 0.9, b * 0.9, 0.2));
    put(haze, i, toneRGB01(r * 0.5, g * 0.5, b * 0.5, 0.1));
  }
  const segY = new Array<number>(MAX_SEGMENTS + 1).fill(0);
  for (let i = 0; i <= MAX_SEGMENTS; i++) segY[i] = i < count ? geo.seg[i][0] : geo.seg[count - 1][1];
  const r0 = lights.length >= 3 ? lights[0] : 0;
  const g0 = lights.length >= 3 ? lights[1] : 0;
  const b0 = lights.length >= 3 ? lights[2] : 0;
  return {
    bloom,
    haze,
    edge,
    core,
    back,
    segY,
    streak: toneRGB01(r0 * 0.9, g0 * 0.9, b0 * 0.9, 0.2),
    rim: toneRGB01(r0 * 0.35, g0 * 0.35, b0 * 0.35, 0.2),
  };
}

/**
 * Where a new colour glide starts: the point the running glide (from -> to, at blend 0..1) had
 * reached, so a change mid-glide never jumps. Lengths may differ (segment count change): missing
 * values count as 0, and the result is as long as the longer input.
 */
export function glideFrom(from: ArrayLike<number>, to: ArrayLike<number>, blend: number): number[] {
  'worklet';
  const len = Math.max(from.length, to.length);
  const out = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    const a = i < from.length ? from[i] : 0;
    const b = i < to.length ? to[i] : 0;
    out[i] = a + (b - a) * blend;
  }
  return out;
}

/** The mockup's breathe: one swell per 4.2 s, 0.86 + 0.14 sin, quantised to 1/40 (a redraw only on a visible step). */
export const BREATHE_MS = 4200;
export function breatheAt(tMs: number): number {
  const k = 0.86 + 0.14 * Math.sin((tMs / BREATHE_MS) * Math.PI * 2);
  return Math.round(k * 40) / 40;
}

/** Thumbnail exposure as on the page: the brightest linear channel lands at 0.9, gaining at most 4x. */
export function thumbExposure(colors: RGB[], brightness: number): number {
  let mx = 0;
  for (const c of colors) mx = Math.max(mx, LIN[Math.min(255, Math.max(0, Math.round(c.r)))], LIN[Math.min(255, Math.max(0, Math.round(c.g)))], LIN[Math.min(255, Math.max(0, Math.round(c.b)))]);
  mx *= Math.min(100, Math.max(0, brightness)) / 100;
  return mx > 0 ? Math.min(4, 0.9 / mx) : 1;
}

// ---------- camera ----------

export type Camera = {
  /** Forward, right and up basis vectors and the eye. */
  F: Vec3;
  R: Vec3;
  U: Vec3;
  C: Vec3;
  /** Half the vertical field of view, as a tangent. */
  tanH: number;
  aspect: number;
};

function basis(theta: number): { F: Vec3; R: Vec3; U: Vec3 } {
  const C = ROOM.eye;
  const hx = ROOM.lampX - C[0];
  const hz = ROOM.lampZ - C[2];
  const hl = Math.hypot(hx, hz);
  const F: Vec3 = [(hx / hl) * Math.cos(theta), Math.sin(theta), (hz / hl) * Math.cos(theta)];
  const rl = Math.hypot(F[0], F[2]);
  const R: Vec3 = [-F[2] / rl, 0, F[0] / rl];
  const U: Vec3 = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
  return { F, R, U };
}

/** Screen-space y (in units of tanH) of a world point for a basis. */
function camY(b: { F: Vec3; U: Vec3 }, P: Vec3): number {
  const C = ROOM.eye;
  const v = [P[0] - C[0], P[1] - C[1], P[2] - C[2]];
  return (v[0] * b.U[0] + v[1] * b.U[1] + v[2] * b.U[2]) / (v[0] * b.F[0] + v[1] * b.F[1] + v[2] * b.F[2]);
}

/**
 * The camera that frames the corner for a picture of this aspect (width / height): the ceiling
 * corner near the top edge and the lamp's foot near the bottom, like the page.
 */
export function camera(aspect: number): Camera {
  const ceil: Vec3 = [0, ROOM.size, 0];
  const foot: Vec3 = [ROOM.lampX + 0.085, 0, ROOM.lampZ + 0.085];
  let lo = -0.4;
  let hi = 0.4;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    const b = basis(mid);
    if (camY(b, ceil) * 0.75 + camY(b, foot) * 0.84 > 0) lo = mid;
    else hi = mid;
  }
  const b = basis((lo + hi) / 2);
  return { ...b, C: ROOM.eye, tanH: camY(b, ceil) / 0.84, aspect };
}

/** World point -> [x, y, depth] in a W x H picture. */
export function project(cam: Camera, x: number, y: number, z: number, W: number, H: number): [number, number, number] {
  const v0 = x - cam.C[0];
  const v1 = y - cam.C[1];
  const v2 = z - cam.C[2];
  const zc = v0 * cam.F[0] + v1 * cam.F[1] + v2 * cam.F[2];
  const sx = (v0 * cam.R[0] + v1 * cam.R[1] + v2 * cam.R[2]) / (zc * cam.tanH * cam.aspect);
  const sy = (v0 * cam.U[0] + v1 * cam.U[1] + v2 * cam.U[2]) / (zc * cam.tanH);
  return [((sx + 1) / 2) * W, ((1 - sy) / 2) * H, zc];
}

// ---------- the lamp on screen ----------

export type LampGeometry = {
  /** The lamp axis (x) and where it meets the floor. */
  x: number;
  floorY: number;
  /** Centre of the foot's top face, and the top of the pole. */
  base: number;
  top: number;
  /** Pole width, light-bar width, the foot's ellipse radii (all in the picture's units). */
  pole: number;
  bar: number;
  baseRx: number;
  baseRy: number;
  /** Per segment [bottom y, top y] of the bar, and of its mirror image below the floor. */
  seg: [number, number][];
  refl: [number, number][];
  /** Hairline: one device pixel. */
  hair: number;
};

/** Where the lamp lands in a W x H picture (dpr = device pixels per unit, for the minimum widths). */
export function lampGeometry(cam: Camera, segments: number, W: number, H: number, dpr: number): LampGeometry {
  const { lampX: LX, lampZ: LZ } = ROOM;
  const segH = (ROOM.seg1 - ROOM.seg0) / segments;
  const axis = project(cam, LX, 0, LZ, W, H);
  const ppm = H / 2 / cam.tanH / axis[2];
  const pole = Math.max(7 * dpr, 2 * ROOM.poleR * ppm);
  const seg: [number, number][] = [];
  const refl: [number, number][] = [];
  for (let i = 0; i < segments; i++) {
    seg.push([project(cam, LX, ROOM.seg0 + i * segH, LZ, W, H)[1], project(cam, LX, ROOM.seg0 + (i + 1) * segH, LZ, W, H)[1]]);
    refl.push([project(cam, LX, -(ROOM.seg0 + i * segH), LZ, W, H)[1], project(cam, LX, -(ROOM.seg0 + (i + 1) * segH), LZ, W, H)[1]]);
  }
  return {
    x: axis[0],
    floorY: axis[1],
    base: project(cam, LX, 0.03, LZ, W, H)[1],
    top: project(cam, LX, ROOM.lampH, LZ, W, H)[1],
    pole,
    bar: Math.max(3 * dpr, pole * 0.7),
    baseRx: 0.12 * ppm,
    baseRy: Math.max(2 * dpr, 0.12 * ppm * Math.abs(cam.C[1] / Math.hypot(cam.C[0] - LX, cam.C[2] - LZ))),
    seg,
    refl,
    hair: Math.max(1, dpr),
  };
}

// ---------- the room, precomputed ----------

export type LightMatrix = {
  segments: number;
  width: number;
  height: number;
  /** width * height * segments: how much of segment i's light reaches pixel p (linear). */
  M: Float32Array;
  /** Per pixel: surface colour (r, g, b) and the night ambient (r, g, b, linear). */
  tint: Float32Array;
  ambient: Float32Array;
  /** Per pixel: dither in [-0.5, 0.5) and the surface kind at its centre (-1 = none). */
  dither: Float32Array;
  kind: Int8Array;
  /** The largest per-pixel sum of weights (what `exposureFor` normalises). */
  peak: number;
  camera: Camera;
};

type Hit = [number, number, number, number];

/** First room surface along a ray: [x, y, z, kind], or null. */
function hit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, noFloor: boolean): Hit | null {
  const S = ROOM.size;
  let t = Infinity;
  let kind = -1;
  if (dx < 0) {
    const u = -ox / dx;
    const y = oy + u * dy;
    if (oz + u * dz >= 0 && y >= 0 && y <= S && u < t) {
      t = u;
      kind = 0;
    }
  }
  if (dz < 0) {
    const u = -oz / dz;
    const y = oy + u * dy;
    if (ox + u * dx >= 0 && y >= 0 && y <= S && u < t) {
      t = u;
      kind = 1;
    }
  }
  if (!noFloor && dy < 0) {
    const u = -oy / dy;
    if (ox + u * dx >= 0 && oz + u * dz >= 0 && u < t) {
      t = u;
      kind = 2;
    }
  }
  if (dy > 0) {
    const u = (S - oy) / dy;
    if (ox + u * dx >= 0 && oz + u * dz >= 0 && u < t) {
      t = u;
      kind = 3;
    }
  }
  return kind < 0 ? null : [ox + t * dx, oy + t * dy, oz + t * dz, kind];
}

function unit(x: number, y: number, z: number): Vec3 {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

/**
 * Light from one segment (emitter at sx, sy, sz) reaching a surface point: direct light through the
 * diffuser's wide lobe (strongest toward the corner, nothing straight back) plus the bounce term.
 */
function light(sx: number, sy: number, sz: number, h: Hit): number {
  const dx = h[0] - sx;
  const dy = h[1] - sy;
  const dz = h[2] - sz;
  const r2 = dx * dx + dy * dy + dz * dz + 0.003;
  const r = Math.sqrt(r2);
  const n = NORMAL[h[3]];
  const inc = -(n[0] * dx + n[1] * dy + n[2] * dz) / r;
  let direct = 0;
  if (inc > 0) {
    const lobe = ((dx * DIR_X + dz * DIR_Z) / r + 1) / 2;
    direct = (Math.pow(lobe, 1.6) * inc) / r2;
  }
  return direct + ROOM.bounce / (1 + r2 / 1.21);
}

/**
 * Precomputes the room for `segments` lights as a width x height picture. Deterministic. Width and
 * height are the buffer's size (the web renderer draws at about a third of the CSS size and
 * upscales, like the page).
 */
export function lightMatrix(segments: number, width: number, height: number): LightMatrix {
  const cam = camera(width / height);
  const n = segments;
  const N = width * height;
  const M = new Float32Array(N * n);
  const tint = new Float32Array(N * 3);
  const ambient = new Float32Array(N * 3);
  const dither = new Float32Array(N);
  const kind = new Int8Array(N);
  const segH = (ROOM.seg1 - ROOM.seg0) / n;
  // emitters sit on the pole's corner-facing side
  const src = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    src[i * 3] = ROOM.lampX - 0.018;
    src[i * 3 + 1] = ROOM.seg0 + (i + 0.5) * segH;
    src[i * 3 + 2] = ROOM.lampZ - 0.018;
  }
  const C = cam.C;
  const viewRay = (px: number, py: number): Vec3 => {
    const sx = ((px / width) * 2 - 1) * cam.tanH * cam.aspect;
    const sy = (1 - (py / height) * 2) * cam.tanH;
    return unit(
      cam.F[0] + sx * cam.R[0] + sy * cam.U[0],
      cam.F[1] + sx * cam.R[1] + sy * cam.U[1],
      cam.F[2] + sx * cam.R[2] + sy * cam.U[2],
    );
  };
  const cast = (x: number, y: number): [Vec3, Hit | null] => {
    const d = viewRay(x, y);
    return [d, hit(C[0], C[1], C[2], d[0], d[1], d[2], false)];
  };
  const acc = new Float64Array(n);
  /** Surface response at one hit into acc (scaled by w), plus the varnished floor's soft mirror of the walls. */
  const gather = (h: Hit, d: Vec3, w: number) => {
    const a = ALBEDO[h[3]] * w;
    for (let i = 0; i < n; i++) acc[i] += a * light(src[i * 3], src[i * 3 + 1], src[i * 3 + 2], h);
    if (h[3] !== 2) return;
    const fres = 0.04 + 0.96 * Math.pow(1 - Math.abs(d[1]), 5);
    const kr = (0.9 * fres * w) / JITTER.length;
    for (const j of JITTER) {
      const r = unit(d[0] + j[0] * 0.05, -d[1], d[2] + j[1] * 0.05);
      const h2 = hit(h[0], 0.0001, h[2], r[0], r[1], r[2], true);
      if (!h2) continue;
      const a2 = kr * ALBEDO[h2[3]];
      for (let i = 0; i < n; i++) acc[i] += a2 * light(src[i * 3], src[i * 3 + 1], src[i * 3 + 2], h2);
    }
  };
  let peak = 0;
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const p = py * width + px;
      dither[p] = hash01(p * 7 + 13) - 0.5;
      const vx = (px + 0.5) / width - 0.5;
      const vy = (py + 0.5) / height - 0.45;
      const vig = Math.max(0.25, 1 - 0.9 * (vx * vx + vy * vy * 0.8));
      // Four sub-rays: light once where they all land on one surface, else average them (clean edges).
      const subs = SUB.map((o) => cast(px + o[0], py + o[1]));
      const k0 = subs[0][1] ? subs[0][1][3] : -1;
      const centre = cast(px + 0.5, py + 0.5);
      const samples = subs.every((s) => (s[1] ? s[1][3] : -1) === k0) ? [centre] : subs;
      kind[p] = centre[1] ? centre[1][3] : -1;
      const w = vig / samples.length;
      acc.fill(0);
      let tr = 0;
      let tg = 0;
      let tb = 0;
      let ar = 0;
      let ag = 0;
      let ab = 0;
      for (const [d, h] of samples) {
        if (!h) continue;
        gather(h, d, w);
        const tn = TINT[h[3]];
        const up = h[3] === 3 ? 0.7 : 1 + 0.25 * Math.min(1, h[1] / ROOM.size);
        const a = ALBEDO[h[3]] * w;
        tr += tn[0] / samples.length;
        tg += tn[1] / samples.length;
        tb += tn[2] / samples.length;
        ar += AMBIENT[0] * a * tn[0] * up;
        ag += AMBIENT[1] * a * tn[1] * up;
        ab += AMBIENT[2] * a * tn[2] * up;
      }
      let sum = 0;
      for (let i = 0; i < n; i++) {
        M[p * n + i] = acc[i];
        sum += acc[i];
      }
      tint[p * 3] = tr;
      tint[p * 3 + 1] = tg;
      tint[p * 3 + 2] = tb;
      ambient[p * 3] = ar;
      ambient[p * 3 + 1] = ag;
      ambient[p * 3 + 2] = ab;
      if (sum > peak) peak = sum;
    }
  }
  return { segments: n, width, height, M, tint, ambient, dither, kind, peak, camera: cam };
}

/** Reference buffer width for the exposure, so every size of one aspect exposes alike. */
const EXPOSURE_WIDTH = 48;
const exposures = new Map<string, number>();
/**
 * The exposure for a picture of this aspect with this many segments: the room's brightest pixel sum
 * (at a fixed reference resolution) lands at `ROOM.exposureTarget` before the tone map. Memoised.
 */
export function exposureFor(segments: number, aspect: number): number {
  const key = `${segments}:${Math.round(aspect * 100)}`;
  let e = exposures.get(key);
  if (e === undefined) {
    const h = Math.max(8, Math.round(EXPOSURE_WIDTH / aspect));
    const { peak } = lightMatrix(segments, EXPOSURE_WIDTH, h);
    e = peak > 0 ? ROOM.exposureTarget / peak : 1;
    exposures.set(key, e);
  }
  return e;
}

/**
 * Paints the room for one lamp frame: `lights` is `linearLights(...)` (segments * 3 numbers),
 * `exposure` from `exposureFor`, `out` is RGBA bytes of the matrix's size.
 */
/** shadeRoom's per-segment light, reused across calls (it runs for every painted frame). */
let shadeScratch = { r: new Float32Array(MAX_SEGMENTS), g: new Float32Array(MAX_SEGMENTS), b: new Float32Array(MAX_SEGMENTS) };

export function shadeRoom(m: LightMatrix, lights: Float32Array, exposure: number, out: Uint8ClampedArray): void {
  const n = m.segments;
  const N = m.width * m.height;
  if (shadeScratch.r.length < n) shadeScratch = { r: new Float32Array(n), g: new Float32Array(n), b: new Float32Array(n) };
  const { r: Lr, g: Lg, b: Lb } = shadeScratch;
  for (let i = 0; i < n; i++) {
    Lr[i] = lights[i * 3] * exposure;
    Lg[i] = lights[i * 3 + 1] * exposure;
    Lb[i] = lights[i * 3 + 2] * exposure;
  }
  const { M, tint, ambient, dither } = m;
  for (let p = 0, o = 0, q = 0; p < N; p++, o += 4, q += n) {
    let sr = 0;
    let sg = 0;
    let sb = 0;
    for (let i = 0; i < n; i++) {
      const w = M[q + i];
      sr += Lr[i] * w;
      sg += Lg[i] * w;
      sb += Lb[i] * w;
    }
    let r = ambient[p * 3] + tint[p * 3] * sr;
    let g = ambient[p * 3 + 1] + tint[p * 3 + 1] * sg;
    let b = ambient[p * 3 + 2] + tint[p * 3 + 2] * sb;
    // very bright spots bleach toward white, as the page does
    const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
    if (mx > 1.4) {
      const s = (mx - 1.4) * 0.05;
      r += s;
      g += 0.7 * s;
      b += 0.45 * s;
    }
    const dd = dither[p];
    out[o] = tone(r) + dd;
    out[o + 1] = tone(g) + dd;
    out[o + 2] = tone(b) + dd;
    out[o + 3] = 255;
  }
}
