import { DEFAULT_EFFECTS, DEFAULT_SEGMENTS, useStudioStore } from './studioStore';

beforeEach(() => useStudioStore.getState().reset());

describe('studio store (drafts survive tab switches)', () => {
  it('starts with the default Effects draft and an unpainted Segments draft', () => {
    const s = useStudioStore.getState();
    expect(s.effects).toEqual(DEFAULT_EFFECTS);
    expect(s.effects.effect).toBe('wave');
    expect(s.segments).toEqual(DEFAULT_SEGMENTS);
    expect(s.segments.colors).toBeNull();
    expect(s.streaming).toBe(false);
  });
  it('patches the Effects draft and keeps the rest', () => {
    useStudioStore.getState().setEffects({ effect: 'fire', speed: 90 });
    const { effects } = useStudioStore.getState();
    expect(effects.effect).toBe('fire');
    expect(effects.speed).toBe(90);
    expect(effects.colors).toEqual(DEFAULT_EFFECTS.colors);
  });
  it('patches the Segments draft', () => {
    const colors = [{ r: 1, g: 2, b: 3 }];
    useStudioStore.getState().setSegments({ colors, selected: 0 });
    expect(useStudioStore.getState().segments).toEqual({ ...DEFAULT_SEGMENTS, colors, selected: 0 });
  });
  it('reset restores the defaults', () => {
    useStudioStore.getState().setEffects({ effect: 'fire' });
    useStudioStore.getState().setStreaming(true);
    useStudioStore.getState().reset();
    expect(useStudioStore.getState().effects).toEqual(DEFAULT_EFFECTS);
    expect(useStudioStore.getState().streaming).toBe(false);
  });
});
