/**
 * Prompts for the in-app assistant.
 * - buildSystemPrompt(): frozen text (no timestamps, no state) so it is prompt-cached. Teaches the
 *   lamp (15 segments, index 0 = bottom, 2000-9000 K, music modes, scene catalog), the Light
 *   Program DSL, panels, actions, and when to use each AssistantAction.
 * - buildStateNote(snapshot): the current state, sent inside the user turn.
 *
 * CONTRACT STUB: implemented test-first by the plan task that owns this file.
 */
import { notImplemented } from '../notImplemented';
import type { AppSnapshot } from './snapshot';

export function buildSystemPrompt(): string {
  return notImplemented('buildSystemPrompt');
}

export function buildStateNote(_snapshot: AppSnapshot): string {
  return notImplemented('buildStateNote');
}
