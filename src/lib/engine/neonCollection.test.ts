/**
 * The Neon collection: valid, fully saturated (saturation >= 85%, hues 70-345: lime, cyan, blue,
 * violet, magenta and hot pink, never warm), flash-safe even though it is the energetic set, with
 * two calm programs, on lamps of 7, 14 and 15 segments (the count is a profile value, so no
 * program may depend on one).
 */
import { rgbToHsv, type RGB } from '../color';
import { H8076_PROFILE } from '../govee/profile';
import { BUILTIN_PROGRAMS } from './builtins';
import { FLASH_RULE, lampLevels, maxSwingsInWindow } from './flash';
import { defaultParamValues, normalizeProgram } from './normalize';
import type { LightProgram } from './program';
import { renderFrame } from './render';
import { NEON_COLLECTION } from './neonCollection';

const COLLECTION = NEON_COLLECTION;
const TAG = 'neon';
const NAMES = ['Neon Sign', 'Cyber Alley', 'Arcade Floor', 'Laser Lane', 'Pink Pulse', 'Black Light'];
/** Hue ranges (degrees) a lit segment may show. */
const HUES: [number, number][] = [[70, 345]];
/** Whites (saturation at most this) also count as in the palette; 0 forbids them. */
const WHITE_SATURATION = 0;
/** Minimum saturation of a lit segment (0 = no requirement). */
const MIN_SATURATION = 0.85;

const SEGMENT_COUNTS = [7, 14, H8076_PROFILE.segments];
const PALETTE_MS = 12_000;
const FLASH_MS = 30_000;
/** A calm program's whole-lamp level never moves more than this within one second. */
const CALM_STEP = 0.15;
const CHANNELS = ['r', 'g', 'b'] as const;
const rendered = COLLECTION.filter((p) => p.kind !== 'native');

type Level = { t: number; r: number; g: number; b: number };

const range = (from: number, to: number, step: number): number[] => {
  const out: number[] = [];
  for (let t = from; t <= to; t += step) out.push(t);
  return out;
};

function inPalette(c: RGB): boolean {
  const { h, s } = rgbToHsv(c);
  if (WHITE_SATURATION > 0 && s <= WHITE_SATURATION) return true;
  return s >= MIN_SATURATION && HUES.some(([lo, hi]) => h >= lo && h <= hi);
}

/** Samples, lit segments (HSV value > 8%) and how many of those are in the palette, over `times`. */
function paletteShare(p: LightProgram, count: number, times: number[]): { samples: number; lit: number; ok: number } {
  const params = defaultParamValues(p);
  let samples = 0;
  let lit = 0;
  let ok = 0;
  for (const t of times) {
    for (const c of renderFrame(p, t, params, count).colors) {
      samples++;
      if (rgbToHsv(c).v <= 0.08) continue;
      lit++;
      if (inPalette(c)) ok++;
    }
  }
  return { samples, lit, ok };
}

/** Whole-lamp levels at every `step` ms up to `until`. */
function lampSamples(p: LightProgram, count: number, step: number, until: number): Level[] {
  const params = defaultParamValues(p);
  return range(0, until, step).map((t) => ({ t, ...lampLevels(renderFrame(p, t, params, count)) }));
}

const worstSwings = (samples: Level[]): number =>
  Math.max(
    ...CHANNELS.map((ch) =>
      maxSwingsInWindow(
        samples.map((s) => ({ t: s.t, v: s[ch] })),
        FLASH_RULE.windowMs,
        FLASH_RULE.threshold,
      ),
    ),
  );

/** The biggest move of any channel of the whole-lamp level within one second. */
function biggestSecondStep(samples: Level[]): number {
  const perSecond = Math.round(1000 / (samples[1].t - samples[0].t));
  let worst = 0;
  for (let i = perSecond; i < samples.length; i++) {
    for (const ch of CHANNELS) worst = Math.max(worst, Math.abs(samples[i][ch] - samples[i - perSecond][ch]));
  }
  return worst;
}

test(`the collection has six programs, in tour order, each tagged ${TAG} and named in two words`, () => {
  expect(COLLECTION.map((p) => p.name)).toEqual(NAMES);
  for (const p of COLLECTION) {
    expect(p.createdBy).toBe('builtin');
    expect(p.tags).toContain(TAG);
    expect(p.name.trim().split(/\s+/)).toHaveLength(2);
    expect(p.name).not.toMatch(/\p{Extended_Pictographic}/u);
  }
});

test('every program normalizes with zero warnings', () => {
  for (const p of COLLECTION) {
    const { program, warnings } = normalizeProgram(p);
    expect({ id: p.id, warnings }).toEqual({ id: p.id, warnings: [] });
    expect(program).toEqual(p);
  }
});

test(`ids are unique, start with builtin-${TAG}- and do not collide with any other built-in`, () => {
  const ids = COLLECTION.map((p) => p.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) expect(id).toMatch(new RegExp(`^builtin-${TAG}-[a-z0-9]+(-[a-z0-9]+)*$`));
  const others = BUILTIN_PROGRAMS.filter((p) => !COLLECTION.includes(p));
  expect(others.length).toBeGreaterThan(0);
  for (const p of others) expect(ids).not.toContain(p.id);
  for (const p of COLLECTION) expect(BUILTIN_PROGRAMS).toContain(p);
});

test('no program names a segment index or a segment count', () => {
  for (const p of COLLECTION) {
    for (const layer of p.layers) {
      if (layer.effect === 'segments') throw new Error(`${p.id}: segments effect lists one color per segment`);
      expect({ id: p.id, segments: layer.segments }).toEqual({ id: p.id, segments: undefined });
    }
  }
});

test('no random layer reuses the seed of another built-in on the same effect (so no palette-and-seed near-copies)', () => {
  const signature = (l: LightProgram['layers'][number]): string | null => (l.seed === undefined ? null : `${l.effect}|${l.seed}`);
  const others = BUILTIN_PROGRAMS.filter((p) => !COLLECTION.includes(p));
  const used = new Set(others.flatMap((p) => p.layers.map(signature)).filter((s): s is string => s !== null));
  for (const p of COLLECTION) {
    for (const layer of p.layers) {
      const s = signature(layer);
      expect({ id: p.id, reused: s !== null && used.has(s), layer: s }).toMatchObject({ id: p.id, reused: false });
    }
  }
});

test('at most two programs are energetic', () => {
  expect(COLLECTION.filter((p) => p.tags?.includes('energetic')).length).toBeLessThanOrEqual(2);
});

describe.each(SEGMENT_COUNTS)('on a lamp of %i segments', (count) => {
  test('every program renders valid frames of the right length', () => {
    for (const p of rendered) {
      for (const t of [0, 1234, 7777]) {
        const frame = renderFrame(p, t, defaultParamValues(p), count);
        expect(frame.colors).toHaveLength(count);
        for (const c of frame.colors) {
          for (const v of [c.r, c.g, c.b]) expect(Number.isInteger(v) && v >= 0 && v <= 255).toBe(true);
        }
      }
    }
  });

  test('palette holds: rendered every 100 ms for 12 s, >= 5% of samples are lit and >= 85% of lit segments fall in the collection hues with saturation >= 85%', () => {
    for (const p of rendered) {
      const { samples, lit, ok } = paletteShare(p, count, range(0, PALETTE_MS, 100));
      expect({ id: p.id, lit: lit / samples, enoughLit: lit >= 0.05 * samples }).toMatchObject({ id: p.id, enoughLit: true });
      expect({ id: p.id, holds: ok / lit >= 0.85, share: ok / lit }).toMatchObject({ id: p.id, holds: true });
    }
  });

  test.each([100, 33])(
    'flash safety, sampled every %i ms over 30 s: no channel of the whole lamp or of any single segment has more than 3 swings in any 1 s',
    (step) => {
      for (const p of rendered) {
        const params = defaultParamValues(p);
        const lamp: Level[] = [];
        const single: Level[][] = Array.from({ length: count }, () => []);
        for (let t = 0; t <= FLASH_MS; t += step) {
          const frame = renderFrame(p, t, params, count);
          lamp.push({ t, ...lampLevels(frame) });
          frame.colors.forEach((c, i) =>
            single[i].push({ t, ...lampLevels({ colors: [c], brightness: frame.brightness }) }),
          );
        }
        expect({ id: p.id, part: 'lamp', safe: worstSwings(lamp) <= 3 }).toEqual({ id: p.id, part: 'lamp', safe: true });
        single.forEach((samples, i) => {
          expect({ id: p.id, part: `segment ${i}`, safe: worstSwings(samples) <= 3 }).toEqual({
            id: p.id,
            part: `segment ${i}`,
            safe: true,
          });
        });
      }
    },
  );

  test('at least two programs are calm: the whole-lamp level moves < 0.15 per second; every program tagged calm is', () => {
    const calm = rendered.filter((p) => biggestSecondStep(lampSamples(p, count, 100, FLASH_MS)) < CALM_STEP);
    expect(calm.length).toBeGreaterThanOrEqual(2);
    for (const p of rendered.filter((q) => q.tags?.includes('calm'))) {
      expect({ id: p.id, calm: calm.includes(p) }).toEqual({ id: p.id, calm: true });
    }
  });

  test('animated programs keep moving (not frozen): slow ones over a minute, the rest over 10 s', () => {
    for (const p of rendered.filter((q) => q.kind === 'animated')) {
      const params = defaultParamValues(p);
      const span = (p.durationMs ?? 0) >= 60_000 ? 60_000 : 10_000;
      const seen = new Set(range(0, span, span / 20).map((t) => JSON.stringify(renderFrame(p, t, params, count).colors)));
      expect({ id: p.id, distinct: seen.size > 1 }).toEqual({ id: p.id, distinct: true });
    }
  });
});
