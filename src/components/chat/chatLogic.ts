/**
 * Pure helpers for the AI screen (no React Native imports): the chip each assistant result gets,
 * the example prompts of the empty state, a program card's subtitle and the auto-open rule.
 */
import type { ChatStatus } from '@/lib/ai/chat';
import type { LightProgram } from '@/lib/engine/program';
import type { ChatActionResult, ChatMessage } from '@/lib/store/types';

export type ChipKind = 'play' | 'open' | 'run' | 'ideas' | 'none';

const CHIP: Partial<Record<ChatActionResult['type'], { verb: string; kind: ChipKind }>> = {
  saveProgram: { verb: 'Play', kind: 'play' },
  savePanel: { verb: 'Open', kind: 'open' },
  saveFavorite: { verb: 'Run', kind: 'run' },
  fileIdea: { verb: 'Ideas', kind: 'ideas' },
};

/** "Saved panel Movie Night" -> "Panel Movie Night". */
function itemLabel(label: string): string {
  const base = label.replace(/^Saved\s+/i, '');
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/**
 * The chip for one result: "Panel Movie Night · Open" with what tapping it does. A failed result shows
 * its label with the reason ("Banana: Unknown color \"banana\".") and does nothing; results without a
 * saved item (applyNow, deleteItem, missing refId) keep their label and do nothing.
 */
export function resultChipAction(r: ChatActionResult): { label: string; kind: ChipKind } {
  const chip = CHIP[r.type];
  if (!r.ok) return { label: r.error ? `${r.label}: ${r.error}` : r.label, kind: 'none' };
  if (!chip) return { label: r.label, kind: 'none' };
  const label = itemLabel(r.label);
  if (!r.refId) return { label, kind: 'none' };
  return { label: `${label} · ${chip.verb}`, kind: chip.kind };
}

export const EXAMPLE_PROMPTS: string[] = [
  'Make a slow sunset that fades to warm white over 20 minutes',
  'A deep red ember that breathes every 6 seconds',
  'Ocean waves rolling up the lamp in teal and navy',
  'Something calm for reading, no blue light',
  'A party look: fast rainbow sparkles',
  'Northern lights drifting slowly in green and violet',
];

const DEFAULT_DURATION_MS = 10000;

/** "6 s loop · 2 layers", "3 s · 1 layer" when held, "Lamp scene" for native programs. */
export function programSubtitle(program: LightProgram): string {
  if (program.kind === 'native') return 'Lamp scene';
  const seconds = Math.max(1, Math.round((program.durationMs ?? DEFAULT_DURATION_MS) / 1000));
  const n = program.layers.length;
  const layers = `${n} ${n === 1 ? 'layer' : 'layers'}`;
  return program.loop === false ? `${seconds} s · ${layers}` : `${seconds} s loop · ${layers}`;
}

/** The newest assistant message after `sinceMs` carrying an autoOpen result, and the panel to open. */
export function latestAutoOpen(chat: ChatMessage[], sinceMs: number): { messageId: string; refId: string } | null {
  for (let i = chat.length - 1; i >= 0; i--) {
    const m = chat[i];
    if (m.createdAt <= sinceMs) continue;
    const hit = m.actions?.find((a) => a.ok && a.autoOpen && a.refId);
    if (hit?.refId) return { messageId: m.id, refId: hit.refId };
  }
  return null;
}

export type AiBanners = {
  /** The "Add your Claude API key" card. */
  noKeyCard: boolean;
  /** The error banner to show, if any. */
  error: ChatStatus['error'];
  /** The banner's button opens Settings (key problems) instead of retrying. */
  settingsButton: boolean;
};

/**
 * What sits above the composer. A missing key shows the card; a no-key error replaces it (same
 * message, with a Settings button) and disappears once a key is saved, since the chat only clears
 * its error on the next send. Auth errors also point to Settings; other errors offer Retry.
 * In hub mode (`remote`) the Mac holds the key: no card, and an error only offers Retry.
 */
export function aiBanners(input: { keyLoading: boolean; keyValue: string | null; error: ChatStatus['error']; remote?: boolean }): AiBanners {
  if (input.remote) return { noKeyCard: false, error: input.error, settingsButton: false };
  const hasKey = !!input.keyValue;
  const error = input.error?.code === 'no_key' && hasKey ? null : input.error;
  const keyProblem = error?.code === 'no_key' || error?.code === 'auth';
  return {
    noKeyCard: !input.keyLoading && !hasKey && error?.code !== 'no_key',
    error,
    settingsButton: keyProblem,
  };
}
