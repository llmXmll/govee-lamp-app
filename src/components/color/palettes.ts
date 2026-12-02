/**
 * Color data for the pickers. Hex strings are lowercase "#rrggbb": swatch testIDs are built from
 * them (e.g. `swatch-#ff0000`).
 */
import { LampSwatchColors } from '@/constants/theme';
import { kelvinToRgb, toHex } from '@/lib/color';
import { H8076_PROFILE } from '@/lib/govee/profile';

/** The 12 one-tap colors on Home (LampSwatchColors): warm white and white first, then a rainbow. */
export const QUICK_COLORS: string[] = Object.values(LampSwatchColors);

/** White temperature presets in kelvin, from candle-warm to daylight. */
export const WHITE_PRESETS = [2200, 2700, 4000, 5500, 6500];

/** 6 evenly spaced track colors for the white slider over the profile's kelvin range (H8076: 2200-6500 K), warm to cool. */
export const KELVIN_TRACK: string[] = Array.from({ length: 6 }, (_, i) => {
  const { min, max } = H8076_PROFILE.kelvin;
  return toHex(kelvinToRgb(Math.round(min + ((max - min) * i) / 5)));
});
