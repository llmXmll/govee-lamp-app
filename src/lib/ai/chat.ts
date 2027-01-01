/**
 * Chat orchestration used by the AI screen: append the user message, ask Claude, execute the
 * actions, append the assistant message (or a friendly error). The UI only calls chat.send().
 * In hub mode the question goes to the Mac hub instead (askHub.ts): no key on this device is
 * needed, and the turn that comes back runs through the same executor. The history stays here.
 */
import { callHub, getHubMode } from '../hub/session';
import { newId } from '../ids';
import { getSecret } from '../store/secrets';
import { useAppStore, type AppStore } from '../store/store';
import type { ChatMessage } from '../store/types';
import { askAssistant, AssistantError, type AssistantErrorCode } from './assistant';
import { askHub } from './askHub';
import { executeAssistantTurn } from './executorApp';
import type { AssistantTurn } from './schema';
import { buildSnapshot, type AppSnapshot } from './snapshot';

export type ChatStatus = {
  busy: boolean;
  /** Last error, cleared on the next send. */
  error: { code: AssistantErrorCode; message: string } | null;
};

export interface ChatController {
  /** Never rejects. Ignored while busy. */
  send(text: string): Promise<void>;
  /** Aborts the in-flight request (no assistant message is added). */
  cancel(): void;
  getStatus(): ChatStatus;
  subscribe(fn: (s: ChatStatus) => void): () => void;
}

export interface ChatDeps {
  getStore(): AppStore;
  getApiKey(): Promise<string | null>;
  ask: typeof askAssistant;
  /** In hub mode: the function that asks the hub (the local key and `ask` are not used). Null in direct mode. */
  remoteAsk?(): ((history: ChatMessage[], userText: string) => Promise<AssistantTurn>) | null;
  execute: typeof executeAssistantTurn;
  snapshot(): AppSnapshot;
  newId(prefix: string): string;
  now(): number;
}

export const IDLE_CHAT_STATUS: ChatStatus = { busy: false, error: null };

const NO_KEY_MESSAGE = 'Add your Claude API key in Settings to use the assistant.';
const UNKNOWN_ERROR_MESSAGE = 'Something went wrong. Please try again.';
const MAX_SUGGESTIONS = 3;

type ChatError = NonNullable<ChatStatus['error']>;

export function createChat(deps: ChatDeps): ChatController {
  let status = IDLE_CHAT_STATUS;
  /** The Claude request cancel() can abort; null once its reply is in (executing it is not cancelled). */
  let request: AbortController | null = null;
  const listeners = new Set<(s: ChatStatus) => void>();

  const setStatus = (next: ChatStatus) => {
    status = next;
    listeners.forEach((fn) => fn(next));
  };

  const append = (message: Omit<ChatMessage, 'id' | 'createdAt'>) =>
    deps.getStore().appendChat({ id: deps.newId('msg'), createdAt: deps.now(), ...message });

  async function send(text: string): Promise<void> {
    const userText = text.trim();
    if (!userText || status.busy) return;
    const controller = new AbortController();
    request = controller;
    setStatus({ busy: true, error: null });
    let error: ChatError | null = null;
    try {
      const history = deps.getStore().chat.filter((m) => !m.error);
      append({ role: 'user', text: userText });
      const remote = deps.remoteAsk?.() ?? null;
      let turn: AssistantTurn;
      if (remote) {
        turn = await remote(history, userText);
      } else {
        const apiKey = await deps.getApiKey();
        if (controller.signal.aborted) return;
        if (!apiKey) {
          error = { code: 'no_key', message: NO_KEY_MESSAGE };
          return;
        }
        turn = await deps.ask({
          history,
          userText,
          snapshot: deps.snapshot(),
          settings: deps.getStore().settings,
          apiKey,
          signal: controller.signal,
        });
      }
      if (controller.signal.aborted) return;
      request = null;
      const actions = await deps.execute(turn);
      append({ role: 'assistant', text: turn.reply, actions, suggestions: cleanSuggestions(turn.suggestions) });
    } catch (e) {
      if (controller.signal.aborted) return;
      error = toChatError(e);
      append({ role: 'assistant', text: error.message, error: error.code });
    } finally {
      if (!controller.signal.aborted) {
        request = null;
        setStatus({ busy: false, error });
      }
    }
  }

  return {
    send,
    cancel() {
      if (!request) return;
      request.abort();
      request = null;
      setStatus(IDLE_CHAT_STATUS);
    },
    getStatus: () => status,
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

/** At most MAX_SUGGESTIONS non-blank suggestions. */
function cleanSuggestions(suggestions: string[] = []): string[] {
  return suggestions
    .map((s) => s.trim())
    .filter((s) => s !== '')
    .slice(0, MAX_SUGGESTIONS);
}

function toChatError(e: unknown): ChatError {
  return e instanceof AssistantError
    ? { code: e.code, message: e.message }
    : { code: 'unknown', message: UNKNOWN_ERROR_MESSAGE };
}

/** The app's chat, wired to the real store, Keychain key, Claude call, executor and state snapshot. */
export const chat: ChatController = createChat({
  getStore: () => useAppStore.getState(),
  getApiKey: () => getSecret('anthropicApiKey'),
  ask: (input) => askAssistant(input),
  remoteAsk: () => (getHubMode() === 'hub' ? (history, userText) => askHub(history, userText, callHub) : null),
  execute: (turn) => executeAssistantTurn(turn),
  snapshot: () => buildSnapshot(),
  newId: (prefix) => newId(prefix),
  now: () => Date.now(),
});
