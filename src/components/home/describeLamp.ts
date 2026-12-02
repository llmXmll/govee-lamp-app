/**
 * Pure: the words in the hero's name pill ("Stacked Reds", "Red", "Warm white", "Lamp off").
 */
import { LampSwatchColors } from '@/constants/theme';
import { parseHex, rgbToHsv, type RGB } from '@/lib/color';
import type { LampState } from '@/lib/govee/types';
import { findScene } from '@/lib/govee/scenes';

const SWATCH_NAMES: Record<keyof typeof LampSwatchColors, string> = {
  warmWhite: 'Warm white',
  white: 'White',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  teal: 'Teal',
  cyan: 'Cyan',
  blue: 'Blue',
  purple: 'Purple',
  magenta: 'Magenta',
  pink: 'Pink',
};

const SWATCHES = (Object.keys(LampSwatchColors) as (keyof typeof LampSwatchColors)[]).map((key) => ({
  name: SWATCH_NAMES[key],
  rgb: parseHex(LampSwatchColors[key])!,
}));

/** The nearest quick-swatch name for a colour ("Red", "Warm white"). */
export function describeColor(rgb: RGB): string {
  const target = rgbToHsv(rgb);
  let best = SWATCHES[0];
  let bestDistance = Infinity;
  for (const swatch of SWATCHES) {
    const hsv = rgbToHsv(swatch.rgb);
    // Greys match by saturation and value; colours mostly by hue.
    const hueGap = Math.min(Math.abs(hsv.h - target.h), 360 - Math.abs(hsv.h - target.h)) / 180;
    const distance = target.s < 0.2 || hsv.s < 0.2 ? Math.abs(hsv.s - target.s) * 2 + Math.abs(hsv.v - target.v) : hueGap * 3 + Math.abs(hsv.s - target.s) + Math.abs(hsv.v - target.v) * 0.5;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = swatch;
    }
  }
  return best.name;
}

/** What the lamp shows when no program plays. */
export function describeLampState(state: LampState): string {
  if (!state.on) return 'Lamp off';
  if (state.scene) return findScene(state.scene.code)?.name ?? state.scene.name ?? 'Scene';
  if (state.music) return 'Music';
  if (typeof state.kelvin === 'number') return state.kelvin <= 3500 ? 'Warm white' : state.kelvin >= 6000 ? 'Cool white' : 'White';
  if (state.segments?.some((c, i) => c && state.segments![0] && (c.r !== state.segments![0]!.r || c.g !== state.segments![0]!.g || c.b !== state.segments![0]!.b) && i > 0)) return 'Painted';
  if (state.color) return describeColor(state.color);
  return 'Lamp on';
}
