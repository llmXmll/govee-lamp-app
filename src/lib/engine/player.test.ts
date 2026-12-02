/**
 * createPlayer with fake deps: a recording lamp, a fake renderer, a fake clock and a manual
 * interval driver. The `player` singleton wiring is covered by the integration test (Task 15).
 */
import { AppState } from 'react-native';

import { createDemoTransport, DEMO_CAPABILITIES } from '../govee/demo';
import { H8076_PROFILE } from '../govee/profile';
import type { Frame, LampState, LampTransport, MusicOptions, SceneRef } from '../govee/types';
import { createLampService, INITIAL_LAMP_STATE, registerProgramRunner } from '../lamp/service';
import { lookLevels } from '../lamp/stepModel';
import type { PrimitiveAction } from '../lamp/actions';
import { useAppStore } from '../store/store';
import { BUILTIN_PROGRAMS } from './builtins';
import { createFlashLimiter, FLASH_RULE, lampLevels, lampLevelsOfState, maxSwingsInWindow } from './flash';
import {
  createPlayer,
  createProgramRunner,
  findProgram,
  IDLE_PLAYER_STATE,
  monotonicNow,
  player as appPlayer,
  watchAppBackground,
  type Player,
  type PlayerDeps,
  type PlayerState,
} from './player';
import type { LightProgram, ParamDef, ParamValues, ProgramSpec } from './program';
import { renderFrame } from './render';

const LEVEL_PARAM: ParamDef = { key: 'level', label: 'Level', type: 'number', default: 2 };

const STATIC: LightProgram = {
  id: 'p-static',
  name: 'Static',
  kind: 'static',
  layers: [{ effect: 'solid', colors: ['#ff0000'] }],
};
const ANIMATED: LightProgram = {
  id: 'p-anim',
  name: 'Animated',
  kind: 'animated',
  layers: [{ effect: 'rainbow', colors: [] }],
  params: [{ key: 'level', label: 'Level', type: 'number', default: 1 }],
};
const SCENE: LightProgram = {
  id: 'p-scene',
  name: 'Scene',
  kind: 'native',
  layers: [],
  native: { kind: 'scene', code: 22, name: 'Rainbow' },
};
const MUSIC: LightProgram = {
  id: 'p-music',
  name: 'Music',
  kind: 'native',
  layers: [],
  native: { kind: 'music', mode: 2, sensitivity: 70, autoColor: false, color: '#00ff00' },
};

/** Lets pending promise callbacks (send completions) run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * The fake renderer's frame: every segment is { r: tMs / 100, g: params.level, b: 0 }; brightness
 * follows renderFrame's contract (the program's own brightness, else 100).
 */
function fakeFrame(program: ProgramSpec, tMs: number, params: ParamValues, segmentCount: number): Frame {
  const level = typeof params.level === 'number' ? params.level : 0;
  const color = { r: Math.floor(tMs / 100) % 256, g: level, b: 0 };
  return {
    colors: Array.from({ length: segmentCount }, () => color),
    brightness: typeof program.brightness === 'number' ? program.brightness : 100,
    kelvin: null,
  };
}

function fakeTransport(maxFps: number): LampTransport {
  const ok = async () => {};
  return {
    kind: 'demo',
    capabilities: { ...DEMO_CAPABILITIES, maxFps },
    connect: ok,
    disconnect: ok,
    isConnected: () => true,
    power: ok,
    brightness: ok,
    color: ok,
    white: ok,
    segmentColors: ok,
    segmentBrightness: ok,
    scene: ok,
    music: ok,
    gradient: ok,
    queryState: async () => null,
  };
}

interface SetupOptions {
  /** null = no lamp connected */
  transportMaxFps?: number | null;
  lampBrightness?: number;
  /** settings.maxFps (default 30); undefined = the setting is missing. */
  maxFps?: number;
  /** sendFrame promises stay pending until releaseSends() */
  holdSends?: boolean;
  /** playScene / setMusic promises stay pending until releaseLampCommands() */
  holdLampCommands?: boolean;
  /** The lamp's segment count (default the H8076's 7). */
  segments?: number;
  /** settings.engine (speed and softness); undefined = no engine dep, frames go out as rendered. */
  engine?: { rateHz: number; softness: number; speed: number };
  /** Replaces the fake renderer (e.g. the real renderFrame). */
  render?: PlayerDeps['render'];
  /** sendFrame resolves once the fake clock has advanced this far past the send (see advance()). */
  sendLatencyMs?: number;
}

function setup(opts: SetupOptions = {}) {
  let lampState: LampState = { ...INITIAL_LAMP_STATE, brightness: opts.lampBrightness ?? 80 };
  const transport = opts.transportMaxFps === null ? null : fakeTransport(opts.transportMaxFps ?? 30);
  const sent: Frame[] = [];
  /** Fake clock reading at each send, parallel to `sent`. */
  const sentAt: number[] = [];
  const scenes: SceneRef[] = [];
  const music: MusicOptions[] = [];
  const brightness: number[] = [];
  /** Lamp calls in order: cancelSequence, frame, scene, music and brightness. */
  const commands: string[] = [];
  let cancelNatives = 0;
  const heldSends: (() => void)[] = [];
  const dueSends: { due: number; resolve: () => void }[] = [];
  const heldCommands: (() => void)[] = [];
  const commandDone = () =>
    opts.holdLampCommands ? new Promise<void>((resolve) => heldCommands.push(resolve)) : Promise.resolve();
  const renders:{ name: string; tMs: number; params: ParamValues; segmentCount: number }[] = [];
  const intervals = new Map<number, { fn: () => void; ms: number }>();
  let nextHandle = 1;
  let now = 1_000;
  const limiter = createFlashLimiter();
  const keepAwake: boolean[] = [];
  const backgroundListeners = new Set<() => void>();
  let rendersFail = false;

  const lamp: PlayerDeps['lamp'] = {
    profile: { ...H8076_PROFILE, segments: opts.segments ?? H8076_PROFILE.segments },
    // Like the service: judges the frame as it will be sent (here: as is), on the fake clock.
    admitFrame: (frame) => (limiter.admit(frame, now) ? frame : null),
    getState: () => lampState,
    getTransport: () => transport,
    cancelSequence: () => {
      commands.push('cancelSequence');
    },
    cancelNative: () => {
      cancelNatives++;
    },
    sendFrame: (frame) => {
      commands.push('frame');
      sent.push(frame);
      sentAt.push(now);
      if (opts.holdSends) return new Promise<void>((resolve) => heldSends.push(resolve));
      if (opts.sendLatencyMs !== undefined) {
        const due = now + opts.sendLatencyMs;
        return new Promise<void>((resolve) => dueSends.push({ due, resolve }));
      }
      return Promise.resolve();
    },
    // Like the service's playNative: the scene or music, then the program's own brightness.
    playNative: async ({ native, brightness: percent }) => {
      if (native?.kind === 'scene') {
        commands.push('scene');
        scenes.push(native.scene);
      }
      if (native?.kind === 'music') {
        commands.push('music');
        music.push(native.music);
      }
      if (native) await commandDone();
      if (percent != null) {
        commands.push('brightness');
        brightness.push(percent);
      }
    },
  };

  let maxFps: number | undefined = 'maxFps' in opts ? opts.maxFps : 30;
  const maxFpsListeners = new Set<() => void>();
  const deps: PlayerDeps = {
    lamp,
    getMaxFps: () => maxFps,
    ...(opts.engine ? { getEngine: () => opts.engine! } : {}),
    onMaxFpsChange: (fn) => {
      maxFpsListeners.add(fn);
      return () => {
        maxFpsListeners.delete(fn);
      };
    },
    render: (program, tMs, params, segmentCount) => {
      if (rendersFail) throw new Error('render failed');
      renders.push({ name: program.name, tMs, params: { ...params }, segmentCount });
      return (opts.render ?? fakeFrame)(program, tMs, params, segmentCount);
    },
    defaults: (program) => Object.fromEntries((program.params ?? []).map((d) => [d.key, d.default])),
    now: () => now,
    setInterval: (fn, ms) => {
      const handle = nextHandle++;
      intervals.set(handle, { fn, ms });
      return handle;
    },
    clearInterval: (handle) => {
      intervals.delete(handle as number);
    },
    keepAwake: (on) => {
      keepAwake.push(on);
    },
    onBackground: (fn) => {
      backgroundListeners.add(fn);
      return () => {
        backgroundListeners.delete(fn);
      };
    },
  };

  const created = createPlayer(deps);
  return {
    player: created,
    get cancelNatives() {
      return cancelNatives;
    },
    sent,
    sentAt,
    now: () => now,
    scenes,
    music,
    brightness,
    commands,
    renders,
    keepAwake,
    /** Active interval periods in ms. */
    intervalPeriods: () => [...intervals.values()].map((t) => t.ms),
    /** Advances the fake clock, then fires every active interval once. */
    tick(ms: number) {
      now += ms;
      for (const t of [...intervals.values()]) t.fn();
    },
    /** Advances the fake clock and resolves the sends whose latency has passed (fires no interval). */
    advance(ms: number) {
      now += ms;
      for (const s of dueSends.splice(0).sort((a, b) => a.due - b.due)) {
        if (s.due <= now) s.resolve();
        else dueSends.push(s);
      }
    },
    /** Fires every active interval once. */
    fire() {
      for (const t of [...intervals.values()]) t.fn();
    },
    /** The user moves the lamp's brightness slider. */
    setLampBrightness(brightness: number) {
      lampState = { ...lampState, brightness };
    },
    async releaseSends() {
      heldSends.splice(0).forEach((resolve) => resolve());
      await flush();
    },
    async releaseLampCommands() {
      heldCommands.splice(0).forEach((resolve) => resolve());
      await flush();
    },
    goBackground() {
      for (const fn of [...backgroundListeners]) fn();
    },
    backgroundListenerCount: () => backgroundListeners.size,
    /** The user moves the Max FPS slider in Settings (the store notifies its subscribers). */
    setMaxFps(next: number) {
      maxFps = next;
      for (const fn of [...maxFpsListeners]) fn();
    },
    maxFpsListenerCount: () => maxFpsListeners.size,
    /** From now on the renderer throws, e.g. on an imported program that was never normalized. */
    failRenders() {
      rendersFail = true;
    },
  };
}

test('static: renders once at t=0, sends one frame, state {programId, playing:false}', async () => {
  const h = setup();
  const frames: Frame[] = [];
  h.player.onFrame((f) => frames.push(f));

  await h.player.play(STATIC);

  expect(h.renders).toEqual([{ name: 'Static', tMs: 0, params: {}, segmentCount: H8076_PROFILE.segments }]);
  expect(h.sent).toHaveLength(1);
  expect(h.sent[0].colors).toHaveLength(H8076_PROFILE.segments);
  expect(frames).toEqual(h.sent);
  expect(h.player.getState()).toEqual({
    programId: 'p-static',
    program: STATIC,
    playing: false,
    params: {},
    startedAt: 1_000,
    fps: 0,
  });

  // nothing ticks afterwards
  expect(h.intervalPeriods()).toEqual([]);
  h.tick(5_000);
  expect(h.renders).toHaveLength(1);
  expect(h.sent).toHaveLength(1);
});

test('native scene -> lamp.playNative with the scene {code,name}; native music -> with the music options and parsed rgb', async () => {
  const h = setup();

  await h.player.play(SCENE);
  expect(h.scenes).toEqual([{ code: 22, name: 'Rainbow' }]);
  expect(h.player.getState()).toMatchObject({ programId: 'p-scene', playing: false, fps: 0 });

  await h.player.play(MUSIC);
  expect(h.music).toEqual([{ mode: 2, sensitivity: 70, autoColor: false, rgb: { r: 0, g: 255, b: 0 } }]);
  expect(h.player.getState()).toMatchObject({ programId: 'p-music', playing: false, fps: 0 });

  // named colors parse too; an unparseable color is left to the lamp
  await h.player.play({ ...MUSIC, id: 'p-red', native: { kind: 'music', mode: 1, sensitivity: 50, color: 'red' } });
  await h.player.play({ ...MUSIC, id: 'p-bad', native: { kind: 'music', mode: 1, sensitivity: 50, color: 'banana' } });
  expect(h.music.slice(1)).toEqual([
    { mode: 1, sensitivity: 50, rgb: { r: 255, g: 0, b: 0 } },
    { mode: 1, sensitivity: 50 },
  ]);

  // the lamp plays native programs by itself: no frames
  expect(h.renders).toEqual([]);
  expect(h.sent).toEqual([]);
});

test('animated: cadence = min(settings.maxFps, transport maxFps ?? 20); program.fps is only the fallback when the setting is missing; interval ms = round(1000/fps)', async () => {
  const cases = [
    // program.fps, settings.maxFps (undefined = missing), transport maxFps (null = no lamp: 20), expected fps, expected interval ms
    [undefined, 30, 30, 30, 33],
    [24, 12, 30, 12, 83],
    [24, 30, 7, 7, 143],
    [24, 30, null, 20, 50],
    [60, 60, 60, 60, 17],
    [60, 60, 30, 30, 33],
    [60, 45, null, 20, 50],
    [5, 60, 60, 60, 17], // a slow program's own fps never caps the cadence: the renderer is time-driven
    [1, 30, 30, 30, 33],
    [24, undefined, 60, 24, 42], // the setting is missing: the program's fps
    [undefined, undefined, 60, 10, 100], // ... or 10
    [60, undefined, 30, 30, 33],
  ] as const;
  for (const [programFps, maxFps, transportMaxFps, fps, ms] of cases) {
    const h = setup({ maxFps, transportMaxFps });
    await h.player.play({ ...ANIMATED, fps: programFps });
    const state = h.player.getState();
    expect({ programFps, maxFps, transportMaxFps, playing: state.playing, fps: state.fps, ms: h.intervalPeriods() }).toEqual({
      programFps,
      maxFps,
      transportMaxFps,
      playing: true,
      fps,
      ms: [ms],
    });
  }
});

test('a Max FPS change applies to the running program at once: the tick interval is re-armed, state.fps follows, the animation keeps its start time', async () => {
  const h = setup({ maxFps: 30, transportMaxFps: 60 });
  await h.player.play(ANIMATED);
  expect(h.intervalPeriods()).toEqual([33]);
  expect(h.maxFpsListenerCount()).toBe(1);

  h.tick(33);
  await flush();
  h.setMaxFps(10);
  expect(h.player.getState()).toMatchObject({ programId: 'p-anim', playing: true, fps: 10, startedAt: 1000 });
  expect(h.intervalPeriods()).toEqual([100]); // the old interval is gone, one new one ticks

  h.tick(100);
  await flush();
  expect(h.renders.map((r) => r.tMs)).toEqual([0, 33, 133]); // time runs on from the same start
  expect(h.sent).toHaveLength(3);

  h.setMaxFps(60); // above the lamp's 60: fine
  expect(h.player.getState().fps).toBe(60);
  expect(h.intervalPeriods()).toEqual([17]);
  h.setMaxFps(60); // unchanged: nothing re-armed
  expect(h.intervalPeriods()).toEqual([17]);

  h.player.stop();
  expect(h.intervalPeriods()).toEqual([]);
  expect(h.maxFpsListenerCount()).toBe(0);
  h.setMaxFps(5); // after stop: nothing listens
  expect(h.player.getState()).toEqual(IDLE_PLAYER_STATE);
});

test('a Max FPS change while a static or native program is active changes nothing (no interval to re-arm)', async () => {
  const h = setup({ maxFps: 30 });
  await h.player.play(STATIC);
  expect(h.maxFpsListenerCount()).toBe(0);
  h.setMaxFps(5);
  expect(h.player.getState()).toMatchObject({ programId: 'p-static', playing: false, fps: 0 });
  expect(h.intervalPeriods()).toEqual([]);
});

test('animated: a tick while the previous send is in flight is dropped: neither sent nor shown (the preview shows what the lamp gets)', async () => {
  const h = setup({ holdSends: true });
  const frames: Frame[] = [];
  const unsubscribe = h.player.onFrame((f) => frames.push(f));

  await h.player.play(ANIMATED); // t=0: shown and sent (the send stays in flight)
  h.tick(100); // t=100: dropped
  h.tick(100); // t=200: dropped
  expect(h.renders.map((r) => r.tMs)).toEqual([0, 100, 200]);
  expect(frames).toHaveLength(1);
  expect(h.sent).toEqual(frames);

  await h.releaseSends(); // dropped frames are not sent later
  expect(h.sent).toHaveLength(1);

  h.tick(100); // t=300: shown and sent
  expect(frames).toHaveLength(2);
  expect(h.sent).toEqual(frames);

  unsubscribe();
  await h.releaseSends();
  h.tick(100);
  expect(frames).toHaveLength(2);
  expect(h.sent).toHaveLength(3);
  expect(h.renders).toHaveLength(5);
});

test('frames keep the lamp brightness when program.brightness is unset', async () => {
  const h = setup({ lampBrightness: 35 });

  await h.player.play(STATIC); // the renderer says 100 for "unset"
  await h.player.play({ ...STATIC, id: 'p-dim', brightness: 60 }); // the program's own brightness wins
  await h.player.play(ANIMATED);
  h.setLampBrightness(20); // the user drags the brightness slider during the animation
  h.tick(100);

  expect(h.sent.map((f) => f.brightness)).toEqual([35, 60, 35, 20]);
});

test('setParam on animated changes later frames; on static re-renders and re-sends immediately', async () => {
  const h = setup();

  await h.player.play(ANIMATED); // level defaults to 1
  h.player.setParam('level', 7);
  expect(h.player.getState().params).toEqual({ level: 7 });
  expect(h.renders).toHaveLength(1);
  h.tick(100);
  expect(h.renders[1]).toMatchObject({ tMs: 100, params: { level: 7 } });
  expect(h.sent[1].colors[0].g).toBe(7);

  await h.player.play({ ...STATIC, params: [LEVEL_PARAM] }); // level defaults to 2
  await flush();
  h.player.setParam('level', 9);
  expect(h.player.getState().params).toEqual({ level: 9 });
  expect(h.renders.slice(2).map((r) => [r.tMs, r.params])).toEqual([
    [0, { level: 2 }],
    [0, { level: 9 }],
  ]);
  expect(h.sent.slice(2).map((f) => f.colors[0].g)).toEqual([2, 9]);
});

test('static setParam while a send is in flight: the lamp ends on the last value, no queue', async () => {
  const h = setup({ holdSends: true });

  await h.player.play({ ...STATIC, params: [LEVEL_PARAM] }); // first send stays in flight
  for (let level = 1; level <= 20; level++) h.player.setParam('level', level); // a fast slider drag
  expect(h.sent).toHaveLength(1);

  await h.releaseSends();
  expect(h.sent.map((f) => f.colors[0].g)).toEqual([2, 20]);
  await h.releaseSends();
  expect(h.sent).toHaveLength(2);
});

test('stop() or a new program drops a waiting static frame', async () => {
  const h = setup({ holdSends: true });

  await h.player.play({ ...STATIC, params: [LEVEL_PARAM] });
  h.player.setParam('level', 5); // waits for the send in flight
  h.player.stop(); // e.g. the user picked a color by hand
  await h.releaseSends();
  expect(h.sent.map((f) => f.colors[0].g)).toEqual([2]);

  await h.player.play({ ...STATIC, params: [LEVEL_PARAM] });
  h.player.setParam('level', 6); // waits
  await h.player.play(ANIMATED); // takes over; its first frame is dropped while the lamp is busy
  await h.releaseSends();
  expect(h.sent.map((f) => f.colors[0].g)).toEqual([2, 2]);
});

test('a native program without its native part plays like a static one', async () => {
  const h = setup();

  await h.player.play({ ...STATIC, id: 'p-broken', kind: 'native' });

  expect(h.renders).toHaveLength(1);
  expect(h.sent).toHaveLength(1);
  expect(h.scenes).toEqual([]);
  expect(h.music).toEqual([]);
  expect(h.player.getState()).toMatchObject({ programId: 'p-broken', playing: false });
});

test('setParam on native music re-sends setMusic with the "$param" color; a scene is not restarted', async () => {
  const h = setup();

  await h.player.play({
    ...MUSIC,
    native: { kind: 'music', mode: 3, sensitivity: 40, color: '$tint' },
    params: [{ key: 'tint', label: 'Color', type: 'color', default: '#0000ff' }],
  });
  h.player.setParam('tint', '#ff0000');
  expect(h.music.map((m) => m.rgb)).toEqual([
    { r: 0, g: 0, b: 255 },
    { r: 255, g: 0, b: 0 },
  ]);

  await h.player.play(SCENE);
  h.player.setParam('level', 3);
  expect(h.scenes).toHaveLength(1);
  expect(h.player.getState().params).toEqual({ level: 3 });
});

const B_PARAM: ParamDef = { key: 'b', label: 'Brightness', type: 'number', default: 55 };

test('a native program sets its own brightness after the scene/music command ("$param" resolved, clamped 1-100)', async () => {
  const h = setup();

  await h.player.play({ ...SCENE, brightness: 30 });
  await h.player.play({ ...MUSIC, brightness: '$b', params: [B_PARAM] });
  await h.player.play({ ...SCENE, brightness: 500 });
  expect(h.brightness).toEqual([30, 55, 100]);

  // unset: the lamp keeps its brightness
  await h.player.play(SCENE);
  await h.player.play(MUSIC);
  expect(h.brightness).toEqual([30, 55, 100]);

  expect(h.commands.filter((c) => c !== 'cancelSequence')).toEqual([
    'scene',
    'brightness',
    'music',
    'brightness',
    'scene',
    'brightness',
    'scene',
    'music',
  ]);
});

test('setParam on a native program sets the brightness when its brightness param changes, and nothing else', async () => {
  const h = setup();

  await h.player.play({ ...MUSIC, brightness: '$b', params: [B_PARAM, LEVEL_PARAM] });
  h.player.setParam('b', 40);
  h.player.setParam('level', 3); // not used by the lamp command
  await flush();

  expect(h.brightness).toEqual([55, 40]);
  expect(h.music).toHaveLength(1); // the music mode is not re-sent for a brightness change
});

test('a native program stopped or replaced while its start is in flight: the start is one look the lamp gets whole, and nothing more follows', async () => {
  const h = setup({ holdLampCommands: true });

  const stopped = h.player.play({ ...SCENE, brightness: 30 });
  h.player.stop(); // the user stops while the lamp is still busy
  expect(h.player.getState()).toEqual(IDLE_PLAYER_STATE);
  await h.releaseLampCommands();
  await stopped;

  const replaced = h.player.play({ ...SCENE, brightness: 30 });
  await h.player.play(STATIC); // something else takes over meanwhile
  await h.releaseLampCommands();
  await replaced;

  expect(h.commands.filter((c) => c !== 'cancelSequence')).toEqual(['scene', 'brightness', 'scene', 'frame', 'brightness']);
  expect(h.brightness).toEqual([30, 30]); // each start carried its own brightness (one judged look)
  expect(h.player.getState().programId).toBe('p-static');
});

test('a brightness param changed while the scene command is in flight wins over the value from play time', async () => {
  const h = setup({ holdLampCommands: true });

  const playing = h.player.play({ ...SCENE, brightness: '$b', params: [B_PARAM] }); // b defaults to 55
  h.player.setParam('b', 40); // the user moves the brightness knob while the lamp is busy
  await h.releaseLampCommands();
  await playing;

  expect(h.player.getState().params).toEqual({ b: 40 });
  expect(h.brightness.slice(-1)).toEqual([40]); // the lamp ends on the latest value
});

test('play() and stop() tell the lamp to forget a native start still waiting or in flight (lamp.cancelNative), before anything else', async () => {
  const h = setup();
  await h.player.play(SCENE);
  expect(h.cancelNatives).toBe(1); // before its own playNative
  expect(h.commands.filter((c) => c !== 'cancelSequence')).toEqual(['scene']);
  h.player.stop();
  expect(h.cancelNatives).toBe(2);
  await h.player.play(ANIMATED);
  expect(h.cancelNatives).toBe(3);
  h.player.setParam('level', 2); // no program switch: nothing to forget
  expect(h.cancelNatives).toBe(3);
});

test("a native program stays the active program after its own lamp.playNative (the service does not take over for it)", async () => {
  const h = setup();

  await h.player.play(ANIMATED);
  await h.player.play(SCENE); // the player stops the animation itself
  expect(h.player.getState().programId).toBe('p-scene');
  expect(h.intervalPeriods()).toEqual([]);
  expect(h.keepAwake).toEqual([true, false]);

  await h.player.play({
    ...MUSIC,
    native: { kind: 'music', mode: 3, sensitivity: 40, color: '$tint' },
    params: [{ key: 'tint', label: 'Color', type: 'color', default: '#0000ff' }],
  });
  h.player.setParam('tint', '#ff0000'); // re-sends the music through playNative
  expect(h.music).toHaveLength(2);
  expect(h.player.getState().programId).toBe('p-music');

  h.player.stop(); // a normal stop still stops
  expect(h.player.getState()).toEqual(IDLE_PLAYER_STATE);
});

test('fps below 1 falls back to 1 fps (never a tight timer loop)', async () => {
  const cases = [
    // program.fps, settings.maxFps (undefined = missing: the program's fps is the cadence)
    [24, 0],
    [-5, undefined],
  ] as const;
  for (const [programFps, maxFps] of cases) {
    const h = setup({ maxFps });
    await h.player.play({ ...ANIMATED, fps: programFps });
    expect({ programFps, maxFps, fps: h.player.getState().fps, ms: h.intervalPeriods() }).toEqual({
      programFps,
      maxFps,
      fps: 1,
      ms: [1000],
    });
  }
});

test('stop(): clears interval, keepAwake(false), state IDLE; play() while playing replaces the program', async () => {
  const h = setup();
  const states: PlayerState[] = [];
  h.player.subscribe((s) => states.push(s));

  await h.player.play(ANIMATED);
  expect(h.intervalPeriods()).toHaveLength(1);
  h.player.stop();
  expect(h.intervalPeriods()).toEqual([]);
  expect(h.keepAwake).toEqual([true, false]);
  expect(h.player.getState()).toEqual(IDLE_PLAYER_STATE);
  expect(states[states.length - 1]).toEqual(IDLE_PLAYER_STATE);

  // a new animation replaces the old one: only the new program ticks
  await h.player.play(ANIMATED);
  await h.player.play({ ...ANIMATED, id: 'p-anim-2', name: 'Animated 2' });
  expect(h.intervalPeriods()).toHaveLength(1);
  expect(h.player.getState().programId).toBe('p-anim-2');
  const rendered = h.renders.length;
  h.tick(100);
  expect(h.renders.slice(rendered).map((r) => r.name)).toEqual(['Animated 2']);

  // a static program replaces the animation: no more ticking, screen may sleep
  await h.player.play(STATIC);
  expect(h.intervalPeriods()).toEqual([]);
  expect(h.player.getState()).toMatchObject({ programId: 'p-static', playing: false });
  expect(h.keepAwake).toEqual([true, false, true, false]);
});

test('keepAwake(true) while animated playing', async () => {
  const h = setup();

  await h.player.play(STATIC);
  await h.player.play(SCENE);
  expect(h.keepAwake).toEqual([]);

  await h.player.play(ANIMATED);
  h.tick(100);
  h.tick(100);
  expect(h.keepAwake).toEqual([true]);
});

test('background -> stop, keepAwake(false), no frames sent after; returning does not replay missed ticks', async () => {
  const h = setup();
  const frames: Frame[] = [];
  h.player.onFrame((f) => frames.push(f));

  await h.player.play(ANIMATED);
  h.tick(100);
  await flush();
  expect(h.sent).toHaveLength(2);

  h.goBackground();
  expect(h.player.getState()).toEqual(IDLE_PLAYER_STATE);
  expect(h.keepAwake).toEqual([true, false]);
  expect(h.intervalPeriods()).toEqual([]);
  expect(h.backgroundListenerCount()).toBe(0);

  // a minute later the app is back: nothing catches up
  h.tick(60_000);
  await flush();
  expect(h.sent).toHaveLength(2);
  expect(frames).toHaveLength(2);

  // playing again starts fresh at t=0 with a single frame
  await h.player.play(ANIMATED);
  expect(h.renders.map((r) => r.tMs)).toEqual([0, 100, 0]);
  expect(h.sent).toHaveLength(3);
});

test('a late tick after a long pause renders the current time once (no burst of missed frames)', async () => {
  const h = setup();

  await h.player.play(ANIMATED); // 10 fps
  h.tick(5_000); // timers were frozen, e.g. the phone locked before the app heard about it

  expect(h.renders.map((r) => r.tMs)).toEqual([0, 5_000]);
  expect(h.sent).toHaveLength(2);
});

test('a render error on a later tick stops the animation instead of escaping the timer', async () => {
  const h = setup();

  await h.player.play(ANIMATED);
  h.failRenders();
  expect(() => h.tick(100)).not.toThrow();

  expect(h.player.getState()).toEqual(IDLE_PLAYER_STATE);
  expect(h.keepAwake).toEqual([true, false]);
  expect(h.intervalPeriods()).toEqual([]);
  expect(h.backgroundListenerCount()).toBe(0);
  expect(h.sent).toHaveLength(1); // only the first frame
});

test('a render error in setParam on a static program stops the program instead of throwing', async () => {
  const h = setup();

  await h.player.play({ ...STATIC, params: [LEVEL_PARAM] });
  h.failRenders();
  expect(() => h.player.setParam('level', 3)).not.toThrow();

  expect(h.player.getState()).toEqual(IDLE_PLAYER_STATE);
  expect(h.sent).toHaveLength(1); // only the first frame
});

test('play() rejects on a first-frame render error and the previous program keeps playing', async () => {
  const h = setup();

  await h.player.play(ANIMATED);
  const before = h.player.getState();
  h.failRenders();
  await expect(h.player.play(STATIC)).rejects.toThrow('render failed');
  await expect(h.player.play({ ...ANIMATED, id: 'p-anim-2' })).rejects.toThrow('render failed');

  expect(h.player.getState()).toBe(before);
  expect(h.intervalPeriods()).toEqual([33]); // the 30 fps setting
  expect(h.keepAwake).toEqual([true]);
  expect(h.backgroundListenerCount()).toBe(1);
  expect(h.sent).toHaveLength(1);
});

test('background leaves a static or native program active (the lamp keeps showing it)', async () => {
  const h = setup();

  await h.player.play(STATIC);
  h.goBackground();
  expect(h.player.getState().programId).toBe('p-static');

  await h.player.play(SCENE);
  h.goBackground();
  expect(h.player.getState().programId).toBe('p-scene');
});

test('runner.isPlaying() true for an active static/native/animated program until stop()', async () => {
  const h = setup();
  const programs = [STATIC, SCENE, MUSIC, ANIMATED];
  const runner = createProgramRunner(h.player, (id) => programs.find((p) => p.id === id), {
    setStatus: () => {},
  });
  expect(runner.isPlaying()).toBe(false);

  for (const p of programs) {
    await runner.play(p.id);
    expect({ id: p.id, playing: runner.isPlaying() }).toEqual({ id: p.id, playing: true });
    runner.stop();
    expect({ id: p.id, playing: runner.isPlaying() }).toEqual({ id: p.id, playing: false });
  }
});

test('runner.play passes params; an unknown id sets status "Program not found." and keeps the current program', async () => {
  const h = setup();
  const statuses: unknown[] = [];
  const runner = createProgramRunner(h.player, (id) => (id === ANIMATED.id ? ANIMATED : undefined), {
    setStatus: (patch) => {
      statuses.push(patch);
    },
  });

  await runner.play(ANIMATED.id, { level: 5 });
  expect(h.player.getState().params).toEqual({ level: 5 });

  await runner.play('nope');
  expect(statuses).toEqual([{ error: 'Program not found.' }]);
  expect(h.player.getState().programId).toBe(ANIMATED.id);
});

describe('flash limiter', () => {
  const RED = { r: 255, g: 0, b: 0 };
  const BLACK = { r: 0, g: 0, b: 0 };
  /** A renderer flashing the whole lamp red/black at 5 Hz (red for 100 ms, black for 100 ms). */
  const flashing: PlayerDeps['render'] = (_program, tMs, _params, segmentCount) => ({
    colors: Array.from({ length: segmentCount }, () => (Math.floor(tMs / 100) % 2 === 0 ? RED : BLACK)),
    brightness: 100,
    kelvin: null,
  });
  const redLevels = (frames: Frame[], times: number[]) => frames.map((f, i) => ({ t: times[i], v: lampLevels(f).r }));

  test('a fake render flashing red/black at 5 Hz reaches the lamp and the onFrame listeners at most 3 times a second', async () => {
    const h = setup({ render: flashing });
    const shown: Frame[] = [];
    const shownAt: number[] = [];
    h.player.onFrame((f) => {
      shown.push(f);
      shownAt.push(h.now());
    });

    await h.player.play(ANIMATED); // 10 fps
    for (let i = 0; i < 40; i++) {
      h.tick(100);
      await flush();
    }

    expect(h.renders).toHaveLength(41); // the animation itself stays on time
    // unlimited this would be 10 swings in any second
    const rendered = h.renders.map((r, i) => ({ t: i * 100, v: Math.floor(r.tMs / 100) % 2 === 0 ? 0.8 : 0 }));
    expect(maxSwingsInWindow(rendered)).toBe(10);
    expect(maxSwingsInWindow(redLevels(h.sent, h.sentAt))).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
    expect(maxSwingsInWindow(redLevels(shown, shownAt))).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
    expect(maxSwingsInWindow(redLevels(shown, shownAt))).toBeGreaterThanOrEqual(FLASH_RULE.maxSwings - 1); // still lively
    expect(shown.length).toBeLessThan(41);
  });

  test('frames the limiter drops are neither sent nor shown', async () => {
    const h = setup({ render: flashing });
    const shown: Frame[] = [];
    h.player.onFrame((f) => shown.push(f));
    const ticks = async (n: number) => {
      for (let i = 0; i < n; i++) {
        h.tick(100);
        await flush(); // every send settles before the next tick: only the limiter can drop a frame
      }
    };

    await h.player.play(ANIMATED);
    await ticks(6); // 6 swings, all admitted
    expect(h.sent).toHaveLength(7);
    expect(shown).toEqual(h.sent);

    await ticks(1); // the 7th swing within a second
    expect(h.sent).toHaveLength(7);
    expect(shown).toHaveLength(7);
  });

  test('the history survives play() and stop(): a flashing program restarted every 250 ms stays within FLASH_RULE', async () => {
    const h = setup({ render: flashing });
    const shown: Frame[] = [];
    const shownAt: number[] = [];
    h.player.onFrame((f) => {
      shown.push(f);
      shownAt.push(h.now());
    });

    for (let i = 0; i < 16; i++) {
      await h.player.play({ ...ANIMATED, id: `p-anim-${i % 2}` });
      for (const ms of [100, 100, 50]) {
        h.tick(ms);
        await flush();
      }
      if (i % 4 === 3) h.player.stop();
    }

    expect(maxSwingsInWindow(redLevels(h.sent, h.sentAt))).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
    expect(maxSwingsInWindow(redLevels(shown, shownAt))).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
    expect(shown).toEqual(h.sent);
  });

  test('the first frame of a new program is judged against what the lamp last showed (static frames count too)', async () => {
    const black: LightProgram = { ...STATIC, id: 'p-black', name: 'Black', layers: [{ effect: 'solid', colors: ['#000000'] }] };
    const red = (name: string): PlayerDeps['render'] => (program, _tMs, params, segmentCount) =>
      flashing(program, program.name === name ? 0 : 100, params, segmentCount);
    const h = setup({ render: red(STATIC.name) }); // STATIC renders red, everything else black
    for (let i = 0; i < 3; i++) {
      await h.player.play(STATIC); // red
      await flush();
      await h.player.play(black); // black
      await flush();
    }
    expect(h.sent).toHaveLength(6); // 5 swings of static frames, all sent at once
    await h.player.play(ANIMATED); // black: the same level the lamp shows, no swing
    await flush();
    expect(h.sent).toHaveLength(7);
    await h.player.play(STATIC); // red static: the 6th swing, still admitted
    await flush();
    expect(h.sent).toHaveLength(8);
    await h.player.play(ANIMATED); // black first frame: a 7th swing inside the second, dropped
    await flush();
    expect(h.sent).toHaveLength(8);
  });

  test('after the lamp was idle for windowMs, a new program\'s first frame is admitted', async () => {
    const h = setup({ render: flashing });
    await h.player.play(ANIMATED);
    for (let i = 0; i < 6; i++) {
      h.tick(100);
      await flush();
    }
    expect(h.sent).toHaveLength(7); // red at the end, 6 swings in the last 600 ms
    h.player.stop();
    h.tick(FLASH_RULE.windowMs); // idle for a whole window: every earlier swing has left it
    await h.player.play({ ...ANIMATED, id: 'p-anim-2' }); // its first frame (black, a swing) is admitted
    await flush();
    expect(h.sent).toHaveLength(8);
    h.tick(100);
    await flush();
    expect(h.sent).toHaveLength(9);
  });

  const WHITE = { r: 255, g: 255, b: 255 };
  const solid = (rgb: { r: number; g: number; b: number }, n: number): Frame => ({
    colors: Array.from({ length: n }, () => rgb),
    brightness: 100,
    kelvin: null,
  });
  /** Programs named Black / White / Red render solid; everything else flashes at 5 Hz. */
  const byName: PlayerDeps['render'] = (program, tMs, params, n) =>
    program.name === 'Black' ? solid(BLACK, n) : program.name === 'White' ? solid(WHITE, n) : program.name === 'Red' ? solid(RED, n) : flashing(program, tMs, params, n);
  const BLACK_STATIC: LightProgram = { ...STATIC, id: 'p-black', name: 'Black', layers: [{ effect: 'solid', colors: ['#000000'] }] };
  const WHITE_STATIC: LightProgram = { ...STATIC, id: 'p-white', name: 'White', layers: [{ effect: 'solid', colors: ['#ffffff'] }] };
  const RED_STATIC: LightProgram = { ...STATIC, id: 'p-red', name: 'Red' };

  test('a rejected static frame is not dropped: it waits (neither sent nor shown) and is sent within windowMs; the lamp ends on it', async () => {
    const h = setup({ render: byName });
    const shown: Frame[] = [];
    h.player.onFrame((f) => shown.push(f));

    await h.player.play(ANIMATED);
    for (let i = 0; i < 6; i++) {
      h.tick(100);
      await flush();
    }
    expect(h.sent).toHaveLength(7); // red at 600 ms, after 6 swings
    h.advance(50);
    const askedAt = h.now();
    await h.player.play(BLACK_STATIC); // a 7th swing inside the second: waits
    await flush();
    expect(h.sent).toHaveLength(7);
    expect(shown).toHaveLength(7);

    while (h.sent.length < 8 && h.now() - askedAt <= FLASH_RULE.windowMs) {
      h.tick(50);
      await flush();
    }
    expect(h.sent).toHaveLength(8);
    expect(h.now() - askedAt).toBeLessThanOrEqual(FLASH_RULE.windowMs);
    expect(h.sent[7].colors[0]).toEqual(BLACK);
    expect(shown).toEqual(h.sent);
    expect(h.intervalPeriods()).toEqual([]); // the retry timer is gone
    expect(maxSwingsInWindow(redLevels(h.sent, h.sentAt))).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
  });

  test('a newer static frame replaces a waiting one; stop() drops it', async () => {
    const sixSwings = async () => {
      const h = setup({ render: byName });
      await h.player.play(ANIMATED);
      for (let i = 0; i < 6; i++) {
        h.tick(100);
        await flush();
      }
      expect(h.sent).toHaveLength(7); // red, the budget used up
      return h;
    };
    const settle = async (h: ReturnType<typeof setup>) => {
      for (let i = 0; i < 30; i++) {
        h.tick(50);
        await flush();
      }
    };

    const a = await sixSwings();
    await a.player.play(BLACK_STATIC); // waits
    await a.player.play(RED_STATIC); // replaces it, and is no change: goes out at once
    await flush();
    expect(a.sent).toHaveLength(8);
    await settle(a);
    expect(a.sent).toHaveLength(8); // the black never came
    expect(a.sent[7].colors[0]).toEqual(RED);
    expect(a.intervalPeriods()).toEqual([]);

    const b = await sixSwings();
    await b.player.play(BLACK_STATIC); // waits
    b.player.stop(); // dropped
    await settle(b);
    expect(b.sent).toHaveLength(7);
    expect(b.intervalPeriods()).toEqual([]);
  });

  test('statics alone with 200 ms sends: the preview shows exactly what was sent, and the lamp ends on the last value', async () => {
    const h = setup({ render: byName, sendLatencyMs: 200 });
    const shown: Frame[] = [];
    h.player.onFrame((f) => shown.push(f));
    for (let i = 0; i < 10; i++) {
      await h.player.play(i % 2 === 0 ? RED_STATIC : BLACK_STATIC);
      h.advance(50);
      await flush();
    }
    for (let i = 0; i < 30; i++) {
      h.advance(50);
      await flush();
      h.fire();
      await flush();
    }
    expect(shown).toEqual(h.sent);
    expect(h.sent.length).toBeLessThan(10);
    expect(h.sent[h.sent.length - 1].colors[0]).toEqual(BLACK);
  });

  describe('programs switched by a schedule (real renderer) at 7, 14 and 15 segments', () => {
    const alternating = (n: number) => Array.from({ length: n }, (_, i) => (i % 2 === 0 ? '#ffffff' : '#000000'));
    const everyOther = (n: number, from: 0 | 1) => Array.from({ length: n }, (_, i) => i).filter((i) => i % 2 === from);
    const odd = (n: number): LightProgram => ({
      id: 'p-odd',
      name: 'Odd mask',
      kind: 'animated',
      layers: [
        { effect: 'gradient', colors: alternating(n), speed: 100 },
        { effect: 'solid', colors: ['#000000'], segments: everyOther(n, 1) },
      ],
    });
    const even = (n: number): LightProgram => ({
      id: 'p-even',
      name: 'Even mask',
      kind: 'animated',
      layers: [
        { effect: 'gradient', colors: alternating(n), speed: 100, direction: 'bounce' },
        { effect: 'solid', colors: ['#000000'], segments: everyOther(n, 0) },
      ],
    });
    const strobe: LightProgram = {
      id: 'p-strobe',
      name: 'Strobe',
      kind: 'animated',
      layers: [{ effect: 'strobe', colors: ['#ffffff'], speed: 100 }],
    };
    const cases: [string, (n: number) => LightProgram[], number, number | undefined][] = [
      ['odd / black every 200 ms', (n) => [odd(n), BLACK_STATIC], 200, undefined],
      ['odd / black every 250 ms', (n) => [odd(n), BLACK_STATIC], 250, undefined],
      ['odd / black every 300 ms', (n) => [odd(n), BLACK_STATIC], 300, undefined],
      ['odd / white / even / black every 300 ms', (n) => [odd(n), WHITE_STATIC, even(n), BLACK_STATIC], 300, undefined],
      ['strobe / black / odd / white every 300 ms with 70 ms sends', (n) => [strobe, BLACK_STATIC, odd(n), WHITE_STATIC], 300, 70],
    ];

    describe.each([7, 14, 15])('at %i segments', (segments) => {
      test.each(cases)('%s: sent stays within FLASH_RULE on every channel and the preview shows exactly what was sent', async (_name, programs, everyMs, latency) => {
        const h = setup({ render: renderFrame, segments, sendLatencyMs: latency });
        const shown: Frame[] = [];
        const shownAt: number[] = [];
        h.player.onFrame((f) => {
          shown.push(f);
          shownAt.push(h.now());
        });
        const schedule = programs(segments);
        let plays = 0;
        for (let t = 0; t < 4000; t += 50) {
          if (t % everyMs === 0) await h.player.play(schedule[plays++ % schedule.length]);
          h.advance(50);
          await flush();
          if (t % 100 === 50) h.fire(); // 10 fps ticks
          await flush();
        }
        for (const ch of ['r', 'g', 'b'] as const) {
          const level = (frames: Frame[], times: number[]) => frames.map((f, i) => ({ t: times[i], v: lampLevels(f)[ch] }));
          const sentSwings = maxSwingsInWindow(level(h.sent, h.sentAt));
          expect([ch, sentSwings]).toEqual([ch, expect.any(Number)]);
          expect(sentSwings).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
          expect(maxSwingsInWindow(level(shown, shownAt))).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
        }
        expect(shown).toEqual(h.sent);
        expect(h.sent.length).toBeGreaterThan(8);
      });
    });
  });

  describe('clock', () => {
    afterEach(() => jest.useRealTimers());

    test('monotonicNow() advances with time but not with a wall-clock leap', () => {
      jest.useFakeTimers();
      const start = monotonicNow();
      jest.setSystemTime(Date.now() + 5000);
      expect(monotonicNow() - start).toBeLessThan(1000);
      jest.advanceTimersByTime(300);
      expect(monotonicNow() - start).toBeGreaterThanOrEqual(300);
    });

    test('a forward clock leap does not release swings early', async () => {
      jest.useFakeTimers();
      const sent: Frame[] = [];
      const leapLimiter = createFlashLimiter();
      const p = createPlayer({
        lamp: {
          profile: H8076_PROFILE,
          admitFrame: (frame) => (leapLimiter.admit(frame, monotonicNow()) ? frame : null),
          getState: () => INITIAL_LAMP_STATE,
          getTransport: () => null,
          cancelSequence: () => {},
          cancelNative: () => {},
          sendFrame: async (f) => {
            sent.push(f);
          },
          playNative: async () => {},
        },
        getMaxFps: () => 10,
        render: flashing,
        defaults: () => ({}),
        now: monotonicNow,
        setInterval: (fn, ms) => setInterval(fn, ms),
        clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
        keepAwake: () => {},
        onBackground: () => () => {},
      });
      await p.play(ANIMATED); // 10 fps (the Max FPS setting above)
      await jest.advanceTimersByTimeAsync(600);
      expect(sent).toHaveLength(7); // 6 swings
      jest.setSystemTime(Date.now() + 5000); // the phone's clock jumps (NTP, time zone)
      await jest.advanceTimersByTimeAsync(100);
      expect(sent).toHaveLength(7); // still inside the window: the 7th swing waits
      await jest.advanceTimersByTimeAsync(400);
      expect(sent.length).toBeGreaterThan(7); // and goes through once the window slid for real
      p.stop();
    });
  });

  describe('end to end (real service, demo transport, player and runner; the profile segments (7) unless given, brightness 80)', () => {
    const SEGMENTS = H8076_PROFILE.segments;
    const alternating = Array.from({ length: SEGMENTS }, (_, i) => (i % 2 === 0 ? '#ffffff' : '#000000'));
    const oddMask: LightProgram = {
      id: 'p-odd',
      name: 'Odd mask',
      kind: 'animated',
      layers: [
        { effect: 'gradient', colors: alternating, speed: 100 },
        { effect: 'solid', colors: ['#000000'], segments: Array.from({ length: SEGMENTS }, (_, i) => i).filter((i) => i % 2 === 1) },
      ],
    };
    type Levels = { r: number; g: number; b: number };
    /** The whole-lamp level the lamp state shows; a scene or music (look unknown) counts as fully lit. */
    const stateLevels = (st: LampState): Levels =>
      st.scene || st.music
        ? { r: 1, g: 1, b: 1 }
        : lampLevels({
            colors: (st.segments ?? Array.from({ length: SEGMENTS }, () => st.color)).map((c) => c ?? BLACK),
            brightness: st.on ? st.brightness : 0,
            kelvin: null,
          });
    const worst = (samples: { t: number; v: Levels }[]) =>
      Math.max(...(['r', 'g', 'b'] as const).map((ch) => maxSwingsInWindow(samples.map((s) => ({ t: s.t, v: s.v[ch] })))));

    /** `sceneLevel`: what the lamp physically shows on every channel while a scene or music is on (default: its brightness). */
    async function e2e(segments = SEGMENTS, programs: LightProgram[] = [oddMask, BLACK_STATIC], latencyMs = 0, sceneLevel: number | null = null) {
      jest.useFakeTimers();
      const svc = createLampService({ ...H8076_PROFILE, segments });
      const demo = createDemoTransport({ latencyMs });
      const connecting = demo.connect();
      await jest.advanceTimersByTimeAsync(latencyMs + 1);
      await connecting;
      const setting = svc.setTransport(demo);
      await jest.advanceTimersByTimeAsync(2 * latencyMs + 5);
      await setting;
      expect(svc.getState().brightness).toBe(80);
      const sent: { t: number; v: Levels }[] = [];
      const shown: Frame[] = [];
      const shownAt: number[] = [];
      const states: { t: number; v: Levels }[] = [{ t: monotonicNow(), v: stateLevels(svc.getState()) }];
      svc.subscribe((st) => states.push({ t: monotonicNow(), v: stateLevels(st) }));
      const p = createPlayer({
        lamp: {
          ...svc,
          sendFrame: (f) => {
            sent.push({ t: monotonicNow(), v: lampLevels(f) });
            return svc.sendFrame(f);
          },
        },
        getMaxFps: () => 30,
        render: renderFrame,
        defaults: (program) => Object.fromEntries((program.params ?? []).map((d) => [d.key, d.default])),
        now: monotonicNow,
        setInterval: (fn, ms) => setInterval(fn, ms),
        clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
        keepAwake: () => {},
        onBackground: () => () => {},
      });
      p.onFrame((f) => {
        shown.push(f);
        shownAt.push(monotonicNow());
      });
      registerProgramRunner(createProgramRunner(p, (id) => programs.find((x) => x.id === id), svc));
      /** The level the transport's lamp shows (the demo's own state, plus the segment brightness it was sent). */
      const transport: { t: number; v: Levels }[] = [];
      const segmentBrightness = Array.from({ length: segments }, () => 100);
      let seen = 0;
      async function runFor(ms: number) {
        for (let t = 0; t < ms; t += 10) {
          await jest.advanceTimersByTimeAsync(10);
          for (const e of demo.log.slice(seen)) {
            if (e.cmd === 'segmentBrightness') {
              const { segments: idx, percent } = e.args as { segments: number[]; percent: number };
              for (const i of idx) segmentBrightness[i] = percent;
            }
          }
          seen = demo.log.length;
          if (latencyMs > 0) continue; // the demo answers queryState after its latency: sample the log instead
          const st = await demo.queryState();
          if (!st) continue;
          const full = { ...INITIAL_LAMP_STATE, ...st };
          const opaque = full.on && (full.scene || full.music) && sceneLevel !== null;
          transport.push({ t: monotonicNow(), v: opaque ? { r: sceneLevel, g: sceneLevel, b: sceneLevel } : lampLevelsOfState(full, segments, segmentBrightness) });
        }
      }
      const shownLevels = () => shown.map((f, i) => ({ t: shownAt[i], v: lampLevels(f) }));
      return { svc, demo, p, sent, shown, shownLevels, states, transport, runFor };
    }

    afterEach(() => {
      registerProgramRunner(null);
      jest.useRealTimers();
    });

    test('an AI sequence alternating the odd-mask composition and a static black: sent, shown and the lamp state stay within FLASH_RULE', async () => {
      const h = await e2e();
      const run = h.svc.run({
        kind: 'sequence',
        repeat: 10,
        steps: [
          { kind: 'runProgram', programId: oddMask.id },
          { kind: 'runProgram', programId: BLACK_STATIC.id },
        ],
      });
      await jest.advanceTimersByTimeAsync(8000);
      await run;
      h.p.stop();
      expect(h.sent.length).toBeGreaterThan(10);
      expect(worst(h.sent)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
      expect(worst(h.shownLevels())).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
      expect(worst(h.states)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
      expect(h.shownLevels().map((s) => s.v)).toEqual(h.sent.map((s) => s.v));
    });

    test('an AI sequence alternating the odd-mask composition and a color step: the lamp state stays within FLASH_RULE', async () => {
      const h = await e2e();
      const run = h.svc.run({
        kind: 'sequence',
        repeat: 10,
        steps: [
          { kind: 'runProgram', programId: oddMask.id },
          { kind: 'color', color: '#000000' },
        ],
      });
      await jest.advanceTimersByTimeAsync(8000);
      await run;
      h.p.stop();
      expect(h.demo.log.filter((e) => e.cmd === 'color')).toHaveLength(10); // no color step dropped
      expect(worst(h.states)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
      expect(worst(h.sent)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
    });

    test('an AI sequence alternating the odd-mask composition and a scene step (counted as a full swing): the lamp state stays within FLASH_RULE', async () => {
      const h = await e2e();
      const run = h.svc.run({
        kind: 'sequence',
        repeat: 10,
        steps: [
          { kind: 'runProgram', programId: oddMask.id },
          { kind: 'scene', code: 22 },
        ],
      });
      await jest.advanceTimersByTimeAsync(8000);
      await run;
      h.p.stop();
      expect(h.demo.log.filter((e) => e.cmd === 'scene')).toHaveLength(10);
      expect(worst(h.states)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
    });

    const oddMaskFor = (n: number): LightProgram => ({
      ...oddMask,
      layers: [
        { effect: 'gradient', colors: Array.from({ length: n }, (_, i) => (i % 2 === 0 ? '#ffffff' : '#000000')), speed: 100 },
        { effect: 'solid', colors: ['#000000'], segments: Array.from({ length: n }, (_, i) => i).filter((i) => i % 2 === 1) },
      ],
    });

    test.each([7, 14, 15])('[scene, power off, power on, runProgram odd-mask] x 10 at %i segments: lamp state and transport stay within FLASH_RULE', async (segments) => {
      const h = await e2e(segments, [oddMaskFor(segments)]);
      const run = h.svc.run({
        kind: 'sequence',
        repeat: 10,
        steps: [
          { kind: 'scene', code: 22 },
          { kind: 'power', on: false },
          { kind: 'power', on: true },
          { kind: 'runProgram', programId: oddMask.id },
        ],
      });
      await h.runFor(14_000);
      await run;
      h.p.stop();
      expect(h.demo.log.filter((e) => e.cmd === 'scene')).toHaveLength(10);
      expect(worst(h.states)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
      expect(worst(h.transport)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
    });

    test.each([7, 14, 15])('[runProgram odd-mask, segmentBrightness all 0, segmentBrightness all 100] x 10 at %i segments: lamp state and transport stay within FLASH_RULE', async (segments) => {
      const h = await e2e(segments, [oddMaskFor(segments)]);
      const all = Array.from({ length: segments }, (_, i) => i);
      const run = h.svc.run({
        kind: 'sequence',
        repeat: 10,
        steps: [
          { kind: 'runProgram', programId: oddMask.id },
          { kind: 'segmentBrightness', segments: all, value: 0 },
          { kind: 'segmentBrightness', segments: all, value: 100 },
        ],
      });
      await h.runFor(14_000);
      await run;
      h.p.stop();
      expect(h.demo.log.filter((e) => e.cmd === 'segmentBrightness')).toHaveLength(20);
      expect(worst(h.transport)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
      expect(worst(h.states)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
    });

    test.each([7, 14, 15])('[runProgram native scene at brightness 1, runProgram odd-mask at brightness 100] x 20 at %i segments: the native start is judged and recorded; lamp state and transport stay within FLASH_RULE', async (segments) => {
      const dim: LightProgram = { id: 'p-dim', name: 'Dim scene', kind: 'native', layers: [], native: { kind: 'scene', code: 22 }, brightness: 1 };
      const bright: LightProgram = { ...oddMaskFor(segments), id: 'p-odd100', brightness: 100 };
      const h = await e2e(segments, [dim, bright]);
      const looks: { t: number; v: Levels }[] = [];
      h.svc.subscribe(() => looks.push({ t: monotonicNow(), v: lookLevels(h.svc.getLook(), segments) }));
      let recorded = 0;
      const levels = jest.spyOn(h.svc.flashLimiter, 'admitLevels');
      const opaque = jest.spyOn(h.svc.flashLimiter, 'admitOpaque');
      const run = h.svc.run({
        kind: 'sequence',
        repeat: 20,
        steps: [
          { kind: 'runProgram', programId: dim.id },
          { kind: 'runProgram', programId: bright.id },
        ],
      });
      await h.runFor(14_000);
      await run;
      h.p.stop();
      for (const spy of [levels, opaque]) {
        spy.mock.results.forEach((r, i) => {
          if (r.value === true || spy.mock.calls[i][spy === levels ? 2 : 1] === true) recorded++;
        });
      }
      const scenes = h.demo.log.filter((e) => e.cmd === 'scene').length;
      expect(scenes).toBe(20);
      expect(recorded).toBeGreaterThanOrEqual(scenes); // every native start went through the limiter
      expect(worst(looks)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
      expect(worst(h.transport)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
    });

    test.each([7, 14, 15])('[runProgram native scene at brightness 100, color black, runProgram odd-mask at brightness 100] x 15 at %i segments: transport, state and the limiter\'s history stay within FLASH_RULE, and the history is the real count', async (segments) => {
      const bright: LightProgram = { id: 'p-bright', name: 'Bright scene', kind: 'native', layers: [], native: { kind: 'scene', code: 22 }, brightness: 100 };
      const odd: LightProgram = { ...oddMaskFor(segments), id: 'p-odd100', brightness: 100 };
      const h = await e2e(segments, [bright, odd]);
      const looks: { t: number; v: Levels }[] = [];
      h.svc.subscribe(() => looks.push({ t: monotonicNow(), v: lookLevels(h.svc.getLook(), segments) }));
      // the limiter's history: the time of every swing it recorded (an opaque look is one, and the next level another)
      const history: { t: number; v: number }[] = [];
      let flip = 0;
      const limiter = h.svc.flashLimiter;
      const origLevels = limiter.admitLevels;
      const origOpaque = limiter.admitOpaque;
      limiter.admitLevels = (levels, t, force) => {
        const swing = limiter.wouldSwing(levels);
        const ok = origLevels(levels, t, force);
        if (swing && (ok || force)) history.push({ t, v: (flip = 1 - flip) });
        return ok;
      };
      limiter.admitOpaque = (level, t, force) => {
        const ok = origOpaque(level, t, force);
        if (ok || force) history.push({ t, v: (flip = 1 - flip) });
        return ok;
      };
      const run = h.svc.run({
        kind: 'sequence',
        repeat: 15,
        steps: [
          { kind: 'runProgram', programId: bright.id },
          { kind: 'color', color: '#000000' },
          { kind: 'runProgram', programId: odd.id },
        ],
      });
      await h.runFor(25_000);
      await run;
      h.p.stop();
      expect(h.demo.log.filter((e) => e.cmd === 'scene')).toHaveLength(15);
      const historyMax = maxSwingsInWindow(history); // every recorded swing is a full flip of this series
      expect(historyMax).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
      expect(worst(h.transport)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
      expect(worst(looks)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
      expect(worst(h.transport)).toBeLessThanOrEqual(historyMax); // the limiter never believes fewer swings than the lamp showed
    });

    test.each([7, 14, 15])('a scene at brightness 30 (opaque at 0.3), then frames as the player sends them (0.5, 0.7 a second later, 0/0.7 every 100 ms) at %i segments: transport and state stay within FLASH_RULE', async (segments) => {
      const h = await e2e(segments, []);
      const looks: { t: number; v: Levels }[] = [];
      h.svc.subscribe(() => looks.push({ t: monotonicNow(), v: lookLevels(h.svc.getLook(), segments) }));
      await h.svc.setColor({ r: 255, g: 255, b: 255 });
      await h.svc.setBrightness(30);
      await h.runFor(1500);
      void h.svc.run({ kind: 'sequence', steps: [{ kind: 'scene', code: 22 }] }); // opaque at level 0.3
      await h.runFor(400);
      const gray = (v: number): Frame => {
        const c = Math.round(v * 255);
        return { colors: Array.from({ length: segments }, () => ({ r: c, g: c, b: c })), brightness: 100, kelvin: null };
      };
      const results: boolean[] = [];
      const send = (v: number) => {
        const f = h.svc.admitFrame(gray(v));
        results.push(f !== null);
        if (f) void h.svc.sendFrame(f);
      };
      send(0.5); // 0.3 -> 0.5: the swing out of the scene is not complete yet
      await h.runFor(1050);
      send(0.7); // ... it completes here, a second later
      for (let i = 0; i < 6; i++) {
        await h.runFor(100);
        send(i % 2 ? 0.7 : 0);
      }
      await h.runFor(1500);
      expect(results.filter(Boolean).length).toBeLessThan(results.length); // the limiter held at least one of the 0/0.7 flips
      expect(worst(h.transport)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
      expect(worst(looks)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
    });

    test.each([7, 14, 15])('a dark lamp, a scene at brightness 20 (opaque at 0.2), then frames 0.2, and a second later 0.44/0 every 100 ms, at %i segments: the swing that spans the scene is counted; transport and state stay within FLASH_RULE', async (segments) => {
      const h = await e2e(segments, []);
      const looks: { t: number; v: Levels }[] = [];
      h.svc.subscribe(() => looks.push({ t: monotonicNow(), v: lookLevels(h.svc.getLook(), segments) }));
      await h.svc.setColor(BLACK);
      await h.svc.setBrightness(20);
      await h.runFor(1500);
      void h.svc.run({ kind: 'sequence', steps: [{ kind: 'scene', code: 22 }] }); // opaque at level 0.2
      await h.runFor(100);
      const gray = (v: number): Frame => {
        const c = Math.round(v * 255);
        return { colors: Array.from({ length: segments }, () => ({ r: c, g: c, b: c })), brightness: 100, kelvin: null };
      };
      const results: boolean[] = [];
      const send = (v: number) => {
        const f = h.svc.admitFrame(gray(v));
        results.push(f !== null);
        if (f) void h.svc.sendFrame(f);
      };
      send(0.2);
      await h.runFor(1050);
      send(0.44); // 0 -> 0.44 across the scene: the first swing
      for (let i = 0; i < 6; i++) {
        await h.runFor(100);
        send(i % 2 ? 0.44 : 0);
      }
      await h.runFor(1500);
      expect(results.filter(Boolean).length).toBeLessThan(results.length);
      expect(worst(h.transport)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
      expect(worst(looks)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
    });

    describe('a scene whose real look is not its brightness (Night Light is dim at 100 %, a red scene has no green or blue): leaving it is a swing', () => {
      const sequences: [string, (n: number) => PrimitiveAction[]][] = [
        ['scene, odd-mask', () => [{ kind: 'scene', code: 22 }, { kind: 'runProgram', programId: 'p-odd100' }]],
        ['native scene, odd-mask', () => [{ kind: 'runProgram', programId: 'p-ns' }, { kind: 'runProgram', programId: 'p-odd100' }]],
        ['scene, white', () => [{ kind: 'scene', code: 22 }, { kind: 'color', color: '#ffffff' }]],
      ];
      const cases: [string, number, number][] = [7, 14, 15].flatMap((n) => sequences.map(([name]): [string, number, number] => [name, n, 0])).concat(sequences.map(([name]): [string, number, number] => [name, 15, 1]));
      test.each(cases)('%s x 20 at %i segments, the scene physically at level %i: the transport stays within FLASH_RULE', async (name, segments, real) => {
        const steps = sequences.find(([label]) => label === name)![1](segments);
        const bright: LightProgram = { ...oddMaskFor(segments), id: 'p-odd100', brightness: 100 };
        const ns: LightProgram = { id: 'p-ns', name: 'Scene', kind: 'native', layers: [], native: { kind: 'scene', code: 22 }, brightness: 100 };
        const h = await e2e(segments, [bright, ns], 0, real);
        void h.svc.setBrightness(100);
        const run = h.svc.run({ kind: 'sequence', repeat: 20, steps });
        await h.runFor(20_000);
        await run;
        h.p.stop();
        expect(worst(h.transport)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
      }, 60_000);
    });

    describe('a brightness (or segment brightness, or gradient) change inside a scene keeps its exit swing pending: leaving the scene is counted exactly once (round 10)', () => {
      const sequences: [string, (n: number) => PrimitiveAction[]][] = [
        ['scene, brightness 90, odd-mask', () => [{ kind: 'scene', code: 22 }, { kind: 'brightness', value: 90 }, { kind: 'runProgram', programId: 'p-odd100' }]],
        ['scene, brightness 100, odd-mask', () => [{ kind: 'scene', code: 22 }, { kind: 'brightness', value: 100 }, { kind: 'runProgram', programId: 'p-odd100' }]],
        ['scene, brightness 99, odd-mask, wait', () => [{ kind: 'scene', code: 22 }, { kind: 'brightness', value: 99 }, { kind: 'runProgram', programId: 'p-odd100' }, { kind: 'wait', ms: 250 }]],
        ['scene, gradient, odd-mask', () => [{ kind: 'scene', code: 22 }, { kind: 'gradient', on: true }, { kind: 'runProgram', programId: 'p-odd100' }]],
        ['scene, segment brightness, odd-mask', (n) => [{ kind: 'scene', code: 22 }, { kind: 'segmentBrightness', segments: [0, n - 1], value: 20 }, { kind: 'runProgram', programId: 'p-odd100' }]],
      ];
      // the scene physically dark (0) or at its brightness (null)
      const cases: [string, number, number | null][] = [7, 14, 15].flatMap((n) => sequences.flatMap(([name]): [string, number, number | null][] => [[name, n, 0], [name, n, null]]));
      test.each(cases)('%s x 20 at %i segments, the scene physically at %p: the transport stays within FLASH_RULE', async (name, segments, real) => {
        const steps = sequences.find(([label]) => label === name)![1](segments);
        const bright: LightProgram = { ...oddMaskFor(segments), id: 'p-odd100', brightness: 100 };
        const h = await e2e(segments, [bright], 0, real);
        void h.svc.setBrightness(100);
        const run = h.svc.run({ kind: 'sequence', repeat: 20, steps });
        await h.runFor(25_000);
        h.p.stop();
        await run;
        expect(h.transport.length).toBeGreaterThan(100);
        expect(worst(h.transport)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
      }, 60_000);
    });

    describe('a stale native start never lands on the lamp', () => {
      const dim: LightProgram = { id: 'p-dim', name: 'Dim scene', kind: 'native', layers: [], native: { kind: 'scene', code: 22 }, brightness: 1 };
      const black: Frame = { colors: Array.from({ length: SEGMENTS }, () => BLACK), brightness: 100, kelvin: null };
      const white: Frame = { colors: Array.from({ length: SEGMENTS }, () => ({ r: 255, g: 255, b: 255 })), brightness: 100, kelvin: null };
      /** Fills the limiter's window through the player's path. */
      async function fillWindow(h: Awaited<ReturnType<typeof e2e>>) {
        for (let i = 0; i < 7; i++) {
          const f = h.svc.admitFrame(i % 2 ? black : white);
          if (f) await h.svc.sendFrame(f);
          await jest.advanceTimersByTimeAsync(20);
        }
      }

      test('(a) a tap during the lamp\'s 300 ms latency: the lamp ends on the tap, and the start\'s brightness and scene never land after it', async () => {
        const h = await e2e(SEGMENTS, [dim], 300);
        const before = h.demo.log.length;
        void h.p.play(dim);
        await h.runFor(50);
        void h.svc.setColor(RED);
        await h.runFor(1500);
        const after = h.demo.log.slice(before).map((e) => e.cmd);
        expect(after.slice(-1)).toEqual(['color']);
        expect(after.indexOf('color')).toBeGreaterThan(after.lastIndexOf('scene')); // nothing of the start after the tap
        expect(after.indexOf('color')).toBeGreaterThan(after.lastIndexOf('brightness'));
        expect(h.svc.getState()).toMatchObject({ scene: null, color: RED });
        expect(h.p.getState().programId).toBeNull(); // the tap took over
      });

      test('(b) Stop while the start waits for the limiter: nothing goes out, nothing is recorded, the player is idle', async () => {
        const h = await e2e(SEGMENTS, [dim]);
        await fillWindow(h);
        const opaque = jest.spyOn(h.svc.flashLimiter, 'admitOpaque');
        const before = h.demo.log.length;
        void h.p.play(dim);
        await h.runFor(100);
        expect(h.demo.log.slice(before)).toEqual([]);
        h.p.stop();
        await h.runFor(1500);
        expect(h.demo.log.slice(before)).toEqual([]);
        expect(opaque.mock.results.filter((r) => r.value === true)).toHaveLength(0);
        expect(h.p.getState().programId).toBeNull();
        expect(h.svc.getState().scene).toBeNull();
      });

      test('(c) a new animated program while the start waits: no stale brightness or scene, before or between its frames', async () => {
        const odd: LightProgram = { ...oddMask, id: 'p-odd100', brightness: 100 };
        const h = await e2e(SEGMENTS, [dim, odd]);
        await fillWindow(h);
        const before = h.demo.log.length;
        void h.p.play(dim);
        await h.runFor(100);
        void h.p.play(odd);
        await h.runFor(2000);
        const after = h.demo.log.slice(before).map((e) => e.cmd);
        expect(after).not.toContain('scene');
        expect(after).not.toContain('brightness');
        expect(after.filter((c) => c === 'frame').length).toBeGreaterThan(5);
        expect(h.p.getState().programId).toBe('p-odd100');
        expect(h.svc.getState().scene).toBeNull();
      });
    });

    test("the player's judged frame is what reached the lamp: the brightness slider moved mid-program", async () => {
      const dim: LightProgram = { ...oddMask, id: 'p-dim', brightness: 60 };
      const h = await e2e(15, [dim]);
      void h.svc.run({ kind: 'runProgram', programId: dim.id });
      await h.runFor(300);
      await h.svc.setBrightness(30); // the slider wins over the program's brightness from now on
      await h.runFor(500);
      h.p.stop();
      const transportFrames = h.demo.log.filter((e) => e.cmd === 'frame').map((e) => (e.args as Frame).brightness);
      expect(transportFrames).toContain(60);
      expect(transportFrames.slice(-1)).toEqual([30]);
      expect(h.shown.map((f) => f.brightness)).toEqual(transportFrames);
      expect(h.svc.getState().brightness).toBe(30);
    });

    test('a manual setColor during a flashy program is not delayed', async () => {
      const h = await e2e();
      void h.svc.run({ kind: 'runProgram', programId: oddMask.id });
      await jest.advanceTimersByTimeAsync(650); // the program has used the whole swing budget
      expect(h.sent.length).toBeGreaterThan(5);
      const before = h.demo.log.length;
      const tap = h.svc.setColor(RED);
      expect(h.svc.getState().color).toEqual(RED);
      await jest.advanceTimersByTimeAsync(0);
      expect(h.demo.log.slice(before).map((e) => e.cmd)).toContain('color');
      await tap;
      expect(h.p.getState().programId).toBeNull(); // the tap stopped the program
    });
  });

  describe('sends in flight (the lamp is slower than the animation)', () => {
    const square = (periodMs: number): PlayerDeps['render'] => (_program, tMs, _params, segmentCount) => ({
      colors: Array.from({ length: segmentCount }, () => (Math.floor(tMs / (periodMs / 2)) % 2 === 0 ? RED : BLACK)),
      brightness: 100,
      kelvin: null,
    });
    const cases: [number, number, number][] = [];
    for (const fps of [20, 30]) for (const latency of [70, 110, 150]) for (const period of [90, 130, 170]) cases.push([fps, latency, period]);

    test.each(cases)(
      'at %i fps with %i ms sends and a %i ms period, what reaches the lamp stays within FLASH_RULE and the preview shows exactly the frames sent',
      async (fps, latency, period) => {
        const h = setup({ render: square(period), sendLatencyMs: latency, transportMaxFps: 30 });
        const shown: Frame[] = [];
        const shownAt: number[] = [];
        h.player.onFrame((f) => {
          shown.push(f);
          shownAt.push(h.now());
        });
        await h.player.play({ ...ANIMATED, fps });
        const step = h.intervalPeriods()[0];
        for (let t = 0; t < 4000; t += step) {
          h.advance(step);
          await flush();
          h.fire();
          await flush();
        }
        expect(maxSwingsInWindow(redLevels(h.sent, h.sentAt))).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
        expect(shown).toEqual(h.sent);
        expect(h.sent.length).toBeGreaterThan(8);
      },
    );
  });

  test('play() calls lamp.cancelSequence() before its first lamp call; static setParam frames are never dropped and the lamp ends on the last value within windowMs', async () => {
    const h = setup({ render: flashing });
    await h.player.play(ANIMATED);
    expect(h.commands).toEqual(['cancelSequence', 'frame']);
    await h.player.play(SCENE);
    expect(h.commands.slice(2)).toEqual(['cancelSequence', 'scene']);
    await h.player.play(MUSIC);
    expect(h.commands.slice(4)).toEqual(['cancelSequence', 'music']);
    await h.player.play(STATIC);
    expect(h.commands.slice(6)).toEqual(['cancelSequence', 'frame']);

    // a static program whose color follows its level param (even red, odd black), dragged fast
    const byLevel: PlayerDeps['render'] = (_program, _tMs, params, segmentCount) => {
      const level = typeof params.level === 'number' ? params.level : 0;
      return solid({ r: level % 2 === 0 ? 255 : 0, g: level, b: 0 }, segmentCount); // g carries the level (never a swing)
    };
    const g = setup({ render: byLevel });
    const shown: Frame[] = [];
    g.player.onFrame((f) => shown.push(f));
    await g.player.play({ ...STATIC, params: [LEVEL_PARAM] }); // level 2: red
    const askedAt = g.now();
    for (let level = 1; level <= 19; level++) {
      g.player.setParam('level', level);
      await flush();
    }
    const levels = () => g.sent.map((f) => f.colors[0].g);
    // 6 swings in one instant (levels 1-6), then only the values that are no change (even: red) go out;
    // each odd one waits and is replaced by the next, so the lamp never flashes faster than the rule
    expect(levels()).toEqual([2, 1, 2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 18]);
    expect(shown).toEqual(g.sent);
    while (g.sent.length < 14 && g.now() - askedAt <= FLASH_RULE.windowMs) {
      g.tick(50);
      await flush();
    }
    expect(levels().slice(-1)).toEqual([19]); // the lamp ends on the last value, within windowMs
    expect(g.now() - askedAt).toBeLessThanOrEqual(FLASH_RULE.windowMs);
    expect(shown).toEqual(g.sent);
    expect(maxSwingsInWindow(redLevels(g.sent, g.sentAt))).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
    expect(g.intervalPeriods()).toEqual([]);
  });

  test('a bad first frame does not cancel a sequence either (no lamp call is made)', async () => {
    const h = setup();
    h.failRenders();
    await expect(h.player.play(STATIC)).rejects.toThrow('render failed');
    expect(h.commands).toEqual([]);
  });

  describe('the composition from the Task 5 re-review, rendered for real at 7, 14 and 15 segments', () => {
    const alternating = (n: number) => Array.from({ length: n }, (_, i) => (i % 2 === 0 ? '#ffffff' : '#000000'));
    const everyOther = (n: number, from: 0 | 1) => Array.from({ length: n }, (_, i) => i).filter((i) => i % 2 === from);
    const compositions = (n: number): LightProgram[] => [
      {
        id: 'p-mask',
        name: 'Mask',
        kind: 'animated',
        layers: [
          { effect: 'gradient', colors: alternating(n), speed: 100 },
          { effect: 'solid', colors: ['#000000'], segments: everyOther(n, 1) },
        ],
      },
      {
        id: 'p-mask-multiply',
        name: 'Mask multiply',
        kind: 'animated',
        layers: [
          { effect: 'gradient', colors: alternating(n), speed: 100 },
          { effect: 'solid', colors: ['#000000'], segments: everyOther(n, 1), blend: 'multiply' },
        ],
      },
      {
        id: 'p-mask-bounce',
        name: 'Mask bounce',
        kind: 'animated',
        layers: [
          { effect: 'gradient', colors: alternating(n), speed: 100, direction: 'bounce' },
          { effect: 'solid', colors: ['#000000'], segments: everyOther(n, 0) },
        ],
      },
    ];

    test.each([7, 14, 15])(
      'at %i segments, restarted every 250 ms and with the mask variants alternated every 250 ms, sent and shown stay within FLASH_RULE',
      async (segments) => {
        const [odd, , even] = compositions(segments);
        const schedules: LightProgram[][] = [[odd], [even], [odd, even]];
        for (const schedule of schedules) {
          const h = setup({ render: renderFrame, segments });
          const shown: Frame[] = [];
          const shownAt: number[] = [];
          h.player.onFrame((f) => {
            shown.push(f);
            shownAt.push(h.now());
          });
          for (let i = 0; i < 16; i++) {
            await h.player.play(schedule[i % schedule.length]);
            for (const ms of [100, 100, 50]) {
              h.tick(ms);
              await flush();
            }
          }
          for (const ch of ['r', 'g', 'b'] as const) {
            const level = (frames: Frame[], times: number[]) =>
              frames.map((f, i) => ({ t: times[i], v: lampLevels(f)[ch] }));
            const sentSwings = maxSwingsInWindow(level(h.sent, h.sentAt));
            expect([schedule.map((p) => p.id), ch, sentSwings]).toEqual([schedule.map((p) => p.id), ch, expect.any(Number)]);
            expect(sentSwings).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
            expect(maxSwingsInWindow(level(shown, shownAt))).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
          }
          expect(shown).toEqual(h.sent);
        }
      },
    );

    test.each([7, 14, 15])('at %i segments what is sent and shown stays within FLASH_RULE on every channel', async (segments) => {
      for (const program of compositions(segments)) {
        const h = setup({ render: renderFrame, segments });
        const shown: Frame[] = [];
        const shownAt: number[] = [];
        h.player.onFrame((f) => {
          shown.push(f);
          shownAt.push(h.now());
        });
        await h.player.play(program);
        for (let i = 0; i < 40; i++) {
          h.tick(100);
          await flush();
        }
        expect(h.sent[0].colors).toHaveLength(segments);
        for (const ch of ['r', 'g', 'b'] as const) {
          const level = (frames: Frame[], times: number[]) =>
            frames.map((f, i) => ({ t: times[i], v: lampLevels(f)[ch] }));
          const sentSwings = maxSwingsInWindow(level(h.sent, h.sentAt));
          expect([program.id, ch, sentSwings]).toEqual([program.id, ch, expect.any(Number)]);
          expect(sentSwings).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
          expect(maxSwingsInWindow(level(shown, shownAt))).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
        }
        expect(shown.length).toBeGreaterThan(8); // it still animates
      }
    });
  });
});

describe('AppState: the app singleton stops a program on background only', () => {
  /** Captures the AppState listeners the player adds; returns the states' dispatcher and the remove spy. */
  function captureAppState() {
    const listeners: ((s: string) => void)[] = [];
    const removed = jest.fn();
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (s: string) => void) => {
      listeners.push(fn);
      return { remove: removed };
    }) as never);
    return { fire: (s: string) => listeners.forEach((fn) => fn(s)), count: () => listeners.length, removed };
  }

  afterEach(() => {
    appPlayer.stop();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test("watchAppBackground: 'inactive' (Control Center, a system alert) is not background; 'background' is; unsubscribe removes the listener", () => {
    const app = captureAppState();
    const fn = jest.fn();
    const off = watchAppBackground(fn);
    expect(app.count()).toBe(1);
    app.fire('inactive');
    app.fire('active');
    expect(fn).not.toHaveBeenCalled();
    app.fire('background');
    expect(fn).toHaveBeenCalledTimes(1);
    off();
    expect(app.removed).toHaveBeenCalledTimes(1);
  });

  test("the singleton keeps playing through 'inactive' (keep-awake held) and stops on 'background' (keep-awake released)", async () => {
    jest.useFakeTimers();
    const app = captureAppState();
    const keepAwake = jest.requireMock<{ activateKeepAwakeAsync: jest.Mock; deactivateKeepAwake: jest.Mock }>('expo-keep-awake');
    keepAwake.activateKeepAwakeAsync.mockClear();
    keepAwake.deactivateKeepAwake.mockClear();

    await appPlayer.play(ANIMATED);
    expect(appPlayer.getState()).toMatchObject({ programId: 'p-anim', playing: true });
    expect(keepAwake.activateKeepAwakeAsync).toHaveBeenCalledWith('lamp-player');
    expect(app.count()).toBe(1);

    app.fire('inactive');
    expect(appPlayer.getState()).toMatchObject({ programId: 'p-anim', playing: true });
    expect(keepAwake.deactivateKeepAwake).not.toHaveBeenCalled();

    app.fire('background');
    expect(appPlayer.getState()).toEqual(IDLE_PLAYER_STATE);
    expect(keepAwake.deactivateKeepAwake).toHaveBeenCalledWith('lamp-player');
    expect(app.removed).toHaveBeenCalledTimes(1);
  });
});

describe('findProgram', () => {
  const BUILTIN: LightProgram = {
    id: 'builtin-test',
    name: 'Builtin',
    kind: 'static',
    layers: [{ effect: 'solid', colors: ['#0000ff'] }],
    createdBy: 'builtin',
  };

  beforeEach(() => {
    BUILTIN_PROGRAMS.push(BUILTIN);
  });

  afterEach(() => {
    const i = BUILTIN_PROGRAMS.indexOf(BUILTIN);
    if (i >= 0) BUILTIN_PROGRAMS.splice(i, 1);
    useAppStore.setState({ programs: [] });
  });

  test('findProgram prefers a store program over a builtin with the same id', () => {
    useAppStore.setState({ programs: [{ ...BUILTIN, name: 'Mine', createdBy: 'user' }] });
    expect(findProgram('builtin-test')?.name).toBe('Mine');
  });

  test('findProgram falls back to the built-ins; unknown ids are undefined', () => {
    useAppStore.setState({ programs: [STATIC] });
    expect(findProgram('p-static')).toBe(STATIC);
    expect(findProgram('builtin-test')).toBe(BUILTIN);
    expect(findProgram('nope')).toBeUndefined();
  });
});

describe('the engine (settings.engine)', () => {
  test('speed scales the time every frame is rendered for', async () => {
    const h = setup({ engine: { rateHz: 30, softness: 0, speed: 50 } });
    await h.player.play(ANIMATED);
    h.tick(100);
    await flush();
    h.tick(100);
    await flush();
    expect(h.renders.map((r) => r.tMs)).toEqual([0, 50, 100]);
  });

  test('softness blends neighbouring segments in what the lamp and the preview get; zero leaves the frame alone', async () => {
    const spike: PlayerDeps['render'] = (_p, _t, _params, n) => ({ colors: Array.from({ length: n }, (_, i) => (i === 3 ? { r: 200, g: 0, b: 0 } : { r: 0, g: 0, b: 0 })), brightness: 80 });
    const soft = setup({ engine: { rateHz: 30, softness: 70, speed: 100 }, render: spike });
    const shown: Frame[] = [];
    soft.player.onFrame((f) => shown.push(f));
    await soft.player.play(ANIMATED);
    expect(soft.sent[0]!.colors[3]!.r).toBeLessThan(200);
    expect(soft.sent[0]!.colors[2]!.r).toBeGreaterThan(0);
    expect(shown[0]).toEqual(soft.sent[0]);

    const sharp = setup({ engine: { rateHz: 30, softness: 0, speed: 100 }, render: spike });
    await sharp.player.play(ANIMATED);
    expect(sharp.sent[0]!.colors.map((c) => c.r)).toEqual([0, 0, 0, 200, 0, 0, 0]);
  });
});
