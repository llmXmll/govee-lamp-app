/**
 * Color helpers shared by the protocol layer, the light-program engine and the UI.
 * Pure functions only (no React / React Native imports) so they run in tests and on web.
 */

export type RGB = { r: number; g: number; b: number };
export type HSV = { h: number; s: number; v: number }; // h 0-360, s 0-1, v 0-1

export const BLACK: RGB = { r: 0, g: 0, b: 0 };
export const WHITE: RGB = { r: 255, g: 255, b: 255 };

/*
 * The helpers marked 'worklet' also run on the UI thread (the color controls follow the finger
 * there). The directive is a plain string: this file still imports nothing from React Native.
 */

export const clamp = (v: number, lo: number, hi: number): number => {
  'worklet';
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;
};

export const clampByte = (v: number): number => {
  'worklet';
  return Math.round(clamp(v, 0, 255));
};

export function rgb(r: number, g: number, b: number): RGB {
  'worklet';
  return { r: clampByte(r), g: clampByte(g), b: clampByte(b) };
}

/** Parses "#RGB", "#RRGGBB" or "RRGGBB". Returns null when invalid. */
export function parseHex(input: string): RGB | null {
  const s = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(s)) {
    return {
      r: parseInt(s[0] + s[0], 16),
      g: parseInt(s[1] + s[1], 16),
      b: parseInt(s[2] + s[2], 16),
    };
  }
  if (/^[0-9a-fA-F]{6}$/.test(s)) {
    return {
      r: parseInt(s.slice(0, 2), 16),
      g: parseInt(s.slice(2, 4), 16),
      b: parseInt(s.slice(4, 6), 16),
    };
  }
  return null;
}

export function toHex(c: RGB): string {
  'worklet';
  const h = (n: number) => clampByte(n).toString(16).padStart(2, '0');
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

/** 0xRRGGBB integer (format used by the Govee cloud API). */
export function toInt(c: RGB): number {
  return (clampByte(c.r) << 16) | (clampByte(c.g) << 8) | clampByte(c.b);
}

export function fromInt(n: number): RGB {
  return { r: (n >> 16) & 0xff, g: (n >> 8) & 0xff, b: n & 0xff };
}

export function equalRGB(a: RGB | null | undefined, b: RGB | null | undefined): boolean {
  'worklet';
  if (!a || !b) return a === b;
  return a.r === b.r && a.g === b.g && a.b === b.b;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function mix(a: RGB, b: RGB, t: number): RGB {
  const k = clamp(t, 0, 1);
  return rgb(lerp(a.r, b.r, k), lerp(a.g, b.g, k), lerp(a.b, b.b, k));
}

export function scale(c: RGB, factor: number): RGB {
  const f = Math.max(0, factor);
  return rgb(c.r * f, c.g * f, c.b * f);
}

export function rgbToHsv(c: RGB): HSV {
  'worklet';
  const r = c.r / 255;
  const g = c.g / 255;
  const b = c.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

export function hsvToRgb({ h, s, v }: HSV): RGB {
  'worklet';
  const hh = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return rgb((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

/**
 * Approximate RGB appearance of a white color temperature (Tanner Helland's fit).
 * Used for previews and when a white must be rendered on RGB-only segments.
 */
export function kelvinToRgb(kelvin: number): RGB {
  const t = clamp(kelvin, 1000, 40000) / 100;
  let r: number;
  let g: number;
  let b: number;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  return rgb(r, g, b);
}

/**
 * A color value as used in light programs and actions:
 *  - "#RRGGBB" / "#RGB"
 *  - "kelvin:2700" (a white temperature)
 *  - a CSS-like name from NAMED_COLORS ("red", "warmwhite", ...)
 */
export type ParsedColor = { rgb: RGB; kelvin: number | null };

export const NAMED_COLORS: Record<string, string> = {
  red: '#ff0000',
  orange: '#ff7a00',
  amber: '#ffb000',
  yellow: '#ffe600',
  lime: '#9dff00',
  green: '#00ff3c',
  teal: '#00ffc8',
  cyan: '#00e5ff',
  blue: '#0047ff',
  indigo: '#3d00ff',
  purple: '#8a00ff',
  violet: '#b400ff',
  magenta: '#ff00d4',
  pink: '#ff4fa3',
  white: '#ffffff',
  black: '#000000',
  off: '#000000',
};

export function parseColorValue(value: string): ParsedColor | null {
  const v = value.trim().toLowerCase();
  const k = /^(?:kelvin|k)\s*:?\s*(\d{3,5})$/.exec(v);
  if (k) {
    const kelvin = clamp(parseInt(k[1], 10), 1000, 10000);
    return { rgb: kelvinToRgb(kelvin), kelvin };
  }
  if (v === 'warmwhite' || v === 'warm white') return { rgb: kelvinToRgb(2700), kelvin: 2700 };
  if (v === 'coolwhite' || v === 'cool white') return { rgb: kelvinToRgb(6500), kelvin: 6500 };
  const named = NAMED_COLORS[v];
  const hex = parseHex(named ?? v);
  return hex ? { rgb: hex, kelvin: null } : null;
}

/** Relative luminance 0-1 (for picking readable text on top of a color). */
export function luminance(c: RGB): number {
  const f = (x: number) => {
    const s = x / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}
