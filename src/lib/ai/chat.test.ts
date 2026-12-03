import { INITIAL_DATA, type AppStore } from '../store/store';
import { DEFAULT_SETTINGS, type ChatActionResult, type ChatMessage } from '../store/types';
import { AssistantError, type AskAssistantInput } from './assistant';
import { createChat, type ChatDeps, type ChatStatus } from './chat';
import type { AssistantTurn } from './schema';
import type { AppSnapshot } from './snapshot';

const NOW = 1_764_600_000_000;
const SNAPSHOT = { localTime: 'Tue 1 Dec, 21:40' } as AppSnapshot;
const IDLE: ChatStatus = { busy: false, error: null };

const TURN: AssistantTurn = {
  reply: 'Cozy warm white, coming up.',
  actions: [{ type: 'applyNow', label: 'Warm white', action: { kind: 'white', kelvin: 2700 } }],
  suggestions: ['Make it dimmer', '   ', ' Save it as a favorite ', 'Add a slow fade', 'Make a panel'],
};
const RESULTS: ChatActionResult[] = [{ type: 'applyNow', label: 'Warm white', ok: true }];

/** In-memory stand-in for useAppStore (chat + settings): getStore() is a fresh snapshot, like getState(). */
function createFakeStore(chat: ChatMessage[]) {
  let data = { ...INITIAL_DATA, chat };
  const appendChat = (m: ChatMessage) => {
    data = { ...data, chat: [...data.chat, m] };
  };
  return {
    getStore: () => ({ ...data, appendChat }) as AppStore,
    get chat() {
      return data.chat;
    },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** An ask() that stays pending until the test settles `reply`; `called` resolves with its input. */
function pendingAsk() {
  const called = deferred<AskAssistantInput>();
  const reply = deferred<AssistantTurn>();
  const ask = jest.fn((input: AskAssistantInput) => {
    called.resolve(input);
    return reply.promise;
  });
  return { ask, called: called.promise, reply };
}

function setup(overrides: Partial<ChatDeps> = {}, chat: ChatMessage[] = []) {
  const store = createFakeStore(chat);
  let count = 0;
  const ask = jest.fn(async (_input: AskAssistantInput) => TURN);
  const execute = jest.fn(async (_turn: AssistantTurn) => RESULTS);
  const controller = createChat({
    getStore: store.getStore,
    getApiKey: async () => 'sk-ant-test',
    ask,
    execute,
    snapshot: () => SNAPSHOT,
    newId: (prefix: string) => `${prefix}-${++count}`,
    now: () => NOW,
    ...overrides,
  });
  return { controller, store, ask, execute };
}

test('send appends the user message, then the assistant reply with action results and ≤ 3 suggestions', async () => {
  const { controller, store, ask, execute } = setup();

  await controller.send('  make it cozy  ');

  expect(ask).toHaveBeenCalledWith({
    history: [],
    userText: 'make it cozy',
    snapshot: SNAPSHOT,
    settings: DEFAULT_SETTINGS,
    apiKey: 'sk-ant-test',
    signal: expect.any(AbortSignal),
  });
  expect(execute).toHaveBeenCalledWith(TURN);
  expect(store.chat).toEqual([
    { id: 'msg-1', role: 'user', text: 'make it cozy', createdAt: NOW },
    {
      id: 'msg-2',
      role: 'assistant',
      text: 'Cozy warm white, coming up.',
      createdAt: NOW,
      actions: RESULTS,
      suggestions: ['Make it dimmer', 'Save it as a favorite', 'Add a slow fade'],
    },
  ]);
  expect(controller.getStatus()).toEqual(IDLE);
});

test('no API key -> status.error {code:"no_key"}, no assistant message, ask not called', async () => {
  const { controller, store, ask } = setup({ getApiKey: async () => null });

  await controller.send('make it red');

  expect(ask).not.toHaveBeenCalled();
  expect(store.chat.map((m) => m.role)).toEqual(['user']);
  expect(controller.getStatus()).toEqual({
    busy: false,
    error: { code: 'no_key', message: 'Add your Claude API key in Settings to use the assistant.' },
  });
});

test('AssistantError -> assistant message {text: friendly message, error: code} and status.error', async () => {
  const message = 'Claude is very busy right now. Try again in a minute.';
  const { controller, store, execute } = setup({
    ask: async () => {
      throw new AssistantError(message, 'overloaded');
    },
  });

  await controller.send('make it red');

  expect(execute).not.toHaveBeenCalled();
  expect(store.chat[1]).toEqual({ id: 'msg-2', role: 'assistant', text: message, createdAt: NOW, error: 'overloaded' });
  expect(controller.getStatus()).toEqual({ busy: false, error: { code: 'overloaded', message } });
});

test('any other failure becomes a friendly "unknown" error and send still resolves', async () => {
  const { controller, store } = setup({
    snapshot: () => {
      throw new Error('snapshot exploded');
    },
  });

  await expect(controller.send('make it red')).resolves.toBeUndefined();

  const reply = store.chat[1];
  expect(reply).toMatchObject({ role: 'assistant', error: 'unknown' });
  expect(reply.text).toMatch(/try again/i);
  expect(controller.getStatus()).toEqual({ busy: false, error: { code: 'unknown', message: reply.text } });
});

describe('cancel', () => {
  test('cancel() aborts: no assistant message, status idle', async () => {
    const { ask, called, reply } = pendingAsk();
    const { controller, store, execute } = setup({ ask });

    const sending = controller.send('make it red');
    const input = await called;
    expect(controller.getStatus().busy).toBe(true);
    controller.cancel();

    expect(input.signal?.aborted).toBe(true);
    expect(controller.getStatus()).toEqual(IDLE);
    reply.reject(new AssistantError('Cancelled.', 'cancelled'));
    await sending;
    expect(execute).not.toHaveBeenCalled();
    expect(store.chat.map((m) => m.role)).toEqual(['user']);
    expect(controller.getStatus()).toEqual(IDLE);
  });

  test('a reply that arrives after cancel() is dropped', async () => {
    const { ask, called, reply } = pendingAsk();
    const { controller, store, execute } = setup({ ask });

    const sending = controller.send('make it red');
    await called;
    controller.cancel();
    reply.resolve(TURN);
    await sending;

    expect(execute).not.toHaveBeenCalled();
    expect(store.chat.map((m) => m.role)).toEqual(['user']);
    expect(controller.getStatus()).toEqual(IDLE);
  });

  test('cancel() while the actions run is too late: the reply is still added', async () => {
    const started = deferred<void>();
    const executed = deferred<ChatActionResult[]>();
    const execute = jest.fn((_turn: AssistantTurn) => {
      started.resolve();
      return executed.promise;
    });
    const { controller, store } = setup({ execute });

    const sending = controller.send('make it red');
    await started.promise;
    controller.cancel();
    expect(controller.getStatus().busy).toBe(true);
    executed.resolve(RESULTS);
    await sending;

    expect(store.chat.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(controller.getStatus()).toEqual(IDLE);
  });
});

test('send while busy is ignored', async () => {
  const { ask, reply } = pendingAsk();
  const { controller, store } = setup({ ask });

  const first = controller.send('one');
  await controller.send('two');
  reply.resolve(TURN);
  await first;

  expect(ask).toHaveBeenCalledTimes(1);
  expect(store.chat.map((m) => [m.role, m.text])).toEqual([
    ['user', 'one'],
    ['assistant', TURN.reply],
  ]);
});

test('blank text ignored', async () => {
  const { controller, store, ask } = setup();
  const seen: ChatStatus[] = [];
  controller.subscribe((s) => seen.push(s));

  await controller.send('  \n ');

  expect(ask).not.toHaveBeenCalled();
  expect(store.chat).toEqual([]);
  expect(seen).toEqual([]);
});

test('history passed to ask excludes the new user message and error messages', async () => {
  const earlier: ChatMessage[] = [
    { id: 'm1', role: 'user', text: 'make it red', createdAt: 1 },
    { id: 'm2', role: 'assistant', text: 'Red it is.', createdAt: 2 },
    { id: 'm3', role: 'user', text: 'now blue', createdAt: 3 },
    { id: 'm4', role: 'assistant', text: 'Could not reach Claude.', createdAt: 4, error: 'network' },
  ];
  const { controller, ask } = setup({}, earlier);

  await controller.send('now blue');

  expect(ask.mock.calls[0][0].history).toEqual(earlier.slice(0, 3));
  expect(ask.mock.calls[0][0].userText).toBe('now blue');
});

test('subscribers hear busy then idle, the next send clears the last error, unsubscribe stops updates', async () => {
  const ask = jest
    .fn<Promise<AssistantTurn>, [AskAssistantInput]>()
    .mockRejectedValueOnce(new AssistantError('Could not reach Claude.', 'network'))
    .mockResolvedValue(TURN);
  const { controller } = setup({ ask });
  const seen: ChatStatus[] = [];
  const unsubscribe = controller.subscribe((s) => seen.push(s));

  await controller.send('one');
  await controller.send('two');
  unsubscribe();
  await controller.send('three');

  const networkError = { code: 'network', message: 'Could not reach Claude.' };
  expect(seen).toEqual([
    { busy: true, error: null },
    { busy: false, error: networkError },
    { busy: true, error: null },
    { busy: false, error: null },
  ]);
});

describe('hub mode', () => {
  it('asks through the hub (no local key needed) and runs the turn through the same executor', async () => {
    const remote = jest.fn(async (_history: ChatMessage[], _userText: string) => TURN);
    const earlier: ChatMessage[] = [{ id: 'old-1', role: 'user', text: 'hi', createdAt: NOW - 5 }];
    const { controller, store, ask, execute } = setup({ getApiKey: async () => null, remoteAsk: () => remote }, earlier);

    await controller.send('make it cozy');

    expect(ask).not.toHaveBeenCalled();
    expect(remote).toHaveBeenCalledWith(earlier, 'make it cozy');
    expect(execute).toHaveBeenCalledWith(TURN);
    expect(store.chat.map((m) => [m.role, m.text])).toEqual([
      ['user', 'hi'],
      ['user', 'make it cozy'],
      ['assistant', 'Cozy warm white, coming up.'],
    ]);
    expect(controller.getStatus()).toEqual(IDLE);
  });

  it("shows the hub's sentence when it refuses", async () => {
    const remote = jest.fn(async () => {
      throw new AssistantError('That is a lot of ideas. Try again in 12 minutes.', 'rate_limited');
    });
    const { controller, store } = setup({ remoteAsk: () => remote });

    await controller.send('one more');

    expect(store.chat[1]).toMatchObject({ role: 'assistant', text: 'That is a lot of ideas. Try again in 12 minutes.', error: 'rate_limited' });
  });

  it('direct mode (remoteAsk gives null) still calls Claude with the local key', async () => {
    const { controller, ask } = setup({ remoteAsk: () => null });
    await controller.send('make it cozy');
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
