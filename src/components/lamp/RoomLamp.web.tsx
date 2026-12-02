/**
 * RoomLamp (web): the Red collection preview page's renderer, ported. The room is precomputed once
 * per picture size and segment count (roomLight.lightMatrix, cached across lamps like the page's
 * per-size scenes), every frame is one weighted sum (shadeRoom) into a small buffer that is
 * upscaled, and the lamp is drawn over it with canvas 2D (the page's drawLamp). Playwright e2e and
 * the web demo show the same look as the native Skia shader (RoomLamp.tsx), which shares the
 * camera, geometry, lights and exposure from roomLight.ts.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useAnimatedReaction, useReducedMotion, type SharedValue } from 'react-native-reanimated';

import { Colors, RoomLampArt } from '@/constants/theme';
import { clamp, parseHex, toHex, type RGB } from '@/lib/color';

import { breatheAt, exposureFor, lampGeometry, lightMatrix, linearLights, MAX_SEGMENTS, shadeRoom, thumbExposure, toneRGB, type LampGeometry, type LightMatrix } from './roomLight';

export type RoomLampProps = {
  colors: RGB[];
  brightness: number;
  on: boolean;
  size?: 'sm' | 'md' | 'lg' | 'stage';
  animatedFrame?: SharedValue<RGB[]>;
  exposure?: 'thumb' | 'stage';
  testID?: string;
};

const OFF_HEX = toHex(parseHex(Colors.textFaint)!);
export { MAX_SEGMENTS };
/** Redraw rate of the breathe (the page's 12 fps). */
const BREATHE_FPS = 12;
/** The buffer is this much smaller than the CSS size, and at most this many pixels (the page's numbers). */
const BUFFER_SCALE = 2.2;
const BUFFER_MAX = 52000;
const DEFAULT_WIDTH = 361;

const hex2 = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
/** A CSS colour from bytes and an alpha (0-1), as #rrggbbaa. */
const css = (c: readonly [number, number, number], a = 1) => `#${hex2(c[0])}${hex2(c[1])}${hex2(c[2])}${hex2(a * 255)}`;
const bytes = (hexColor: string): [number, number, number] => {
  const c = parseHex(hexColor)!;
  return [c.r, c.g, c.b];
};
const FOOT = css(bytes(Colors.roomFoot));
const POLE = css(bytes(Colors.roomPole));
const CAP = css(bytes(Colors.roomCap));
const RIM_MIN = bytes(Colors.roomRim);
const BLACK: [number, number, number] = [0, 0, 0];

/** Rooms by "segments:bufferW:bufferH", shared by every lamp of that size (the page's per-size scenes). */
const rooms = new Map<string, LightMatrix>();
function roomFor(segments: number, bw: number, bh: number): LightMatrix {
  const key = `${segments}:${bw}:${bh}`;
  let m = rooms.get(key);
  if (!m) {
    m = lightMatrix(segments, bw, bh);
    rooms.set(key, m);
  }
  return m;
}

/** Buffer size for a CSS size. */
function bufferSize(cssW: number, cssH: number): [number, number] {
  let bw = Math.max(24, Math.round(cssW / BUFFER_SCALE));
  let bh = Math.max(24, Math.round(cssH / BUFFER_SCALE));
  if (bw * bh > BUFFER_MAX) {
    const k = Math.sqrt(BUFFER_MAX / (bw * bh));
    bw = Math.round(bw * k);
    bh = Math.round(bh * k);
  }
  return [bw, bh];
}

type Stage = {
  ctx: CanvasRenderingContext2D;
  buf: HTMLCanvasElement;
  bctx: CanvasRenderingContext2D;
  img: ImageData;
  room: LightMatrix;
  /** The room's exposure (roomLight.exposureFor): the lamp body is drawn from the unscaled light. */
  expo: number;
  geo: LampGeometry;
  W: number;
  H: number;
  n: number;
};

/** The page's radial glow at (x, y), an rx x ry ellipse of colour c and peak alpha a, added with 'lighter'. */
function glow(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, c: [number, number, number], a: number) {
  if (rx < 0.5 || a <= 0.002) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, ry / rx);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  g.addColorStop(0, css(c, a));
  g.addColorStop(0.3, css(c, a * 0.42));
  g.addColorStop(0.65, css(c, a * 0.1));
  g.addColorStop(1, css(c, 0));
  ctx.fillStyle = g;
  ctx.fillRect(-rx, -rx, 2 * rx, 2 * rx);
  ctx.restore();
}

/** The lamp over the room: the page's drawLamp. L is linear light x exposure, 3 per segment. */
function drawLamp(s: Stage, L: Float32Array) {
  const { ctx, geo, n } = s;
  const x = geo.x;
  const pw = geo.pole;
  const sw = geo.bar;
  const hair = geo.hair;
  // contact shadow
  ctx.globalCompositeOperation = 'source-over';
  ctx.save();
  ctx.translate(x, geo.floorY);
  ctx.scale(1, geo.baseRy / geo.baseRx);
  const sh = ctx.createRadialGradient(0, 0, 0, 0, 0, geo.baseRx * 1.5);
  sh.addColorStop(0, css(BLACK, 0.6));
  sh.addColorStop(1, css(BLACK, 0));
  ctx.fillStyle = sh;
  ctx.fillRect(-geo.baseRx * 1.5, -geo.baseRx * 1.5, geo.baseRx * 3, geo.baseRx * 3);
  ctx.restore();
  // the bar's reflection in the varnished floor: one soft streak from the foot, fading down and sideways
  {
    const c0 = toneRGB(L[0] * 0.9, L[1] * 0.9, L[2] * 0.9, 0.2);
    const mid = Math.min(n - 1, Math.round(n * 0.4));
    const len = Math.max(geo.refl[mid][0], geo.refl[mid][1]) - geo.floorY;
    const rx = sw * 1.6;
    if (len > 1) {
      ctx.save();
      ctx.translate(x, geo.floorY);
      ctx.scale(1, len / rx);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      g.addColorStop(0, css(c0, 0.16));
      g.addColorStop(0.5, css(c0, 0.05));
      g.addColorStop(1, css(c0, 0));
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = g;
      ctx.fillRect(-rx, 0, 2 * rx, rx);
      ctx.restore();
    }
  }
  // foot
  ctx.globalCompositeOperation = 'source-over';
  const rim = toneRGB(L[0] * 0.35, L[1] * 0.35, L[2] * 0.35, 0.2);
  ctx.beginPath();
  ctx.ellipse(x, geo.base, geo.baseRx, geo.baseRy, 0, 0, Math.PI * 2);
  ctx.fillStyle = FOOT;
  ctx.fill();
  ctx.lineWidth = hair;
  ctx.strokeStyle = css([Math.max(RIM_MIN[0], rim[0]), Math.max(RIM_MIN[1], rim[1]), Math.max(RIM_MIN[2], rim[2])], 0.9);
  ctx.stroke();
  // pole, backlit by the walls on both edges
  ctx.fillStyle = POLE;
  ctx.fillRect(x - pw / 2, geo.top, pw, geo.base - geo.top);
  for (let i = 0; i < n; i++) {
    const [y0, y1] = geo.seg[i];
    ctx.fillStyle = css(toneRGB(L[i * 3] * 0.5, L[i * 3 + 1] * 0.5, L[i * 3 + 2] * 0.5, 0.1), 0.85);
    ctx.fillRect(x - pw / 2, y1, hair, y0 - y1);
    ctx.fillRect(x + pw / 2 - hair, y1, hair, y0 - y1);
  }
  // the segments behind one frosted diffuser: edge colour plus a hot core, no gaps between them
  for (let i = 0; i < n; i++) {
    const [y0, y1] = geo.seg[i];
    const r = L[i * 3];
    const g = L[i * 3 + 1];
    const b = L[i * 3 + 2];
    ctx.fillStyle = css(toneRGB(r * 1.1 + 0.004, g * 1.1 + 0.004, b * 1.1 + 0.005, 0.15));
    ctx.fillRect(x - sw / 2, y1, sw, y0 - y1);
    ctx.fillStyle = css(toneRGB(r * 2.2 + 0.006, g * 2.2 + 0.006, b * 2.2 + 0.007, 0.3));
    ctx.fillRect(x - sw * 0.22, y1, sw * 0.44, y0 - y1);
  }
  // a faint dip where two segments meet (the diffuser blends them)
  ctx.fillStyle = css(BLACK, 0.25);
  for (let i = 1; i < n; i++) ctx.fillRect(x - sw / 2, geo.seg[i][0] - 0.5 * hair, sw, 0.75 * hair);
  ctx.fillStyle = CAP;
  ctx.fillRect(x - pw / 2 - 1, geo.top - pw * 0.4, pw + 2, pw * 0.5);
  // bloom around each segment, and haze: light scattered in the air around the bar
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < n; i++) {
    const [y0, y1] = geo.seg[i];
    const segPx = y0 - y1;
    const r = L[i * 3];
    const g = L[i * 3 + 1];
    const b = L[i * 3 + 2];
    if (r + g + b < 0.0005) continue;
    glow(ctx, x, (y0 + y1) / 2, Math.max(pw * 2.6, segPx * 1.3), segPx * 1.25, toneRGB(r * 0.9, g * 0.9, b * 0.9, 0.2), 0.55);
    glow(ctx, x, (y0 + y1) / 2, Math.max(pw * 9, segPx * 4.5), segPx * 2.6, toneRGB(r * 0.5, g * 0.5, b * 0.5, 0.1), 0.1);
  }
  ctx.globalCompositeOperation = 'source-over';
}

/** Paints one lamp frame scaled by the breathe `k`: the room (exposed), then the lamp (from the light as it is). */
function paint(s: Stage, unscaled: Float32Array, k = 1) {
  let lights = unscaled;
  if (k !== 1) {
    lights = new Float32Array(unscaled.length);
    for (let i = 0; i < unscaled.length; i++) lights[i] = unscaled[i] * k;
  }
  shadeRoom(s.room, lights, s.expo, s.img.data);
  s.bctx.putImageData(s.img, 0, 0);
  s.ctx.globalCompositeOperation = 'source-over';
  s.ctx.imageSmoothingEnabled = true;
  s.ctx.imageSmoothingQuality = 'high';
  s.ctx.drawImage(s.buf, 0, 0, s.W, s.H);
  drawLamp(s, lights);
}

/** Builds the stage for a canvas at this CSS size (the room comes from the shared cache). */
function makeStage(canvas: HTMLCanvasElement, cssW: number, cssH: number, n: number): Stage | null {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return null;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = (canvas.width = Math.max(2, Math.round(cssW * dpr)));
  const H = (canvas.height = Math.max(2, Math.round(cssH * dpr)));
  const [bw, bh] = bufferSize(cssW, cssH);
  const buf = document.createElement('canvas');
  buf.width = bw;
  buf.height = bh;
  const bctx = buf.getContext('2d');
  if (!bctx) return null;
  const room = roomFor(n, bw, bh);
  const expo = exposureFor(n, cssW / cssH);
  return { ctx, buf, bctx, img: bctx.createImageData(bw, bh), room, expo, geo: lampGeometry(room.camera, n, W, H, dpr), W, H, n };
}

export function RoomLamp({ colors, brightness, on, size = 'md', animatedFrame, exposure, testID }: RoomLampProps) {
  const prefix = testID ?? 'lamp-preview';
  const n = Math.min(MAX_SEGMENTS, colors.length);
  const art = RoomLampArt[size];
  const fixed = 'width' in art;
  const aspect = fixed ? art.width / art.height : art.aspect;
  const [width, setWidth] = useState(fixed ? art.width : DEFAULT_WIDTH);
  const height = Math.round(width / aspect);
  const reducedMotion = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<Stage | null>(null);
  const lastRef = useRef<Float32Array | null>(null);
  /** The current breathe factor: every paint, from props or a player, is scaled by it (no flicker). */
  const breatheRef = useRef(1);

  const mode = exposure ?? (size === 'lg' || size === 'stage' ? 'stage' : 'thumb');
  // Thumbnail exposure scales the lamp's light itself (the page's addLight); the room's exposure is the stage's.
  const gain = mode === 'thumb' ? thumbExposure(colors, brightness) : 1;
  const lights = useMemo(() => linearLights(colors, brightness, on, gain), [colors, brightness, on, gain]);

  // The stage follows the size and the segment count; the room matrix is shared and cached.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    stageRef.current = makeStage(canvas, width, height, n);
    if (stageRef.current) paint(stageRef.current, lastRef.current ?? lights, breatheRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height, n]);

  // A new frame from props.
  useEffect(() => {
    lastRef.current = lights;
    if (stageRef.current) paint(stageRef.current, lights, breatheRef.current);
  }, [lights]);

  // Frames from a player (Reanimated runs on the JS thread on web).
  useAnimatedReaction(
    () => animatedFrame?.value,
    (frame) => {
      if (!frame || !stageRef.current) return;
      const l = linearLights(frame, brightness, on, gain);
      lastRef.current = l;
      paint(stageRef.current, l, breatheRef.current);
    },
    [animatedFrame, brightness, on, gain],
  );

  // The mockup's slow breathe (0.86 + 0.14 sin over 4.2 s, 1/40 steps) at 12 fps, only while lit and
  // motion is allowed. Player frames and prop frames are scaled by the same factor, so they never flicker.
  const lit = on && brightness > 0;
  useEffect(() => {
    if (reducedMotion || !lit) {
      breatheRef.current = 1;
      const s = stageRef.current;
      if (s && lastRef.current) paint(s, lastRef.current, 1);
      return;
    }
    let raf = 0;
    let last = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 1000 / BREATHE_FPS || document.visibilityState === 'hidden') return;
      last = now;
      const k = breatheAt(now - t0);
      if (k === breatheRef.current) return;
      breatheRef.current = k;
      const s = stageRef.current;
      const l = lastRef.current;
      if (s && l) paint(s, l, k);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [reducedMotion, lit]);

  const onLayout = fixed
    ? undefined
    : (e: LayoutChangeEvent) => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 0 && w !== width) setWidth(w);
      };

  return (
    <View
      testID={prefix}
      accessible
      accessibilityRole="image"
      accessibilityLabel={on ? `Lamp on, ${Math.round(clamp(brightness, 0, 100))}% brightness` : 'Lamp off'}
      onLayout={onLayout}
      style={[styles.root, fixed ? { width: art.width, height: art.height } : { alignSelf: 'stretch', aspectRatio: aspect }]}>
      <canvas ref={canvasRef} data-testid={`${prefix}-canvas`} aria-hidden style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />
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
  hidden: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 1,
    height: 1,
    opacity: 0,
  },
});
