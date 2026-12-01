import { act, renderHook } from '@testing-library/react-native';

import { createChat } from '@/lib/ai/chat';
import type { AssistantTurn } from '@/lib/ai/schema';
import type { AppSnapshot } from '@/lib/ai/snapshot';
import { INITIAL_DATA, type AppStore } from '@/lib/store/store';
import type { ChatMessage } from '@/lib/store/types';

import { useChatStatus } from './useChat';

test('useChatStatus re-renders when busy flips', async () => {
  let data = { ...INITIAL_DATA };
  const appendChat = (m: ChatMessage) => {
    data = { ...data, chat: [...data.chat, m] };
  };
  let resolveReply!: (turn: AssistantTurn) => void;
  const reply = new Promise<AssistantTurn>((resolve) => {
    resolveReply = resolve;
  });
  const controller = createChat({
    getStore: () => ({ ...data, appendChat }) as AppStore,
    getApiKey: async () => 'sk-ant-test',
    ask: () => reply,
    execute: async () => [],
    snapshot: () => ({}) as AppSnapshot,
    newId: (prefix: string) => `${prefix}-${data.chat.length + 1}`,
    now: () => 0,
  });
  const { result } = await renderHook(() => useChatStatus(controller));
  expect(result.current.busy).toBe(false);

  let sending!: Promise<void>;
  await act(async () => {
    sending = controller.send('hi');
  });
  expect(result.current.busy).toBe(true);

  await act(async () => {
    resolveReply({ reply: 'Hello!', actions: [] });
    await sending;
  });
  expect(result.current.busy).toBe(false);
});
