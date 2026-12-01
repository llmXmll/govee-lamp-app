/**
 * Executes the actions of an AssistantTurn in order and reports one result per action.
 * Never throws: a failing action becomes { ok: false, error }.
 *
 * CONTRACT STUB: implemented test-first by the plan task that owns this file.
 */
import type { normalizeProgram } from '../engine/normalize';
import type { Player } from '../engine/player';
import type { LampService } from '../lamp/service';
import { notImplemented } from '../notImplemented';
import type { AppStore } from '../store/store';
import type { ChatActionResult } from '../store/types';
import type { AssistantTurn } from './schema';

export interface ExecutorDeps {
  lamp: Pick<LampService, 'run'>;
  getStore(): AppStore;
  player: Pick<Player, 'play'>;
  normalize: typeof normalizeProgram;
  newId(prefix: string): string;
  now(): number;
}

/** deps defaults to the app singletons. */
export async function executeAssistantTurn(
  _turn: AssistantTurn,
  _deps?: ExecutorDeps,
): Promise<ChatActionResult[]> {
  return notImplemented('executeAssistantTurn');
}
