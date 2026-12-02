/**
 * Plays Light Programs on the lamp (docs/ARCHITECTURE.md "Player rules"):
 * - static: render once at t=0 and send.
 * - native: lamp.playNative (the scene or music and the program's own brightness, judged by the
 *   lamp's flash limiter as one look and delayed while the window is full; never the manual controls).
 *   stop() and play() call lamp.cancelNative() first: a start still waiting is moot, nothing of it lands.
 * - animated: tick at min(settings.engine.rateHz, transport.capabilities.maxFps ?? 20): the renderer is
 *   time-driven, so a program's own fps never caps the cadence (it is the fallback only when the setting
 *   is missing, else 10). A Max FPS change re-arms the running program's interval at once. Drop a frame
 *   if the previous send has not finished, keep the screen awake while playing, stop when the app goes
 *   to the background (AppState 'background'; 'inactive', e.g. Control Center, does not end a program).
 * - flash safety: every frame passes the lamp's flash limiter (lamp.admitFrame, which judges the
 *   frame exactly as the service will send it) at the moment it is handed to the lamp, and the
 *   onFrame listeners see exactly the frames as sent, in that order (judged == sent == shown). An animated frame that arrives while a send is in flight, or
 *   that the limiter rejects, is dropped, never delayed, so the animation stays on time. A static
 *   frame (a static program's frame, a static setParam re-render) is never dropped: while a send is
 *   in flight or the limiter rejects it, it waits (the latest one only) and goes out as soon as it
 *   may, at most windowMs later; stop() and a program switch drop it. The limiter is the lamp
 *   service's (one per lamp, shared with its sequence steps, on its monotonic clock), never reset:
 *   restarting or alternating programs, or a program after a sequence step, is judged like any
 *   other change, against what the lamp last got.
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
import type { NativeChange, NativeStart } from '../lamp/stepModel';
import { useAppStore } from '../store/store';
import { BUILTIN_PROGRAMS } from './builtins';
import { monotonicNow } from './flash';
import { defaultParamValues } from './normalize';
import type { LightProgram, NativeProgram, NumValue, ParamValues, ProgramSpec } from './program';
import { renderFrame } from './render';
import { softnessSigma, type EngineValues } from './engineProfile';
import { softenFrame } from './soften';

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
  /** What a native program does to the lamp when it starts (lamp.playNative gets it); null for other programs. */
  nativeStart(program: LightProgram, params?: ParamValues): NativeStart | null;
}

export interface PlayerDeps {
  lamp: Pick<
    LampService,
    | 'profile'
    | 'sendFrame'
    | 'playNative'
    | 'cancelNative'
    | 'getTransport'
    | 'getState'
    | 'cancelSequence'
    | 'admitFrame'
  >;
  /** settings.maxFps; undefined (or not a finite number) = the setting is missing. */
  getMaxFps(): number | undefined;
  /** Subscribes to changes of settings.maxFps; returns unsubscribe. Optional: without it a change applies on the next play. */
  onMaxFpsChange?(fn: () => void): () => void;
  /** settings.engine: softness and speed for every rendered frame. Optional: without it frames go out as rendered. */
  getEngine?(): EngineValues;
  render(program: ProgramSpec, tMs: number, params: ParamValues, segmentCount: number): Frame;
  defaults(program: ProgramSpec): ParamValues;
  now(): number;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
  keepAwake(on: boolean): void;
  /** Subscribes to "app went to background"; returns unsubscribe. */
  onBackground(fn: () => void): () => void;
}

/** Cadence when the Max FPS setting is missing and the animated program does not ask for one. */
const DEFAULT_FPS = 10;

/** The send cadence's ceiling while no transport is connected (the preview alone): the smoothness addendum's 20 Hz. */
const NO_TRANSPORT_MAX_FPS = 20;

/** expo-keep-awake tag held while an animation plays. */
const KEEP_AWAKE_TAG = 'lamp-player';

/** How often a static frame the flash limiter rejected is tried again (it waits at most FLASH_RULE.windowMs). */
const STATIC_RETRY_MS = 50;

/** The player's clock, shared with the lamp service's flash limiter (flash.ts). */
export { monotonicNow };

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
  let stopWatchingMaxFps: (() => void) | null = null;
  let awake = false;
  /** Counts program runs (every play / stop), so late async steps can tell they are stale. */
  let run = 0;
  // One frame send at a time. Animation frames are dropped while the lamp is busy; a static frame
  // waits instead (only the latest one), so the lamp ends on the last value without a backlog.
  let sending = false;
  let waiting: Frame | null = null;
  /** Ticks while a static frame waits for the flash limiter. */
  let retry: unknown = null;

  function setState(next: PlayerState) {
    state = next;
    for (const fn of [...stateListeners]) fn(next);
  }

  function setAwake(on: boolean) {
    if (awake === on) return;
    awake = on;
    deps.keepAwake(on);
  }

  /**
   * Hands a frame to the lamp now and shows it to the onFrame listeners, if the lamp's flash limiter
   * admits it (lamp.admitFrame: the only place a frame is judged, sent or shown; the listeners get
   * the frame as the lamp sends it). Never called while a send is in flight.
   */
  function dispatch(frame: Frame): boolean {
    const sent = deps.lamp.admitFrame(frame);
    if (!sent) return false;
    sending = true;
    const settled = () => {
      sending = false;
      sendWaiting();
    };
    deps.lamp.sendFrame(frame).then(settled, settled);
    for (const fn of [...frameListeners]) fn(sent);
    return true;
  }

  /** An animated frame: dropped while a send is in flight or when the limiter rejects it. */
  function showAnimated(frame: Frame) {
    if (!sending) dispatch(frame);
  }

  /** A static frame: the latest one waits until the lamp is free and the limiter admits it. */
  function showStatic(frame: Frame) {
    waiting = frame;
    sendWaiting();
  }

  /** Sends the waiting static frame if it may go now; else keeps a small timer ticking until it may. */
  function sendWaiting() {
    if (waiting && !sending && dispatch(waiting)) waiting = null;
    if (waiting && retry === null) retry = deps.setInterval(sendWaiting, STATIC_RETRY_MS);
    if (!waiting) dropWaiting();
  }

  /** Forgets the waiting static frame and its timer. */
  function dropWaiting() {
    waiting = null;
    if (retry !== null) deps.clearInterval(retry);
    retry = null;
  }

  /** Renders with the engine's speed and softness applied, and the lamp's current brightness unless the program sets its own. */
  function render(program: LightProgram, tMs: number, params: ParamValues): Frame {
    const engine = deps.getEngine?.();
    const rendered = deps.render(program, engine ? (tMs * engine.speed) / 100 : tMs, params, deps.lamp.profile.segments);
    const frame = engine ? softenFrame(rendered, softnessSigma(engine.softness)) : rendered;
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

  /** The send cadence: the Max FPS setting (else the program's fps, else 10), capped by the transport. */
  function fpsFor(program: LightProgram): number {
    const transportMax = deps.lamp.getTransport()?.capabilities.maxFps ?? NO_TRANSPORT_MAX_FPS;
    const setting = deps.getMaxFps();
    const wanted = typeof setting === 'number' && Number.isFinite(setting) ? setting : (program.fps ?? DEFAULT_FPS);
    const fps = Math.min(wanted, transportMax);
    return fps >= 1 ? fps : 1;
  }

  function nativeStart(program: LightProgram, params: ParamValues = {}): NativeStart | null {
    if (program.kind !== 'native' || !program.native) return null;
    const merged = { ...deps.defaults(program), ...params };
    return { native: nativeChange(program.native, merged), brightness: ownBrightness(program.brightness, merged) };
  }

  /**
   * Ends whatever is playing (ticks, background watch, a waiting static frame, a native start still
   * waiting for the lamp's flash limiter), then commits `next`.
   */
  function switchTo(next: PlayerState) {
    if (interval !== null) deps.clearInterval(interval);
    interval = null;
    deps.lamp.cancelNative();
    stopWatchingBackground?.();
    stopWatchingBackground = null;
    stopWatchingMaxFps?.();
    stopWatchingMaxFps = null;
    dropWaiting();
    run++;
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
      const start = nativeStart(program, merged);
      if (start) {
        // A program takes over from a running AI sequence (ignored from inside the sequence's own step).
        deps.lamp.cancelSequence();
        switchTo({ ...active, playing: false, fps: 0 });
        const thisRun = run;
        // The lamp plays it by itself: one judged look (the scene or music at the program's brightness).
        await deps.lamp.playNative(start);
        // A brightness param moved while the start was in flight wins over the play-time value (unless
        // the program was stopped or replaced meanwhile).
        if (run !== thisRun) return;
        const latest = ownBrightness(program.brightness, state.params);
        if (latest !== null && latest !== start.brightness) await deps.lamp.playNative({ brightness: latest });
        return;
      }
      const first = render(program, 0, merged); // a bad program rejects here, before any lamp call
      deps.lamp.cancelSequence(); // see the native branch
      if (program.kind !== 'animated') {
        switchTo({ ...active, playing: false, fps: 0 });
        showStatic(first);
        return;
      }
      let fps = fpsFor(program);
      switchTo({ ...active, playing: true, fps });
      showAnimated(first);
      stopWatchingBackground = deps.onBackground(stop);
      // Each tick renders the current time: late or missed ticks are never replayed.
      const tick = () => {
        const frame = renderOrStop(program, deps.now() - startedAt, state.params);
        if (frame) showAnimated(frame);
      };
      interval = deps.setInterval(tick, Math.round(1000 / fps));
      // A Max FPS change (or a lamp with another ceiling) re-arms the ticks now; time runs on from startedAt.
      stopWatchingMaxFps =
        deps.onMaxFpsChange?.(() => {
          const next = fpsFor(program);
          if (next === fps || interval === null) return;
          fps = next;
          deps.clearInterval(interval);
          interval = deps.setInterval(tick, Math.round(1000 / fps));
          setState({ ...state, fps });
        }) ?? null;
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
        const start: Partial<NativeStart> = {};
        if (native.kind === 'music' && native.color === ref) start.native = nativeChange(native, params);
        const brightness = program.brightness === ref ? ownBrightness(ref, params) : null;
        if (brightness !== null) start.brightness = brightness;
        if (start.native || start.brightness != null) void deps.lamp.playNative(start);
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

    nativeStart,
  };
}

/** A native program's scene or music as the lamp change it makes ("$param" colors resolved). */
function nativeChange(native: NativeProgram, params: ParamValues): NativeChange {
  if (native.kind === 'scene') {
    return { kind: 'scene', scene: native.name === undefined ? { code: native.code } : { code: native.code, name: native.name } };
  }
  const rgb = musicColor(native.color, params);
  return {
    kind: 'music',
    music: {
      mode: native.mode,
      sensitivity: native.sensitivity,
      ...(native.autoColor !== undefined && { autoColor: native.autoColor }),
      ...(rgb && { rgb }),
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
        const error = 'Program not found.';
        status.setStatus({ error });
        return { ok: false, error };
      }
      await p.play(program, params);
      return { ok: true };
    },
    stop: () => p.stop(),
    isPlaying: () => p.getState().programId !== null,
    nativeStart(programId, params) {
      const program = find(programId);
      return program ? p.nativeStart(program, params) : null;
    },
  };
}

export const player: Player = createPlayer({
  lamp,
  getMaxFps: () => useAppStore.getState().settings.engine.rateHz,
  onMaxFpsChange: (fn) =>
    useAppStore.subscribe((s, previous) => {
      if (s.settings.engine.rateHz !== previous.settings.engine.rateHz) fn();
    }),
  getEngine: () => useAppStore.getState().settings.engine,
  render: renderFrame,
  defaults: defaultParamValues,
  now: monotonicNow,
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
  keepAwake: (on) => {
    const done = on ? activateKeepAwakeAsync(KEEP_AWAKE_TAG) : deactivateKeepAwake(KEEP_AWAKE_TAG);
    done.catch(() => {}); // e.g. web without the Wake Lock API: the screen may sleep, nothing else to do
  },
  onBackground: watchAppBackground,
});

/**
 * Calls `fn` when the app goes to the background (AppState 'background'). 'inactive' (Control
 * Center, Notification Center, a system alert, the app switcher) is not the background: a program
 * keeps playing through it. Returns unsubscribe.
 */
export function watchAppBackground(fn: () => void): () => void {
  const subscription = AppState.addEventListener('change', (s) => {
    if (s === 'background') fn();
  });
  return () => subscription.remove();
}

registerProgramRunner(createProgramRunner(player, findProgram, lamp));
