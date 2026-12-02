/**
 * How the Library groups programs: the collections in the Home order (Red first), then the everyday
 * built-ins, then the user's own programs.
 */
import { AURORA_COLLECTION } from '@/lib/engine/auroraCollection';
import { BUILTIN_PROGRAMS } from '@/lib/engine/builtins';
import { NEON_COLLECTION } from '@/lib/engine/neonCollection';
import { OCEAN_COLLECTION } from '@/lib/engine/oceanCollection';
import type { LightProgram } from '@/lib/engine/program';
import { RED_COLLECTION } from '@/lib/engine/redCollection';
import { SUNSET_COLLECTION } from '@/lib/engine/sunsetCollection';

export type ProgramGroup = { id: string; title: string; programs: LightProgram[] };

export const COLLECTIONS: ProgramGroup[] = [
  { id: 'red', title: 'Red collection', programs: RED_COLLECTION },
  { id: 'ocean', title: 'Ocean collection', programs: OCEAN_COLLECTION },
  { id: 'sunset', title: 'Sunset collection', programs: SUNSET_COLLECTION },
  { id: 'neon', title: 'Neon collection', programs: NEON_COLLECTION },
  { id: 'aurora', title: 'Aurora collection', programs: AURORA_COLLECTION },
];

const collectionIds = new Set(COLLECTIONS.flatMap((c) => c.programs.map((p) => p.id)));

/** Built-ins that are not part of a collection. */
export const EVERYDAY_PROGRAMS: LightProgram[] = BUILTIN_PROGRAMS.filter((p) => !collectionIds.has(p.id));

export const USER_GROUP_TITLE = 'Your programs';

/** The Library's Programs tab, top to bottom. The user group is left out when empty. */
export function programGroups(userPrograms: LightProgram[]): ProgramGroup[] {
  const groups = [...COLLECTIONS, { id: 'everyday', title: 'Everyday', programs: EVERYDAY_PROGRAMS }];
  if (userPrograms.length > 0) groups.push({ id: 'yours', title: USER_GROUP_TITLE, programs: [...userPrograms].reverse() });
  return groups;
}

/** The title of the group a program belongs to ("Red collection", "Everyday", "Your programs"). */
export function groupTitleOf(program: LightProgram): string {
  return COLLECTIONS.find((c) => c.programs.some((p) => p.id === program.id))?.title ?? (collectionIds.has(program.id) || program.createdBy === 'builtin' ? 'Everyday' : USER_GROUP_TITLE);
}
