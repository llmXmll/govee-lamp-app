/**
 * The Fire collection: valid, fire-coloured, calm where it says so, and flash-safe on lamps of 7,
 * 14 and 15 segments.
 */
import { luminance, rgbToHsv } from '../color';
import { H8076_PROFILE } from '../govee/profile';
import { BUILTIN_PROGRAMS, findBuiltin } from './builtins';
import { FIRE_COLLECTION } from './fireCollection';
import { FLASH_RULE, lampLevels, maxSwingsInWindow } from './flash';
import { defaultParamValues, normalizeProgram } from './normalize';
import type { LightProgram } from './program';
import { RED_COLLECTION } from './redCollection';
import { renderFrame } from './render';

const SEGMENT_COUNTS = [7, 14, H8076_PROFILE.segments];
const SAMPLE_MS = 60_000;

const range = (from: number, to: number, step: number): number[] => {
  const out: number[] = [];
  for (let t = from; t <= to; t += step) out.push(t);
  return out;
};

/** Fraction of lit segments (luminance > 8%) whose hue lies in 0-55 degrees (a warm white passes). */
function fireShare(p: LightProgram, count: number, times: number[]): { lit: number; fire: number } {
  const params = defaultParamValues(p);
  let lit = 0;
  let fire = 0;
  for (const t of times) {
    for (const c of renderFrame(p, t, params, count).colors) {
      if (luminance(c) <= 0.08) continue;
      lit++;
      const { h, s } = rgbToHsv(c);
      if ((h >= 0 && h <= 55) || s < 0.15) fire++;
    }
  }
  return { lit, fire };
}

/** Whole-lamp light samples every `step` ms. */
function levels(p: LightProgram, count: number, step: number) {
  const params = defaultParamValues(p);
  return range(0, SAMPLE_MS, step).map((t) => ({ t, ...lampLevels(renderFrame(p, t, params, count)) }));
}

test('the collection has Hearth, Campfire, Candle and Wildfire, all tagged fire, with plain names', () => {
  expect(FIRE_COLLECTION.map((p) => p.name)).toEqual(['Hearth', 'Campfire', 'Candle', 'Wildfire']);
  for (const p of FIRE_COLLECTION) {
    expect(p.createdBy).toBe('builtin');
    expect(p.tags).toContain('fire');
    expect(p.kind).toBe('animated');
    expect(p.name).toMatch(/^[A-Za-z ]+$/);
    expect(p.layers.every((l) => l.effect === 'fire')).toBe(true);
  }
});

test('every program normalizes with zero warnings', () => {
  for (const p of FIRE_COLLECTION) {
    const { program, warnings } = normalizeProgram(p);
    expect({ id: p.id, warnings }).toEqual({ id: p.id, warnings: [] });
    expect(program).toEqual(p);
  }
});

test('ids are unique builtin-fire-<slug>, seeds unique, placed right after the Red collection', () => {
  const ids = FIRE_COLLECTION.map((p) => p.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) expect(id).toMatch(/^builtin-fire-[a-z0-9]+(-[a-z0-9]+)*$/);
  const seeds = FIRE_COLLECTION.map((p) => p.layers[0].seed);
  expect(new Set(seeds).size).toBe(seeds.length);
  const others = BUILTIN_PROGRAMS.filter((p) => !FIRE_COLLECTION.includes(p));
  for (const p of others) expect(ids).not.toContain(p.id);
  const start = BUILTIN_PROGRAMS.indexOf(FIRE_COLLECTION[0]);
  expect(start).toBe(BUILTIN_PROGRAMS.indexOf(RED_COLLECTION[RED_COLLECTION.length - 1]) + 1);
  expect(BUILTIN_PROGRAMS.slice(start, start + FIRE_COLLECTION.length)).toEqual(FIRE_COLLECTION);
  expect(findBuiltin('builtin-fire-campfire')?.name).toBe('Campfire');
});

test('no program names a segment index or a segment count', () => {
  for (const p of FIRE_COLLECTION) for (const layer of p.layers) expect(layer.segments).toBeUndefined();
});

describe.each(SEGMENT_COUNTS)('on a lamp of %i segments', (count) => {
  test('every program renders valid frames of the right length, and keeps moving', () => {
    for (const p of FIRE_COLLECTION) {
      const params = defaultParamValues(p);
      const seen = new Set<string>();
      for (const t of range(0, 10_000, 500)) {
        const frame = renderFrame(p, t, params, count);
        expect(frame.colors).toHaveLength(count);
        for (const c of frame.colors) {
          for (const v of [c.r, c.g, c.b]) expect(Number.isInteger(v) && v >= 0 && v <= 255).toBe(true);
        }
        seen.add(JSON.stringify(frame.colors));
      }
      expect({ id: p.id, distinct: seen.size > 1 }).toEqual({ id: p.id, distinct: true });
    }
  });

  test('palette: rendered every 100 ms for 60 s, >= 95% of lit segments have hue 0-55 (warm white allowed)', () => {
    for (const p of FIRE_COLLECTION) {
      const { lit, fire } = fireShare(p, count, range(0, SAMPLE_MS, 100));
      expect({ id: p.id, lit: lit > 0, share: fire / lit >= 0.95 }).toEqual({ id: p.id, lit: true, share: true });
    }
  });

  test.each([100, 50, 33])(
    'flash safety, sampled every %i ms over 60 s: no channel of the whole lamp or of any single segment has more than 3 swings in any 1 s',
    (step) => {
      for (const p of FIRE_COLLECTION) {
        const params = defaultParamValues(p);
        const channels = ['r', 'g', 'b'] as const;
        const lamp: { t: number; r: number; g: number; b: number }[] = [];
        const single: { t: number; r: number; g: number; b: number }[][] = Array.from({ length: count }, () => []);
        for (let t = 0; t <= SAMPLE_MS; t += step) {
          const frame = renderFrame(p, t, params, count);
          lamp.push({ t, ...lampLevels(frame) });
          frame.colors.forEach((c, i) => single[i].push({ t, ...lampLevels({ colors: [c], brightness: frame.brightness }) }));
        }
        const worst = (samples: typeof lamp): number =>
          Math.max(
            ...channels.map((ch) =>
              maxSwingsInWindow(samples.map((s) => ({ t: s.t, v: s[ch] })), FLASH_RULE.windowMs, FLASH_RULE.threshold),
            ),
          );
        expect({ id: p.id, part: 'lamp', swings: worst(lamp) }).toMatchObject({ id: p.id, part: 'lamp', swings: expect.any(Number) });
        expect(worst(lamp)).toBeLessThanOrEqual(3);
        single.forEach((samples, i) => {
          expect({ id: p.id, part: `segment ${i}`, ok: worst(samples) <= 3 }).toEqual({ id: p.id, part: `segment ${i}`, ok: true });
        });
      }
    },
    60_000,
  );

  test('calm: Hearth and Candle move the whole lamp by less than 0.1 (0..1 scale) per 100 ms, and never swing hard', () => {
    for (const id of ['builtin-fire-hearth', 'builtin-fire-candle']) {
      const p = findBuiltin(id)!;
      const samples = levels(p, count, 100);
      let worstStep = 0;
      for (let i = 1; i < samples.length; i++) {
        for (const ch of ['r', 'g', 'b'] as const) worstStep = Math.max(worstStep, Math.abs(samples[i][ch] - samples[i - 1][ch]));
      }
      expect({ id, worstStep: worstStep < 0.1 }).toEqual({ id, worstStep: true });
      const swings = Math.max(
        ...(['r', 'g', 'b'] as const).map((ch) => maxSwingsInWindow(samples.map((s) => ({ t: s.t, v: s[ch] })), 1000, 0.15)),
      );
      expect({ id, swings: swings <= 1 }).toEqual({ id, swings: true });
    }
  });

  test('Campfire and Wildfire breathe: the whole lamp has visible flares and lulls over a minute', () => {
    for (const id of ['builtin-fire-campfire', 'builtin-fire-wildfire']) {
      const p = findBuiltin(id)!;
      const lum = levels(p, count, 100).map((s) => 0.3 * s.r + 0.6 * s.g + 0.1 * s.b);
      expect({ id, breathes: Math.max(...lum) > Math.min(...lum) * 1.8 }).toEqual({ id, breathes: true });
    }
  });
});
