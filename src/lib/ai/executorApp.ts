/**
 * The app's assistant-turn executor: executor.ts with the app singletons (lamp service, store,
 * player) as its default dependencies. Not node-safe (the player singleton pulls in
 * expo-keep-awake and React Native); the Mac hub passes its own deps to executor.ts.
 */
import { normalizeProgram } from '../engine/normalize';
import { player } from '../engine/player';
import { newId } from '../ids';
import { lamp } from '../lamp/service';
import { useAppStore } from '../store/store';
import type { ChatActionResult } from '../store/types';
import { executeAssistantTurn as executeWith, type ExecutorDeps } from './executor';
import type { AssistantTurn } from './schema';

/** The app singletons, looked up when a turn runs (never at import). */
export function appDeps(): ExecutorDeps {
  return {
    lamp,
    getStore: () => useAppStore.getState(),
    player,
    normalize: normalizeProgram,
    newId,
    now: () => Date.now(),
  };
}

/** executor.ts `executeAssistantTurn`; deps defaults to the app singletons. */
export function executeAssistantTurn(turn: AssistantTurn, deps: ExecutorDeps = appDeps()): Promise<ChatActionResult[]> {
  return executeWith(turn, deps);
}
