import type { ChatActionResult, ChatMessage } from '@/lib/store/types';

import { EXAMPLE_PROMPTS, latestAutoOpen, programSubtitle, resultChipAction } from './chatLogic';

const ok = (type: ChatActionResult['type'], label: string, refId?: string): ChatActionResult => ({ type, label, ok: true, refId });

describe('resultChipAction', () => {
  it('saveProgram plays', () => {
    expect(resultChipAction(ok('saveProgram', 'Saved program Sunset Drift', 'p1'))).toEqual({ label: 'Program Sunset Drift · Play', kind: 'play' });
  });
  it('savePanel opens', () => {
    expect(resultChipAction(ok('savePanel', 'Saved panel Movie Night', 'pn1'))).toEqual({ label: 'Panel Movie Night · Open', kind: 'open' });
  });
  it('saveFavorite runs', () => {
    expect(resultChipAction(ok('saveFavorite', 'Saved favorite Cozy', 'f1'))).toEqual({ label: 'Favorite Cozy · Run', kind: 'run' });
  });
  it('fileIdea goes to ideas', () => {
    expect(resultChipAction(ok('fileIdea', 'Saved idea Sunrise alarm', 'i1'))).toEqual({ label: 'Idea Sunrise alarm · Ideas', kind: 'ideas' });
  });
  it('applyNow and deleteItem have no action', () => {
    expect(resultChipAction(ok('applyNow', 'Warm white'))).toEqual({ label: 'Warm white', kind: 'none' });
    expect(resultChipAction(ok('deleteItem', 'Deleted program Old'))).toEqual({ label: 'Deleted program Old', kind: 'none' });
  });
  it('a failed result keeps its label and has no action', () => {
    expect(resultChipAction({ type: 'saveProgram', label: 'Could not save program', ok: false, error: 'bad' })).toEqual({
      label: 'Could not save program',
      kind: 'none',
    });
  });
  it('a result without a refId has no action', () => {
    expect(resultChipAction(ok('savePanel', 'Saved panel X'))).toEqual({ label: 'Panel X', kind: 'none' });
  });
});

describe('EXAMPLE_PROMPTS', () => {
  it('has six distinct prompts without emoji', () => {
    expect(EXAMPLE_PROMPTS).toHaveLength(6);
    expect(new Set(EXAMPLE_PROMPTS).size).toBe(6);
    for (const p of EXAMPLE_PROMPTS) expect(p).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});

describe('programSubtitle', () => {
  it('describes a loop', () => {
    expect(programSubtitle({ id: 'a', name: 'A', kind: 'animated', layers: [{ effect: 'breathe', colors: ['#ff0000'] }, { effect: 'sparkle', colors: ['#fff'] }], durationMs: 6000 })).toBe('6 s loop · 2 layers');
  });
  it('defaults to 10 s and singular layer', () => {
    expect(programSubtitle({ id: 'a', name: 'A', kind: 'static', layers: [{ effect: 'solid', colors: ['#ff0000'] }] })).toBe('10 s loop · 1 layer');
  });
  it('names native programs and held programs', () => {
    expect(programSubtitle({ id: 'a', name: 'A', kind: 'native', layers: [] })).toBe('Lamp scene');
    expect(programSubtitle({ id: 'a', name: 'A', kind: 'animated', layers: [{ effect: 'solid', colors: ['#ff0000'] }], loop: false, durationMs: 3000 })).toBe('3 s · 1 layer');
  });
});

describe('latestAutoOpen', () => {
  const msg = (id: string, createdAt: number, actions?: ChatActionResult[]): ChatMessage => ({ id, role: 'assistant', text: 't', createdAt, actions });
  it('returns the panel id of the newest message with autoOpen after the given time', () => {
    const chat = [msg('m1', 10, [{ type: 'savePanel', label: 'x', ok: true, refId: 'old', autoOpen: true }]), msg('m2', 20, [{ type: 'savePanel', label: 'x', ok: true, refId: 'new', autoOpen: true }])];
    expect(latestAutoOpen(chat, 15)).toEqual({ messageId: 'm2', refId: 'new' });
    expect(latestAutoOpen(chat, 25)).toBeNull();
  });
  it('ignores results without autoOpen or refId', () => {
    expect(latestAutoOpen([msg('m1', 10, [{ type: 'savePanel', label: 'x', ok: true, refId: 'p' }])], 0)).toBeNull();
  });
});
