/**
 * The hub's assistant: one Claude call per chat message with Apurv's key from the Mac's secrets
 * file and a snapshot of the hub's own lamp, player and data. The turn goes back to the asking
 * client, which runs its actions through the hub like any other call.
 *
 * Limit: AI_PER_HOUR calls per rolling hour for each non-owner client id; the owner is unlimited.
 * A call counts once it goes to Claude (not when the key is missing or the limit is hit).
 */
import { askAssistant, AssistantError } from '../../src/lib/ai/assistant';
import type { AppSnapshot } from '../../src/lib/ai/snapshotCore';
import { AI_PER_HOUR } from '../../src/lib/hub/protocol';
import type { AppStore } from '../../src/lib/store/storeCore';
import type { AiHandler } from './dispatch';

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

export const AI_COPY = {
  noKey: "The AI needs Apurv's key on the Mac.",
  tooMany: (minutes: number) => `That's ${AI_PER_HOUR} AI messages this hour. Try again in ${minutes} min.`,
};

export interface AiHandlerOptions {
  /** Apurv's Anthropic key from the secrets file; null when not set. */
  getKey(): Promise<string | null>;
  getStore(): AppStore;
  /** The hub's state for Claude (buildSnapshotFrom with the hub's lamp, player and data). */
  snapshot(): AppSnapshot;
  now(): number;
  /** Tests inject a fake; default askAssistant. */
  ask?: typeof askAssistant;
}

export function createAiHandler(o: AiHandlerOptions): AiHandler {
  const ask = o.ask ?? askAssistant;
  /** Per non-owner client id: when its calls in the last hour went to Claude, oldest first. */
  const calls = new Map<string, number[]>();

  /** Throws the limit copy when `clientId` used its hour; otherwise counts this call. */
  function take(clientId: string) {
    const now = o.now();
    const recent = (calls.get(clientId) ?? []).filter((t) => now - t < HOUR_MS);
    if (recent.length >= AI_PER_HOUR) {
      calls.set(clientId, recent);
      const waitMs = recent[0]! + HOUR_MS - now;
      throw new AssistantError(AI_COPY.tooMany(Math.max(1, Math.ceil(waitMs / MINUTE_MS))), 'rate_limited');
    }
    recent.push(now);
    calls.set(clientId, recent);
  }

  return async ({ history, userText, owner, clientId }) => {
    const apiKey = await o.getKey();
    if (!apiKey) throw new AssistantError(AI_COPY.noKey, 'no_key');
    if (!owner) take(clientId);
    return ask({ history, userText, snapshot: o.snapshot(), settings: o.getStore().settings, apiKey });
  };
}
