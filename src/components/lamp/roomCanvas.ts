/**
 * The canvas drawing behind RoomLamp.web: the room from `shadeRoom` scaled up, then the lamp body,
 * its reflection, bloom and haze on top (the mockup page's drawLamp). DOM only: no React, no
 * React Native, so scripts/make-icon.mjs draws the app icon with the very same code.
 */
import { parseHex } from '@/lib/color';

import { exposureFor, lampGeometry, lightMatrix, shadeRoom, toneRGB, type LampGeometry, type LightMatrix } from './roomLight';

/** The buffer is this much smaller than the CSS size, and at most this many pixels (the page's numbers). */
const BUFFER_SCALE = 2.2;
const BUFFER_MAX = 52000;

const hex2 = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
/** A CSS colour from bytes and an alpha (0-1), as #rrggbbaa. */
const css = (c: readonly [number, number, number], a = 1) => `#${hex2(c[0])}${hex2(c[1])}${hex2(c[2])}${hex2(a * 255)}`;
const bytes = (hexColor: string): [number, number, number] => {
  const c = parseHex(hexColor)!;
  return [c.r, c.g, c.b];
};
const BLACK: [number, number, number] = [0, 0, 0];

/** The lamp body's colours (theme tokens roomFoot, roomPole, roomCap, roomRim as hex). */
export type RoomPalette = { foot: string; pole: string; cap: string; rim: string };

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

export type Stage = {
  ctx: CanvasRenderingContext2D;
  palette: { foot: string; pole: string; cap: string; rim: [number, number, number] };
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
  /** The breathe-scaled light, reused by every paint (no allocation per frame). */
  scaled: Float32Array;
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
  const { ctx, geo, n, palette } = s;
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
  ctx.fillStyle = palette.foot;
  ctx.fill();
  ctx.lineWidth = hair;
  ctx.strokeStyle = css([Math.max(palette.rim[0], rim[0]), Math.max(palette.rim[1], rim[1]), Math.max(palette.rim[2], rim[2])], 0.9);
  ctx.stroke();
  // pole, backlit by the walls on both edges
  ctx.fillStyle = palette.pole;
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
  ctx.fillStyle = palette.cap;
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
export function paint(s: Stage, unscaled: Float32Array, k = 1) {
  let lights = unscaled;
  if (k !== 1) {
    if (s.scaled.length !== unscaled.length) s.scaled = new Float32Array(unscaled.length);
    lights = s.scaled;
    for (let i = 0; i < unscaled.length; i++) lights[i] = unscaled[i] * k;
  }
  shadeRoom(s.room, lights, s.expo, s.img.data);
  s.bctx.putImageData(s.img, 0, 0);
  s.ctx.globalCompositeOperation = 'source-over';
  s.ctx.imageSmoothingEnabled = true;
  // the buffer is a few dozen pixels a side and already smooth: 'low' costs a fraction of 'high'
  s.ctx.imageSmoothingQuality = 'low';
  s.ctx.drawImage(s.buf, 0, 0, s.W, s.H);
  drawLamp(s, lights);
}

/**
 * Builds the stage for a canvas at this CSS size (the room comes from the shared cache); `dpr` is
 * the device pixels per CSS pixel (RoomLamp caps it at 2).
 */
export function makeStage(canvas: HTMLCanvasElement, cssW: number, cssH: number, n: number, palette: RoomPalette, dpr: number): Stage | null {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return null;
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
  return {
    ctx,
    palette: { foot: css(bytes(palette.foot)), pole: css(bytes(palette.pole)), cap: css(bytes(palette.cap)), rim: bytes(palette.rim) },
    buf,
    bctx,
    img: bctx.createImageData(bw, bh),
    room,
    expo,
    geo: lampGeometry(room.camera, n, W, H, dpr),
    W,
    H,
    n,
    scaled: new Float32Array(n * 3),
  };
}
