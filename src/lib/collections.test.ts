import { BUILTIN_PROGRAMS } from './engine/builtins';
import { COLLECTIONS, findCollection, RED } from './collections';

describe('collections', () => {
  it('Red is first, with its twelve programs in tour order', () => {
    expect(COLLECTIONS[0]).toBe(RED);
    expect(RED.title).toBe('Red collection');
    expect(RED.programs).toHaveLength(12);
    expect(RED.programs[0].id).toBe('builtin-red-plasma-blade');
    expect(RED.programs[11].id).toBe('builtin-red-night-red');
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
