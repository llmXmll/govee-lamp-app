import {
  BLACK,
  WHITE,
  hsvToRgb,
  kelvinToRgb,
  mix,
  parseColorValue,
  parseHex,
  rgbToHsv,
  toHex,
  type RGB,
} from './color';

const SAMPLES: RGB[] = [
  { r: 0, g: 0, b: 0 },
  { r: 255, g: 255, b: 255 },
  { r: 255, g: 0, b: 0 },
  { r: 0, g: 255, b: 0 },
  { r: 0, g: 0, b: 255 },
  { r: 255, g: 136, b: 0 },
  { r: 255, g: 255, b: 0 },
  { r: 0, g: 255, b: 255 },
  { r: 255, g: 0, b: 255 },
  { r: 128, g: 128, b: 128 },
  { r: 10, g: 20, b: 30 },
  { r: 200, g: 100, b: 50 },
  { r: 1, g: 2, b: 3 },
  { r: 254, g: 253, b: 252 },
  { r: 61, g: 0, b: 255 },
  { r: 138, g: 0, b: 255 },
  { r: 255, g: 79, b: 163 },
  { r: 0, g: 71, b: 255 },
  { r: 157, g: 255, b: 0 },
  { r: 99, g: 200, b: 17 },
];

describe('hex parsing and formatting', () => {
  it('parses #RRGGBB and #RGB', () => {
    expect(parseHex('#ff8800')).toEqual({ r: 255, g: 136, b: 0 });
    expect(parseHex('#f80')).toEqual({ r: 255, g: 136, b: 0 });
  });

  it('parses without a leading #', () => {
    expect(parseHex('ff8800')).toEqual({ r: 255, g: 136, b: 0 });
  });

  it('returns null for invalid input', () => {
    expect(parseHex('nope')).toBeNull();
    expect(parseHex('#ff88')).toBeNull();
  });

  it('formats lowercase and round-trips', () => {
    expect(toHex({ r: 255, g: 136, b: 0 })).toBe('#ff8800');
    expect(toHex(parseHex('#FF8800')!)).toBe('#ff8800');
  });
});

describe('hsv conversion', () => {
  it.each(SAMPLES.map((c) => [toHex(c), c] as const))('round-trips %s', (_hex, c) => {
    expect(hsvToRgb(rgbToHsv(c))).toEqual(c);
  });
});

describe('kelvinToRgb', () => {
  it('is near white at 6600 K', () => {
    const c = kelvinToRgb(6600);
    for (const ch of [c.r, c.g, c.b]) expect(Math.abs(ch - 255)).toBeLessThanOrEqual(3);
  });

  it('is orange-ish at 2000 K', () => {
    const c = kelvinToRgb(2000);
    expect(c.r).toBe(255);
    expect(c.b).toBeLessThan(60);
  });
});

describe('parseColorValue', () => {
  it('parses kelvin forms', () => {
    expect(parseColorValue('kelvin:2700')).toEqual({ rgb: kelvinToRgb(2700), kelvin: 2700 });
    expect(parseColorValue('k2700')?.kelvin).toBe(2700);
  });

  it('parses warm white as a temperature', () => {
    expect(parseColorValue('warmwhite')?.kelvin).not.toBeNull();
  });

  it('parses names and hex without a kelvin', () => {
    expect(parseColorValue('red')).toEqual({ rgb: { r: 255, g: 0, b: 0 }, kelvin: null });
    expect(parseColorValue('#00ff00')?.rgb).toEqual({ r: 0, g: 255, b: 0 });
  });

  it('returns null for unknown values', () => {
    expect(parseColorValue('banana')).toBeNull();
  });
});

describe('mix', () => {
  it('rounds the midpoint', () => {
    expect(mix(BLACK, WHITE, 0.5)).toEqual({ r: 128, g: 128, b: 128 });
  });
});
