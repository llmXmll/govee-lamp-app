/**
 * Color data for the pickers. Hex strings are lowercase "#rrggbb": swatch testIDs are built from
 * them (e.g. `swatch-#ff0000`).
 */
import { LampSwatchColors } from '@/constants/theme';
import { kelvinToRgb, toHex } from '@/lib/color';

/** The 12 one-tap colors on Home (LampSwatchColors): warm white and white first, then a rainbow. */
export const QUICK_COLORS: string[] = Object.values(LampSwatchColors);

/** White temperature presets in kelvin, from candle-warm to daylight. */
export const WHITE_PRESETS = [2200, 2700, 4000, 5500, 6500];

/** Evenly spaced track colors for a 2000-9000 K white slider (the H8076 white range), warm to cool. */
export const KELVIN_TRACK: string[] = [2000, 3400, 4800, 6200, 7600, 9000].map((k) => toHex(kelvinToRgb(k)));
