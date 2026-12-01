/**
 * Chat orchestration used by the AI screen: append the user message, ask Claude, execute the
 * actions, append the assistant message (or a friendly error). The UI only calls chat.send().
 *
 * CONTRACT STUB: implemented test-first by the plan task that owns this file.
 */
import { notImplemented } from '../notImplemented';
import type { AppStore } from '../store/store';
import type { askAssistant, AssistantErrorCode } from './assistant';
import type { executeAssistantTurn } from './executor';
import type { AppSnapshot } from './snapshot';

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
  execute: typeof executeAssistantTurn;
  snapshot(): AppSnapshot;
  newId(prefix: string): string;
  now(): number;
}

export const IDLE_CHAT_STATUS: ChatStatus = { busy: false, error: null };

export function createChat(_deps: ChatDeps): ChatController {
  return notImplemented('createChat');
}

export const chat: ChatController = {
  send: async () => notImplemented('chat.send'),
  cancel: () => notImplemented('chat.cancel'),
  getStatus: () => IDLE_CHAT_STATUS,
  subscribe: () => () => {},
};
