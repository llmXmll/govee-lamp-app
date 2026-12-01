/**
 * Plays Light Programs on the lamp (docs/ARCHITECTURE.md "Player rules"):
 * - static: render once at t=0 and send.
 * - native: lamp.playScene / lamp.setMusic.
 * - animated: tick at min(program.fps ?? 10, settings.maxFps, transport.capabilities.maxFps),
 *   drop a frame if the previous send has not finished, keep the screen awake while playing,
 *   stop when the app goes to the background.
 * - flash safety: animated frames pass the flash limiter (flash.ts, FLASH_RULE) before they are sent
 *   or shown; a rejected frame is dropped, never delayed, so the animation stays on time. An animated
 *   frame that arrives while a send is in flight is dropped before it is judged, so what is judged,
 *   sent and shown is one and the same stream. The limiter runs on the player's clock for its whole
 *   life (never reset): restarting or alternating programs is judged like any other change. Static
 *   frames and setParam re-renders are the user's own pace: always shown, but recorded.
 * - play() cancels a running sequence (lamp.cancelSequence) before its first lamp call; from inside
 *   a sequence's own runProgram step the lamp service ignores that.
 * onFrame listeners (the UI preview) get every shown frame, even with no lamp connected.
 *
 * `createPlayer(deps)` is the testable core; `player` is the app singleton wired to the real lamp
 * service, store, renderer, expo-keep-awake and AppState. Importing this module registers
 * `player` as the lamp service's ProgramRunner.
 */
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { AppState } from 'react-native';

import { clamp, parseColorValue, type RGB } from '../color';
import type { Frame } from '../govee/types';
import { lamp, registerProgramRunner, type LampService, type ProgramRunner } from '../lamp/service';
import { useAppStore } from '../store/store';
import { BUILTIN_PROGRAMS } from './builtins';
import { createFlashLimiter } from './flash';
import { defaultParamValues } from './normalize';
import type { LightProgram, NativeProgram, NumValue, ParamValues, ProgramSpec } from './program';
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
  /** Every shown frame (UI preview), even with no lamp connected; never one the flash limiter dropped. */
  onFrame(fn: (frame: Frame) => void): () => void;
}

export interface PlayerDeps {
  lamp: Pick<
    LampService,
    | 'profile'
    | 'sendFrame'
    | 'playScene'
    | 'setMusic'
    | 'getTransport'
    | 'getState'
    | 'setBrightness'
    | 'cancelSequence'
  >;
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
  /** Counts program runs (every play / stop), so late async steps can tell they are stale. */
  let run = 0;
  /** Above 0 while one of the player's own lamp commands runs its synchronous part. */
  let ownCommandDepth = 0;
  // One frame send at a time. Animation frames are dropped while the lamp is busy; a static frame
  // waits instead (only the latest one), so the lamp ends on the last value without a backlog.
  let sending = false;
  let waiting: Frame | null = null;
  /** Judges animated frames on deps.now(); its history outlives plays and stops. */
  const limiter = createFlashLimiter();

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

  /** A static frame: always shown (the user's own pace), and remembered by the flash limiter. */
  function showStatic(frame: Frame) {
    limiter.record(frame, deps.now());
    show(frame, true);
  }

  /** An animated frame: dropped while a send is in flight, else shown only if the flash limiter admits it. */
  function showAnimated(frame: Frame) {
    if (sending) return;
    if (limiter.admit(frame, deps.now())) show(frame, false);
  }

  /** Renders with the lamp's current brightness unless the program sets its own. */
  function render(program: LightProgram, tMs: number, params: ParamValues): Frame {
    const frame = deps.render(program, tMs, params, deps.lamp.profile.segments);
    return program.brightness !== undefined ? frame : { ...frame, brightness: deps.lamp.getState().brightness };
  }

  /**
   * Renders a frame of the running program (a tick or a setParam). A render error, e.g. from an
   * imported program that was never normalized, stops the program instead of escaping: thrown from a
   * timer or a UI handler, it would crash a React Native release build. play() renders its first
   * frame with render(), so there a bad program rejects and the previous one keeps playing.
   */
  function renderOrStop(program: LightProgram, tMs: number, params: ParamValues): Frame | null {
    try {
      return render(program, tMs, params);
    } catch {
      switchTo(IDLE_PLAYER_STATE);
      return null;
    }
  }

  function fpsFor(program: LightProgram): number {
    const transportMax = deps.lamp.getTransport()?.capabilities.maxFps ?? Infinity;
    const fps = Math.min(program.fps ?? DEFAULT_FPS, deps.getMaxFps(), transportMax);
    return fps >= 1 ? fps : 1;
  }

  /**
   * Runs one of the player's own lamp commands (scene, music, brightness). The lamp service stops
   * the running program on manual controls, synchronously before its first await: a stop() during
   * that synchronous part comes from this very command and is ignored. Stops at any other time work.
   */
  function ownCommand(command: () => Promise<void>): Promise<void> {
    ownCommandDepth++;
    try {
      return command();
    } finally {
      ownCommandDepth--;
    }
  }

  function applyNative(native: NativeProgram, params: ParamValues): Promise<void> {
    return ownCommand(() =>
      native.kind === 'scene'
        ? deps.lamp.playScene({ code: native.code, name: native.name })
        : deps.lamp.setMusic({
            mode: native.mode,
            sensitivity: native.sensitivity,
            autoColor: native.autoColor,
            rgb: musicColor(native.color, params),
          }),
    );
  }

  function applyBrightness(percent: number): Promise<void> {
    return ownCommand(() => deps.lamp.setBrightness(percent));
  }

  /** Ends whatever is playing (ticks, background watch, a waiting static frame), then commits `next`. */
  function switchTo(next: PlayerState) {
    if (interval !== null) deps.clearInterval(interval);
    interval = null;
    stopWatchingBackground?.();
    stopWatchingBackground = null;
    waiting = null;
    run++;
    setAwake(next.playing);
    setState(next);
  }

  function stop() {
    if (ownCommandDepth > 0) return; // the lamp service reacting to the player's own command
    switchTo(IDLE_PLAYER_STATE);
  }

  return {
    async play(program, params) {
      const merged = { ...deps.defaults(program), ...params };
      const startedAt = deps.now();
      const active = { programId: program.id, program, params: merged, startedAt };
      const native = program.kind === 'native' ? program.native : undefined;
      if (native) {
        // A program takes over from a running AI sequence (ignored from inside the sequence's own step).
        deps.lamp.cancelSequence();
        // Stops the previous program here: the lamp service's stop during the command is ignored.
        switchTo({ ...active, playing: false, fps: 0 });
        const thisRun = run;
        await applyNative(native, merged);
        // Then the program's own brightness, unless it was stopped or replaced meanwhile. The params
        // are read now (this run's state): a setParam during the command must win over play-time values.
        if (run !== thisRun) return;
        const brightness = ownBrightness(program.brightness, state.params);
        if (brightness !== null) await applyBrightness(brightness);
        return;
      }
      const first = render(program, 0, merged); // a bad program rejects here, before any lamp call
      deps.lamp.cancelSequence(); // see the native branch
      if (program.kind !== 'animated') {
        switchTo({ ...active, playing: false, fps: 0 });
        showStatic(first);
        return;
      }
      const fps = fpsFor(program);
      switchTo({ ...active, playing: true, fps });
      showAnimated(first);
      stopWatchingBackground = deps.onBackground(stop);
      // Each tick renders the current time: late or missed ticks are never replayed.
      const tick = () => {
        const frame = renderOrStop(program, deps.now() - startedAt, state.params);
        if (frame) showAnimated(frame);
      };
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
        // Only what uses the param goes to the lamp again: the music color and/or the brightness.
        const { native } = program;
        const ref = `$${key}`;
        if (native.kind === 'music' && native.color === ref) void applyNative(native, params);
        const brightness = program.brightness === ref ? ownBrightness(ref, params) : null;
        if (brightness !== null) void applyBrightness(brightness);
        return;
      }
      const frame = renderOrStop(program, 0, params);
      if (frame) showStatic(frame);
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

/** A native program's own brightness (a number or "$param"), clamped to 1-100; null = unset (leave the lamp's). */
function ownBrightness(value: NumValue | undefined, params: ParamValues): number | null {
  const resolved = typeof value === 'string' && value.startsWith('$') ? params[value.slice(1)] : value;
  return typeof resolved === 'number' && Number.isFinite(resolved) ? clamp(resolved, 1, 100) : null;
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
