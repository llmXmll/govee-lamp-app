/**
 * One Claude call per user message -> AssistantTurn (structured output).
 * API usage rules are in docs/ARCHITECTURE.md ("API usage").
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';

import type { ChatMessage, Settings } from '../store/types';
import { createClient } from './client';
import { buildStateNote, buildSystemPrompt } from './prompt';
import { AssistantTurnSchema, type AssistantTurn } from './schema';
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

type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type TextBlockParam = Anthropic.Beta.Messages.BetaTextBlockParam;
type ContentBlock = Anthropic.Beta.Messages.BetaContentBlock;

/** Earlier chat messages sent along (even, so the window starts with a question). */
const MAX_HISTORY = 20;
const MAX_TOKENS = 16000;
/** Server-side refusal fallback; with `fallbacks: 'default'` the API picks the fallback model. */
const BETAS: Anthropic.Beta.AnthropicBeta[] = ['server-side-fallback-2026-07-01'];

const OUTPUT_FORMAT = betaZodOutputFormat(AssistantTurnSchema);

/**
 * OUTPUT_FORMAT whose parse returns null instead of throwing. messages.parse() parses the reply
 * text before we can look at it and throws on a partial reply (cut off at max_tokens, or refused
 * midway), which would hide stop_reason; with this, stop_reason is checked first.
 */
const TOLERANT_FORMAT = {
  ...OUTPUT_FORMAT,
  parse(text: string): AssistantTurn | null {
    try {
      return OUTPUT_FORMAT.parse(text);
    } catch {
      return null;
    }
  },
};

/** Resolves a validated AssistantTurn or rejects with AssistantError. */
export async function askAssistant(input: AskAssistantInput): Promise<AssistantTurn> {
  try {
    const turn = await requestTurn(input);
    throwIfCancelled(input.signal); // the reply landed after the user cancelled
    return turn;
  } catch (error) {
    throw toAssistantError(error, input);
  }
}

async function requestTurn(input: AskAssistantInput): Promise<AssistantTurn> {
  const { settings, signal } = input;
  throwIfCancelled(signal);
  const client = input.client ?? clientFor(input.apiKey);
  const request = {
    model: settings.aiModel,
    max_tokens: MAX_TOKENS,
    betas: BETAS,
    fallbacks: 'default' as const,
    messages: buildMessages(input),
  };
  const system: TextBlockParam[] = [
    { type: 'text', text: buildSystemPrompt(), cache_control: { type: 'ephemeral' } },
  ];

  try {
    const reply = await client.beta.messages.parse(
      { ...request, system, output_config: { effort: settings.aiEffort, format: TOLERANT_FORMAT } },
      { signal },
    );
    throwIfUnfinished(reply.stop_reason);
    if (!reply.parsed_output) throw invalidOutput();
    return reply.parsed_output;
  } catch (error) {
    if (!(error instanceof Anthropic.BadRequestError)) throw error;
  }

  // A 400 here usually means the API rejected the output schema: ask once more for the same JSON
  // as plain text (keeping the cached system prompt first) and validate it ourselves.
  throwIfCancelled(signal);
  const reply = await client.beta.messages.create(
    {
      ...request,
      system: [...system, { type: 'text', text: plainJsonInstruction() }],
      output_config: { effort: settings.aiEffort },
    },
    { signal },
  );
  throwIfUnfinished(reply.stop_reason);
  return parseTurnText(reply.content);
}

function clientFor(apiKey: string): Anthropic {
  const key = apiKey.trim();
  if (!key) throw new AssistantError('Add your Claude API key in Settings to use the assistant.', 'no_key');
  return createClient(key);
}

/** The answered exchanges (last MAX_HISTORY messages), then the state note + the new text. */
function buildMessages({ history, snapshot, userText }: AskAssistantInput): MessageParam[] {
  return [
    ...pastExchanges(history).slice(-MAX_HISTORY),
    { role: 'user', content: `${buildStateNote(snapshot)}\n\n${userText}` },
  ];
}

/**
 * The chat as alternating user/assistant messages, starting with the user. Error replies are left
 * out, and with them the question they answered: a question without an answer (or an answer
 * without a question) is dropped.
 */
function pastExchanges(history: ChatMessage[]): MessageParam[] {
  const messages: MessageParam[] = [];
  for (const m of history) {
    const text = m.role === 'user' ? m.text : assistantText(m);
    if (m.error || !text.trim()) continue;
    const last = messages[messages.length - 1];
    if (m.role === 'user') {
      if (last?.role === 'user') messages.pop();
      messages.push({ role: 'user', content: text });
    } else if (last?.role === 'user') {
      messages.push({ role: 'assistant', content: text });
    }
  }
  if (messages[messages.length - 1]?.role === 'user') messages.pop();
  return messages;
}

/** The reply plus an [App: ...] note on what its actions did, so Claude knows what failed. */
function assistantText(m: ChatMessage): string {
  if (!m.actions?.length) return m.text;
  const outcomes = m.actions.map((a) =>
    a.ok ? `${a.label}${a.refId ? ` (${a.refId})` : ''}` : `failed: ${a.label} (${a.error ?? 'no reason given'})`,
  );
  return [m.text, `[App: ${outcomes.join('; ')}]`].filter(Boolean).join('\n\n');
}

/** Used only for the retry without output_config.format. */
function plainJsonInstruction(): string {
  return [
    'Structured output is not available for this request.',
    'Answer with only a JSON object, and no other text, that matches this JSON Schema:',
    JSON.stringify(OUTPUT_FORMAT.schema),
  ].join('\n');
}

/** The first {...} in the reply text, validated against AssistantTurnSchema. */
function parseTurnText(content: ContentBlock[]): AssistantTurn {
  const text = content.map((block) => (block.type === 'text' ? block.text : '')).join('');
  const result = AssistantTurnSchema.safeParse(parseJson(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)));
  if (!result.success) throw invalidOutput();
  return result.data;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new AssistantError('Cancelled.', 'cancelled');
}

/** A refusal or a cut-off reply has no usable turn, whatever text came back. */
function throwIfUnfinished(stopReason: string | null): void {
  if (stopReason === 'refusal') {
    throw new AssistantError("Claude can't help with that one. Try asking another way.", 'refusal');
  }
  if (stopReason === 'max_tokens') {
    throw new AssistantError('That answer got too long and was cut off. Try asking for something smaller.', 'max_tokens');
  }
}

const invalidOutput = () =>
  new AssistantError("Claude's answer came back in a shape the app can't use. Please try again.", 'invalid_output');

/** 429 error codes that waiting won't fix: an organization spend limit. (A ramp limit passes with time.) */
const SPEND_LIMIT_CODES = new Set<string | null>(['contract_spend_limit_reached', 'enforced_spend_limit_reached']);

/** Typed SDK errors -> one friendly sentence each. Once the user cancels, nothing else is reported. */
function toAssistantError(error: unknown, { signal, settings }: AskAssistantInput): AssistantError {
  const fail = (message: string, code: AssistantErrorCode) => new AssistantError(message, code);
  if (signal?.aborted || error instanceof Anthropic.APIUserAbortError) return fail('Cancelled.', 'cancelled');
  if (error instanceof AssistantError) return error;
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return fail('Claude took too long to answer. Please try again.', 'network');
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return fail("Couldn't reach Claude. Check your internet connection.", 'network');
  }
  // Whatever status it comes with: the key was made outside a workspace, and the raw text (headers, ids) helps nobody.
  if (error instanceof Anthropic.APIError && /not scoped to a workspace|anthropic-workspace-id/i.test(error.apiMessage ?? error.message)) {
    return fail("This Claude API key isn't tied to a workspace. In the Claude Console, open a workspace, create a key there, and paste it in Settings.", 'auth');
  }
  if (error instanceof Anthropic.AuthenticationError) {
    return fail('Your Claude API key was rejected. Check it in Settings.', 'auth');
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return fail(`Your Claude API key can't use ${settings.aiModel}. Check the key and model in Settings.`, 'auth');
  }
  if (error instanceof Anthropic.NotFoundError) {
    return fail(`The model "${settings.aiModel}" isn't available to your API key. Pick another one in Settings.`, 'unknown');
  }
  if (error instanceof Anthropic.RateLimitError && SPEND_LIMIT_CODES.has(error.errorCode)) {
    const message = 'Your Claude API spend limit was reached. Raise it in the Claude Console.';
    return fail(error.apiMessage ? `${message} ${error.apiMessage}` : message, 'rate_limited');
  }
  if (error instanceof Anthropic.RateLimitError) {
    return fail("Your key hit Claude's rate limit. Wait a minute and try again.", 'rate_limited');
  }
  if (error instanceof Anthropic.OverloadedError || (error instanceof Anthropic.APIError && error.type === 'overloaded_error')) {
    return fail('Claude is overloaded right now. Try again in a moment.', 'overloaded');
  }
  if (error instanceof Anthropic.InternalServerError) {
    return fail('Claude had a problem on its side. Please try again in a moment.', 'unknown');
  }
  if (error instanceof Anthropic.APIError) {
    return fail(error.apiMessage ? `Claude couldn't take that request: ${error.apiMessage}` : "Claude couldn't take that request.", 'unknown');
  }
  return fail('Something went wrong talking to Claude. Please try again.', 'unknown');
}
