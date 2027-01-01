import type { ChatMessage } from '../store/types';
import { askHub, HUB_HISTORY } from './askHub';

const TURN = { reply: 'Red it is.', actions: [], suggestions: [] };
const message = (i: number): ChatMessage => ({ id: `m-${i}`, role: i % 2 ? 'assistant' : 'user', text: `message ${i}`, createdAt: i });

test('sends ai.ask with the last 20 messages and gives back the validated turn', async () => {
  const call = jest.fn(async (_method: string, ..._args: unknown[]) => TURN as unknown);
  const history = Array.from({ length: 26 }, (_, i) => message(i));

  await expect(askHub(history, 'make it red', call)).resolves.toMatchObject({ reply: 'Red it is.', actions: [] });
  expect(call).toHaveBeenCalledWith('ai.ask', history.slice(-HUB_HISTORY), 'make it red');
  expect(HUB_HISTORY).toBe(20);
});

test("a refusal carries the hub's own sentence", async () => {
  const call = jest.fn(async () => {
    throw new Error('Too many AI requests from this device. Try again in 12 minutes.');
  });
  await expect(askHub([], 'again', call)).rejects.toMatchObject({ name: 'AssistantError', code: 'unknown', message: 'Too many AI requests from this device. Try again in 12 minutes.' });
});

test('a lost hub is a network error', async () => {
  const call = jest.fn(async () => {
    throw new Error('Not connected to the lamp hub.');
  });
  await expect(askHub([], 'again', call)).rejects.toMatchObject({ code: 'network', message: 'Not connected to the lamp hub.' });
});

test('an answer that is not a turn is refused', async () => {
  const call = jest.fn(async () => ({ nope: true }) as unknown);
  await expect(askHub([], 'again', call)).rejects.toMatchObject({ code: 'invalid_output' });
});
