/**
 * Pure helper: what the lamp preview shows for a LampState when no program is playing.
 */
import { BLACK, kelvinToRgb, mix, type RGB } from '../color';
import type { LampState } from '../govee/types';

/** Shown while the lamp plays a scene or a music mode (the app cannot know those colors). */
const HINT_PALETTE: RGB[] = [
  { r: 255, g: 79, b: 163 },
  { r: 139, g: 108, b: 255 },
  { r: 0, g: 229, b: 255 },
  { r: 255, g: 181, b: 71 },
];

/** Shown when the lamp is on but its color is unknown. */
const UNKNOWN_COLOR_KELVIN = 2700;

/** One color per segment (index 0 = bottom). Off lamp = all black. Scene/music = a fixed hint palette. */
export function previewColorsFromState(state: LampState, segmentCount: number): RGB[] {
  const count = Math.max(0, Math.floor(segmentCount));
  if (!state.on) return Array.from({ length: count }, () => BLACK);
  if (state.scene || state.music) return spread(HINT_PALETTE, count);
  const base =
    typeof state.kelvin === 'number' ? kelvinToRgb(state.kelvin) : (state.color ?? kelvinToRgb(UNKNOWN_COLOR_KELVIN));
  return Array.from({ length: count }, (_, i) => state.segments?.[i] ?? base);
}

/** Spreads palette stops evenly from bottom to top, blending between neighbours. */
function spread(stops: RGB[], count: number): RGB[] {
  return Array.from({ length: count }, (_, i) => {
    const pos = count > 1 ? (i / (count - 1)) * (stops.length - 1) : 0;
    const lo = Math.floor(pos);
    return mix(stops[lo], stops[Math.min(lo + 1, stops.length - 1)], pos - lo);
  });
}
