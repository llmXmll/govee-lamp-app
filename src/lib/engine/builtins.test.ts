/**
 * Built-in programs: valid, renderable, varied and calm by default.
 */
import { BUILTIN_PROGRAMS, findBuiltin } from './builtins';
import { defaultParamValues, normalizeProgram } from './normalize';
import { EFFECT_TYPES } from './program';
import { renderFrame } from './render';
import { AURORA_COLLECTION } from './auroraCollection';
import { FIRE_COLLECTION } from './fireCollection';
import { NEON_COLLECTION } from './neonCollection';
import { TRIP_COLLECTION } from './tripCollection';
import { OCEAN_COLLECTION } from './oceanCollection';
import { RED_COLLECTION } from './redCollection';
import { SUNSET_COLLECTION } from './sunsetCollection';

const graphemes = (s: string): number => [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s)].length;

test('at least 12 programs, ids unique and start with "builtin-"', () => {
  expect(BUILTIN_PROGRAMS.length).toBeGreaterThanOrEqual(12);
  const ids = BUILTIN_PROGRAMS.map((p) => p.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) expect(id).toMatch(/^builtin-[a-z0-9]+(-[a-z0-9]+)*$/);
});

test('every builtin: normalizeProgram returns no warnings and renderFrame is valid at t=0 and t=1234', () => {
  expect(BUILTIN_PROGRAMS.length).toBeGreaterThan(0);
  for (const p of BUILTIN_PROGRAMS) {
    const { program, warnings } = normalizeProgram(p);
    expect({ id: p.id, warnings }).toEqual({ id: p.id, warnings: [] });
    expect(program).toEqual(p);
    for (const t of [0, 1234]) {
      const frame = renderFrame(p, t, defaultParamValues(p), 15);
      expect(frame.colors).toHaveLength(15);
      for (const c of frame.colors) {
        for (const v of [c.r, c.g, c.b]) expect(Number.isInteger(v) && v >= 0 && v <= 255).toBe(true);
      }
      expect(frame.brightness).toBeGreaterThanOrEqual(1);
      expect(frame.brightness).toBeLessThanOrEqual(100);
    }
  }
});

test('covers every effect except "segments" and "keyframes" at least once, plus one native scene and one native music program', () => {
  const used = new Set(BUILTIN_PROGRAMS.flatMap((p) => p.layers.map((l) => l.effect)));
  const missing = EFFECT_TYPES.filter((e) => e !== 'segments' && e !== 'keyframes' && !used.has(e));
  expect(missing).toEqual([]);
  expect(BUILTIN_PROGRAMS.some((p) => p.kind === 'native' && p.native?.kind === 'scene')).toBe(true);
  expect(BUILTIN_PROGRAMS.some((p) => p.kind === 'native' && p.native?.kind === 'music')).toBe(true);
});

test('each builtin has a name, one emoji, a one-sentence description and createdBy "builtin"', () => {
  expect(BUILTIN_PROGRAMS.length).toBeGreaterThan(0);
  for (const p of BUILTIN_PROGRAMS) {
    expect(p.createdBy).toBe('builtin');
    expect(p.name.trim().split(/\s+/).length).toBeLessThanOrEqual(4);
    expect(graphemes(p.emoji ?? '')).toBe(1);
    expect(p.emoji).toMatch(/\p{Extended_Pictographic}/u);
    expect(p.description).toMatch(/^[A-Z][^.!?]*[.!?]$/);
  }
});

test('strobe stays gentle: speed 30 or less', () => {
  const strobes = BUILTIN_PROGRAMS.flatMap((p) => p.layers).filter((l) => l.effect === 'strobe');
  expect(strobes.length).toBeGreaterThan(0);
  for (const layer of strobes) {
    expect(typeof layer.speed).toBe('number');
    expect(layer.speed as number).toBeLessThanOrEqual(30);
  }
});

test('animated builtins move', () => {
  expect(BUILTIN_PROGRAMS.some((p) => p.kind === 'animated')).toBe(true);
  const still = BUILTIN_PROGRAMS.filter((p) => {
    if (p.kind !== 'animated') return false;
    const params = defaultParamValues(p);
    return JSON.stringify(renderFrame(p, 0, params, 15)) === JSON.stringify(renderFrame(p, 3000, params, 15));
  }).map((p) => p.id);
  expect(still).toEqual([]);
});

test('findBuiltin("builtin-…") returns it; unknown -> undefined', () => {
  expect(findBuiltin('builtin-nope')).toBeUndefined();
  expect(findBuiltin('')).toBeUndefined();
  expect(BUILTIN_PROGRAMS.length).toBeGreaterThan(1);
  for (const p of BUILTIN_PROGRAMS) expect(findBuiltin(p.id)).toBe(p);
});

test('names are unique across every built-in (the Fire collection owns Campfire)', () => {
  const names = BUILTIN_PROGRAMS.map((p) => p.name.toLowerCase());
  expect(new Set(names).size).toBe(names.length);
  expect(findBuiltin('builtin-campfire')).toBeUndefined();
  expect(findBuiltin('builtin-fire-campfire')?.name).toBe('Campfire');
});

test('BUILTIN_PROGRAMS order is [the everyday ones, RED, FIRE, OCEAN, SUNSET, NEON, AURORA, TRIP]', () => {
  const collections = [RED_COLLECTION, FIRE_COLLECTION, OCEAN_COLLECTION, SUNSET_COLLECTION, NEON_COLLECTION, AURORA_COLLECTION, TRIP_COLLECTION];
  const tail = collections.flat();
  expect(BUILTIN_PROGRAMS.slice(-tail.length)).toEqual(tail);
  const everyday = BUILTIN_PROGRAMS.slice(0, -tail.length);
  expect(everyday.length).toBeGreaterThan(0);
  for (const p of everyday) expect(tail.map((q) => q.id)).not.toContain(p.id);
});

test('findBuiltin finds one program from each collection', () => {
  expect(findBuiltin('builtin-red-night-red')?.name).toBe('Night Red');
  expect(findBuiltin('builtin-fire-campfire')?.name).toBe('Campfire');
  expect(findBuiltin('builtin-ocean-deep-water')?.name).toBe('Deep Water');
  expect(findBuiltin('builtin-sunset-golden-hour')?.name).toBe('Golden Hour');
  expect(findBuiltin('builtin-neon-neon-sign')?.name).toBe('Neon Sign');
  expect(findBuiltin('builtin-aurora-northern-lights')?.name).toBe('Northern Lights');
  expect(findBuiltin('builtin-trip-acid-river')?.name).toBe('Acid River');
});
