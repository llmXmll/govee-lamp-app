/**
 * The hub's assistant: one Claude call per chat message with Apurv's key from the Mac's secrets
 * file and a snapshot of the hub's own lamp, player and data. The turn goes back to the asking
 * client, which runs its actions through the hub like any other call.
 *
 * Limit: AI_PER_HOUR calls per rolling hour for each non-owner, counted both by client id and by
 * network address (normalized: IPv4-mapped IPv6 is the plain IPv4, lowercase), so a fresh,
 * self-chosen client id does not get a fresh 20; either key at its limit refuses. The owner is
 * unlimited and not counted. A call counts once it goes to Claude (not when the key is missing or
 * the limit is hit).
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
  /** Per non-owner key (`id:` client id, `ip:` address): when its calls in the last hour went to Claude, oldest first. */
  const calls = new Map<string, number[]>();

  /** Throws the limit copy when any key used its hour; otherwise counts this call against every key. */
  function take(keys: string[]) {
    const now = o.now();
    const recents = keys.map((k) => {
      const recent = (calls.get(k) ?? []).filter((t) => now - t < HOUR_MS);
      calls.set(k, recent);
      return recent;
    });
    const full = recents.filter((r) => r.length >= AI_PER_HOUR);
    if (full.length > 0) {
      const waitMs = Math.max(...full.map((r) => r[r.length - AI_PER_HOUR]! + HOUR_MS - now));
      throw new AssistantError(AI_COPY.tooMany(Math.max(1, Math.ceil(waitMs / MINUTE_MS))), 'rate_limited');
    }
    for (const r of recents) r.push(now);
  }

  return async ({ history, userText, owner, clientId, address }) => {
    const apiKey = await o.getKey();
    if (!apiKey) throw new AssistantError(AI_COPY.noKey, 'no_key');
    if (!owner) {
      const ip = normalizeAddress(address);
      take(ip ? [`id:${clientId}`, `ip:${ip}`] : [`id:${clientId}`]);
    }
    return ask({ history, userText, snapshot: o.snapshot(), settings: o.getStore().settings, apiKey });
  };
}

/** The address a limit counts by: trimmed, lowercase, IPv4-mapped IPv6 (::ffff:a.b.c.d) as plain IPv4. */
export function normalizeAddress(address: string | undefined): string {
  const a = (address ?? '').trim().toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  return mapped ? mapped[1]! : a;
}
