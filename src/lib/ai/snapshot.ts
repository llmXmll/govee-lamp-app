/**
 * The app's snapshot for Claude (see snapshotCore.ts), read from the app's lamp service, player
 * and store singletons.
 */
import { player } from '../engine/player';
import { lamp } from '../lamp/service';
import { useAppStore } from '../store/store';
import { buildSnapshotFrom, type AppSnapshot } from './snapshotCore';

export type { AppSnapshot } from './snapshotCore';

/** Reads the lamp service, player, store and built-ins. User items come newest first. */
export function buildSnapshot(): AppSnapshot {
  return buildSnapshotFrom({ lamp, player, data: useAppStore.getState(), now: new Date() });
}
