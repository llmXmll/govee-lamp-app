/**
 * Pure geometry for the color and lamp controls: color-wheel picking, painter hit-testing and
 * slider math. No React Native imports, so it is unit-tested directly and behaves the same on
 * iOS and web. Every function is a worklet: the controls run it on the UI thread, under the finger.
 */
import { clamp, hsvToRgb, rgbToHsv, type RGB } from '@/lib/color';

/** Points this close outside the rim still count as on the wheel (float rounding). */
const RIM_TOLERANCE = 1e-6;

/**
 * Color under a point of a hue/saturation wheel `size` points wide: hue by angle (0° = red on
 * the right, turning counter-clockwise), saturation by distance from the center, value 1.
 * Returns null outside the wheel.
 */
export function pointToColor(x: number, y: number, size: number): RGB | null {
  'worklet';
  const radius = size / 2;
  const dx = x - radius;
  const dy = y - radius;
  const distance = Math.hypot(dx, dy);
  if (!(radius > 0) || distance > radius + RIM_TOLERANCE) return null;
  let hue = (Math.atan2(-dy, dx) * 180) / Math.PI;
  if (hue < 0) hue += 360;
  return hsvToRgb({ h: hue, s: Math.min(1, distance / radius), v: 1 });
}

/** Where `rgb` sits on the wheel (inverse of pointToColor; the color's value is ignored). */
export function colorToPoint(rgb: RGB, size: number): { x: number; y: number } {
  'worklet';
  const radius = size / 2;
  const { h, s } = rgbToHsv(rgb);
  const angle = (h * Math.PI) / 180;
  return { x: radius + Math.cos(angle) * s * radius, y: radius - Math.sin(angle) * s * radius };
}

/** Moves a point outside the wheel onto its rim, so a drag past the edge keeps the edge color. */
export function clampToWheel(x: number, y: number, size: number): { x: number; y: number } {
  'worklet';
  const radius = size / 2;
  const dx = x - radius;
  const dy = y - radius;
  const distance = Math.hypot(dx, dy);
  if (distance <= radius) return { x, y };
  const k = radius / distance;
  return { x: radius + dx * k, y: radius + dy * k };
}

/**
 * Segment under `y` (points from the top) in a `height`-tall column of `count` equal segments.
 * Segment 0 is the bottom one, like on the lamp. Positions outside the column are clamped.
 */
export function segmentAt(y: number, height: number, count: number): number {
  'worklet';
  if (count <= 0 || !(height > 0)) return 0;
  const fromTop = clamp(Math.floor((y / height) * count), 0, count - 1);
  return count - 1 - fromTop;
}

/** Every segment from `from` to `to`, both included, in drag order (fills gaps of a fast drag). */
export function segmentsBetween(from: number, to: number): number[] {
  'worklet';
  const out: number[] = [];
  if (from <= to) for (let i = from; i <= to; i++) out.push(i);
  else for (let i = from; i >= to; i--) out.push(i);
  return out;
}

/** Rounds `value` to the nearest multiple of `step` counted from `min`, then clamps it to [min, max]. */
export function snapToStep(value: number, min: number, max: number, step = 1): number {
  'worklet';
  const stepped = step > 0 ? min + Math.round((value - min) / step) * step : value;
  return clamp(Number(stepped.toFixed(10)), min, max);
}

/** Value under a touch `x` points along a `width`-wide slider track (clamped, snapped to `step`). */
export function valueAt(x: number, width: number, min: number, max: number, step = 1): number {
  'worklet';
  const fraction = width > 0 ? clamp(x / width, 0, 1) : 0;
  return snapToStep(min + fraction * (max - min), min, max, step);
}

/** Position of `value` along a min-max track, 0-1 (clamped). */
export function fractionOf(value: number, min: number, max: number): number {
  'worklet';
  return max > min ? clamp((value - min) / (max - min), 0, 1) : 0;
}
