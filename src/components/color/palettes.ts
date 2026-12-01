/**
 * Color data for the pickers. Hex strings are lowercase "#rrggbb": swatch testIDs are built from
 * them (e.g. `swatch-#ff0000`).
 */
import { kelvinToRgb, toHex } from '@/lib/color';

/** The 12 one-tap colors on Home: warm white (the app's amber) and white first, then a rainbow. */
export const QUICK_COLORS: string[] = [
  '#ffb547', // warm white
  '#ffffff', // white
  '#ff0000', // red
  '#ff7a00', // orange
  '#ffe600', // yellow
  '#00ff3c', // green
  '#00ffc8', // teal
  '#00e5ff', // cyan
  '#0047ff', // blue
  '#8a00ff', // purple
  '#ff00d4', // magenta
  '#ff4fa3', // pink
];

/** White temperature presets in kelvin, from candle-warm to daylight. */
export const WHITE_PRESETS = [2200, 2700, 4000, 5500, 6500];

/** Evenly spaced track colors for a 2000-9000 K white slider (the H8076 white range), warm to cool. */
export const KELVIN_TRACK: string[] = [2000, 3400, 4800, 6200, 7600, 9000].map((k) => toHex(kelvinToRgb(k)));
