/**
 * @jest-environment node
 *
 * The hub's AI handler: the owner's key on the Mac, 20 assistant calls per rolling hour for each
 * non-owner client, owner unlimited.
 */
import type { AppSnapshot } from '../../src/lib/ai/snapshotCore';
import type { AssistantTurn } from '../../src/lib/ai/schema';
import { createAppStore } from '../../src/lib/store/storeCore';
import { AI_COPY, createAiHandler } from '../src/ai';

const TURN: AssistantTurn = { reply: 'Done.', actions: [] };
const SNAPSHOT = { localTime: 'Thu 3 Dec, 21:40' } as AppSnapshot;
const MIN = 60_000;

function setup(key: string | null = 'sk-test') {
  let now = 1_000_000;
  const store = createAppStore(null);
  const ask = jest.fn(async () => TURN);
  const handler = createAiHandler({
    getKey: async () => key,
    getStore: () => store.getState(),
    snapshot: () => SNAPSHOT,
    now: () => now,
    ask,
  });
  const call = (clientId: string, owner = false, address = `10.0.0.${clientId.length}-${clientId}`) => handler({ history: [], userText: 'hi', owner, clientId, address });
  return { handler, ask, call, store, advance: (ms: number) => (now += ms) };
}

test('passes the key, the hub snapshot and the hub settings to the assistant', async () => {
  const { call, ask, store } = setup();
  await expect(call('a')).resolves.toBe(TURN);
  expect(ask).toHaveBeenCalledWith(
    expect.objectContaining({ apiKey: 'sk-test', userText: 'hi', history: [], snapshot: SNAPSHOT, settings: store.getState().settings }),
  );
});

test('without a key on the Mac it says so and never calls the assistant', async () => {
  const { call, ask } = setup(null);
  await expect(call('a')).rejects.toThrow("The AI needs Apurv's key on the Mac.");
  await expect(call('owner', true)).rejects.toThrow(AI_COPY.noKey);
  expect(ask).not.toHaveBeenCalled();
});

test('the owner is not limited', async () => {
  const { call, ask } = setup();
  for (let i = 0; i < 25; i++) await expect(call('mac', true)).resolves.toBe(TURN);
  expect(ask).toHaveBeenCalledTimes(25);
});

test('a non-owner gets 20 an hour, then the limit copy, then more once the hour rolls on', async () => {
  const { call, ask, advance } = setup();
  for (let i = 0; i < 20; i++) {
    await expect(call('friend')).resolves.toBe(TURN);
    advance(MIN); // the first call was 20 min ago when the 21st comes
  }
  await expect(call('friend')).rejects.toThrow("That's 20 AI messages this hour. Try again in 40 min.");
  expect(ask).toHaveBeenCalledTimes(20);

  // another client has its own 20
  await expect(call('other')).resolves.toBe(TURN);

  advance(39 * MIN + 30_000); // 30 s before the first call leaves the window
  await expect(call('friend')).rejects.toThrow('Try again in 1 min.');
  advance(30_000);
  await expect(call('friend')).resolves.toBe(TURN);
  await expect(call('friend')).rejects.toThrow('Try again in 1 min.'); // the window is full again

  advance(60 * MIN);
  for (let i = 0; i < 20; i++) await expect(call('friend')).resolves.toBe(TURN);
});

test('a non-owner cannot get more by changing its client id: the same address shares the 20', async () => {
  const { call, ask } = setup();
  for (let i = 0; i < 10; i++) await expect(call(`id-${i}`, false, '192.168.1.5')).resolves.toBe(TURN);
  // the same phone over IPv4-mapped IPv6 is the same address
  for (let i = 10; i < 20; i++) await expect(call(`id-${i}`, false, '::ffff:192.168.1.5')).resolves.toBe(TURN);
  await expect(call('fresh-id', false, '192.168.1.5')).rejects.toThrow("That's 20 AI messages this hour.");
  await expect(call('fresh-id-2', false, '::FFFF:192.168.1.5')).rejects.toThrow("That's 20 AI messages this hour.");
  expect(ask).toHaveBeenCalledTimes(20);
  // a refused call does not count against the fresh client id elsewhere
  await expect(call('fresh-id', false, '192.168.1.9')).resolves.toBe(TURN);
});

test('the client id limit holds across addresses too', async () => {
  const { call } = setup();
  for (let i = 0; i < 20; i++) await expect(call('roamer', false, `192.168.1.${i + 10}`)).resolves.toBe(TURN);
  await expect(call('roamer', false, '192.168.1.200')).rejects.toThrow("That's 20 AI messages this hour.");
});

test('the owner is not counted against its address', async () => {
  const { call } = setup();
  for (let i = 0; i < 25; i++) await call('mac', true, '192.168.1.2');
  await expect(call('friend', false, '192.168.1.2')).resolves.toBe(TURN);
});
