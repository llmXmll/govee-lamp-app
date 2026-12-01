/**
 * Plays Light Programs on the lamp (docs/ARCHITECTURE.md "Player rules"):
 * - static: render once at t=0 and send.
 * - native: lamp.playScene / lamp.setMusic.
 * - animated: tick at min(program.fps ?? 10, settings.maxFps, transport.capabilities.maxFps),
 *   drop a frame if the previous send has not finished, keep the screen awake while playing,
 *   stop when the app goes to the background.
 * onFrame listeners (the UI preview) get every rendered frame, even with no lamp connected.
 *
 * `createPlayer(deps)` is the testable core; `player` is the app singleton wired to the real lamp
 * service, store, renderer, expo-keep-awake and AppState. Importing this module registers
 * `player` as the lamp service's ProgramRunner.
 */
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { AppState } from 'react-native';

import { parseColorValue, type RGB } from '../color';
import type { Frame } from '../govee/types';
import { lamp, registerProgramRunner, type LampService, type ProgramRunner } from '../lamp/service';
import { useAppStore } from '../store/store';
import { BUILTIN_PROGRAMS } from './builtins';
import { defaultParamValues } from './normalize';
import type { LightProgram, NativeProgram, ParamValues, ProgramSpec } from './program';
import { renderFrame } from './render';

export type PlayerState = {
  programId: string | null;
  program: LightProgram | null;
  playing: boolean;
  params: ParamValues;
  startedAt: number | null;
  fps: number;
};

export const IDLE_PLAYER_STATE: PlayerState = {
  programId: null,
  program: null,
  playing: false,
  params: {},
  startedAt: null,
  fps: 0,
};

export interface Player {
  play(program: LightProgram, params?: ParamValues): Promise<void>;
  stop(): void;
  setParam(key: string, value: string | number | boolean): void;
  getState(): PlayerState;
  subscribe(fn: (s: PlayerState) => void): () => void;
  /** Every rendered frame (UI preview), even with no lamp connected. */
  onFrame(fn: (frame: Frame) => void): () => void;
}

export interface PlayerDeps {
  lamp: Pick<LampService, 'profile' | 'sendFrame' | 'playScene' | 'setMusic' | 'getTransport'>;
  getMaxFps(): number;
  render(program: ProgramSpec, tMs: number, params: ParamValues, segmentCount: number): Frame;
  defaults(program: ProgramSpec): ParamValues;
  now(): number;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
  keepAwake(on: boolean): void;
  /** Subscribes to "app went to background"; returns unsubscribe. */
  onBackground(fn: () => void): () => void;
}

/** Frame rate of an animated program that does not ask for one. */
const DEFAULT_FPS = 10;

/** expo-keep-awake tag held while an animation plays. */
const KEEP_AWAKE_TAG = 'lamp-player';

/**
 * State `playing` is true only while an animation ticks; a static or native program stays the
 * active program (programId set) until stop() or another play().
 */
export function createPlayer(deps: PlayerDeps): Player {
  let state: PlayerState = IDLE_PLAYER_STATE;
  const stateListeners = new Set<(s: PlayerState) => void>();
  const frameListeners = new Set<(frame: Frame) => void>();
  let interval: unknown = null;
  let stopWatchingBackground: (() => void) | null = null;
  let awake = false;
  // One frame send at a time. Animation frames are dropped while the lamp is busy; a static frame
  // waits instead (only the latest one), so the lamp ends on the last value without a backlog.
  let sending = false;
  let waiting: Frame | null = null;

  function setState(next: PlayerState) {
    state = next;
    for (const fn of [...stateListeners]) fn(next);
  }

  function setAwake(on: boolean) {
    if (awake === on) return;
    awake = on;
    deps.keepAwake(on);
  }

  function send(frame: Frame, mustArrive: boolean) {
    if (sending) {
      if (mustArrive) waiting = frame;
      return;
    }
    sending = true;
    const settled = () => {
      sending = false;
      const next = waiting;
      waiting = null;
      if (next) send(next, true);
    };
    deps.lamp.sendFrame(frame).then(settled, settled);
  }

  /** Sends the frame and shows it to the onFrame listeners. */
  function show(frame: Frame, mustArrive: boolean) {
    send(frame, mustArrive);
    for (const fn of [...frameListeners]) fn(frame);
  }

  /** Renders with the lamp's current brightness unless the program sets its own. */
  function render(program: LightProgram, tMs: number, params: ParamValues): Frame {
    const frame = deps.render(program, tMs, params, deps.lamp.profile.segments);
    if (program.brightness !== undefined) return frame;
    const brightness = currentBrightness(deps.lamp);
    return brightness === null ? frame : { ...frame, brightness };
  }

  function fpsFor(program: LightProgram): number {
    const transportMax = deps.lamp.getTransport()?.capabilities.maxFps ?? Infinity;
    const fps = Math.min(program.fps ?? DEFAULT_FPS, deps.getMaxFps(), transportMax);
    return fps >= 1 ? fps : 1;
  }

  function applyNative(native: NativeProgram, params: ParamValues): Promise<void> {
    if (native.kind === 'scene') return deps.lamp.playScene({ code: native.code, name: native.name });
    return deps.lamp.setMusic({
      mode: native.mode,
      sensitivity: native.sensitivity,
      autoColor: native.autoColor,
      rgb: musicColor(native.color, params),
    });
  }

  /** Ends whatever is playing (ticks, background watch, a waiting static frame), then commits `next`. */
  function switchTo(next: PlayerState) {
    if (interval !== null) deps.clearInterval(interval);
    interval = null;
    stopWatchingBackground?.();
    stopWatchingBackground = null;
    waiting = null;
    setAwake(next.playing);
    setState(next);
  }

  function stop() {
    switchTo(IDLE_PLAYER_STATE);
  }

  return {
    async play(program, params) {
      const merged = { ...deps.defaults(program), ...params };
      const startedAt = deps.now();
      const active = { programId: program.id, program, params: merged, startedAt };
      const native = program.kind === 'native' ? program.native : undefined;
      if (native) {
        switchTo({ ...active, playing: false, fps: 0 });
        return applyNative(native, merged);
      }
      const first = render(program, 0, merged);
      if (program.kind !== 'animated') {
        switchTo({ ...active, playing: false, fps: 0 });
        show(first, true);
        return;
      }
      const fps = fpsFor(program);
      switchTo({ ...active, playing: true, fps });
      show(first, false);
      stopWatchingBackground = deps.onBackground(stop);
      // Each tick renders the current time: late or missed ticks are never replayed.
      const tick = () => show(render(program, deps.now() - startedAt, state.params), false);
      interval = deps.setInterval(tick, Math.round(1000 / fps));
    },

    stop,

    setParam(key, value) {
      const { program } = state;
      if (!program) return;
      const params = { ...state.params, [key]: value };
      setState({ ...state, params });
      if (program.kind === 'animated') return; // the next tick renders with it
      if (program.kind === 'native' && program.native) {
        if (program.native.kind === 'music') void applyNative(program.native, params);
        return;
      }
      show(render(program, 0, params), true);
    },

    getState: () => state,

    subscribe(fn) {
      stateListeners.add(fn);
      return () => {
        stateListeners.delete(fn);
      };
    },

    onFrame(fn) {
      frameListeners.add(fn);
      return () => {
        frameListeners.delete(fn);
      };
    },
  };
}

/**
 * The lamp's current brightness, when the injected lamp can report its state (the app's lamp
 * service can); frames of programs without their own brightness keep it ("leave as is").
 */
function currentBrightness(source: PlayerDeps['lamp']): number | null {
  const reader = source as PlayerDeps['lamp'] & Partial<Pick<LampService, 'getState'>>;
  return typeof reader.getState === 'function' ? reader.getState().brightness : null;
}

/** A native music color ("#hex", a name, "kelvin:K" or "$param"); unparseable = the lamp's own. */
function musicColor(value: string | undefined, params: ParamValues): RGB | undefined {
  const resolved = value?.startsWith('$') ? params[value.slice(1)] : value;
  return typeof resolved === 'string' ? parseColorValue(resolved)?.rgb : undefined;
}

/** A user program (store) or a built-in, by id. */
export function findProgram(id: string): LightProgram | undefined {
  return useAppStore.getState().programs.find((p) => p.id === id) ?? BUILTIN_PROGRAMS.find((p) => p.id === id);
}

/**
 * The lamp service's ProgramRunner over a player: programs by id, an unknown id becomes a status
 * error. isPlaying() = a program is active (animated, or a static/native one not yet replaced).
 */
export function createProgramRunner(
  p: Player,
  find: (id: string) => LightProgram | undefined,
  status: Pick<LampService, 'setStatus'>,
): ProgramRunner {
  return {
    async play(programId, params) {
      const program = find(programId);
      if (!program) {
        status.setStatus({ error: 'Program not found.' });
        return;
      }
      await p.play(program, params);
    },
    stop: () => p.stop(),
    isPlaying: () => p.getState().programId !== null,
  };
}

export const player: Player = createPlayer({
  lamp,
  getMaxFps: () => useAppStore.getState().settings.maxFps,
  render: renderFrame,
  defaults: defaultParamValues,
  now: () => Date.now(),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
  keepAwake: (on) => {
    const done = on ? activateKeepAwakeAsync(KEEP_AWAKE_TAG) : deactivateKeepAwake(KEEP_AWAKE_TAG);
    done.catch(() => {}); // e.g. web without the Wake Lock API: the screen may sleep, nothing else to do
  },
  onBackground: (fn) => {
    const subscription = AppState.addEventListener('change', (s) => {
      if (s !== 'active') fn();
    });
    return () => subscription.remove();
  },
});

registerProgramRunner(createProgramRunner(player, findProgram, lamp));
