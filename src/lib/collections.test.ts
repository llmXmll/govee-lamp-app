import { BUILTIN_PROGRAMS } from './engine/builtins';
import { FIRE_COLLECTION } from './engine/fireCollection';
import { COLLECTIONS, FIRE, findCollection, RED } from './collections';

describe('collections', () => {
  it('Red is first, with its twelve programs in tour order', () => {
    expect(COLLECTIONS[0]).toBe(RED);
    expect(RED.title).toBe('Red collection');
    expect(RED.programs).toHaveLength(12);
    expect(RED.programs[0].id).toBe('builtin-red-plasma-blade');
    expect(RED.programs[11].id).toBe('builtin-red-night-red');
  });

  it('Fire comes second, right after Red, with the Fire collection programs', () => {
    expect(COLLECTIONS[1]).toBe(FIRE);
    expect(FIRE.id).toBe('fire');
    expect(FIRE.title).toBe('Fire collection');
    expect(FIRE.programs).toEqual(FIRE_COLLECTION);
    expect(COLLECTIONS.map((c) => c.id)).toEqual(['red', 'fire', 'trip', 'ocean', 'sunset', 'neon', 'aurora']);
  });

  it('every collection program is a built-in and every id is unique', () => {
    const ids = COLLECTIONS.flatMap((c) => c.programs.map((p) => p.id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(BUILTIN_PROGRAMS.some((p) => p.id === id)).toBe(true);
  });

  it('findCollection takes a route param (string, array or undefined)', () => {
    expect(findCollection('ocean')?.title).toBe('Ocean collection');
    expect(findCollection(['aurora'])?.name).toBe('Aurora');
    expect(findCollection('nope')).toBeNull();
    expect(findCollection(undefined)).toBeNull();
  });
});

describe('tourAction', () => {
  it('is a long sequence of runProgram + wait pairs in tour order', () => {
    const { tourAction, TOUR_STEP_MS } = require('./collections');
    const action = tourAction(RED);
    expect(action.kind).toBe('sequence');
    expect(action.repeat).toBeGreaterThanOrEqual(100);
    expect(action.steps).toHaveLength(24);
    RED.programs.forEach((p, i) => {
      expect(action.steps[2 * i]).toEqual({ kind: 'runProgram', programId: p.id });
      expect(action.steps[2 * i + 1]).toEqual({ kind: 'wait', ms: TOUR_STEP_MS });
    });
  });
});
