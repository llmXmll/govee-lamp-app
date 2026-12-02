import { act, renderHook } from '@testing-library/react-native';

import { BLACK } from '@/lib/color';
import type { LightProgram } from '@/lib/engine/program';

import { PREVIEW_FPS, subscribePreviewTick, useProgramPreview } from './useProgramPreview';

const animated: LightProgram = {
  id: 'prog-a',
  name: 'Flow',
  kind: 'animated',
  layers: [{ effect: 'rainbow', colors: [], speed: 1 }],
};
const music: LightProgram = {
  id: 'builtin-music',
  name: 'Music',
  kind: 'native',
  layers: [],
  native: { kind: 'music', mode: 2, sensitivity: 50, autoColor: false, color: '#ff0000' },
};
const scene: LightProgram = { id: 'builtin-scene', name: 'Scene', kind: 'native', layers: [], native: { kind: 'scene', code: 2 } };

const TICK = 1000 / PREVIEW_FPS;
const lit = (colors: { r: number; g: number; b: number }[]) => colors.some((c) => c.r + c.g + c.b > 0);

// Other code (Reanimated, RoomLamp) keeps timers of its own: count only the ticker's interval.
const live = new Set<unknown>();
let setSpy: jest.SpyInstance;
let clearSpy: jest.SpyInstance;
const tickers = () => live.size;

beforeEach(() => {
  jest.useFakeTimers();
  live.clear();
  const fakeSet = global.setInterval;
  const fakeClear = global.clearInterval;
  setSpy = jest.spyOn(global, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
    const handle = fakeSet(fn, ms);
    if (ms === TICK) live.add(handle);
    return handle;
  }) as typeof setInterval);
  clearSpy = jest.spyOn(global, 'clearInterval').mockImplementation(((handle: unknown) => {
    live.delete(handle);
    fakeClear(handle as never);
  }) as typeof clearInterval);
});
afterEach(() => {
  setSpy.mockRestore();
  clearSpy.mockRestore();
  jest.clearAllTimers();
  jest.useRealTimers();
});

describe('useProgramPreview', () => {
  it('ticks an animated program into the shared frame and stops on unmount', async () => {
    const { result, unmount } = await renderHook(() => useProgramPreview(animated, 15));
    expect(result.current.colors).toHaveLength(15);
    expect(result.current.frame).toBeDefined();
    expect(result.current.frame!.get()).toEqual([]);
    expect(tickers()).toBe(1);
    await act(async () => {
      jest.advanceTimersByTime(TICK + 1);
    });
    expect(result.current.frame!.get()).toHaveLength(15);
    await act(async () => unmount());
    expect(tickers()).toBe(0);
  });

  it('does not tick while inactive, and resumes when active again', async () => {
    const { result, rerender } = await renderHook(({ active }: { active: boolean }) => useProgramPreview(animated, 15, undefined, active), {
      initialProps: { active: false },
    });
    expect(result.current.frame).toBeUndefined();
    expect(tickers()).toBe(0);
    expect(lit(result.current.colors)).toBe(true);
    await rerender({ active: true });
    expect(tickers()).toBe(1);
    await act(async () => {
      jest.advanceTimersByTime(TICK + 1);
    });
    expect(result.current.frame!.get()).toHaveLength(15);
    await rerender({ active: false });
    expect(tickers()).toBe(0);
  });

  it('shows native programs lit: the music colour, or the scene hint palette', async () => {
    const m = await renderHook(() => useProgramPreview(music, 15));
    expect(m.result.current.frame).toBeUndefined();
    expect(m.result.current.colors).toHaveLength(15);
    expect(m.result.current.colors.every((c) => c.r === 255 && c.g === 0 && c.b === 0)).toBe(true);
    const s = await renderHook(() => useProgramPreview(scene, 15));
    expect(s.result.current.colors).toHaveLength(15);
    expect(s.result.current.colors.every((c) => c !== BLACK && c.r + c.g + c.b > 0)).toBe(true);
    expect(tickers()).toBe(0);
  });

  it('one throwing subscriber is dropped; the others keep ticking', () => {
    const bad = jest.fn(() => {
      throw new Error('boom');
    });
    const good = jest.fn();
    const stopBad = subscribePreviewTick(bad);
    const stopGood = subscribePreviewTick(good);
    expect(() => jest.advanceTimersByTime(TICK * 2 + 1)).not.toThrow();
    expect(bad).toHaveBeenCalledTimes(1);
    expect(good).toHaveBeenCalledTimes(2);
    stopBad();
    stopGood();
    expect(tickers()).toBe(0);
  });
});
