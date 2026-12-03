/**
 * The assistant in hub mode: the question goes to the Mac hub (`ai.ask`), which asks Claude with
 * the key it holds and answers with the AssistantTurn; chat.ts then runs that turn through the
 * app's executor like any other. The chat history stays on this device: the hub is sent the last
 * HUB_HISTORY messages with each question and keeps none.
 */
import { NO_ANSWER, NOT_CONNECTED } from '../hub/client';
import type { HubMethod } from '../hub/protocol';
import type { ChatMessage } from '../store/types';
import { AssistantError } from './assistant';
import { AssistantTurnSchema, type AssistantTurn } from './schema';

/** The hub takes at most this many earlier messages (hub/src/dispatch.ts AI_MAX_HISTORY). */
export const HUB_HISTORY = 20;

const BAD_ANSWER = "The hub's answer came back in a shape the app can't use. Please try again.";
const FAILED = 'The lamp hub could not ask Claude. Please try again.';

export type HubCall = (method: HubMethod, ...args: unknown[]) => Promise<unknown>;

/** Resolves a validated AssistantTurn or rejects with AssistantError (the hub's own sentence). */
export async function askHub(history: ChatMessage[], userText: string, call: HubCall): Promise<AssistantTurn> {
  let value: unknown;
  try {
    value = await call('ai.ask', history.slice(-HUB_HISTORY), userText);
  } catch (e) {
    const message = e instanceof Error && e.message ? e.message : FAILED;
    throw new AssistantError(message, message === NOT_CONNECTED || message === NO_ANSWER ? 'network' : 'unknown');
  }
  const turn = AssistantTurnSchema.safeParse(value);
  if (!turn.success) throw new AssistantError(BAD_ANSWER, 'invalid_output');
  return turn.data;
}
