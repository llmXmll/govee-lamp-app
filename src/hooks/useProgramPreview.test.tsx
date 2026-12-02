import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { RED_COLLECTION } from '@/lib/engine/redCollection';
import { BUILTIN_PROGRAMS } from '@/lib/engine/builtins';
import { toHex } from '@/lib/color';

import { PREVIEW_FPS, previewClock, useProgramPreview } from './useProgramPreview';

const stackedReds = RED_COLLECTION.find((p) => p.id === 'builtin-red-stacked-reds')!;
const plasma = RED_COLLECTION.find((p) => p.id === 'builtin-red-plasma-blade')!;
const heartbeat = RED_COLLECTION.find((p) => p.id === 'builtin-red-heartbeat')!;
const magma = RED_COLLECTION.find((p) => p.id === 'builtin-red-magma-drift')!;
const TICK = 1000 / PREVIEW_FPS;

describe('useProgramPreview', () => {
  let setSpy: jest.SpyInstance;
  let clearSpy: jest.SpyInstance;
  beforeEach(() => {
    jest.useFakeTimers();
    setSpy = jest.spyOn(global, 'setInterval');
    clearSpy = jest.spyOn(global, 'clearInterval');
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    expect(previewClock.size()).toBe(0);
  });

  it('renders one colour per segment at the lamp count, bottom first', async () => {
    const { result, unmount } = await renderHook(() => useProgramPreview({ program: stackedReds, active: true, segments: 7 }));
    expect(result.current.colors).toHaveLength(7);
    expect(result.current.frame.get()).toHaveLength(7);
    const { result: fifteen, unmount: unmount15 } = await renderHook(() => useProgramPreview({ program: stackedReds, active: true, segments: 15 }));
    expect(fifteen.current.colors).toHaveLength(15);
    expect(toHex(fifteen.current.colors[0])).not.toBe(toHex(fifteen.current.colors[14]));
    await unmount();
    await unmount15();
  });

  it('N active animated cards share one interval, and it is cleared when the last one leaves', async () => {
    const a = await renderHook(() => useProgramPreview({ program: plasma, active: true, segments: 15 }));
    const b = await renderHook(() => useProgramPreview({ program: heartbeat, active: true, segments: 15 }));
    const c = await renderHook(() => useProgramPreview({ program: magma, active: true, segments: 15 }));
    expect(setSpy).toHaveBeenCalledTimes(1);
    expect(setSpy).toHaveBeenCalledWith(expect.any(Function), TICK);
    expect(previewClock.size()).toBe(3);
    const first = a.result.current.frame.get().map(toHex).join();
    const firstB = b.result.current.frame.get().map(toHex).join();
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(a.result.current.frame.get().map(toHex).join()).not.toBe(first);
    expect(b.result.current.frame.get().map(toHex).join()).not.toBe(firstB);
    await a.unmount();
    await b.unmount();
    expect(clearSpy).not.toHaveBeenCalled();
    await c.unmount();
    expect(clearSpy).toHaveBeenCalledTimes(1);
  });

  it('active=false stops ticking (and never starts the clock) until active again', async () => {
    const { result, rerender, unmount } = await renderHook(({ active }: { active: boolean }) => useProgramPreview({ program: plasma, active, segments: 15 }), {
      initialProps: { active: false },
    });
    expect(setSpy).not.toHaveBeenCalled();
    const first = result.current.frame.get().map(toHex).join();
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(result.current.frame.get().map(toHex).join()).toBe(first);

    await rerender({ active: true });
    expect(setSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(result.current.frame.get().map(toHex).join()).not.toBe(first);

    await rerender({ active: false });
    expect(clearSpy).toHaveBeenCalledTimes(1);
    const paused = result.current.frame.get().map(toHex).join();
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(result.current.frame.get().map(toHex).join()).toBe(paused);
    await unmount();
  });

  it('the app going to the background pauses the clock', async () => {
    const listeners: ((s: string) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (s: string) => void) => {
      listeners.push(fn);
      return { remove: () => listeners.splice(listeners.indexOf(fn), 1) };
    }) as never);
    const { result, unmount } = await renderHook(() => useProgramPreview({ program: plasma, active: true, segments: 15 }));
    expect(setSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      listeners.forEach((fn) => fn('background'));
    });
    expect(clearSpy).toHaveBeenCalledTimes(1);
    const paused = result.current.frame.get().map(toHex).join();
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(result.current.frame.get().map(toHex).join()).toBe(paused);
    await act(async () => {
      listeners.forEach((fn) => fn('active'));
    });
    expect(setSpy).toHaveBeenCalledTimes(2);
    await unmount();
  });

  it('shows native programs as a lit still (the music colour, or the scene hint palette) without the clock', async () => {
    const music = BUILTIN_PROGRAMS.find((p) => p.kind === 'native' && p.native?.kind === 'music')!;
    const scene = BUILTIN_PROGRAMS.find((p) => p.kind === 'native' && p.native?.kind === 'scene')!;
    const m = await renderHook(() => useProgramPreview({ program: { ...music, native: { kind: 'music', mode: 2, sensitivity: 50, autoColor: false, color: '#ff0000' } }, active: true, segments: 15 }));
    expect(m.result.current.colors).toHaveLength(15);
    expect(m.result.current.colors.every((c) => c.r === 255 && c.g === 0 && c.b === 0)).toBe(true);
    expect(m.result.current.brightness).toBe(100);
    expect(m.result.current.frame.get().map(toHex)).toEqual(m.result.current.colors.map(toHex));
    const s = await renderHook(() => useProgramPreview({ program: scene, active: true, segments: 7 }));
    expect(s.result.current.colors).toHaveLength(7);
    expect(s.result.current.colors.every((c) => c.r + c.g + c.b > 0)).toBe(true);
    expect(setSpy).not.toHaveBeenCalled();
    expect(previewClock.size()).toBe(0);
    await m.unmount();
    await s.unmount();
  });

  it('params override the program defaults (the program hero edits them live)', async () => {
    const rainbow = BUILTIN_PROGRAMS.find((p) => p.id === 'builtin-rainbow-flow')!;
    const a = await renderHook(() => useProgramPreview({ program: rainbow, active: false, segments: 15 }));
    const b = await renderHook(() => useProgramPreview({ program: rainbow, active: false, segments: 15, params: { pace: 100 } }));
    expect(a.result.current.colors).toHaveLength(15);
    expect(b.result.current.colors).toHaveLength(15);
    await a.unmount();
    await b.unmount();
  });

  it('a subscriber that throws is dropped; the others keep ticking', async () => {
    const sub = (set: () => void) => ({ program: plasma, params: {}, segments: 15, period: 0, startedAt: 0, lastAt: 0, frame: { set } as never });
    const bad = jest.fn(() => {
      throw new Error('boom');
    });
    const good = jest.fn();
    const stopBad = previewClock.subscribe(sub(bad));
    const stopGood = previewClock.subscribe(sub(good));
    expect(() => jest.advanceTimersByTime(TICK * 2 + 1)).not.toThrow();
    expect(bad).toHaveBeenCalledTimes(1);
    expect(good).toHaveBeenCalledTimes(2);
    expect(previewClock.size()).toBe(1);
    stopBad();
    stopGood();
  });

  it('static programs do not subscribe to the clock', async () => {
    const warm = BUILTIN_PROGRAMS.find((p) => p.kind === 'static')!;
    const { unmount } = await renderHook(() => useProgramPreview({ program: warm, active: true, segments: 15 }));
    expect(setSpy).not.toHaveBeenCalled();
    expect(previewClock.size()).toBe(0);
    await unmount();
  });
});
