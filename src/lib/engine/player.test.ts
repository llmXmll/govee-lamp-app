/**
 * createPlayer with fake deps: a recording lamp, a fake renderer, a fake clock and a manual
 * interval driver. The `player` singleton wiring is covered by the integration test (Task 15).
 */
import { DEMO_CAPABILITIES } from '../govee/demo';
import { H8076_PROFILE } from '../govee/profile';
import type { Frame, LampState, LampTransport, MusicOptions, SceneRef } from '../govee/types';
import { INITIAL_LAMP_STATE } from '../lamp/service';
import { useAppStore } from '../store/store';
import { BUILTIN_PROGRAMS } from './builtins';
import { FLASH_RULE, lampLevels, maxSwingsInWindow } from './flash';
import {
  createPlayer,
  createProgramRunner,
  findProgram,
  IDLE_PLAYER_STATE,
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
  /** settings.maxFps */
  maxFps?: number;
  /** null = no lamp connected */
  transportMaxFps?: number | null;
  lampBrightness?: number;
  /** sendFrame promises stay pending until releaseSends() */
  holdSends?: boolean;
  /** playScene / setMusic promises stay pending until releaseLampCommands() */
  holdLampCommands?: boolean;
  /** The lamp's segment count (default the H8076's 15). */
  segments?: number;
  /** Replaces the fake renderer (e.g. the real renderFrame). */
  render?: PlayerDeps['render'];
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
  const heldSends: (() => void)[] = [];
  const heldCommands: (() => void)[] = [];
  const commandDone = () =>
    opts.holdLampCommands ? new Promise<void>((resolve) => heldCommands.push(resolve)) : Promise.resolve();
  const renders:{ name: string; tMs: number; params: ParamValues; segmentCount: number }[] = [];
  const intervals = new Map<number, { fn: () => void; ms: number }>();
  let nextHandle = 1;
  let now = 1_000;
  const keepAwake: boolean[] = [];
  const backgroundListeners = new Set<() => void>();
  let rendersFail = false;
  let player: Player | null = null;
  // Like the lamp service: a manual control (scene, music) stops the running program, synchronously.
  const stopRunningProgram = () => {
    if (player && player.getState().programId !== null) player.stop();
  };

  const lamp: PlayerDeps['lamp'] = {
    profile: { ...H8076_PROFILE, segments: opts.segments ?? H8076_PROFILE.segments },
    getState: () => lampState,
    getTransport: () => transport,
    cancelSequence: () => {
      commands.push('cancelSequence');
    },
    sendFrame: (frame) => {
      commands.push('frame');
      sent.push(frame);
      sentAt.push(now);
      return opts.holdSends ? new Promise<void>((resolve) => heldSends.push(resolve)) : Promise.resolve();
    },
    playScene: async (scene) => {
      stopRunningProgram();
      commands.push('scene');
      scenes.push(scene);
      await commandDone();
    },
    setMusic: async (options) => {
      stopRunningProgram();
      commands.push('music');
      music.push(options);
      await commandDone();
    },
    setBrightness: async (percent) => {
      commands.push('brightness');
      brightness.push(percent);
    },
  };

  const deps: PlayerDeps = {
    lamp,
    getMaxFps: () => opts.maxFps ?? 30,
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
  player = created;
  return {
    player: created,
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

  expect(h.renders).toEqual([{ name: 'Static', tMs: 0, params: {}, segmentCount: 15 }]);
  expect(h.sent).toHaveLength(1);
  expect(h.sent[0].colors).toHaveLength(15);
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

test('native scene -> lamp.playScene({code,name}); native music -> lamp.setMusic with parsed rgb', async () => {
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

test('animated: fps = min(program.fps ?? 10, maxFps, transport maxFps); interval ms = round(1000/fps)', async () => {
  const cases = [
    // program.fps, settings.maxFps, transport maxFps (null = no lamp), expected fps, expected interval ms
    [undefined, 30, 30, 10, 100],
    [24, 12, 30, 12, 83],
    [24, 30, 7, 7, 143],
    [24, 30, null, 24, 42],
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

test('animated: each tick emits onFrame; sends only when the previous send resolved (dropped otherwise)', async () => {
  const h = setup({ holdSends: true });
  const frames: Frame[] = [];
  const unsubscribe = h.player.onFrame((f) => frames.push(f));

  await h.player.play(ANIMATED); // t=0: emitted and sent (the send stays in flight)
  h.tick(100); // t=100: emitted, dropped
  h.tick(100); // t=200: emitted, dropped
  expect(h.renders.map((r) => r.tMs)).toEqual([0, 100, 200]);
  expect(frames).toHaveLength(3);
  expect(h.sent).toEqual([frames[0]]);

  await h.releaseSends(); // dropped frames are not sent later
  expect(h.sent).toHaveLength(1);

  h.tick(100); // t=300: emitted and sent
  expect(h.sent).toEqual([frames[0], frames[3]]);

  unsubscribe();
  h.tick(100);
  expect(frames).toHaveLength(4);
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

test('a native program stopped or replaced while its scene command is in flight does not set its brightness', async () => {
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

  expect(h.brightness).toEqual([]);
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

test("a native program is not stopped by the lamp service reacting to the player's own scene/music command", async () => {
  const h = setup(); // the fake lamp stops the running program on scene/music, like the lamp service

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
  h.player.setParam('tint', '#ff0000'); // re-sends setMusic
  expect(h.music).toHaveLength(2);
  expect(h.player.getState().programId).toBe('p-music');

  h.player.stop(); // a normal stop still stops
  expect(h.player.getState()).toEqual(IDLE_PLAYER_STATE);
});

test('fps below 1 falls back to 1 fps (never a tight timer loop)', async () => {
  const cases = [
    // program.fps, settings.maxFps
    [24, 0],
    [-5, 30],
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
  expect(h.intervalPeriods()).toEqual([100]);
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

  test('frames the limiter drops are neither sent nor shown; stop() and play() reset it', async () => {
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
    await ticks(6); // t = 100..600: 6 swings, all admitted
    expect(h.sent).toHaveLength(7);
    expect(shown).toEqual(h.sent);

    await ticks(1); // t = 700: the 7th swing within a second
    expect(h.sent).toHaveLength(7);
    expect(shown).toHaveLength(7);

    // stop() forgets the history: a new play starts with a clean window (the clock has not moved a second)
    h.player.stop();
    await h.player.play(ANIMATED);
    await ticks(6);
    expect(h.sent).toHaveLength(14);
    expect(shown).toHaveLength(14);
    await ticks(1);
    expect(h.sent).toHaveLength(14);

    // play() alone resets it too
    await h.player.play({ ...ANIMATED, id: 'p-anim-2' });
    await ticks(6);
    expect(h.sent).toHaveLength(21);
    expect(shown).toHaveLength(21);
  });

  test('play() calls lamp.cancelSequence() before its first lamp call; static frames and setParam are not limited', async () => {
    const h = setup({ render: flashing });
    const shown: Frame[] = [];
    h.player.onFrame((f) => shown.push(f));

    await h.player.play(ANIMATED);
    expect(h.commands).toEqual(['cancelSequence', 'frame']);
    await h.player.play(SCENE);
    expect(h.commands.slice(2)).toEqual(['cancelSequence', 'scene']);
    await h.player.play(MUSIC);
    expect(h.commands.slice(4)).toEqual(['cancelSequence', 'music']);
    await h.player.play(STATIC);
    expect(h.commands.slice(6)).toEqual(['cancelSequence', 'frame']);

    // a static program re-rendered by setParam: a flashing renderer shows every value at once
    const before = h.sent.length;
    let n = 0;
    const toggling: PlayerDeps['render'] = (program, tMs, params, segmentCount) =>
      flashing(program, 100 * n++, params, segmentCount);
    const g = setup({ render: toggling });
    const shownStatic: Frame[] = [];
    g.player.onFrame((f) => shownStatic.push(f));
    await g.player.play({ ...STATIC, params: [LEVEL_PARAM] });
    for (let level = 1; level <= 20; level++) {
      g.player.setParam('level', level);
      await flush();
    }
    expect(g.sent).toHaveLength(21);
    expect(shownStatic).toHaveLength(21);
    expect(maxSwingsInWindow(redLevels(g.sent, g.sentAt))).toBe(20);
    expect(h.sent.length).toBe(before);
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
