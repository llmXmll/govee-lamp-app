import { useSyncExternalStore } from 'react';

import { chat, type ChatController, type ChatStatus } from '@/lib/ai/chat';

/**
 * The chat's busy flag and last error (AI screen); re-renders when they change. Where the question
 * goes (Claude with this device's key, or the Mac hub in hub mode) is chat.ts's business.
 */
export function useChatStatus(c: ChatController = chat): ChatStatus {
  return useSyncExternalStore(c.subscribe, c.getStatus, c.getStatus);
}
