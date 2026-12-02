/**
 * How the Library groups programs: the collections in the Home order (Red first, then Fire, Ocean,
 * Sunset, Neon, Aurora), then the everyday built-ins, then the user's own programs. A collection's
 * programs are the built-ins with its id prefix (`builtin-red-…`) or its tag, so a collection that
 * lands later (Fire) groups itself without a code change here.
 */
import { BUILTIN_PROGRAMS } from '@/lib/engine/builtins';
import type { LightProgram } from '@/lib/engine/program';

export type ProgramGroup = { id: string; title: string; programs: LightProgram[] };

type CollectionDef = { id: string; title: string; prefix: string; tag: string };

export const COLLECTION_DEFS: CollectionDef[] = ['red', 'fire', 'ocean', 'sunset', 'neon', 'aurora'].map((id) => ({
  id,
  title: `${id[0]!.toUpperCase()}${id.slice(1)} collection`,
  prefix: `builtin-${id}-`,
  tag: id,
}));

export const USER_GROUP_TITLE = 'Your programs';
export const EVERYDAY_TITLE = 'Everyday';

/** Splits built-ins into the collections (by id prefix first, then by tag) and the everyday rest. */
function splitBuiltins(builtins: LightProgram[]): { collections: ProgramGroup[]; everyday: LightProgram[] } {
  const byId = new Map<string, LightProgram[]>(COLLECTION_DEFS.map((d) => [d.id, []]));
  const everyday: LightProgram[] = [];
  for (const program of builtins) {
    const def =
      COLLECTION_DEFS.find((d) => program.id.startsWith(d.prefix)) ??
      COLLECTION_DEFS.find((d) => program.id.startsWith('builtin-') && (program.tags ?? []).includes(d.tag));
    if (def) byId.get(def.id)!.push(program);
    else everyday.push(program);
  }
  const collections = COLLECTION_DEFS.map((d) => ({ id: d.id, title: d.title, programs: byId.get(d.id)! })).filter((g) => g.programs.length > 0);
  return { collections, everyday };
}

const shipped = splitBuiltins(BUILTIN_PROGRAMS);

/** The collections shipped in this build, in Library order (empty ones left out). */
export const COLLECTIONS: ProgramGroup[] = shipped.collections;

/** Built-ins that are not part of a collection. */
export const EVERYDAY_PROGRAMS: LightProgram[] = shipped.everyday;

/** The Library's Programs tab, top to bottom. The user group is left out when empty. */
export function programGroups(userPrograms: LightProgram[], builtins: LightProgram[] = BUILTIN_PROGRAMS): ProgramGroup[] {
  const { collections, everyday } = builtins === BUILTIN_PROGRAMS ? shipped : splitBuiltins(builtins);
  const groups: ProgramGroup[] = [...collections, { id: 'everyday', title: EVERYDAY_TITLE, programs: everyday }];
  if (userPrograms.length > 0) groups.push({ id: 'yours', title: USER_GROUP_TITLE, programs: [...userPrograms].reverse() });
  return groups;
}

/** The title of the group a program belongs to ("Red collection", "Everyday", "Your programs"). */
export function groupTitleOf(program: LightProgram): string {
  const collection = COLLECTIONS.find((c) => c.programs.some((p) => p.id === program.id));
  if (collection) return collection.title;
  return program.createdBy === 'builtin' ? EVERYDAY_TITLE : USER_GROUP_TITLE;
}
