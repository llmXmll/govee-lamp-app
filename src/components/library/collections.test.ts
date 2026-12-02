import { BUILTIN_PROGRAMS } from '@/lib/engine/builtins';
import type { LightProgram } from '@/lib/engine/program';
import { FIRE_COLLECTION } from '@/lib/engine/fireCollection';
import { RED_COLLECTION } from '@/lib/engine/redCollection';

import { COLLECTIONS as APP_COLLECTIONS } from '@/lib/collections';

import { COLLECTION_DEFS, COLLECTIONS, EVERYDAY_PROGRAMS, groupTitleOf, programGroups, USER_GROUP_TITLE } from './collections';

const mine: LightProgram = { id: 'prog-1', name: 'Mine', kind: 'static', layers: [], createdBy: 'user' };

describe('Library program groups', () => {
  it('orders the collections Red, Fire, Trip, Ocean, Sunset, Neon, Aurora', () => {
    expect(COLLECTIONS.map((c) => c.id)).toEqual(['red', 'fire', 'trip', 'ocean', 'sunset', 'neon', 'aurora']);
    expect(COLLECTIONS[0].programs).toEqual(RED_COLLECTION);
    expect(COLLECTIONS[1].programs).toEqual(FIRE_COLLECTION);
  });

  it('takes its order and titles from the one list in src/lib/collections', () => {
    expect(COLLECTION_DEFS.map((d) => [d.id, d.title])).toEqual(APP_COLLECTIONS.map((c) => [c.id, c.title]));
  });

  it('everyday built-ins are the built-ins outside every collection', () => {
    const inCollections = new Set(COLLECTIONS.flatMap((c) => c.programs.map((p) => p.id)));
    expect(EVERYDAY_PROGRAMS.length).toBeGreaterThan(0);
    expect(EVERYDAY_PROGRAMS.every((p) => !inCollections.has(p.id))).toBe(true);
    expect(EVERYDAY_PROGRAMS.length + inCollections.size).toBe(BUILTIN_PROGRAMS.length);
  });

  it('lists the user programs last, newest first, and only when there are any', () => {
    expect(programGroups([]).map((g) => g.id)).toEqual(['red', 'fire', 'trip', 'ocean', 'sunset', 'neon', 'aurora', 'everyday']);
    const groups = programGroups([mine, { ...mine, id: 'prog-2', name: 'Newer' }]);
    expect(groups[groups.length - 1].title).toBe(USER_GROUP_TITLE);
    expect(groups[groups.length - 1].programs.map((p) => p.id)).toEqual(['prog-2', 'prog-1']);
  });

  it('groups extra fire programs (ids builtin-fire-…, tag fire) into the Fire collection after Red', () => {
    const fire: LightProgram = { id: 'builtin-fire-embers', name: 'Embers', kind: 'static', layers: [], createdBy: 'builtin', tags: ['fire'] };
    const tagged: LightProgram = { id: 'builtin-hearth', name: 'Hearth', kind: 'static', layers: [], createdBy: 'builtin', tags: ['fire'] };
    const groups = programGroups([], [...BUILTIN_PROGRAMS, fire, tagged]);
    expect(groups.map((g) => g.id)).toEqual(['red', 'fire', 'trip', 'ocean', 'sunset', 'neon', 'aurora', 'everyday']);
    expect(groups[1].title).toBe('Fire collection');
    expect(groups[1].programs.map((p) => p.id)).toEqual([...FIRE_COLLECTION.map((p) => p.id), 'builtin-fire-embers', 'builtin-hearth']);
    expect(groups.find((g) => g.id === 'everyday')!.programs).not.toContain(tagged);
    expect(programGroups([], BUILTIN_PROGRAMS.filter((p) => !p.id.startsWith('builtin-fire-'))).map((g) => g.id)).not.toContain('fire');
  });

  it('names the group a program belongs to', () => {
    expect(groupTitleOf(RED_COLLECTION[0])).toBe('Red collection');
    expect(groupTitleOf(EVERYDAY_PROGRAMS[0])).toBe('Everyday');
    expect(groupTitleOf(mine)).toBe(USER_GROUP_TITLE);
  });
});
