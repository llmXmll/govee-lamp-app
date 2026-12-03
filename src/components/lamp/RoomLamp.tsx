/**
 * RoomLamp (native): the H8076 standing in a corner room, the Red collection preview page's render,
 * drawn by one Skia runtime shader. The shader evaluates the page's per-pixel model (ray-cast
 * corner, per-segment light with the diffuser's lobe and a bounce term, the varnished floor's
 * Fresnel mirror, cool ambient, vignette, dither, filmic tone map) and then the lamp itself (foot,
 * pole, hot-core segments, bloom and haze, floor streak) from uniforms. The camera, the lamp's
 * screen geometry, the linear lights and the exposure come from roomLight.ts, shared with the web
 * renderer (RoomLamp.web.tsx), whose screenshot is the look's evidence.
 *
 * A player drives the lamp through `animatedFrame` on the UI thread: the uniforms derive from the
 * shared value, so a 20 fps frame stream never re-renders React.
 */
import { Canvas, Fill, Shader, Skia } from '@shopify/react-native-skia';
import { useEffect, useMemo, useState } from 'react';
import { PixelRatio, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Easing, ReduceMotion, useDerivedValue, useReducedMotion, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';

import { Colors, Motion, RoomLampArt } from '@/constants/theme';
import { useScreenFocused } from '@/hooks/useScreenFocused';
import { clamp, parseHex, toHex, type RGB } from '@/lib/color';

import { breatheAt, camera, exposureFor, glideFrom, lampGeometry, linearLights, MAX_SEGMENTS, segmentTerms, thumbExposure } from './roomLight';

export type RoomLampProps = {
  /** One colour per segment, index 0 = bottom; length = lamp.profile.segments (7, 14 or 15). */
  colors: RGB[];
  /** 0-100 */
  brightness: number;
  on: boolean;
  /** sm ≈ 72 x 92 (AI cards), md fills its width at 174:128 (program cards), lg fills its width at the hero's 361:432. */
  size?: 'sm' | 'md' | 'lg' | 'stage';
  /** Reanimated-driven frames (the player's output) applied on the UI thread, without re-rendering. */
  animatedFrame?: SharedValue<RGB[]>;
  /** thumb: the brightest channel is exposed to 0.9 (cards); stage: as the lamp is (the hero). Default by size. */
  exposure?: 'thumb' | 'stage';
  testID?: string;
};

/** Labels say this colour when the lamp is off (LampPreview's off gray). */
const OFF_HEX = toHex(parseHex(Colors.textFaint)!);
export { MAX_SEGMENTS };
/** The breathe is sampled at the mockup's 12 fps (and only redraws on a 1/40 step). */
const BREATHE_FPS = 12;

const byte = (hex: string): [number, number, number] => {
  const c = parseHex(hex)!;
  return [c.r / 255, c.g / 255, c.b / 255];
};
const f3 = (c: [number, number, number]) => `float3(${c.map((v) => v.toFixed(4)).join(', ')})`;

/**
 * The scene, in SkSL. Every constant matches roomLight.ts (ROOM, NORMAL, ALBEDO, TINT, JITTER,
 * AMBIENT) and the page's `createScene` / `drawLamp`. Coordinates are points; `dpr` makes hairlines
 * one device pixel. Uniform arrays and loops are ES2-style (constant bounds, `break` at n).
 */
export const ROOM_SKSL = `
uniform float2 res;      // picture size (pt)
uniform float3 F;        // camera forward, right, up and eye (roomLight.camera)
uniform float3 R;
uniform float3 U;
uniform float3 C;
uniform float tanH;      // half the vertical field of view, as a tangent
uniform float aspect;    // res.x / res.y
uniform float n;         // segment count (1..15)
uniform float dpr;       // device pixels per pt
uniform float expo;      // the room's exposure (roomLight.exposureFor); the lamp body uses L as it is
uniform float3 L[15];    // linear light per segment (brightness and thumb exposure applied), index 0 = bottom
uniform float4 lampY;    // lamp axis x, floor y, foot top y, pole top y (pt; roomLight.lampGeometry)
uniform float4 lampW;    // pole width, bar width, foot rx, foot ry (pt)
// Per-frame, per-segment terms toned once on the UI thread (roomLight.segmentTerms), 0..1 display:
uniform float3 bloom[15]; // bloom colour (zero for an unlit segment)
uniform float3 haze[15];  // haze colour
uniform float3 edge[15];  // the bar's edge colour
uniform float3 core[15];  // the bar's hot core
uniform float3 back[15];  // the pole's backlit edges
uniform float segY[16];   // screen y of the segment boundaries, bottom of segment 0 upward
uniform float3 streak;    // the floor streak's colour
uniform float3 rim;       // the foot rim's colour

const float ROOM = 2.4;
const float LX = 0.3;
const float LZ = 0.3;
const float SEG0 = 0.14;
const float SEG1 = 1.46;
const float KB = 0.1;
const float3 DIR = float3(-0.70710678, 0.0, -0.70710678); // the diffuser faces the corner

float lin2srgb(float y) { return y <= 0.0031308 ? y * 12.92 : 1.055 * pow(y, 1.0 / 2.4) - 0.055; }
// Filmic 1 - e^-x, then sRGB (0..1).
float3 tone3(float3 x) {
  float3 y = 1.0 - exp(-max(x, 0.0));
  return float3(lin2srgb(y.r), lin2srgb(y.g), lin2srgb(y.b));
}
// Direct view of an emitter: hot cores spill toward orange, not pink.
float3 toneRGB(float3 c, float spill) {
  float mx = max(c.r, max(c.g, c.b));
  if (mx > 1.0) { float s = (mx - 1.0) * spill; c += float3(s, 0.42 * s, 0.12 * s); }
  return tone3(c);
}

// First room surface along a ray: xyz and kind (0 left wall, 1 right wall, 2 floor, 3 ceiling; -1 none).
float4 hitRoom(float3 o, float3 d, bool noFloor) {
  float t = 1e9;
  float kind = -1.0;
  if (d.x < 0.0) { float u = -o.x / d.x; float y = o.y + u * d.y;
    if (o.z + u * d.z >= 0.0 && y >= 0.0 && y <= ROOM && u < t) { t = u; kind = 0.0; } }
  if (d.z < 0.0) { float u = -o.z / d.z; float y = o.y + u * d.y;
    if (o.x + u * d.x >= 0.0 && y >= 0.0 && y <= ROOM && u < t) { t = u; kind = 1.0; } }
  if (!noFloor && d.y < 0.0) { float u = -o.y / d.y;
    if (o.x + u * d.x >= 0.0 && o.z + u * d.z >= 0.0 && u < t) { t = u; kind = 2.0; } }
  if (d.y > 0.0) { float u = (ROOM - o.y) / d.y;
    if (o.x + u * d.x >= 0.0 && o.z + u * d.z >= 0.0 && u < t) { t = u; kind = 3.0; } }
  return float4(o + t * d, kind);
}
float3 normalOf(float k) { return k < 0.5 ? float3(1, 0, 0) : k < 1.5 ? float3(0, 0, 1) : k < 2.5 ? float3(0, 1, 0) : float3(0, -1, 0); }
float albedoOf(float k) { return k < 1.5 ? 0.82 : k < 2.5 ? 0.3 : 0.85; }
float3 tintOf(float k) { return k < 1.5 ? float3(1.0, 0.98, 0.95) : k < 2.5 ? float3(1.0, 0.74, 0.58) : float3(1.0, 1.0, 1.0); }

// All segments' light at a hit (albedo and weight w applied): direct through the diffuser's wide
// lobe (strongest toward the corner, nothing straight back), with distance and angle falloff, plus bounce.
float3 lightAt(float4 h, float w) {
  float3 nrm = normalOf(h.w);
  float a = albedoOf(h.w) * w;
  float segH = (SEG1 - SEG0) / n;
  float3 sum = float3(0.0);
  for (int i = 0; i < 15; i++) {
    if (float(i) >= n) break;
    float3 s = float3(LX - 0.018, SEG0 + (float(i) + 0.5) * segH, LZ - 0.018);
    float3 dv = h.xyz - s;
    float r2 = dot(dv, dv) + 0.003;
    float r = sqrt(r2);
    float inc = -dot(nrm, dv) / r;
    float direct = 0.0;
    if (inc > 0.0) { float lobe = (dot(dv, DIR) / r + 1.0) * 0.5; direct = pow(lobe, 1.6) * inc / r2; }
    sum += L[i] * (a * (direct + KB / (1.0 + r2 / 1.21)));
  }
  return sum * expo;
}
// One of the floor's jittered mirror rays (a soft, not a perfect, mirror of the walls).
float3 mirrorRay(float4 h, float3 d, float kr, float2 j) {
  float3 r = normalize(float3(d.x + j.x * 0.05, -d.y, d.z + j.y * 0.05));
  float4 h2 = hitRoom(float3(h.x, 0.0001, h.z), r, true);
  return h2.w < 0.0 ? float3(0.0) : lightAt(h2, kr);
}

// Screen y (pt) of a point on the lamp axis at height wy: the camera projection of roomLight.project.
float screenY(float wy) {
  float3 v = float3(LX, wy, LZ) - C;
  return (1.0 - dot(v, U) / dot(v, F) / tanH) * 0.5 * res.y;
}
// Height (m) on the lamp axis seen at screen y: screenY inverted.
float heightAt(float py) {
  float ys = (1.0 - 2.0 * py / res.y) * tanH;
  float3 p0 = float3(LX, 0.0, LZ) - C;
  return (dot(p0, U) - ys * dot(p0, F)) / (ys * F.y - U.y);
}
// The page's radial glow: stops 0:a, 0.3:0.42a, 0.65:0.1a, 1:0, in an rx x ry ellipse.
float glowAlpha(float2 p, float2 c, float rx, float ry, float a) {
  if (rx < 0.5 || a <= 0.002) return 0.0;
  if (abs(p.x - c.x) >= rx || abs(p.y - c.y) >= ry) return 0.0;
  float2 q = float2(p.x - c.x, (p.y - c.y) * rx / ry);
  float d = length(q) / rx;
  if (d >= 1.0) return 0.0;
  if (d < 0.3) return a * mix(1.0, 0.42, d / 0.3);
  if (d < 0.65) return a * mix(0.42, 0.1, (d - 0.3) / 0.35);
  return a * mix(0.1, 0.0, (d - 0.65) / 0.35);
}
// Coverage of a pt-box [lo, hi] by the pixel at v (antialiased by one device pixel).
float cover(float v, float lo, float hi, float px) {
  return clamp((v - lo) / px + 0.5, 0.0, 1.0) * clamp((hi - v) / px + 0.5, 0.0, 1.0);
}

// The lamp over the room (drawLamp): shadow, floor streak, foot, pole, segments, cap, blooms.
float3 drawLamp(float2 p, float3 rgb) {
  float x = lampY.x, floorY = lampY.y, baseY = lampY.z, topY = lampY.w;
  float pw = lampW.x, sw = lampW.y, rx = lampW.z, ry = lampW.w;
  float px = 1.0 / dpr;
  float hair = max(px, 1.0); // the page's max(1, dpr) device pixels: one point
  float segH = (SEG1 - SEG0) / n;
  // contact shadow under the foot
  { float2 q = float2(p.x - x, (p.y - floorY) * rx / ry);
    float sh = 0.6 * (1.0 - clamp(length(q) / (1.5 * rx), 0.0, 1.0));
    rgb *= 1.0 - sh; }
  // the bar's reflection in the varnished floor: one soft streak down from the foot (lighter)
  { float len = screenY(-(SEG0 + 0.4 * (SEG1 - SEG0))) - floorY;
    float rxs = sw * 1.6;
    if (len > 1.0 && p.y >= floorY) {
      float2 q = float2(p.x - x, (p.y - floorY) * rxs / len);
      float d = length(q) / rxs;
      float a = d < 0.5 ? mix(0.16, 0.05, d / 0.5) : d < 1.0 ? mix(0.05, 0.0, (d - 0.5) / 0.5) : 0.0;
      rgb += streak * a; } }
  // foot: a dark ellipse with a rim lit by the bottom segment
  { float e = length(float2((p.x - x) / rx, (p.y - baseY) / ry));
    float inside = clamp((1.0 - e) * min(rx, ry) / px + 0.5, 0.0, 1.0);
    rgb = mix(rgb, ${f3(byte(Colors.roomFoot))}, inside);
    float ring = 1.0 - clamp((abs(1.0 - e) * min(rx, ry) - 0.5 * hair) / px + 0.5, 0.0, 1.0);
    rgb = mix(rgb, max(rim, ${f3(byte(Colors.roomRim))}), 0.9 * ring); }
  // pole, backlit by the walls on both edges
  { float inPole = cover(p.x, x - pw * 0.5, x + pw * 0.5, px) * cover(p.y, topY, baseY, px);
    rgb = mix(rgb, ${f3(byte(Colors.roomPole))}, inPole); }
  float wy = heightAt(p.y);
  float fi = (wy - SEG0) / segH;
  int seg = int(floor(fi));
  bool inBar = fi >= 0.0 && fi < n;
  if (inBar) {
    // this segment's toned terms (a uniform array takes only a constant index: pick in a loop)
    float3 edgeC = float3(0.0), coreC = float3(0.0), backC = float3(0.0);
    for (int i = 0; i < 15; i++) { if (i == seg) { edgeC = edge[i]; coreC = core[i]; backC = back[i]; } }
    float edgeL = cover(p.x, x - pw * 0.5, x - pw * 0.5 + hair, px) + cover(p.x, x + pw * 0.5 - hair, x + pw * 0.5, px);
    rgb = mix(rgb, backC, 0.85 * clamp(edgeL, 0.0, 1.0));
    // the segments behind one frosted diffuser: edge colour plus a hot core, no gaps between them
    float inEdge = cover(p.x, x - sw * 0.5, x + sw * 0.5, px);
    float inCore = cover(p.x, x - sw * 0.22, x + sw * 0.22, px);
    rgb = mix(rgb, edgeC, inEdge);
    rgb = mix(rgb, coreC, inCore);
    // a faint dip where two segments meet (the diffuser blends them)
    int nearest = int(floor(fi + 0.5));
    if (nearest >= 1 && float(nearest) < n) {
      float boundary = 0.0;
      for (int i = 1; i < 15; i++) { if (i == nearest) boundary = segY[i]; }
      float dip = cover(p.y, boundary - 0.5 * hair, boundary + 0.25 * hair, px) * inEdge;
      rgb *= 1.0 - 0.25 * dip; }
  }
  // the cap on top of the pole
  { float inCap = cover(p.x, x - pw * 0.5 - px, x + pw * 0.5 + px, px) * cover(p.y, topY - pw * 0.4, topY + pw * 0.1, px);
    rgb = mix(rgb, ${f3(byte(Colors.roomCap))}, inCap); }
  // bloom around each segment, and haze: light scattered in the air around the bar (lighter).
  // Colours were toned once per frame; the glow falloff is tested before any colour work.
  for (int i = 0; i < 15; i++) {
    if (float(i) >= n) break;
    float y0 = segY[i];
    float y1 = segY[i + 1];
    float segPx = y0 - y1;
    float2 c = float2(x, (y0 + y1) * 0.5);
    float ab = glowAlpha(p, c, max(pw * 2.6, segPx * 1.3), segPx * 1.25, 0.55);
    if (ab > 0.0) rgb += bloom[i] * ab;
    float ah = glowAlpha(p, c, max(pw * 9.0, segPx * 4.5), segPx * 2.6, 0.1);
    if (ah > 0.0) rgb += haze[i] * ah;
  }
  return rgb;
}

half4 main(float2 p) {
  // the view ray through this pixel, and what it hits
  float sx = (p.x / res.x * 2.0 - 1.0) * tanH * aspect;
  float sy = (1.0 - p.y / res.y * 2.0) * tanH;
  float3 d = normalize(F + sx * R + sy * U);
  float4 h = hitRoom(C, d, false);
  float2 v = p / res - float2(0.5, 0.45);
  float vig = max(0.25, 1.0 - 0.9 * (v.x * v.x + v.y * v.y * 0.8));
  float3 col = float3(0.0);
  if (h.w >= 0.0) {
    float3 tn = tintOf(h.w);
    float a = albedoOf(h.w) * vig;
    float3 lit = lightAt(h, vig);
    if (h.w > 1.5 && h.w < 2.5) {
      // varnished floor: a soft mirror of the walls (Fresnel, five jittered rays)
      float fres = 0.04 + 0.96 * pow(1.0 - abs(d.y), 5.0);
      float kr = 0.9 * fres * vig / 5.0;
      lit += mirrorRay(h, d, kr, float2(0.0, 0.0)) + mirrorRay(h, d, kr, float2(1.0, 0.3)) + mirrorRay(h, d, kr, float2(-0.8, 0.7))
        + mirrorRay(h, d, kr, float2(0.3, -1.0)) + mirrorRay(h, d, kr, float2(-0.5, -0.6));
    }
    // faint cool night ambient so the room still reads when the lamp is dark
    float up = h.w > 2.5 ? 0.7 : 1.0 + 0.25 * min(1.0, h.y / ROOM);
    col = float3(0.0026, 0.003, 0.0043) * a * tn * up + tn * lit;
    // very bright spots bleach toward white
    float mx = max(col.r, max(col.g, col.b));
    if (mx > 1.4) { float s = (mx - 1.4) * 0.05; col += float3(s, 0.7 * s, 0.45 * s); }
  }
  float3 rgb = tone3(col);
  rgb += (fract(sin(dot(p, float2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0; // dither
  rgb = drawLamp(p, rgb);
  return half4(half3(clamp(rgb, 0.0, 1.0)), 1.0);
}
`;

let effect: ReturnType<typeof Skia.RuntimeEffect.Make> | undefined;
/** The compiled shader (once per app). */
function roomEffect() {
  if (effect === undefined) effect = Skia.RuntimeEffect.Make(ROOM_SKSL);
  return effect;
}

/** Linear lights padded to the shader's 15 triples. */
function padLights(lights: ArrayLike<number>): number[] {
  'worklet';
  const out = new Array<number>(MAX_SEGMENTS * 3).fill(0);
  for (let i = 0; i < lights.length && i < out.length; i++) out[i] = lights[i];
  return out;
}

export type RoomUniforms = ReturnType<typeof roomUniforms>;
/**
 * The shader's uniforms for one frame: the room's camera and exposure, the lamp's screen geometry,
 * the 15 linear lights (breathe applied) and the per-segment toned terms. A worklet: with a
 * player's `animatedFrame` this runs on the UI thread per frame, never in React.
 */
export function roomUniforms(input: {
  lights: ArrayLike<number>;
  breathe: number;
  n: number;
  cam: ReturnType<typeof camera>;
  geo: ReturnType<typeof lampGeometry>;
  width: number;
  height: number;
  aspect: number;
  dpr: number;
  expo: number;
}) {
  'worklet';
  const { lights, breathe, n, cam, geo, width, height, aspect, dpr, expo } = input;
  const L = padLights(lights);
  for (let i = 0; i < L.length; i++) L[i] *= breathe;
  const t = segmentTerms(L, n, geo);
  return {
    res: [width, height],
    F: cam.F,
    R: cam.R,
    U: cam.U,
    C: cam.C,
    tanH: cam.tanH,
    aspect,
    n,
    dpr,
    expo,
    L,
    lampY: [geo.x, geo.floorY, geo.base, geo.top],
    lampW: [geo.pole, geo.bar, geo.baseRx, geo.baseRy],
    bloom: t.bloom,
    haze: t.haze,
    edge: t.edge,
    core: t.core,
    back: t.back,
    segY: t.segY,
    streak: t.streak,
    rim: t.rim,
  };
}

/** Default size before the first layout (the hero's width). */
const DEFAULT_WIDTH = 361;

export function RoomLamp({ colors, brightness, on, size = 'md', animatedFrame, exposure, testID }: RoomLampProps) {
  const prefix = testID ?? 'lamp-preview';
  const n = Math.min(MAX_SEGMENTS, colors.length);
  const art = RoomLampArt[size];
  const fixed = 'width' in art;
  const aspect = fixed ? art.width / art.height : art.aspect;
  const [width, setWidth] = useState(fixed ? art.width : DEFAULT_WIDTH);
  const height = width / aspect;
  const dpr = PixelRatio.get();
  const reducedMotion = useReducedMotion();

  const cam = useMemo(() => camera(aspect), [aspect]);
  const geo = useMemo(() => lampGeometry(cam, n, width, height, 1), [cam, n, width, height]);
  const mode = exposure ?? (size === 'lg' || size === 'stage' ? 'stage' : 'thumb');
  // Thumbnail exposure scales the lamp's light itself (the page's addLight); the room's exposure is separate.
  const gain = mode === 'thumb' ? thumbExposure(colors, brightness) : 1;
  const expo = exposureFor(n, aspect);
  const lights = useMemo(() => padLights(linearLights(colors, brightness, on, gain)), [colors, brightness, on, gain]);
  const lit = on && brightness > 0 && lights.some((v) => v > 0);

  // Colour changes glide (Motion.gentle; Reduce Motion jumps) from wherever the last glide was.
  const from = useSharedValue(lights);
  const to = useSharedValue(lights);
  const blend = useSharedValue(1);
  useEffect(() => {
    from.value = glideFrom(from.value, to.value, blend.value);
    to.value = lights;
    blend.value = 0;
    blend.value = withTiming(1, { duration: Motion.gentle.duration, easing: Easing.inOut(Easing.quad), reduceMotion: ReduceMotion.System });
  }, [lights, from, to, blend]);

  // The mockup's slow breathe, sampled at 12 fps in 1/40 steps, only while lit and motion is allowed;
  // cleared on unmount (an off or dark lamp never animates). Only the big lamps (lg, stage) breathe,
  // and only while their screen is on view: a dozen card shaders redrawing 12 times a second each
  // was what made the iPhone's Library and Home lag. Cards still move with their program's frames.
  const focused = useScreenFocused();
  const breathes = size === 'lg' || size === 'stage';
  const breathe = useSharedValue(1);
  useEffect(() => {
    if (reducedMotion || !lit || !breathes || !focused) {
      breathe.value = 1;
      return;
    }
    const t0 = Date.now();
    const id = setInterval(() => {
      const k = breatheAt(Date.now() - t0);
      if (k !== breathe.value) breathe.value = k;
    }, 1000 / BREATHE_FPS);
    return () => clearInterval(id);
  }, [reducedMotion, lit, breathes, focused, breathe]);

  const uniforms = useDerivedValue(() => {
    const frame = animatedFrame?.value;
    const l = frame && frame.length > 0 ? linearLights(frame, brightness, on, gain) : glideFrom(from.value, to.value, blend.value);
    return roomUniforms({ lights: l, breathe: breathe.value, n, cam, geo, width, height, aspect, dpr, expo });
  });

  const onLayout = fixed
    ? undefined
    : (e: LayoutChangeEvent) => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 0 && w !== width) setWidth(w);
      };
  const source = roomEffect();

  return (
    <View
      testID={prefix}
      accessible
      accessibilityRole="image"
      accessibilityLabel={on ? `Lamp on, ${Math.round(clamp(brightness, 0, 100))}% brightness` : 'Lamp off'}
      onLayout={onLayout}
      style={[styles.root, fixed ? { width: art.width, height: art.height } : { alignSelf: 'stretch', aspectRatio: aspect }]}>
      {source ? (
        <Canvas style={styles.canvas} opaque>
          <Fill>
            <Shader source={source} uniforms={uniforms} />
          </Fill>
        </Canvas>
      ) : null}
      {colors.slice(0, n).map((c, i) => (
        <View key={i} testID={`${prefix}-seg-${i}`} accessibilityLabel={`Segment ${i + 1}, ${on ? toHex(c) : OFF_HEX}`} style={styles.hidden} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: Colors.roomBackdrop,
    overflow: 'hidden',
  },
  canvas: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  /** The segment labels for screen readers and tests: present, but not drawn over the picture. */
  hidden: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 1,
    height: 1,
    opacity: 0,
  },
});
