/**
 * Softness: how crisply neighbouring segments stand apart on the lamp. A blur along the pole,
 * applied to the finished frame just before it is sent. Zero sends the frame as rendered; more
 * spreads each segment into its neighbours, which hides the small jumps a lamp makes when it
 * pauses, at the cost of zone separation. Pure: no React Native imports.
 */
import type { RGB } from '@/lib/color';
import type { Frame } from '@/lib/govee/types';

const kernels = new Map<number, number[]>();

/** One side of the normalised Gaussian kernel, weight[0] = the centre. */
function kernel(sigma: number): number[] {
  const known = kernels.get(sigma);
  if (known) return known;
  const reach = Math.max(1, Math.ceil(sigma * 2.5));
  const raw = Array.from({ length: reach + 1 }, (_, d) => Math.exp(-(d * d) / (2 * sigma * sigma)));
  const total = raw[0]! + 2 * raw.slice(1).reduce((a, b) => a + b, 0);
  const weights = raw.map((w) => w / total);
  kernels.set(sigma, weights);
  return weights;
}

/**
 * The frame with its colours blurred along the pole by a Gaussian of `sigma` segments. Ends repeat the end colour, so a solid frame
 * stays exactly solid and overall brightness is kept. Brightness and kelvin pass through; a frame
 * that shows one white temperature is never touched.
 */
export function softenFrame(frame: Frame, sigma: number): Frame {
  const n = frame.colors.length;
  if (!(sigma > 0) || n < 2 || (frame.kelvin ?? null) !== null) return frame;
  const w = kernel(sigma);
  const at = (i: number): RGB => frame.colors[Math.min(n - 1, Math.max(0, i))]!;
  const colors: RGB[] = [];
  for (let i = 0; i < n; i++) {
    let r = w[0]! * at(i).r;
    let g = w[0]! * at(i).g;
    let b = w[0]! * at(i).b;
    for (let d = 1; d < w.length; d++) {
      const lo = at(i - d);
      const hi = at(i + d);
      r += w[d]! * (lo.r + hi.r);
      g += w[d]! * (lo.g + hi.g);
      b += w[d]! * (lo.b + hi.b);
    }
    colors.push({ r: Math.round(r), g: Math.round(g), b: Math.round(b) });
  }
  return { ...frame, colors };
}
