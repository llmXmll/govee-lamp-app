import { act, renderHook } from '@testing-library/react-native';

import type { RGB } from '@/lib/color';
import { createPlayer, IDLE_PLAYER_STATE, type Player } from '@/lib/engine/player';
import type { LightProgram } from '@/lib/engine/program';
import { H8076_PROFILE } from '@/lib/govee/profile';
import type { Frame, LampState } from '@/lib/govee/types';
import { createLampService, INITIAL_LAMP_STATE } from '@/lib/lamp/service';

import { PREVIEW_FPS, usePlayerState, usePreviewFrame } from './usePlayer';

const RED: RGB = { r: 255, g: 0, b: 0 };
const BLUE: RGB = { r: 0, g: 0, b: 255 };
const BLACK: RGB = { r: 0, g: 0, b: 0 };
const fill = (c: RGB): RGB[] => Array.from({ length: H8076_PROFILE.segments }, () => c);

const RED_STATIC: LightProgram = {
  id: 'red',
  name: 'Red',
  kind: 'static',
  layers: [{ effect: 'solid', colors: ['#ff0000'] }],
};
const SCENE: LightProgram = {
  id: 'scene',
  name: 'Scene',
  kind: 'native',
  layers: [],
  native: { kind: 'scene', code: 22 },
};

/** A lamp the hooks can watch and the player can drive. */
function fakeLamp(initial: Partial<LampState>) {
  let state: LampState = { ...INITIAL_LAMP_STATE, ...initial };
  const listeners = new Set<(s: LampState) => void>();
  return {
    profile: H8076_PROFILE,
    getState: () => state,
    subscribe(fn: (s: LampState) => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    getTransport: () => null,
    admitFrame: (frame: Frame) => frame,
    cancelSequence: () => {},
    cancelNative: () => {},
    sendFrame: async () => {},
    playNative: async () => {},
    set(patch: Partial<LampState>) {
      state = { ...state, ...patch };
      listeners.forEach((fn) => fn(state));
    },
  };
}

/** A player whose renderer paints every segment red (brightness per renderFrame's contract). */
function redPlayer(lamp: ReturnType<typeof fakeLamp>, now: () => number = () => 0): Player {
  return createPlayer({
    lamp,
    getMaxFps: () => 30,
    render: (program, _tMs, _params, segmentCount) => ({
      colors: fill(RED).slice(0, segmentCount),
      brightness: typeof program.brightness === 'number' ? program.brightness : 100,
      kelvin: null,
    }),
    defaults: () => ({}),
    now,
    setInterval: () => 0,
    clearInterval: () => {},
    keepAwake: () => {},
    onBackground: () => () => {},
  });
}

test('usePlayerState re-renders on play/stop', async () => {
  const p = redPlayer(fakeLamp({}));
  const { result } = await renderHook(() => usePlayerState(p));
  expect(result.current).toEqual(IDLE_PLAYER_STATE);

  await act(() => p.play(RED_STATIC));
  expect(result.current).toMatchObject({ programId: 'red', playing: false });

  await act(async () => p.stop());
  expect(result.current).toEqual(IDLE_PLAYER_STATE);
});

test('usePreviewFrame: player frames while a program is active, else lamp state colors', async () => {
  const lamp = fakeLamp({ on: true, brightness: 50, color: BLUE, kelvin: null, segments: null });
  const p = redPlayer(lamp);
  const { result } = await renderHook(() => usePreviewFrame({ lamp, player: p }));
  expect(result.current).toEqual({ colors: fill(BLUE), brightness: 50, on: true });

  await act(() => p.play(RED_STATIC));
  expect(result.current).toEqual({ colors: fill(RED), brightness: 50, on: true });

  await act(async () => p.stop());
  expect(result.current).toEqual({ colors: fill(BLUE), brightness: 50, on: true });

  await act(async () => lamp.set({ on: false }));
  expect(result.current).toEqual({ colors: fill(BLACK), brightness: 50, on: false });
});

test("usePreviewFrame: a native program shows the lamp state, not the previous program's frame", async () => {
  const lamp = fakeLamp({ on: true, color: BLUE, kelvin: null, segments: null });
  const p = redPlayer(lamp);
  const { result } = await renderHook(() => usePreviewFrame({ lamp, player: p }));

  await act(() => p.play(RED_STATIC));
  expect(result.current.colors).toEqual(fill(RED));

  await act(() => p.play(SCENE));
  expect(result.current.colors).toEqual(fill(BLUE));
});

test('usePreviewFrame: a program replayed under the same id as a native one drops the old frame', async () => {
  const lamp = fakeLamp({ on: true, color: BLUE, kelvin: null, segments: null });
  let clock = 0;
  const p = redPlayer(lamp, () => clock);
  const { result } = await renderHook(() => usePreviewFrame({ lamp, player: p }));

  await act(() => p.play(RED_STATIC));
  expect(result.current.colors).toEqual(fill(RED));

  clock = 1_000; // e.g. the assistant re-saved "red" as a lamp scene and ran it
  await act(() => p.play({ ...SCENE, id: 'red' }));
  expect(result.current.colors).toEqual(fill(BLUE));
});

test('usePreviewFrame lets go of the player and the lamp on unmount', async () => {
  const lamp = fakeLamp({});
  const p = redPlayer(lamp);
  const live = { frames: 0, state: 0, lamp: 0 };
  const counted = <A,>(key: keyof typeof live, subscribe: (fn: A) => () => void) => (fn: A) => {
    live[key]++;
    const off = subscribe(fn);
    return () => {
      live[key]--;
      off();
    };
  };
  const watchedPlayer: Player = { ...p, onFrame: counted('frames', p.onFrame), subscribe: counted('state', p.subscribe) };
  const watchedLamp = { ...lamp, subscribe: counted('lamp', lamp.subscribe) };

  const { unmount } = await renderHook(() => usePreviewFrame({ lamp: watchedLamp, player: watchedPlayer }));
  expect(live).toEqual({ frames: 1, state: 1, lamp: 1 });

  await unmount();
  expect(live).toEqual({ frames: 0, state: 0, lamp: 0 });
});

test('usePreviewFrame: brightness follows the lamp unless the program sets its own', async () => {
  const lamp = fakeLamp({ on: true, brightness: 50, color: BLUE });
  const p = redPlayer(lamp);
  const { result } = await renderHook(() => usePreviewFrame({ lamp, player: p }));

  await act(() => p.play(RED_STATIC));
  await act(async () => lamp.set({ brightness: 20 })); // brightness slider while a static program shows
  expect(result.current.brightness).toBe(20);

  await act(() => p.play({ ...RED_STATIC, id: 'dim', brightness: 30 }));
  expect(result.current.brightness).toBe(30);
});

test('usePreviewFrame takes at most PREVIEW_FPS frames a second from the player and ends on the newest one', async () => {
  jest.useFakeTimers();
  try {
    const lamp = fakeLamp({ on: true, brightness: 50, color: BLUE });
    const listeners = new Set<(f: Frame) => void>();
    const state = { ...IDLE_PLAYER_STATE, programId: 'p', startedAt: 1, playing: true };
    const p = {
      getState: () => state,
      subscribe: () => () => {},
      onFrame: (fn: (f: Frame) => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    } as unknown as Player;
    let renders = 0;
    const { result } = await renderHook(() => {
      renders++;
      return usePreviewFrame({ lamp, player: p });
    });
    const before = renders;
    // 30 frames in one second
    for (let i = 0; i < 30; i++) {
      await act(async () => {
        for (const fn of listeners) fn({ colors: [{ r: i, g: 0, b: 0 }], brightness: 100 });
        jest.advanceTimersByTime(33);
      });
    }
    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    expect(renders - before).toBeLessThanOrEqual(PREVIEW_FPS + 2);
    expect(renders - before).toBeGreaterThanOrEqual(PREVIEW_FPS - 2);
    expect(result.current.colors[0]).toEqual({ r: 29, g: 0, b: 0 });
  } finally {
    jest.useRealTimers();
  }
});

test('usePreviewFrame follows a profile change (14 segments after the hub or Lamp Lab says so)', async () => {
  const lamp = createLampService();
  const p = redPlayer(lamp as unknown as ReturnType<typeof fakeLamp>);
  const { result } = await renderHook(() => usePreviewFrame({ lamp, player: p }));
  expect(result.current.colors).toHaveLength(7);
  await act(async () => lamp.setProfile({ ...H8076_PROFILE, segments: 14 }));
  expect(result.current.colors).toHaveLength(14);
});
