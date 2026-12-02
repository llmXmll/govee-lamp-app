import { BUILTIN_PROGRAMS } from '@/lib/engine/builtins';
import type { LightProgram } from '@/lib/engine/program';
import { RED_COLLECTION } from '@/lib/engine/redCollection';

import { COLLECTIONS, EVERYDAY_PROGRAMS, groupTitleOf, programGroups, USER_GROUP_TITLE } from './collections';

const mine: LightProgram = { id: 'prog-1', name: 'Mine', kind: 'static', layers: [], createdBy: 'user' };

describe('Library program groups', () => {
  it('orders the collections Red, Ocean, Sunset, Neon, Aurora', () => {
    expect(COLLECTIONS.map((c) => c.id)).toEqual(['red', 'ocean', 'sunset', 'neon', 'aurora']);
    expect(COLLECTIONS[0].programs).toBe(RED_COLLECTION);
  });

  it('everyday built-ins are the built-ins outside every collection', () => {
    const inCollections = new Set(COLLECTIONS.flatMap((c) => c.programs.map((p) => p.id)));
    expect(EVERYDAY_PROGRAMS.length).toBeGreaterThan(0);
    expect(EVERYDAY_PROGRAMS.every((p) => !inCollections.has(p.id))).toBe(true);
    expect(EVERYDAY_PROGRAMS.length + inCollections.size).toBe(BUILTIN_PROGRAMS.length);
  });

  it('lists the user programs last, newest first, and only when there are any', () => {
    expect(programGroups([]).map((g) => g.id)).toEqual(['red', 'ocean', 'sunset', 'neon', 'aurora', 'everyday']);
    const groups = programGroups([mine, { ...mine, id: 'prog-2', name: 'Newer' }]);
    expect(groups[groups.length - 1].title).toBe(USER_GROUP_TITLE);
    expect(groups[groups.length - 1].programs.map((p) => p.id)).toEqual(['prog-2', 'prog-1']);
  });

  it('names the group a program belongs to', () => {
    expect(groupTitleOf(RED_COLLECTION[0])).toBe('Red collection');
    expect(groupTitleOf(EVERYDAY_PROGRAMS[0])).toBe('Everyday');
    expect(groupTitleOf(mine)).toBe(USER_GROUP_TITLE);
  });
});
