/**
 * The Red collection: valid, red, and gentle enough to watch in a dark room, on lamps of 7, 14 and
 * 15 segments (the segment count is a lamp profile value, so no program may depend on one).
 */
import { luminance, rgbToHsv } from '../color';
import { H8076_PROFILE } from '../govee/profile';
import { BUILTIN_PROGRAMS, findBuiltin } from './builtins';
import { FLASH_RULE, lampLevels, maxSwingsInWindow } from './flash';
import { defaultParamValues, normalizeProgram } from './normalize';
import type { LightProgram } from './program';
import { renderFrame } from './render';
import { RED_COLLECTION } from './redCollection';

const SEGMENT_COUNTS = [7, 14, H8076_PROFILE.segments];
const SAMPLE_MS = 12_000;
const rendered = RED_COLLECTION.filter((p) => p.kind !== 'native');

/** Fraction of lit segments (luminance > 8%) whose hue lies in 330-30 degrees, over `times`. */
function redShare(p: LightProgram, count: number, times: number[]): { lit: number; red: number } {
  const params = defaultParamValues(p);
  let lit = 0;
  let red = 0;
  for (const t of times) {
    for (const c of renderFrame(p, t, params, count).colors) {
      if (luminance(c) <= 0.08) continue;
      lit++;
      const { h } = rgbToHsv(c);
      if (h >= 330 || h <= 30) red++;
    }
  }
  return { lit, red };
}

const range = (from: number, to: number, step: number): number[] => {
  const out: number[] = [];
  for (let t = from; t <= to; t += step) out.push(t);
  return out;
};

test('the collection has the 12 programs, in tour order, ending with the native music one', () => {
  expect(RED_COLLECTION.map((p) => p.name)).toEqual([
    'Plasma Blade',
    'Heartbeat',
    'Stacked Reds',
    'Magma Drift',
    'Ember Hearth',
    'Rubies',
    'Red Sunrise',
    'Siren',
    'Red Rhythm',
    'Wine-Dark Sea',
    'Blood Moon',
    'Night Red',
  ]);
  for (const p of RED_COLLECTION) {
    expect(p.createdBy).toBe('builtin');
    expect(p.tags).toContain('red');
  }
});

test('every Red collection program normalizes with zero warnings', () => {
  for (const p of RED_COLLECTION) {
    const { program, warnings } = normalizeProgram(p);
    expect({ id: p.id, warnings }).toEqual({ id: p.id, warnings: [] });
    expect(program).toEqual(p);
  }
});

test('ids are unique, start with builtin-red- and do not collide with other built-ins', () => {
  const ids = RED_COLLECTION.map((p) => p.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) expect(id).toMatch(/^builtin-red-[a-z0-9]+(-[a-z0-9]+)*$/);
  const others = BUILTIN_PROGRAMS.filter((p) => !RED_COLLECTION.includes(p));
  expect(others.length).toBeGreaterThan(0);
  for (const p of others) expect(ids).not.toContain(p.id);
  const start = BUILTIN_PROGRAMS.indexOf(RED_COLLECTION[0]);
  expect(start).toBeGreaterThan(0);
  expect(BUILTIN_PROGRAMS.slice(start, start + RED_COLLECTION.length)).toEqual(RED_COLLECTION);
});

test('findBuiltin("builtin-red-night-red") returns Night Red', () => {
  expect(findBuiltin('builtin-red-night-red')?.name).toBe('Night Red');
});

test('no program names a segment index or a segment count', () => {
  for (const p of RED_COLLECTION) {
    for (const layer of p.layers) {
      if (layer.effect === 'segments') throw new Error(`${p.id}: segments effect lists one color per segment`);
      expect({ id: p.id, segments: layer.segments }).toEqual({ id: p.id, segments: undefined });
    }
  }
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

  test('red dominates: rendered every 100 ms for 12 s, >= 85% of lit segments have hue 330-30 deg', () => {
    for (const p of rendered) {
      const { lit, red } = redShare(p, count, range(0, SAMPLE_MS, 100));
      expect({ id: p.id, redEnough: lit === 0 || red / lit >= 0.85, share: lit ? red / lit : 1 }).toMatchObject({
        id: p.id,
        redEnough: true,
      });
    }
  });

  test('red dominates over a whole loop (the sunrise is exempt in its last third)', () => {
    for (const p of rendered) {
      const loop = Math.min(p.durationMs ?? 10_000, 120_000);
      const until = p.id === 'builtin-red-red-sunrise' ? (loop * 2) / 3 : loop;
      const { lit, red } = redShare(p, count, range(0, until, 250));
      expect({ id: p.id, redEnough: lit === 0 || red / lit >= 0.85, share: lit ? red / lit : 1 }).toMatchObject({
        id: p.id,
        redEnough: true,
      });
    }
  });

  test.each([100, 33])(
    'flash safety, sampled every %i ms over 12 s: no channel of the whole lamp or of any single segment has more than 3 swings in any 1 s',
    (step) => {
      for (const p of rendered) {
        const params = defaultParamValues(p);
        const channels = ['r', 'g', 'b'] as const;
        const lamp: { t: number; r: number; g: number; b: number }[] = [];
        const single: { t: number; r: number; g: number; b: number }[][] = Array.from({ length: count }, () => []);
        for (let t = 0; t <= SAMPLE_MS; t += step) {
          const frame = renderFrame(p, t, params, count);
          lamp.push({ t, ...lampLevels(frame) });
          frame.colors.forEach((c, i) =>
            single[i].push({ t, ...lampLevels({ colors: [c], brightness: frame.brightness }) }),
          );
        }
        const worst = (samples: typeof lamp): number =>
          Math.max(
            ...channels.map((ch) =>
              maxSwingsInWindow(
                samples.map((s) => ({ t: s.t, v: s[ch] })),
                FLASH_RULE.windowMs,
                FLASH_RULE.threshold,
              ),
            ),
          );
        expect({ id: p.id, part: 'lamp', swings: worst(lamp) <= 3 }).toEqual({ id: p.id, part: 'lamp', swings: true });
        single.forEach((samples, i) => {
          expect({ id: p.id, part: `segment ${i}`, swings: worst(samples) <= 3 }).toEqual({
            id: p.id,
            part: `segment ${i}`,
            swings: true,
          });
        });
      }
    },
  );

  test('animated programs keep moving (not frozen) over 10 s, except the slow sunrise which moves over a minute', () => {
    for (const p of rendered.filter((q) => q.kind === 'animated')) {
      const params = defaultParamValues(p);
      const span = p.id === 'builtin-red-red-sunrise' ? 60_000 : 10_000;
      const seen = new Set(range(0, span, span / 20).map((t) => JSON.stringify(renderFrame(p, t, params, count).colors)));
      expect({ id: p.id, distinct: seen.size > 1 }).toEqual({ id: p.id, distinct: true });
    }
  });
});
