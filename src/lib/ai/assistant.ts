/**
 * One Claude call per user message -> AssistantTurn (structured output).
 * API usage rules are in docs/ARCHITECTURE.md ("API usage").
 *
 * CONTRACT STUB: implemented test-first by the plan task that owns this file.
 */
import type Anthropic from '@anthropic-ai/sdk';

import { notImplemented } from '../notImplemented';
import type { ChatMessage, Settings } from '../store/types';
import type { AssistantTurn } from './schema';
import type { AppSnapshot } from './snapshot';

export type AssistantErrorCode =
  | 'no_key'
  | 'auth'
  | 'rate_limited'
  | 'overloaded'
  | 'refusal'
  | 'max_tokens'
  | 'network'
  | 'invalid_output'
  | 'cancelled'
  | 'unknown';

/** Errors the chat screen can explain in one friendly sentence (message is that sentence). */
export class AssistantError extends Error {
  constructor(
    message: string,
    public readonly code: AssistantErrorCode,
  ) {
    super(message);
    this.name = 'AssistantError';
  }
}

export interface AskAssistantInput {
  /** Earlier messages, oldest first (the last ~20 are sent). */
  history: ChatMessage[];
  userText: string;
  snapshot: AppSnapshot;
  settings: Settings;
  apiKey: string;
  signal?: AbortSignal;
  /** Tests inject a fake; defaults to createClient(apiKey). */
  client?: Anthropic;
}

/** Resolves a validated AssistantTurn or rejects with AssistantError. */
export async function askAssistant(_input: AskAssistantInput): Promise<AssistantTurn> {
  return notImplemented('askAssistant');
}
