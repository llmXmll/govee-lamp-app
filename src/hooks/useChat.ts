import { useSyncExternalStore } from 'react';

import { chat, type ChatController, type ChatStatus } from '@/lib/ai/chat';

/** The chat's busy flag and last error (AI screen); re-renders when they change. */
export function useChatStatus(c: ChatController = chat): ChatStatus {
  return useSyncExternalStore(c.subscribe, c.getStatus, c.getStatus);
}
