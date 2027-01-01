import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';

import { H8076_PROFILE } from '../govee/profile';
import { INITIAL_LAMP_STATE, INITIAL_STATUS } from '../lamp/service';
import { DEFAULT_SETTINGS, type ChatMessage } from '../store/types';
import { askAssistant, AssistantError, type AskAssistantInput, type AssistantErrorCode } from './assistant';
import { createClient } from './client';
import { buildStateNote, buildSystemPrompt } from './prompt';
import { AssistantTurnSchema, type AssistantTurn } from './schema';
import type { AppSnapshot } from './snapshot';

type Params = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type Call = [params: Params, options?: { signal?: AbortSignal | null }];

const SNAPSHOT: AppSnapshot = {
  lamp: INITIAL_LAMP_STATE,
  status: { ...INITIAL_STATUS, kind: 'demo', connected: true },
  capabilities: null,
  profile: H8076_PROFILE,
  player: { programId: null, playing: false, params: {} },
  programs: [],
  panels: [],
  favorites: [],
  ideas: [],
  localTime: 'Tue 1 Dec, 21:40',
};

const TURN: AssistantTurn = {
  reply: 'Cozy amber, coming up.',
  actions: [{ type: 'applyNow', label: 'Cozy amber', action: { kind: 'color', color: '#ffb547' } }],
  suggestions: ['Make it dimmer'],
};

const SETTINGS = { ...DEFAULT_SETTINGS, aiModel: 'claude-sonnet-5-5', aiEffort: 'low' as const };

/** What client.beta.messages.parse resolves to (only the fields the assistant reads). */
const parsed = (turn: AssistantTurn | null, stop_reason = 'end_turn') => ({
  stop_reason,
  content: turn ? [{ type: 'text', text: JSON.stringify(turn) }] : [],
  parsed_output: turn,
});

/** What client.beta.messages.create resolves to. */
const textReply = (text: string, stop_reason = 'end_turn') => ({
  stop_reason,
  content: [{ type: 'text', text }],
});

function fakeClient() {
  const parse = jest.fn<Promise<unknown>, Call>(async () => parsed(TURN));
  const create = jest.fn<Promise<unknown>, Call>(async () => textReply(JSON.stringify(TURN)));
  const client = { beta: { messages: { parse, create } } } as unknown as Anthropic;
  return { client, parse, create };
}

function input(patch: Partial<AskAssistantInput> = {}): AskAssistantInput {
  return {
    history: [],
    userText: 'make it cozy',
    snapshot: SNAPSHOT,
    settings: SETTINGS,
    apiKey: 'sk-ant-test',
    ...patch,
  };
}

let nextId = 0;
const msg = (role: ChatMessage['role'], text: string, patch: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `m${nextId++}`,
  role,
  text,
  createdAt: nextId,
  ...patch,
});

/** Turns an error response into the APIError the SDK client throws for it, error_code subclasses included. */
class ErrorMaker extends Anthropic {
  make(status: number, body: object) {
    return this.makeStatusError(status, body, undefined, new Headers());
  }
}
const errorMaker = new ErrorMaker({ apiKey: 'sk-ant-test' });

const apiError = (status: number, type: string, message?: string, errorCode?: string) =>
  errorMaker.make(status, {
    type: 'error',
    error: { type, message, ...(errorCode ? { details: { error_code: errorCode } } : {}) },
  });

/** Matches exactly this text. */
const exactly = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

const WAIT_AND_RETRY = "Your key hit Claude's rate limit. Wait a minute and try again.";
const SPEND_LIMIT = 'Your Claude API spend limit was reached. Raise it in the Claude Console.';

async function expectFailure(promise: Promise<unknown>, code: AssistantErrorCode): Promise<AssistantError> {
  const error = await promise.then(
    () => {
      throw new Error(`expected AssistantError ${code}, but it resolved`);
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(AssistantError);
  expect(error).toMatchObject({ code });
  return error as AssistantError;
}

describe('askAssistant request', () => {
  test('request: model, max_tokens 16000, output_config {effort, format}, betas include server-side-fallback-2026-07-01, fallbacks "default", system has cache_control, no thinking/temperature', async () => {
    const { client, parse, create } = fakeClient();
    await askAssistant(input({ client }));

    expect(parse).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
    const [params] = parse.mock.calls[0];
    expect(params.model).toBe('claude-sonnet-5-5');
    expect(params.max_tokens).toBe(16000);
    expect(params.output_config?.effort).toBe('low');
    expect(params.output_config?.format).toEqual(
      expect.objectContaining({ type: 'json_schema', schema: betaZodOutputFormat(AssistantTurnSchema).schema }),
    );
    expect(params.betas).toContain('server-side-fallback-2026-07-01');
    expect(params.fallbacks).toBe('default');
    expect(params.system).toEqual([{ type: 'text', text: buildSystemPrompt(), cache_control: { type: 'ephemeral' } }]);
    expect(params).not.toHaveProperty('thinking');
    expect(params).not.toHaveProperty('temperature');
  });

  test('messages: last 20 history messages (errors skipped), alternating roles starting with user, final user message = state note + "\\n\\n" + userText', async () => {
    // 15 exchanges; the answer to question 14 was an error.
    const history: ChatMessage[] = [];
    for (let i = 1; i <= 15; i++) {
      history.push(msg('user', `question ${i}`));
      history.push(
        i === 14
          ? msg('assistant', 'Claude is overloaded right now.', { error: 'overloaded' })
          : msg('assistant', `answer ${i}`),
      );
    }
    const { client, parse } = fakeClient();
    await askAssistant(input({ client, history, userText: 'make it cozy' }));

    const { messages } = parse.mock.calls[0][0];
    const earlier = messages.slice(0, -1);
    expect(earlier).toHaveLength(20);
    expect(earlier.map((m) => m.role)).toEqual(Array.from({ length: 20 }, (_, i) => (i % 2 ? 'assistant' : 'user')));
    expect(earlier[0]).toEqual({ role: 'user', content: 'question 5' });
    expect(earlier.slice(-4)).toEqual([
      { role: 'user', content: 'question 13' },
      { role: 'assistant', content: 'answer 13' },
      { role: 'user', content: 'question 15' },
      { role: 'assistant', content: 'answer 15' },
    ]);
    expect(JSON.stringify(earlier)).not.toMatch(/question 14|overloaded/);
    expect(messages[messages.length - 1]).toEqual({
      role: 'user',
      content: `${buildStateNote(SNAPSHOT)}\n\nmake it cozy`,
    });
  });

  test('a question that never got an answer, or an answer with no question, is left out', async () => {
    const history = [msg('assistant', 'Hi! Ask me anything.'), msg('user', 'red'), msg('assistant', 'Done.'), msg('user', 'blue')];
    const { client, parse } = fakeClient();
    await askAssistant(input({ client, history, userText: 'green' }));

    expect(parse.mock.calls[0][0].messages.map((m) => m.content)).toEqual([
      'red',
      'Done.',
      `${buildStateNote(SNAPSHOT)}\n\ngreen`,
    ]);
  });

  test('earlier answers say what their actions did, so Claude knows what failed', async () => {
    const answer = msg('assistant', 'Saved it, and tried to tidy up.', {
      actions: [
        { type: 'saveProgram', label: 'Saved program Sunset Drift', ok: true, refId: 'prog-1' },
        { type: 'deleteItem', label: 'Delete Rainbow', ok: false, error: "Built-in programs can't be deleted." },
      ],
    });
    const { client, parse } = fakeClient();
    await askAssistant(input({ client, history: [msg('user', 'sunset please'), answer] }));

    expect(parse.mock.calls[0][0].messages[1]).toEqual({
      role: 'assistant',
      content:
        "Saved it, and tried to tidy up.\n\n[App: Saved program Sunset Drift (prog-1); failed: Delete Rainbow (Built-in programs can't be deleted.)]",
    });
  });
});

describe('askAssistant result', () => {
  test('returns parsed_output on success', async () => {
    const { client } = fakeClient();
    await expect(askAssistant(input({ client }))).resolves.toEqual(TURN);
  });

  test('stop_reason "refusal" -> AssistantError code refusal', async () => {
    const { client, parse } = fakeClient();
    parse.mockResolvedValue(parsed(null, 'refusal'));
    await expectFailure(askAssistant(input({ client })), 'refusal');
  });

  test('stop_reason "max_tokens" -> code max_tokens', async () => {
    const { client, parse } = fakeClient();
    parse.mockResolvedValue(parsed(null, 'max_tokens'));
    await expectFailure(askAssistant(input({ client })), 'max_tokens');
  });

  test('a reply cut off mid-JSON still reports max_tokens (the SDK parses eagerly with our format)', async () => {
    const { client, parse } = fakeClient();
    // Like the SDK: parse() runs output_config.format.parse on the text before we see stop_reason.
    parse.mockImplementation(async (params) => {
      const text = '{"reply":"Here is your sun';
      const format = params.output_config?.format as unknown as { parse(text: string): unknown };
      return { stop_reason: 'max_tokens', content: [{ type: 'text', text }], parsed_output: format.parse(text) };
    });
    await expectFailure(askAssistant(input({ client })), 'max_tokens');
  });

  test('a finished reply without a parsed turn -> invalid_output', async () => {
    const { client, parse } = fakeClient();
    parse.mockResolvedValue(parsed(null, 'end_turn'));
    await expectFailure(askAssistant(input({ client })), 'invalid_output');
  });

  test('400 schema rejection -> retries once without output_config.format, parses JSON text with zod', async () => {
    const { client, parse, create } = fakeClient();
    parse.mockRejectedValue(apiError(400, 'invalid_request_error', 'output_config.format.schema: Schema is too complex'));
    create.mockResolvedValue(textReply(`Here you go:\n\`\`\`json\n${JSON.stringify(TURN)}\n\`\`\``));

    await expect(askAssistant(input({ client }))).resolves.toEqual(TURN);

    expect(parse).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
    const [first] = parse.mock.calls[0];
    const [retry] = create.mock.calls[0];
    expect(retry.output_config).toEqual({ effort: 'low' });
    expect(retry.model).toBe(first.model);
    expect(retry.max_tokens).toBe(16000);
    expect(retry.messages).toEqual(first.messages);
    expect(retry.betas).toEqual(first.betas);
    expect(retry.fallbacks).toBe('default');
    // Same cached system prompt first, then the plain-JSON instruction.
    const system = retry.system as Anthropic.Beta.Messages.BetaTextBlockParam[];
    expect(system[0]).toEqual((first.system as Anthropic.Beta.Messages.BetaTextBlockParam[])[0]);
    expect(system[1].text).toMatch(/JSON/);
  });

  test('retry text that does not validate -> code invalid_output', async () => {
    const { client, parse, create } = fakeClient();
    parse.mockRejectedValue(apiError(400, 'invalid_request_error', 'output_config.format: unsupported schema'));
    create.mockResolvedValue(textReply('{"reply": 42, "actions": "none"}'));
    await expectFailure(askAssistant(input({ client })), 'invalid_output');

    create.mockResolvedValue(textReply('Sorry, I can only answer in prose.'));
    await expectFailure(askAssistant(input({ client })), 'invalid_output');
  });

  test('a 400 on the retry too is not retried again -> unknown, with the API message', async () => {
    const { client, parse, create } = fakeClient();
    const rejection = apiError(400, 'invalid_request_error', 'Your credit balance is too low.');
    parse.mockRejectedValue(rejection);
    create.mockRejectedValue(rejection);

    const error = await expectFailure(askAssistant(input({ client })), 'unknown');
    expect(error.message).toContain('Your credit balance is too low.');
    expect(parse).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe('askAssistant errors', () => {
  test.each<[string, () => unknown, AssistantErrorCode, RegExp]>([
    ['AuthenticationError -> code auth with message mentioning Settings', () => apiError(401, 'authentication_error', 'invalid x-api-key'), 'auth', /Settings/],
    ['a key made outside a workspace -> auth, in plain words: no header names, a workspace key and Settings', () => apiError(403, 'permission_error', 'This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header with the ID of the workspace to use. Add the header, or use an API key that is scoped to a workspace.'), 'auth', /^This Claude API key isn't tied to a workspace\. In the Claude Console, open a workspace, create a key there, and paste it in Settings\.$/],
    ['PermissionDeniedError -> code auth, pointing at Settings', () => apiError(403, 'permission_error', 'not allowed'), 'auth', /Settings/],
    ['NotFoundError (bad model id) -> unknown, naming the model and Settings', () => apiError(404, 'not_found_error', 'model: x'), 'unknown', /claude-sonnet-5-5.*Settings/],
    ['RateLimitError -> rate_limited', () => apiError(429, 'rate_limit_error', 'slow down'), 'rate_limited', exactly(WAIT_AND_RETRY)],
    ['ramp limit (429 ramp_limit_exceeded) -> rate_limited, wait and try again', () => apiError(429, 'rate_limit_error', 'Usage is growing too fast.', 'ramp_limit_exceeded'), 'rate_limited', exactly(WAIT_AND_RETRY)],
    ['contract spend limit -> rate_limited, raise it in the Console, then the API message', () => apiError(429, 'rate_limit_error', 'Contract spend limit reached.', 'contract_spend_limit_reached'), 'rate_limited', exactly(`${SPEND_LIMIT} Contract spend limit reached.`)],
    ['enforced spend limit -> rate_limited, raise it in the Console, then the API message', () => apiError(429, 'rate_limit_error', 'Monthly usage limit reached.', 'enforced_spend_limit_reached'), 'rate_limited', exactly(`${SPEND_LIMIT} Monthly usage limit reached.`)],
    ['529/overloaded -> overloaded', () => apiError(529, 'overloaded_error', 'Overloaded'), 'overloaded', /\w/],
    ['APIConnectionError -> network', () => new Anthropic.APIConnectionError({ message: 'Connection error.' }), 'network', /internet/i],
    ['APIConnectionTimeoutError -> network', () => new Anthropic.APIConnectionTimeoutError(), 'network', /\w/],
    ['other server errors -> unknown', () => apiError(500, 'api_error', 'Internal error'), 'unknown', /try again/i],
    ['anything else -> unknown', () => new TypeError('boom'), 'unknown', /\w/],
  ])('%s', async (_name, makeError, code, message) => {
    const { client, parse, create } = fakeClient();
    parse.mockRejectedValue(makeError());
    const error = await expectFailure(askAssistant(input({ client })), code);
    expect(error.message).toMatch(message);
    expect(create).not.toHaveBeenCalled();
  });

  test('a spend limit without an API message shows only the spend-limit sentence', async () => {
    const spendLimit = apiError(429, 'rate_limit_error', undefined, 'enforced_spend_limit_reached');
    expect(spendLimit).toBeInstanceOf(Anthropic.EnforcedSpendLimitReachedError); // what the SDK client throws
    const { client, parse } = fakeClient();
    parse.mockRejectedValue(spendLimit);
    const error = await expectFailure(askAssistant(input({ client })), 'rate_limited');
    expect(error.message).toBe(SPEND_LIMIT);
  });

  test('aborted signal -> cancelled', async () => {
    const { client, parse } = fakeClient();
    parse.mockImplementation(
      (_params, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(new Anthropic.APIUserAbortError()));
        }),
    );
    const controller = new AbortController();
    const pending = askAssistant(input({ client, signal: controller.signal }));
    controller.abort();
    await expectFailure(pending, 'cancelled');
  });

  test('a signal aborted before the call, or a reply that lands after cancel -> cancelled', async () => {
    const { client, parse } = fakeClient();
    const early = new AbortController();
    early.abort();
    await expectFailure(askAssistant(input({ client, signal: early.signal })), 'cancelled');
    expect(parse).not.toHaveBeenCalled();

    const late = new AbortController();
    parse.mockImplementation(async () => {
      late.abort(); // the user cancels while the (signal-ignoring) request finishes
      return parsed(TURN);
    });
    await expectFailure(askAssistant(input({ client, signal: late.signal })), 'cancelled');

    const lateRefusal = new AbortController();
    parse.mockImplementation(async () => {
      lateRefusal.abort();
      return parsed(null, 'refusal');
    });
    await expectFailure(askAssistant(input({ client, signal: lateRefusal.signal })), 'cancelled');
  });

  test('blank API key and no client -> no_key, nothing sent', async () => {
    const error = await expectFailure(askAssistant(input({ apiKey: '  ' })), 'no_key');
    expect(error.message).toMatch(/Settings/);
  });
});

describe('createClient', () => {
  test('makes an SDK client for the key that is allowed where the SDK sees a browser (the web build)', () => {
    const scope = globalThis as { document?: unknown };
    scope.document = {};
    try {
      expect(() => new Anthropic({ apiKey: 'sk-ant-test' })).toThrow(/browser/);
      const client = createClient('sk-ant-test');
      expect(client).toBeInstanceOf(Anthropic);
      expect(client.apiKey).toBe('sk-ant-test');
    } finally {
      delete scope.document;
    }
  });

  test('retries a failed request at most once and gives up on a hung one after 5 minutes', () => {
    const client = createClient('sk-ant-test');
    expect(client.maxRetries).toBe(1);
    expect(client.timeout).toBe(300_000);
  });
});
