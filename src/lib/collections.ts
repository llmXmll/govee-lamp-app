/**
 * The built-in collections shown through the collection screen (src/app/collection/[id].tsx), by
 * route id. Red is first on Home, Fire second. Pure: no React Native imports.
 */
import { AURORA_COLLECTION } from './engine/auroraCollection';
import { FIRE_COLLECTION } from './engine/fireCollection';
import { NEON_COLLECTION } from './engine/neonCollection';
import { OCEAN_COLLECTION } from './engine/oceanCollection';
import type { LightProgram } from './engine/program';
import type { SequenceAction } from './lamp/actions';
import { RED_COLLECTION } from './engine/redCollection';
import { SUNSET_COLLECTION } from './engine/sunsetCollection';
import { TRIP_COLLECTION } from './engine/tripCollection';

export type CollectionId = 'red' | 'fire' | 'ocean' | 'sunset' | 'neon' | 'aurora' | 'trip';

export interface Collection {
  id: CollectionId;
  /** "Red collection" */
  title: string;
  /** "Red" */
  name: string;
  /** In tour order. */
  programs: LightProgram[];
}

const collection = (id: CollectionId, name: string, programs: LightProgram[]): Collection => ({
  id,
  name,
  title: `${name} collection`,
  programs,
});

/** Every collection, Red first, then Fire: the one order Home, the Library and the collection screen share. */
export const COLLECTIONS: Collection[] = [
  collection('red', 'Red', RED_COLLECTION),
  collection('fire', 'Fire', FIRE_COLLECTION),
  collection('trip', 'Trip', TRIP_COLLECTION),
  collection('ocean', 'Ocean', OCEAN_COLLECTION),
  collection('sunset', 'Sunset', SUNSET_COLLECTION),
  collection('neon', 'Neon', NEON_COLLECTION),
  collection('aurora', 'Aurora', AURORA_COLLECTION),
];

export const RED = COLLECTIONS[0];
export const FIRE = COLLECTIONS[1];

/** The collection with this route id (any string, e.g. a URL param), or null. */
export function findCollection(id: string | string[] | undefined): Collection | null {
  const key = Array.isArray(id) ? id[0] : id;
  return COLLECTIONS.find((c) => c.id === key) ?? null;
}

/** Milliseconds each program plays during "Play all". */
export const TOUR_STEP_MS = 30_000;

/** How many times the tour goes round (the lamp service clamps a sequence's repeat to its maximum). */
export const TOUR_ROUNDS = 100;

/** What a tour needs of a collection: any program list with an id (the program screen tours "Everyday" / "Your programs" too). */
export type Setlist = { id: string; programs: LightProgram[] };

/** "Play all": every program in tour order, TOUR_STEP_MS each, round and round, as one sequence action. */
export function tourAction(collection: Setlist): SequenceAction {
  return {
    kind: 'sequence',
    repeat: TOUR_ROUNDS,
    steps: collection.programs.flatMap((p) => [
      { kind: 'runProgram' as const, programId: p.id },
      { kind: 'wait' as const, ms: TOUR_STEP_MS },
    ]),
  };
}
