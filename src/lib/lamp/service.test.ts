import { kelvinToRgb, type RGB } from '../color';
import { FLASH_RULE, lampLevels, lampLevelsOfState, maxSwingsInWindow, monotonicNow } from '../engine/flash';
import { applyChange, lookLevels, nativeChanges, resolveStep, type NativeStart } from './stepModel';
import { createDemoTransport, DEMO_CAPABILITIES, type DemoTransport } from '../govee/demo';
import { H8076_PROFILE } from '../govee/profile';
import { LampError, type LampState, type LampTransport } from '../govee/types';
import type { Action, PrimitiveAction } from './actions';
import {
  createLampService,
  groupSegmentColors,
  INITIAL_LAMP_STATE,
  registerProgramRunner,
  SEQUENCE_MIN_STEP_MS,
  type ConnectionStatus,
  type LampService,
  type ProgramRunner,
} from './service';

const red: RGB = { r: 255, g: 0, b: 0 };
const green: RGB = { r: 0, g: 255, b: 0 };
const blue: RGB = { r: 0, g: 0, b: 255 };
const black: RGB = { r: 0, g: 0, b: 0 };
const warm: RGB = { r: 255, g: 167, b: 87 };
const SEGMENTS = H8076_PROFILE.segments; // 7
const { min: KELVIN_MIN, max: KELVIN_MAX } = H8076_PROFILE.kelvin; // 2200-6500
const fill = <T>(value: T, n = SEGMENTS): T[] => Array.from({ length: n }, () => value);

/** A connected service on a connected demo lamp (latency 0 unless given), with some transport methods replaced. */
async function lampWith(overrides: Partial<LampTransport> = {}, latencyMs = 0) {
  const demo = createDemoTransport({ latencyMs });
  await demo.connect();
  const transport: LampTransport = { ...demo, ...overrides };
  const svc = createLampService();
  await svc.setTransport(transport, 'Test lamp');
  return { svc, demo, log: demo.log };
}

/** Transport overrides for a lamp without fast frame streaming. */
const noStreaming: Partial<LampTransport> = {
  capabilities: { ...DEMO_CAPABILITIES, frameStreaming: false },
  frame: undefined,
};

const cmds = (log: DemoTransport['log']) => log.map((e) => [e.cmd, e.args]);

function fakeRunner(playing = true) {
  return {
    play: jest.fn(async (_programId: string, _params?: Record<string, string | number | boolean>) => {}),
    stop: jest.fn(),
    isPlaying: jest.fn(() => playing),
    nativeStart: jest.fn(() => null),
  } satisfies ProgramRunner;
}

/** Runs pending promise callbacks (several hops deep). */
async function flushPromises() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

afterEach(() => {
  registerProgramRunner(null);
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('optimistic state and errors', () => {
  test('setColor updates state before the transport resolves', async () => {
    jest.useFakeTimers();
    const svc = createLampService();
    const seenByTransport: (RGB | null)[] = [];
    const demo = createDemoTransport({ latencyMs: 0 });
    await demo.connect();
    await svc.setTransport({
      ...demo,
      color: () => {
        seenByTransport.push(svc.getState().color);
        return new Promise<void>(() => {}); // never resolves
      },
    });

    void svc.setColor(red);
    expect(svc.getState().color).toEqual(red);
    await flushPromises();
    expect(seenByTransport).toEqual([red]);
  });

  test('setColor with no transport: state updated, status.error "No lamp connected.", no throw', async () => {
    const svc = createLampService();
    await expect(svc.setColor(red)).resolves.toBeUndefined();
    expect(svc.getState().color).toEqual(red);
    expect(svc.getStatus().error).toBe('No lamp connected.');
  });

  test('transport rejection -> status.error = message, no throw; next success clears error', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    let failing = true;
    const brightness = jest.fn(async (_percent: number) => {
      if (failing) throw new LampError('The lamp dropped off Wi-Fi.', 'unreachable');
    });
    const { svc } = await lampWith({ brightness });

    await expect(svc.setBrightness(40)).resolves.toBeUndefined();
    expect(svc.getState().brightness).toBe(40);
    expect(svc.getStatus().error).toBe('The lamp dropped off Wi-Fi.');
    expect(warn).toHaveBeenCalled();

    failing = false;
    await svc.setBrightness(45);
    expect(brightness).toHaveBeenLastCalledWith(45);
    expect(svc.getStatus().error).toBeNull();
  });

  test('a hanging transport call does not block other command kinds', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith({ color: () => new Promise<void>(() => {}) });
    log.length = 0;

    void svc.setColor(red);
    await svc.setBrightness(40);
    expect(cmds(log)).toEqual([['brightness', 40]]);
    expect(svc.getState()).toMatchObject({ color: red, brightness: 40 });
  });
});

describe('setProfile', () => {
  test('subscribeProfile fires with the new profile on setProfile; unsubscribe stops it', () => {
    const svc = createLampService();
    const seen: number[] = [];
    const off = svc.subscribeProfile((p) => seen.push(p.segments));
    svc.setProfile({ ...H8076_PROFILE, segments: 14 });
    expect(seen).toEqual([14]);
    off();
    svc.setProfile({ ...H8076_PROFILE, segments: 7 });
    expect(seen).toEqual([14]);
  });

  test('setProfile({...H8076_PROFILE, segments: 14}) notifies subscribers with state.segments of length 14 (old 7 kept, rest null)', async () => {
    const { svc } = await lampWith();
    await svc.setSegments([red, green, blue]);
    const seen: LampState[] = [];
    svc.subscribe((st) => seen.push(st));

    svc.setProfile({ ...H8076_PROFILE, segments: 14 });
    expect(svc.profile.segments).toBe(14);
    expect(seen).toHaveLength(1);
    expect(seen[0].segments).toHaveLength(14);
    expect(seen[0].segments?.slice(0, 3)).toEqual([red, green, blue]);
    expect(seen[0].segments?.slice(7)).toEqual(fill(null, 7));
    expect(svc.getState()).toBe(seen[0]);
  });

  test('setProfile cuts state.segments to a smaller count; a null segments state stays null', async () => {
    const { svc } = await lampWith();
    await svc.setSegments([red, green, blue]);
    svc.setProfile({ ...H8076_PROFILE, segments: 4 });
    expect(svc.getState().segments).toEqual([red, green, blue, INITIAL_LAMP_STATE.color]);

    const fresh = createLampService();
    const seen: LampState[] = [];
    fresh.subscribe((st) => seen.push(st));
    fresh.setProfile({ ...H8076_PROFILE, segments: 14 });
    expect(seen).toHaveLength(1);
    expect(seen[0].segments).toBeNull();
  });

  test('after setProfile the new count is what setSegments and sendFrame cut to', async () => {
    const { svc, log } = await lampWith(noStreaming);
    svc.setProfile({ ...H8076_PROFILE, segments: 14 });
    log.length = 0;
    await svc.setSegments(fill(blue, 20));
    expect(svc.getState().segments).toEqual(fill(blue, 14));
    expect(cmds(log)).toEqual([['segmentColors', [{ segments: Array.from({ length: 14 }, (_, i) => i), rgb: blue }]]]);

    svc.setProfile({ ...H8076_PROFILE, segments: 4 });
    log.length = 0;
    await svc.sendFrame({ colors: [red, red, green, green, blue, blue], brightness: 80, kelvin: null });
    expect(svc.getState().segments).toEqual([red, red, green, green]);
    expect(cmds(log)).toEqual([['segmentColors', [{ segments: [0, 1], rgb: red }, { segments: [2, 3], rgb: green }]]]);
  });
});

describe('controls', () => {
  test('setBrightness clamps to 1..100', async () => {
    const { svc, log } = await lampWith();
    log.length = 0;
    await svc.setBrightness(500);
    expect(svc.getState().brightness).toBe(100);
    await svc.setBrightness(0);
    expect(svc.getState().brightness).toBe(1);
    await svc.setBrightness(42.6);
    expect(svc.getState().brightness).toBe(43);
    expect(cmds(log)).toEqual([
      ['brightness', 100],
      ['brightness', 1],
      ['brightness', 43],
    ]);
  });

  test('setWhite clamps to the profile kelvin range (2200..6500)', async () => {
    const { svc, log } = await lampWith();
    log.length = 0;
    await svc.setWhite(50000);
    expect(svc.getState()).toMatchObject({ kelvin: KELVIN_MAX, color: null });
    await svc.setWhite(1200);
    expect(svc.getState().kelvin).toBe(KELVIN_MIN);
    expect(cmds(log)).toEqual([
      ['white', KELVIN_MAX],
      ['white', KELVIN_MIN],
    ]);
  });

  test('setColor while off calls power(true) first', async () => {
    const { svc, log } = await lampWith();
    await svc.power(false);
    expect(svc.getState().on).toBe(false);
    log.length = 0;

    await svc.setColor(red);
    expect(cmds(log)).toEqual([
      ['power', true],
      ['color', red],
    ]);
    expect(svc.getState()).toMatchObject({ on: true, color: red, segments: fill(red) });
  });

  test('manual controls stop a running program; brightness and gradient do not', async () => {
    const runner = fakeRunner(true);
    registerProgramRunner(runner);
    const { svc } = await lampWith();

    await svc.setBrightness(30);
    await svc.setGradient(true);
    expect(runner.stop).not.toHaveBeenCalled();

    const manual: [string, () => Promise<void>][] = [
      ['power', () => svc.power(true)],
      ['setColor', () => svc.setColor(red)],
      ['setWhite', () => svc.setWhite(3000)],
      ['setSegments', () => svc.setSegments([blue])],
      ['setSegmentBrightness', () => svc.setSegmentBrightness([0], 50)],
      ['playScene', () => svc.playScene({ code: 22 })],
      ['setMusic', () => svc.setMusic({ mode: 1, sensitivity: 50 })],
    ];
    for (const [name, control] of manual) {
      runner.stop.mockClear();
      const done = control();
      // Before the call's first await: the player's guard against stopping itself relies on it.
      expect([name, runner.stop.mock.calls.length]).toEqual([name, 1]);
      await done;
    }

    runner.isPlaying.mockReturnValue(false);
    runner.stop.mockClear();
    await svc.setColor(blue);
    expect(runner.stop).not.toHaveBeenCalled();
  });

  test('50 rapid setBrightness calls -> at most 3 transport.brightness calls, last value wins, state is last value', async () => {
    const { svc, log } = await lampWith({}, 30);
    log.length = 0;

    await Promise.all(Array.from({ length: 50 }, (_, i) => svc.setBrightness(i + 1)));

    const sent = log.filter((e) => e.cmd === 'brightness').map((e) => e.args);
    expect(sent.length).toBeLessThanOrEqual(3);
    expect(sent[sent.length - 1]).toBe(50);
    expect(svc.getState().brightness).toBe(50);
  });

  test('setSegments merges nulls with current segments and groups equal colors', async () => {
    const { svc, log } = await lampWith();
    await svc.setColor(red);
    log.length = 0;

    await svc.setSegments([blue, blue, null, green]);
    expect(svc.getState().segments).toEqual([blue, blue, red, green, ...fill(red, SEGMENTS - 4)]);
    expect(cmds(log)).toEqual([
      [
        'segmentColors',
        [
          { segments: [0, 1], rgb: blue },
          { segments: [3], rgb: green },
        ],
      ],
    ]);
  });

  test('groupSegmentColors([red, red, null, blue]) -> [{segments:[0,1],rgb:red},{segments:[3],rgb:blue}]', () => {
    expect(groupSegmentColors([red, red, null, blue])).toEqual([
      { segments: [0, 1], rgb: red },
      { segments: [3], rgb: blue },
    ]);
    expect(groupSegmentColors([red, blue, { r: 255, g: 0, b: 0 }])).toEqual([
      { segments: [0, 2], rgb: red },
      { segments: [1], rgb: blue },
    ]);
    expect(groupSegmentColors([null, null])).toEqual([]);
  });
});

describe('sendFrame', () => {
  const painted = [red, red, red, blue, blue, green, red]; // SEGMENTS entries

  test('sendFrame uses transport.frame when frameStreaming', async () => {
    const { svc, log } = await lampWith();
    log.length = 0;
    await svc.sendFrame({ colors: painted, brightness: 80, kelvin: null });
    await svc.sendFrame({ colors: painted, brightness: 80, kelvin: null });
    expect(cmds(log)).toEqual([
      ['frame', { colors: painted, brightness: 80, kelvin: null }],
      ['frame', { colors: painted, brightness: 80, kelvin: null }],
    ]);
  });

  test('sendFrame without streaming: uniform frame -> color(); uniform + kelvin -> white(); else only changed segments', async () => {
    const { svc, log } = await lampWith(noStreaming);
    log.length = 0;

    await svc.sendFrame({ colors: fill(red), brightness: 80 });
    await svc.sendFrame({ colors: fill(warm), brightness: 80, kelvin: 2700 });
    await svc.sendFrame({ colors: fill(red), brightness: 80 });
    await svc.sendFrame({ colors: painted, brightness: 80 });
    await svc.sendFrame({ colors: painted, brightness: 80 });
    expect(cmds(log)).toEqual([
      ['color', red],
      ['white', 2700],
      ['color', red],
      [
        'segmentColors',
        [
          { segments: [3, 4], rgb: blue },
          { segments: [5], rgb: green },
        ],
      ],
    ]);
    expect(svc.getState()).toMatchObject({ on: true, kelvin: null, segments: painted });
  });

  test('sendFrame never stops the program', async () => {
    const runner = fakeRunner(true);
    registerProgramRunner(runner);
    const { svc } = await lampWith(noStreaming);
    await svc.sendFrame({ colors: painted, brightness: 80 });
    expect(runner.stop).not.toHaveBeenCalled();
  });

  test('sendFrame never throws and keeps going after a transport error', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    let failing = true;
    const segmentColors = jest.fn(async () => {
      if (failing) throw new Error('UDP send failed');
    });
    const { svc } = await lampWith({ ...noStreaming, segmentColors });

    await expect(svc.sendFrame({ colors: painted, brightness: 80 })).resolves.toBeUndefined();
    expect(svc.getStatus().error).toBe('UDP send failed');

    failing = false;
    await svc.sendFrame({ colors: painted, brightness: 80 });
    expect(segmentColors).toHaveBeenCalledTimes(2);
    // The failed frame may not have arrived, so the next one is sent in full.
    expect(segmentColors).toHaveBeenLastCalledWith([
      { segments: [0, 1, 2, 6], rgb: red },
      { segments: [3, 4], rgb: blue },
      { segments: [5], rgb: green },
    ]);
    expect(svc.getStatus().error).toBeNull();
  });
});

describe('run', () => {
  test('run(sequence) runs steps in order and honours repeat', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    log.length = 0;

    const running = svc.run({
      kind: 'sequence',
      repeat: 2,
      steps: [
        { kind: 'color', color: '#ff0000' },
        { kind: 'wait', ms: 1000 },
        { kind: 'brightness', value: 30 },
      ],
    });
    await jest.advanceTimersByTimeAsync(999);
    expect(cmds(log)).toEqual([['color', red]]);
    await jest.advanceTimersByTimeAsync(1);
    expect(cmds(log)).toEqual([
      ['color', red],
      ['brightness', 30],
    ]);
    // The second round's first step keeps the flash floor after the last output step.
    await jest.advanceTimersByTimeAsync(SEQUENCE_MIN_STEP_MS - 1);
    expect(log).toHaveLength(2);
    await jest.advanceTimersByTimeAsync(1);
    expect(cmds(log)).toEqual([
      ['color', red],
      ['brightness', 30],
      ['color', red],
    ]);
    await jest.advanceTimersByTimeAsync(1000);
    await running;
    expect(cmds(log)).toEqual([
      ['color', red],
      ['brightness', 30],
      ['color', red],
      ['brightness', 30],
    ]);
  });

  test('run(sequence) clamps repeat to 1..100', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    log.length = 0;
    const many = svc.run({ kind: 'sequence', repeat: 500, steps: [{ kind: 'gradient', on: true }] });
    await jest.advanceTimersByTimeAsync(500 * SEQUENCE_MIN_STEP_MS);
    await many;
    expect(log).toHaveLength(100);

    log.length = 0;
    const once = svc.run({ kind: 'sequence', repeat: 0, steps: [{ kind: 'gradient', on: true }] });
    await jest.advanceTimersByTimeAsync(SEQUENCE_MIN_STEP_MS);
    await once;
    expect(log).toHaveLength(1);
  });

  test('run(sequence) clamps wait to 0..60000', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    log.length = 0;

    const running = svc.run({
      kind: 'sequence',
      steps: [
        { kind: 'wait', ms: 999_999 },
        { kind: 'gradient', on: true },
      ],
    });
    await jest.advanceTimersByTimeAsync(59_999);
    expect(log).toHaveLength(0);
    await jest.advanceTimersByTimeAsync(1);
    await running;
    expect(cmds(log)).toEqual([['gradient', true]]);
  });

  test('a newer sequence supersedes a running one', async () => {
    const { svc, log } = await lampWith();
    log.length = 0;

    const first = svc.run({
      kind: 'sequence',
      steps: [
        { kind: 'color', color: '#ff0000' },
        { kind: 'wait', ms: 60_000 },
        { kind: 'color', color: '#0000ff' },
      ],
    });
    await flushPromises();
    const second = svc.run({ kind: 'sequence', steps: [{ kind: 'gradient', on: true }] });

    await Promise.all([first, second]); // the first one's wait ends early, it does not run on
    expect(cmds(log)).toEqual([
      ['color', red],
      ['gradient', true],
    ]);
    expect(svc.getState().color).toEqual(red);
  });

  test('run({kind:"color", color:"banana"}) -> status.error mentions "banana", no throw', async () => {
    const { svc, log } = await lampWith();
    log.length = 0;
    const before = svc.getState();

    await expect(svc.run({ kind: 'color', color: 'banana' })).resolves.toEqual({ ok: false, error: 'Unknown color "banana".' });
    expect(svc.getStatus().error).toMatch(/banana/);
    expect(log).toHaveLength(0);
    expect(svc.getState()).toBe(before);
  });

  test('run({kind:"segments", colors:[...40 entries]}) uses only the first profile.segments (7)', async () => {
    const { svc, log } = await lampWith();
    log.length = 0;
    const colors = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? '#ff0000' : '#0000ff'));

    await svc.run({ kind: 'segments', colors });
    expect(cmds(log)).toEqual([
      [
        'segmentColors',
        [
          { segments: [0, 2, 4, 6], rgb: red },
          { segments: [1, 3, 5], rgb: blue },
        ],
      ],
    ]);
    expect(svc.getState().segments).toHaveLength(SEGMENTS);
  });

  test('run(runProgram) calls the registered runner with params as an object', async () => {
    const runner = fakeRunner(false);
    registerProgramRunner(runner);
    const svc = createLampService();

    await svc.run({
      kind: 'runProgram',
      programId: 'builtin-aurora',
      params: [
        { key: 'speed', value: 80 },
        { key: 'tint', value: '#ff0000' },
        { key: 'mirror', value: true },
      ],
    });
    expect(runner.play).toHaveBeenCalledWith('builtin-aurora', { speed: 80, tint: '#ff0000', mirror: true });
  });

  test('run(stopProgram) stops the runner; runProgram without a runner reports an error', async () => {
    const runner = fakeRunner(true);
    registerProgramRunner(runner);
    const svc = createLampService();
    await svc.run({ kind: 'stopProgram' });
    expect(runner.stop).toHaveBeenCalledTimes(1);

    registerProgramRunner(null);
    await expect(svc.run({ kind: 'runProgram', programId: 'builtin-aurora' })).resolves.toEqual({
      ok: false,
      error: 'Programs are not available right now.',
    });
    expect(svc.getStatus().error).toBeTruthy();
  });

  test('run resolves { ok } per action: a clamped brightness is ok; an unknown scene, an unknown program and a paint of nothing are not; the next success clears status.error but not the outcome', async () => {
    const runner = {
      ...fakeRunner(false),
      play: jest.fn(async (programId: string) => (programId === 'nope' ? { ok: false, error: 'Program not found.' } : { ok: true })),
    };
    registerProgramRunner(runner);
    const { svc } = await lampWith();

    await expect(svc.run({ kind: 'brightness', value: 500 })).resolves.toEqual({ ok: true });
    expect(svc.getState().brightness).toBe(100);
    await expect(svc.run({ kind: 'scene', code: 999999 })).resolves.toEqual({ ok: false, error: 'Unknown scene 999999.' });
    await expect(svc.run({ kind: 'runProgram', programId: 'nope' })).resolves.toEqual({ ok: false, error: 'Program not found.' });
    await expect(svc.run({ kind: 'runProgram', programId: 'builtin-aurora' })).resolves.toEqual({ ok: true });
    await expect(svc.run({ kind: 'segmentBrightness', segments: [40, 41], value: 50 })).resolves.toEqual({
      ok: false,
      error: 'Nothing to change.',
    });
    await expect(svc.run({ kind: 'brightness', value: 50 })).resolves.toEqual({ ok: true });
    expect(svc.getStatus().error).toBeNull();
  });

  test('run(sequence) resolves ok:false with the first failing step when a step is invalid, ok:true otherwise', async () => {
    const { svc } = await lampWith();
    await expect(
      svc.run({ kind: 'sequence', steps: [{ kind: 'brightness', value: 10 }, { kind: 'color', color: 'banana' }] }),
    ).resolves.toEqual({ ok: false, error: 'Unknown color "banana".' });
    await expect(svc.run({ kind: 'sequence', steps: [{ kind: 'brightness', value: 20 }] })).resolves.toEqual({ ok: true });
  });

  test.each<[string, Action, unknown[][]]>([
    ['power', { kind: 'power', on: false }, [['power', false]]],
    ['brightness', { kind: 'brightness', value: 500 }, [['brightness', 100]]],
    ['color hex', { kind: 'color', color: '#0000ff' }, [['color', blue]]],
    ['color name', { kind: 'color', color: 'red' }, [['color', red]]],
    ['color kelvin', { kind: 'color', color: 'kelvin:2700' }, [['white', 2700]]],
    ['white', { kind: 'white', kelvin: 50000 }, [['white', KELVIN_MAX]]],
    [
      'segments',
      { kind: 'segments', colors: ['#0000ff', '', 'off'] },
      [
        [
          'segmentColors',
          [
            { segments: [0], rgb: blue },
            { segments: [2], rgb: black },
          ],
        ],
      ],
    ],
    [
      'segmentBrightness',
      { kind: 'segmentBrightness', segments: [1, 2], value: 40 },
      [['segmentBrightness', { segments: [1, 2], percent: 40 }]],
    ],
    ['scene', { kind: 'scene', code: 22, name: 'Rainbow' }, [['scene', { code: 22, name: 'Rainbow' }]]],
    [
      'music',
      { kind: 'music', mode: 2, sensitivity: 70, autoColor: false, color: '#ff0000' },
      [['music', { mode: 2, sensitivity: 70, autoColor: false, rgb: red }]],
    ],
    ['gradient', { kind: 'gradient', on: true }, [['gradient', true]]],
  ])('run(%s) drives the matching control', async (_name, action, expected) => {
    const { svc, log } = await lampWith();
    log.length = 0;
    await svc.run(action);
    expect(cmds(log)).toEqual(expected);
  });
});

describe('transport and status', () => {
  test('setTransport disconnects the previous transport, sets status connected + detail, then refresh() merges queryState', async () => {
    const svc = createLampService();
    const first = createDemoTransport({ latencyMs: 0 });
    await first.connect();
    await svc.setTransport(first, 'First lamp');

    const second = createDemoTransport({ latencyMs: 0 });
    await second.connect();
    await second.color(blue); // what the "real" lamp shows
    await second.brightness(25);

    await svc.setTransport(second, '192.168.1.42 over Wi-Fi');
    expect(first.isConnected()).toBe(false);
    expect(svc.getTransport()).toBe(second);
    expect(svc.getStatus()).toEqual({
      kind: 'demo',
      connected: true,
      connecting: false,
      error: null,
      detail: '192.168.1.42 over Wi-Fi',
    });
    expect(svc.getState()).toMatchObject({ reachable: true, color: blue, brightness: 25, source: 'demo' });
  });

  test('setTransport(null) sets status {kind:null, connected:false} and reachable false', async () => {
    const { svc, demo } = await lampWith();
    expect(svc.getState().reachable).toBe(true);

    await svc.setTransport(null);
    expect(demo.isConnected()).toBe(false);
    expect(svc.getTransport()).toBeNull();
    expect(svc.getStatus()).toMatchObject({ kind: null, connected: false });
    expect(svc.getState().reachable).toBe(false);
  });

  test('listeners get every change until they unsubscribe; setStatus skips no-op patches', async () => {
    const { svc } = await lampWith();
    const states: number[] = [];
    const statuses: ConnectionStatus[] = [];
    const offState = svc.subscribe((s) => states.push(s.brightness));
    const offStatus = svc.subscribeStatus((s) => statuses.push(s));

    await svc.setBrightness(20);
    svc.setStatus({ connecting: true });
    svc.setStatus({ connecting: true });
    expect(states).toEqual([20]);
    expect(statuses.map((s) => s.connecting)).toEqual([true]);

    offState();
    offStatus();
    await svc.setBrightness(30);
    svc.setStatus({ connecting: false });
    expect(states).toEqual([20]);
    expect(statuses).toHaveLength(1);
  });
});

describe('robustness', () => {
  test('a call that never settles is reported after a few seconds and stops blocking its kind', async () => {
    jest.useFakeTimers();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const color = jest.fn((_rgb: RGB) => new Promise<void>(() => {}));
    const { svc } = await lampWith({ color });

    void svc.setColor(red);
    await jest.advanceTimersByTimeAsync(1000);
    expect(svc.getStatus().error).toBeNull();
    await jest.advanceTimersByTimeAsync(9000);
    expect(svc.getStatus().error).toMatch(/not responding/i);
    expect(svc.getState().color).toEqual(red);

    color.mockImplementation(async () => {});
    await svc.setColor(blue);
    expect(color).toHaveBeenLastCalledWith(blue);
    expect(svc.getStatus().error).toBeNull();
  });

  test('reachable follows whether the last command reached the lamp', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    let failing = true;
    const { svc } = await lampWith({
      gradient: async () => {
        if (failing) throw new Error('Lamp unreachable');
      },
    });
    expect(svc.getState().reachable).toBe(true);

    await svc.setGradient(true);
    expect(svc.getState().reachable).toBe(false);
    failing = false;
    await svc.setGradient(false);
    expect(svc.getState().reachable).toBe(true);
  });

  test('coalesced setSegments calls keep every painted segment', async () => {
    const { svc, demo, log } = await lampWith({}, 30);
    await svc.setColor(red);
    log.length = 0;

    await Promise.all([svc.setSegments([blue]), svc.setSegments([null, green]), svc.setSegments([null, null, blue])]);

    expect(log.filter((e) => e.cmd === 'segmentColors').length).toBeLessThanOrEqual(2);
    expect((await demo.queryState())?.segments?.slice(0, 4)).toEqual([blue, green, blue, red]);
    expect(svc.getState().segments?.slice(0, 4)).toEqual([blue, green, blue, red]);
  });

  test("coalesced setSegmentBrightness calls keep every segment's latest value", async () => {
    const { svc, log } = await lampWith({}, 30);
    log.length = 0;

    await Promise.all([
      svc.setSegmentBrightness([0], 10),
      svc.setSegmentBrightness([5], 20),
      svc.setSegmentBrightness([6], 20),
      svc.setSegmentBrightness([0], 30),
    ]);

    const calls = log.map((e) => e.args as { segments: number[]; percent: number });
    expect(calls.length).toBeLessThanOrEqual(3);
    const lampShows = new Map<number, number>();
    for (const { segments, percent } of calls) for (const i of segments) lampShows.set(i, percent);
    expect(Object.fromEntries(lampShows)).toEqual({ 0: 30, 5: 20, 6: 20 });
  });

  test('a whole-lamp change drops segment changes that were not sent yet', async () => {
    const { svc, demo, log } = await lampWith({}, 30);
    await svc.setColor(red);
    log.length = 0;

    await Promise.all([svc.setSegments([blue]), svc.setSegments([null, green]), svc.setWhite(2700)]);

    expect(log.filter((e) => e.cmd === 'segmentColors')).toHaveLength(1); // only the paint already in flight
    expect(await demo.queryState()).toMatchObject({ kelvin: 2700, segments: fill(kelvinToRgb(2700)) });
  });

  test('a newer look drops an older look of another kind that was still waiting to be sent', async () => {
    const { svc, demo, log } = await lampWith({}, 30);
    log.length = 0;

    // blue waits behind red; the scene, newer, replaces it before it is sent.
    await Promise.all([svc.setColor(red), svc.setColor(blue), svc.playScene({ code: 22 })]);

    expect(cmds(log)).toEqual([
      ['color', red],
      ['scene', { code: 22 }],
    ]);
    expect(await demo.queryState()).toMatchObject({ scene: { code: 22 }, color: null });
    expect(svc.getState()).toMatchObject({ scene: { code: 22 }, color: null });
  });

  test('a dropped segment paint does not count as the lamp answering', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const dropped = () => new Error('Wi-Fi dropped');
    const segmentColors = jest.fn(() => new Promise<void>((_, reject) => setTimeout(() => reject(dropped()), 30)));
    const { svc } = await lampWith({ segmentColors, color: async () => Promise.reject(dropped()) });

    await Promise.all([svc.setSegments([blue]), svc.setSegments([null, green]), svc.setColor(red)]);

    expect(segmentColors).toHaveBeenCalledTimes(1);
    expect(svc.getStatus().error).toBe('Wi-Fi dropped');
    expect(svc.getState().reachable).toBe(false);
  });

  test('setSegmentBrightness ignores segments that do not exist and clamps the percent', async () => {
    const { svc, log } = await lampWith();
    log.length = 0;
    await svc.setSegmentBrightness([0, SEGMENTS - 1, SEGMENTS, -1, 2.5], 150);
    await svc.setSegmentBrightness([40], 50); // nothing valid: nothing to send
    expect(cmds(log)).toEqual([['segmentBrightness', { segments: [0, SEGMENTS - 1], percent: 100 }]]);
  });

  test('refresh does not undo a change made while the lamp was being read', async () => {
    const queryState = jest.fn(async (): Promise<Partial<LampState> | null> => null);
    const { svc } = await lampWith({ queryState });
    let answer: (s: Partial<LampState>) => void = () => {};
    queryState.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );

    const refreshing = svc.refresh();
    await svc.setBrightness(20); // the user moves the slider meanwhile
    answer({ brightness: 90, on: true });
    await refreshing;
    expect(svc.getState().brightness).toBe(20);
  });

  test('refresh merges only the fields the transport reported', async () => {
    const queryState = jest.fn(async (): Promise<Partial<LampState> | null> => null);
    const { svc } = await lampWith({ queryState });
    await svc.setColor(blue);

    queryState.mockResolvedValueOnce({ brightness: 55, color: undefined });
    await svc.refresh();
    expect(svc.getState()).toMatchObject({ brightness: 55, color: blue });
  });

  test('a frame turns the lamp on and applies the program brightness when it starts or changes', async () => {
    const { svc, log } = await lampWith(noStreaming);
    await svc.power(false);
    log.length = 0;

    await svc.sendFrame({ colors: fill(red), brightness: 40 });
    expect(cmds(log)).toEqual([
      ['power', true],
      ['brightness', 40],
      ['color', red],
    ]);
    expect(svc.getState()).toMatchObject({ on: true, brightness: 40, color: red });

    await svc.setBrightness(70); // the brightness slider keeps working while a program plays
    log.length = 0;
    await svc.sendFrame({ colors: fill(blue), brightness: 40 });
    expect(cmds(log)).toEqual([['color', blue]]);
    expect(svc.getState().brightness).toBe(70);

    await svc.sendFrame({ colors: fill(blue), brightness: 60 }); // the program changes its brightness
    expect(cmds(log)).toEqual([
      ['color', blue],
      ['brightness', 60],
    ]);
    expect(svc.getState().brightness).toBe(60);
  });

  test('a streamed frame carries the brightness the slider set', async () => {
    const { svc, log } = await lampWith();
    await svc.sendFrame({ colors: fill(red), brightness: 40 });
    await svc.setBrightness(70);
    log.length = 0;

    await svc.sendFrame({ colors: fill(red), brightness: 40 });
    expect(cmds(log)).toEqual([['frame', { colors: fill(red), brightness: 70, kelvin: null }]]);
  });

  test('a late answer from a replaced transport does not touch the new connection', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const color = jest.fn(async (_rgb: RGB) => {});
    const queryState = jest.fn(async (): Promise<Partial<LampState> | null> => null);
    const { svc } = await lampWith({ color, queryState });
    let failColor: (e: Error) => void = () => {};
    let answerQuery: (s: Partial<LampState>) => void = () => {};
    color.mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          failColor = reject;
        }),
    );
    queryState.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answerQuery = resolve;
        }),
    );
    void svc.setColor(red);
    void svc.refresh();

    const fresh = createDemoTransport({ latencyMs: 0 });
    await fresh.connect();
    await svc.setTransport(fresh, 'New lamp');
    failColor(new Error('Socket closed'));
    answerQuery({ brightness: 5 });
    await flushPromises();

    expect(svc.getStatus()).toMatchObject({ error: null, detail: 'New lamp' });
    expect(svc.getState()).toMatchObject({ reachable: true, brightness: 80 });
  });

  test('a slower setTransport cannot overwrite a newer one', async () => {
    const svc = createLampService();
    const slow = createDemoTransport({ latencyMs: 0 });
    await slow.connect();
    let finishDisconnect: () => void = () => {};
    await svc.setTransport(
      {
        ...slow,
        disconnect: () =>
          new Promise<void>((resolve) => {
            finishDisconnect = resolve;
          }),
      },
      'Slow lamp',
    );

    const dropping = svc.setTransport(null); // waits for the slow disconnect
    const fresh = createDemoTransport({ latencyMs: 0 });
    await fresh.connect();
    await svc.setTransport(fresh, 'New lamp');
    finishDisconnect();
    await dropping;

    expect(svc.getTransport()).toBe(fresh);
    expect(svc.getStatus()).toMatchObject({ kind: 'demo', connected: true, detail: 'New lamp' });
  });

  test('setTransport connects a transport that is not connected yet', async () => {
    const svc = createLampService();
    const demo = createDemoTransport({ latencyMs: 0 });
    await svc.setTransport(demo, 'Demo lamp');
    expect(demo.isConnected()).toBe(true);
    expect(svc.getStatus()).toMatchObject({ kind: 'demo', connected: true });
  });

  test('setTransport: a transport that cannot connect is disconnected, the error shown, none kept', async () => {
    const svc = createLampService();
    const disconnect = jest.fn(async () => {});
    const broken: LampTransport = {
      ...createDemoTransport({ latencyMs: 0 }),
      connect: async () => {
        throw new Error('No route to the lamp');
      },
      disconnect,
    };
    await expect(svc.setTransport(broken, 'Broken lamp')).resolves.toBeUndefined();
    expect(svc.getTransport()).toBeNull();
    expect(svc.getStatus()).toMatchObject({ kind: null, connected: false, error: 'No route to the lamp' });
    expect(svc.getState().reachable).toBe(false);
    expect(disconnect).toHaveBeenCalledTimes(1); // a half-open link must not leak
  });

  test('malformed input and failing collaborators never throw into the caller', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { svc } = await lampWith();

    const notOk = { ok: false, error: expect.any(String) };
    await expect(svc.run({ kind: 'explode' } as unknown as Action)).resolves.toEqual(notOk);
    expect(svc.getStatus().error).toBeTruthy();
    await expect(svc.run({ kind: 'segments' } as unknown as Action)).resolves.toEqual(notOk);
    await expect(svc.run({ kind: 'sequence' } as unknown as Action)).resolves.toEqual(notOk);
    await expect(svc.setColor(undefined as unknown as RGB)).resolves.toBeUndefined();

    const runner = fakeRunner(true);
    runner.play.mockRejectedValue(new Error('Program crashed'));
    registerProgramRunner(runner);
    await expect(svc.run({ kind: 'runProgram', programId: 'builtin-aurora' })).resolves.toEqual({ ok: false, error: 'Program crashed' });
    expect(svc.getStatus().error).toBe('Program crashed');
  });

  test('a bad step in a sequence is reported and the other steps still run', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { svc, log } = await lampWith();
    log.length = 0;
    const errors: (string | null)[] = [];
    svc.subscribeStatus(() => errors.push(svc.getStatus().error));

    jest.useFakeTimers();
    const running = svc.run({
      kind: 'sequence',
      steps: [{ kind: 'segments' } as unknown as PrimitiveAction, { kind: 'gradient', on: true }],
    });
    await jest.advanceTimersByTimeAsync(SEQUENCE_MIN_STEP_MS);
    await running;
    expect(cmds(log)).toEqual([['gradient', true]]);
    // Reported when the bad step ran; the gradient step's success then clears it.
    expect(errors.some(Boolean)).toBe(true);
    expect(svc.getStatus().error).toBeNull();
  });

  test('setMusic clamps sensitivity and reports unknown modes', async () => {
    const { svc, log } = await lampWith();
    log.length = 0;
    await svc.setMusic({ mode: 9, sensitivity: 50 });
    expect(svc.getStatus().error).toMatch(/9/);
    await svc.setMusic({ mode: 2, sensitivity: 500 });
    expect(cmds(log)).toEqual([['music', { mode: 2, sensitivity: 100 }]]);
  });

  test('playScene reports a scene code the lamp cannot have', async () => {
    const { svc, log } = await lampWith();
    log.length = 0;
    const before = svc.getState();
    for (const code of [-1, 2.5, 70_000]) await svc.playScene({ code });
    expect(log).toHaveLength(0);
    expect(svc.getState()).toBe(before);
    expect(svc.getStatus().error).toBeTruthy();
  });
});

describe('sequences and manual controls', () => {
  /** [red, wait 60 s, green] three times: a long AI sequence that the user takes over. */
  const longSequence: Action = {
    kind: 'sequence',
    repeat: 3,
    steps: [
      { kind: 'color', color: '#ff0000' },
      { kind: 'wait', ms: 60_000 },
      { kind: 'color', color: '#00ff00' },
    ],
  };

  test.each<[string, (svc: LampService) => Promise<void>]>([
    ['power', (svc) => svc.power(false)],
    ['setColor', (svc) => svc.setColor(blue)],
    ['setWhite', (svc) => svc.setWhite(3000)],
    ['setSegments', (svc) => svc.setSegments([blue])],
    ['setSegmentBrightness', (svc) => svc.setSegmentBrightness([0], 50)],
    ['playScene', (svc) => svc.playScene({ code: 22 })],
    ['setMusic', (svc) => svc.setMusic({ mode: 1, sensitivity: 50 })],
  ])('%s during a wait cancels the sequence: no later step runs and run() resolves', async (_name, control) => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    log.length = 0;
    let finished = false;
    const running = svc.run(longSequence).then(() => {
      finished = true;
    });
    await jest.advanceTimersByTimeAsync(1000);
    expect(cmds(log)).toEqual([['color', red]]);

    await control(svc);
    const sent = log.length;
    await flushPromises();
    expect(finished).toBe(true);
    await jest.advanceTimersByTimeAsync(400_000);
    await running;
    expect(log).toHaveLength(sent);
  });

  test('a tap and power off during a wait stay: the sequence does not turn the lamp back on', async () => {
    jest.useFakeTimers();
    const { svc, demo } = await lampWith();
    const running = svc.run(longSequence);
    await jest.advanceTimersByTimeAsync(1000);

    await svc.setColor(blue);
    await svc.power(false);
    await jest.advanceTimersByTimeAsync(400_000);
    await running;
    expect(svc.getState()).toMatchObject({ on: false, color: blue });
    expect(await demo.queryState()).toMatchObject({ on: false, color: blue });
  });

  test('brightness and gradient during a wait let the sequence go on', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    log.length = 0;
    const running = svc.run({
      kind: 'sequence',
      steps: [
        { kind: 'color', color: '#ff0000' },
        { kind: 'wait', ms: 1000 },
        { kind: 'color', color: '#00ff00' },
      ],
    });
    await jest.advanceTimersByTimeAsync(500);
    await svc.setBrightness(30);
    await svc.setGradient(true);
    await jest.advanceTimersByTimeAsync(500);
    await running;
    expect(cmds(log)).toEqual([
      ['color', red],
      ['brightness', 30],
      ['gradient', true],
      ['color', green],
    ]);
  });

  test('subscribeTakeover: fired synchronously by manual controls except brightness and gradient, never by a sequence\'s own steps', async () => {
    jest.useFakeTimers();
    const { svc } = await lampWith();
    const takeovers: string[] = [];
    let phase = 'idle';
    const unsubscribe = svc.subscribeTakeover(() => takeovers.push(phase));

    const manual: [string, () => Promise<unknown>][] = [
      ['power', () => svc.power(true)],
      ['setColor', () => svc.setColor(red)],
      ['setWhite', () => svc.setWhite(3000)],
      ['setSegments', () => svc.setSegments([blue])],
      ['setSegmentBrightness', () => svc.setSegmentBrightness([0], 50)],
      ['playScene', () => svc.playScene({ code: 22 })],
      ['setMusic', () => svc.setMusic({ mode: 1, sensitivity: 50 })],
      ['run color', () => svc.run({ kind: 'color', color: '#00ff00' })],
    ];
    for (const [name, control] of manual) {
      phase = name;
      const done = control();
      phase = `${name} (late)`;
      await done;
    }
    expect(takeovers).toEqual(manual.map(([name]) => name));

    takeovers.length = 0;
    phase = 'brightness';
    await svc.setBrightness(30);
    phase = 'gradient';
    await svc.setGradient(true);
    expect(takeovers).toEqual([]);

    phase = 'sequence';
    const steps: PrimitiveAction[] = [
      { kind: 'color', color: '#ff0000' },
      { kind: 'power', on: true },
      { kind: 'scene', code: 22 },
      { kind: 'segments', colors: ['#0000ff'] },
    ];
    const own = svc.run({ kind: 'sequence', steps });
    phase = 'sequence step';
    // the manual controls above were recorded in the flash limiter: the steps may wait for the window
    await jest.advanceTimersByTimeAsync(steps.length * (SEQUENCE_MIN_STEP_MS + FLASH_RULE.windowMs + 100));
    await own;
    expect(takeovers).toEqual(['sequence']); // starting the sequence counts once; its own steps add nothing

    takeovers.length = 0;
    unsubscribe();
    await svc.setColor(blue);
    expect(takeovers).toEqual([]);
  });

  test('cancelSequence() counts as a takeover (a program started from the UI), except from inside a sequence\'s own step', async () => {
    jest.useFakeTimers();
    const { svc } = await lampWith();
    let takeovers = 0;
    svc.subscribeTakeover(() => takeovers++);

    svc.cancelSequence(); // nothing running: still the user's doing
    expect(takeovers).toBe(1);

    // like the player's play() from inside a runProgram step
    const runner = { ...fakeRunner(false), play: jest.fn(async (_programId: string) => svc.cancelSequence()) };
    registerProgramRunner(runner);
    const own = svc.run({ kind: 'sequence', steps: [{ kind: 'runProgram', programId: 'p' }, { kind: 'wait', ms: 10 }] });
    expect(takeovers).toBe(2); // the top-level run itself
    await jest.advanceTimersByTimeAsync(SEQUENCE_MIN_STEP_MS);
    expect(runner.play).toHaveBeenCalled();
    expect(takeovers).toBe(2); // the step's cancelSequence() added nothing
    await jest.advanceTimersByTimeAsync(1000);
    await own;
  });

  test('a top-level run(sequence) or run(runProgram) (a favorite) counts as a takeover, synchronously', async () => {
    jest.useFakeTimers();
    const { svc } = await lampWith();
    registerProgramRunner(fakeRunner(false));
    let takeovers = 0;
    svc.subscribeTakeover(() => takeovers++);

    const running = svc.run(longSequence);
    expect(takeovers).toBe(1);
    await jest.advanceTimersByTimeAsync(1000);

    const second = svc.run({ kind: 'sequence', steps: [{ kind: 'wait', ms: 10 }] });
    expect(takeovers).toBe(2);
    await jest.advanceTimersByTimeAsync(100);
    await running;
    await second;

    const program = svc.run({ kind: 'runProgram', programId: 'p' });
    expect(takeovers).toBe(3);
    await program;
  });

  test('a takeover listener that throws is logged and does not break the control or the other listeners', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { svc, log } = await lampWith();
    const seen: number[] = [];
    svc.subscribeTakeover(() => {
      throw new Error('listener bug');
    });
    svc.subscribeTakeover(() => seen.push(1));
    log.length = 0;

    await svc.setColor(red);
    expect(seen).toEqual([1]);
    expect(cmds(log)).toEqual([['color', red]]);
    expect(warn).toHaveBeenCalledWith('Lamp listener failed: listener bug');
  });

  test("the sequence's own steps do not cancel it; a top-level run() does", async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    log.length = 0;
    const steps: PrimitiveAction[] = [
      { kind: 'power', on: true },
      { kind: 'color', color: '#ff0000' },
      { kind: 'white', kelvin: 2700 },
      { kind: 'segments', colors: ['#0000ff'] },
      { kind: 'segmentBrightness', segments: [0], value: 50 },
      { kind: 'scene', code: 22 },
      { kind: 'music', mode: 1, sensitivity: 50 },
      { kind: 'color', color: '#00ff00' },
    ];
    const own = svc.run({ kind: 'sequence', steps });
    await jest.advanceTimersByTimeAsync(steps.length * SEQUENCE_MIN_STEP_MS);
    await own;
    expect(log.map((e) => e.cmd)).toEqual([
      'power',
      'color',
      'white',
      'segmentColors',
      'segmentBrightness',
      'scene',
      'music',
      'color',
    ]);

    log.length = 0;
    const running = svc.run(longSequence);
    await jest.advanceTimersByTimeAsync(1000);
    await svc.run({ kind: 'color', color: '#0000ff' });
    await jest.advanceTimersByTimeAsync(400_000);
    await running;
    expect(cmds(log)).toEqual([
      ['color', red],
      ['color', blue],
    ]);
  });

  test('cancelSequence() ends a running sequence, but not from inside its own runProgram step', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    // Like the player (Task 18): play() cancels a running sequence, synchronously.
    const runner = { ...fakeRunner(false), play: jest.fn(async (_programId: string) => svc.cancelSequence()) };
    registerProgramRunner(runner);
    log.length = 0;

    const own = svc.run({
      kind: 'sequence',
      steps: [
        { kind: 'runProgram', programId: 'builtin-aurora' },
        { kind: 'wait', ms: 1000 },
        { kind: 'color', color: '#00ff00' },
      ],
    });
    await jest.advanceTimersByTimeAsync(1000);
    await own;
    expect(runner.play).toHaveBeenCalledTimes(1);
    expect(cmds(log)).toEqual([['color', green]]);

    log.length = 0;
    const tapped = svc.run(longSequence);
    await jest.advanceTimersByTimeAsync(1000);
    await runner.play('builtin-ocean'); // a program tile tap
    await jest.advanceTimersByTimeAsync(400_000);
    await tapped;
    expect(cmds(log)).toEqual([['color', red]]);
  });

  test('a transport change cancels a running sequence', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    log.length = 0;
    const running = svc.run(longSequence);
    await jest.advanceTimersByTimeAsync(1000);

    const fresh = createDemoTransport({ latencyMs: 0 });
    await svc.setTransport(fresh, 'New lamp');
    await jest.advanceTimersByTimeAsync(400_000);
    await running;
    expect(cmds(log)).toEqual([['color', red]]);
    expect(fresh.log).toHaveLength(0);
  });
});

describe('flash floor', () => {
  test('[red, wait 50, black, wait 50] x 20 flashes at most twice a second (SEQUENCE_MIN_STEP_MS)', async () => {
    expect(SEQUENCE_MIN_STEP_MS).toBe(250);
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    log.length = 0;

    const running = svc.run({
      kind: 'sequence',
      repeat: 20,
      steps: [
        { kind: 'color', color: '#ff0000' },
        { kind: 'wait', ms: 50 },
        { kind: 'color', color: '#000000' },
        { kind: 'wait', ms: 50 },
      ],
    });
    await jest.advanceTimersByTimeAsync(20_000);
    await running;

    const starts = log.map((e) => e.at);
    expect(starts).toHaveLength(40);
    for (let i = 1; i < starts.length; i++) {
      expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(SEQUENCE_MIN_STEP_MS);
    }
    const reds = log.filter((e) => (e.args as RGB).r === 255).map((e) => e.at);
    for (let i = 2; i < reds.length; i++) expect(reds[i] - reds[i - 2]).toBeGreaterThanOrEqual(1000);
  });

  test('stopProgram is not an output step: it runs at once; the floor counts from the last output', async () => {
    jest.useFakeTimers();
    const runner = fakeRunner(false);
    registerProgramRunner(runner);
    const { svc, log } = await lampWith();
    log.length = 0;

    const running = svc.run({
      kind: 'sequence',
      steps: [{ kind: 'color', color: '#ff0000' }, { kind: 'stopProgram' }, { kind: 'color', color: '#00ff00' }],
    });
    await flushPromises();
    expect(runner.stop).toHaveBeenCalledTimes(1);
    expect(cmds(log)).toEqual([['color', red]]);
    await jest.advanceTimersByTimeAsync(SEQUENCE_MIN_STEP_MS - 1);
    expect(log).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(1);
    await running;
    expect(cmds(log)).toEqual([
      ['color', red],
      ['color', green],
    ]);
  });
});

describe('look order across lanes', () => {
  test('a paint never overtakes an older look still waiting to be sent', async () => {
    const { svc, demo, log } = await lampWith({}, 30);
    log.length = 0;

    await Promise.all([svc.setColor(red), svc.setColor(blue), svc.setSegments([green])]);
    expect(cmds(log)).toEqual([
      ['color', red],
      ['color', blue],
      ['segmentColors', [{ segments: [0], rgb: green }]],
    ]);
    const lamp = await demo.queryState();
    expect(lamp?.segments).toEqual([green, ...fill(blue, SEGMENTS - 1)]);
    expect(svc.getState().segments).toEqual(lamp?.segments);
  });

  test('a frame drops looks still waiting to be sent', async () => {
    const { svc, demo, log } = await lampWith(noStreaming, 30);
    log.length = 0;
    const frame = [blue, blue, red, ...fill(green, SEGMENTS - 3)];

    await Promise.all([svc.setColor(red), svc.setColor(blue), svc.sendFrame({ colors: frame, brightness: 80 })]);
    expect(log.map((e) => e.cmd)).toEqual(['color', 'segmentColors']);
    expect((await demo.queryState())?.segments).toEqual(frame);
    expect(svc.getState().segments).toEqual(frame);
  });

  test('a frame drops paints still waiting to be sent', async () => {
    const { svc, demo, log } = await lampWith(noStreaming, 30);
    await svc.setColor(red);
    log.length = 0;

    await Promise.all([
      svc.setSegments([blue]),
      svc.setSegments([null, blue]),
      svc.sendFrame({ colors: fill(green), brightness: 80 }),
    ]);
    expect(log.map((e) => e.cmd)).toEqual(['segmentColors', 'color']);
    expect((await demo.queryState())?.segments).toEqual(fill(green));
    expect(svc.getState().segments).toEqual(fill(green));
  });

  test('a look made while a frame is going out lands after the whole frame', async () => {
    const { svc, demo, log } = await lampWith(noStreaming, 30);
    log.length = 0;

    // The frame changes the brightness too, so it takes two calls.
    await Promise.all([svc.sendFrame({ colors: fill(red), brightness: 40 }), svc.setColor(blue)]);
    expect(cmds(log)).toEqual([
      ['brightness', 40],
      ['color', red],
      ['color', blue],
    ]);
    expect((await demo.queryState())?.segments).toEqual(fill(blue));
    expect(svc.getState().segments).toEqual(fill(blue));
  });

  test.each([
    ['without streaming', noStreaming],
    ['streamed', {}],
  ])('a frame that changes the brightness drops an older slider value still waiting (%s)', async (_, overrides) => {
    const { svc, demo, log } = await lampWith(overrides, 30);
    log.length = 0;

    await Promise.all([
      svc.setBrightness(30),
      svc.setBrightness(50), // waits behind 30
      svc.sendFrame({ colors: fill(red), brightness: 40 }), // the program sets 40 after that
    ]);
    expect(log.filter((e) => e.cmd === 'brightness').map((e) => e.args)).not.toContain(50);
    expect((await demo.queryState())?.brightness).toBe(40);
    expect(svc.getState().brightness).toBe(40);
  });

  test('a white frame during a look drops the paints queued behind that look', async () => {
    jest.useFakeTimers();
    const setup = lampWith(noStreaming, 30);
    await jest.advanceTimersByTimeAsync(100);
    const { svc, demo, log } = await setup;
    log.length = 0;

    const calls = [svc.setColor(red), svc.setColor(blue), svc.setSegments([green])];
    await jest.advanceTimersByTimeAsync(30); // red is through: blue goes out, the green paint waits behind it
    calls.push(svc.sendFrame({ colors: fill(kelvinToRgb(2700)), brightness: 80, kelvin: 2700 }));
    await jest.advanceTimersByTimeAsync(100);
    await Promise.all(calls);

    expect(cmds(log)).toEqual([
      ['color', red],
      ['color', blue],
      ['white', 2700],
    ]);
    const reading = demo.queryState();
    await jest.advanceTimersByTimeAsync(30);
    expect((await reading)?.kelvin).toBe(2700);
    expect(svc.getState().kelvin).toBe(2700);
  });

  test("a frame of mixed colors keeps the lamp's own whole color, not a look it dropped", async () => {
    const demo = createDemoTransport({ latencyMs: 30 });
    await demo.connect();
    await demo.color(green); // the lamp was green before the app connected
    const svc = createLampService();
    await svc.setTransport({ ...demo, ...noStreaming }, 'Test lamp');
    const frame = [blue, blue, red, ...fill(green, 12)];

    await svc.sendFrame({ colors: frame, brightness: 80 });
    expect(svc.getState().color).toEqual(green);
    expect((await demo.queryState())?.color).toEqual(green);

    await Promise.all([svc.setColor(red), svc.setColor(blue), svc.sendFrame({ colors: frame, brightness: 80 })]);
    expect(svc.getState().color).toEqual(red); // red went out, blue was dropped before it did
    expect((await demo.queryState())?.color).toEqual(red);
  });

  test('after any interleaving of looks, paints, frames and brightness, the lamp shows the state', async () => {
    let seed = 20261201;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
    const palette = [red, green, blue, black, warm];
    const view = (round: number, s: Partial<LampState> | null) => ({
      round,
      segments: s?.segments,
      color: s?.color,
      kelvin: s?.kelvin,
      brightness: s?.brightness,
      scene: s?.scene,
      music: s?.music,
    });
    jest.useFakeTimers();

    for (let round = 0; round < 40; round++) {
      const setup = lampWith(round % 2 === 0 ? noStreaming : {}, 20);
      await jest.advanceTimersByTimeAsync(100);
      const { svc, demo } = await setup;
      const ops: (() => Promise<void>)[] = [
        () => svc.setColor(pick(palette)),
        () => svc.setWhite(pick([2700, 4000, 6500])),
        () => svc.playScene({ code: pick([1, 22, 300]) }),
        () => svc.setMusic({ mode: pick([1, 2, 3]), sensitivity: 50 }),
        () => svc.setSegments(Array.from({ length: SEGMENTS }, () => (random() < 0.3 ? pick(palette) : null))),
        () => svc.sendFrame({ colors: Array.from({ length: 15 }, () => pick(palette)), brightness: pick([40, 80]) }),
        () => svc.sendFrame({ colors: fill(pick(palette)), brightness: pick([40, 80]) }),
        () => {
          const kelvin = pick([2700, 6500]);
          return svc.sendFrame({ colors: fill(kelvinToRgb(kelvin)), brightness: pick([40, 80]), kelvin });
        },
        () => svc.setBrightness(pick([30, 60, 90])),
      ];
      const calls: Promise<void>[] = [];
      for (let i = 0; i < 12; i++) {
        calls.push(pick(ops)());
        if (random() < 0.5) await jest.advanceTimersByTimeAsync(Math.floor(random() * 50));
      }
      await jest.advanceTimersByTimeAsync(1000);
      await Promise.all(calls);

      const reading = demo.queryState();
      await jest.advanceTimersByTimeAsync(20);
      expect(view(round, await reading)).toEqual(view(round, svc.getState()));
    }
  });
});

describe('isolation and recovery', () => {
  test('a throwing listener gets one warning per throw and stops neither other listeners nor the lamp', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { svc, log } = await lampWith();
    log.length = 0;
    const seen: number[] = [];
    svc.subscribeStatus(() => {
      throw new Error('status view crashed');
    });
    svc.subscribe(() => {
      throw new Error('state view crashed');
    });
    svc.subscribe((s) => seen.push(s.brightness));

    svc.setStatus({ detail: 'Kitchen lamp' });
    await expect(svc.setBrightness(20)).resolves.toBeUndefined();
    await expect(svc.setBrightness(30)).resolves.toBeUndefined();
    expect(cmds(log)).toEqual([
      ['brightness', 20],
      ['brightness', 30],
    ]);
    expect(seen).toEqual([20, 30]);
    expect(warn).toHaveBeenCalledTimes(3);
  });

  test('a listener that throws while a failure is reported does not wedge the lane', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    let failing = true;
    const brightness = jest.fn(async (_percent: number) => {
      if (failing) throw new Error('Lamp unreachable');
    });
    const { svc } = await lampWith({ brightness });
    svc.subscribeStatus(() => {
      throw new Error('status view crashed');
    });

    await expect(svc.setBrightness(20)).resolves.toBeUndefined();
    failing = false;
    void svc.setBrightness(30);
    await flushPromises();
    expect(brightness).toHaveBeenLastCalledWith(30);
    expect(warn.mock.calls.filter(([message]) => String(message).includes('status view crashed'))).toHaveLength(2);
  });

  test('a paint the lamp missed is sent again once the lamp answers', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const demo = createDemoTransport({ latencyMs: 0 });
    await demo.connect();
    let failing = true;
    const svc = createLampService();
    await svc.setTransport(
      {
        ...demo,
        segmentColors: async (groups) => {
          if (failing) throw new Error('Wi-Fi dropped');
          await demo.segmentColors(groups);
        },
      },
      'Test lamp',
    );

    await svc.setSegments([green]);
    expect(svc.getStatus().error).toBe('Wi-Fi dropped');
    failing = false;
    await svc.setBrightness(40); // the lamp answers again
    await flushPromises();
    expect((await demo.queryState())?.segments?.[0]).toEqual(green);
    expect(svc.getStatus().error).toBeNull();
  });

  test('a failed frame keeps the brightness the user set', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    let failing = false;
    const sentBrightness: number[] = [];
    const { svc } = await lampWith({
      ...noStreaming,
      color: async () => {
        if (failing) throw new Error('UDP send failed');
      },
      brightness: async (percent) => {
        sentBrightness.push(percent);
      },
    });
    await svc.sendFrame({ colors: fill(red), brightness: 40 }); // the program starts at 40 %
    await svc.setBrightness(70); // the user turns it up during the animation
    failing = true;
    await svc.sendFrame({ colors: fill(blue), brightness: 40 });
    failing = false;
    await svc.sendFrame({ colors: fill(green), brightness: 40 });

    expect(svc.getState().brightness).toBe(70);
    expect(sentBrightness[sentBrightness.length - 1]).toBe(70);
  });

  test('after a failed frame, the next one sends the brightness again', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    let failing = false;
    const sentBrightness: number[] = [];
    const { svc } = await lampWith({
      ...noStreaming,
      color: async () => {
        if (failing) throw new Error('UDP send failed');
      },
      brightness: async (percent) => {
        if (failing) throw new Error('UDP send failed');
        sentBrightness.push(percent);
      },
    });
    await svc.sendFrame({ colors: fill(red), brightness: 40 });
    failing = true;
    await svc.sendFrame({ colors: fill(blue), brightness: 60 }); // the program turns it up: lost on the way
    failing = false;
    await svc.sendFrame({ colors: fill(blue), brightness: 60 });

    expect(sentBrightness).toEqual([40, 60]);
    expect(svc.getState().brightness).toBe(60);
  });

  test('calls still in flight on a replaced transport no longer hold the lanes', async () => {
    jest.useFakeTimers();
    const hang = () => new Promise<void>(() => {});
    const { svc } = await lampWith({ color: hang, brightness: hang });
    void svc.setColor(red);
    void svc.setBrightness(20);

    const fresh = createDemoTransport({ latencyMs: 0 });
    await svc.setTransport(fresh, 'New lamp');
    void svc.setColor(blue);
    void svc.setBrightness(40);
    await flushPromises();
    expect(cmds(fresh.log)).toEqual([
      ['color', blue],
      ['brightness', 40],
    ]);
  });
});

describe('flash safety of sequence output steps (one shared limiter per lamp)', () => {
  const frame = (rgb: RGB) => ({ colors: fill(rgb), brightness: 80, kelvin: null });
  /** Uses the lamp's whole swing budget: six red/black swings within 60 ms, as a flashy program would. */
  const useBudget = (svc: LampService) => {
    for (let i = 0; i <= 6; i++) expect(svc.flashLimiter.admit(frame(i % 2 === 0 ? red : black), monotonicNow() + i * 10)).toBe(true);
  };
  const levelOf = (st: { segments: (RGB | null)[] | null; color: RGB | null; on: boolean; brightness: number }) =>
    lampLevels({ colors: (st.segments ?? fill(st.color)).map((c) => c ?? black), brightness: st.on ? st.brightness : 0, kelvin: null }).r;

  test('the lamp service owns the flash limiter the player shares', async () => {
    const svc = createLampService();
    expect(typeof svc.flashLimiter.admit).toBe('function');
    expect(svc.flashLimiter).toBe(svc.flashLimiter);
    expect(createLampService().flashLimiter).not.toBe(svc.flashLimiter);
  });

  test('a sequence step that would be a 7th swing waits (at most windowMs + 50 ms) and still runs; the sequence order and floor hold', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    log.length = 0;
    useBudget(svc); // the lamp just flashed six times (e.g. a program's frames), ending on red
    const t0 = Date.now();
    const starts: number[] = [];
    svc.subscribe(() => starts.push(Date.now() - t0));
    const running = svc.run({
      kind: 'sequence',
      steps: [
        { kind: 'color', color: '#ff0000' }, // the lamp's last level: no swing, at once
        { kind: 'color', color: '#000000' }, // a 7th swing: waits for the window
        { kind: 'color', color: '#ff0000' },
      ],
    });
    await jest.advanceTimersByTimeAsync(0);
    expect(cmds(log)).toEqual([['color', red]]);
    await jest.advanceTimersByTimeAsync(SEQUENCE_MIN_STEP_MS + 100);
    expect(cmds(log)).toEqual([['color', red]]); // delayed, not dropped
    await jest.advanceTimersByTimeAsync(750); // 1.1 s in: the oldest swing has left the window
    expect(cmds(log).slice(1)).toEqual([['color', black]]);
    await jest.advanceTimersByTimeAsync(2 * FLASH_RULE.windowMs);
    await running;
    expect(cmds(log)).toEqual([
      ['color', red],
      ['color', black],
      ['color', red],
    ]);
    expect(starts[1]).toBeLessThanOrEqual(FLASH_RULE.windowMs + 50 + SEQUENCE_MIN_STEP_MS);
    expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(SEQUENCE_MIN_STEP_MS);
  });

  test('[color red, color black] x 20 as a sequence: no step dropped, the lamp ends on the last step, state within FLASH_RULE', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    log.length = 0;
    const samples: { t: number; v: number }[] = [];
    svc.subscribe((st) => samples.push({ t: monotonicNow(), v: levelOf(st) }));
    const running = svc.run({
      kind: 'sequence',
      repeat: 20,
      steps: [
        { kind: 'color', color: '#ff0000' },
        { kind: 'color', color: '#000000' },
      ],
    });
    await jest.advanceTimersByTimeAsync(60_000);
    await running;
    expect(log.filter((e) => e.cmd === 'color')).toHaveLength(40);
    expect(svc.getState().color).toEqual(black);
    expect(maxSwingsInWindow(samples)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
  });

  test('a calm sequence (red, then white 2 s later) is never delayed', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    log.length = 0;
    const t0 = Date.now();
    const at: number[] = [];
    svc.subscribe(() => at.push(Date.now() - t0));
    const running = svc.run({
      kind: 'sequence',
      steps: [
        { kind: 'color', color: '#ff0000' },
        { kind: 'wait', ms: 2000 },
        { kind: 'white', kelvin: 4000 },
      ],
    });
    await jest.advanceTimersByTimeAsync(3000);
    await running;
    expect(cmds(log)).toEqual([
      ['color', red],
      ['white', 4000],
    ]);
    expect(at).toEqual([0, 2000]);
  });

  test('a scene or music step counts as a full swing on every channel: the next output is judged after it', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    log.length = 0;
    for (let i = 0; i <= 5; i++) expect(svc.flashLimiter.admit(frame(i % 2 === 0 ? red : black), monotonicNow() + i * 10)).toBe(true); // 5 swings
    const running = svc.run({
      kind: 'sequence',
      steps: [
        { kind: 'scene', code: 22 }, // the 6th swing (the entry; dark -> the scene at 80 % is one more on every channel)
        { kind: 'color', color: '#ff0000' }, // out of the scene: a swing whatever the level: waits
      ],
    });
    await jest.advanceTimersByTimeAsync(SEQUENCE_MIN_STEP_MS + 100);
    expect(cmds(log)).toEqual([['scene', { code: 22 }]]);
    await jest.advanceTimersByTimeAsync(2 * FLASH_RULE.windowMs);
    await running;
    expect(cmds(log)).toEqual([
      ['scene', { code: 22 }],
      ['color', red],
    ]);
  });

  test('power off / on, brightness and segments steps are judged like frames (sub-threshold changes pass at once)', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    await svc.setColor(red);
    log.length = 0;
    useBudget(svc);
    const running = svc.run({
      kind: 'sequence',
      steps: [
        { kind: 'brightness', value: 75 }, // 80 -> 75: under the threshold, at once
        { kind: 'power', on: false }, // red -> dark: a 7th swing, waits
      ],
    });
    await jest.advanceTimersByTimeAsync(SEQUENCE_MIN_STEP_MS + 100);
    expect(cmds(log)).toEqual([['brightness', 75]]);
    await jest.advanceTimersByTimeAsync(2 * FLASH_RULE.windowMs);
    await running;
    expect(cmds(log)).toEqual([
      ['brightness', 75],
      ['power', false],
    ]);
  });

  test('manual controls are never delayed by the limiter', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    log.length = 0;
    useBudget(svc);
    await svc.setColor(red);
    await svc.setWhite(3000);
    await svc.run({ kind: 'color', color: '#000000' });
    expect(cmds(log)).toEqual([
      ['color', red],
      ['white', 3000],
      ['color', black],
    ]);
  });
});

describe('one step model for the optimistic state and the flash judging', () => {
  const frame = (rgb: RGB) => ({ colors: fill(rgb), brightness: 80, kelvin: null });
  const swings = (svc: LampService, n: number) => {
    for (let i = 0; i <= n; i++) expect(svc.flashLimiter.admit(frame(i % 2 === 0 ? red : black), monotonicNow() + i * 10)).toBe(true);
  };

  test('[off, brightness 30, on] records exactly one swing, at the power-on', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    await svc.setColor(red);
    swings(svc, 4); // 4 swings used, ending on red; off = 5th, on = 6th, a 7th would wait
    log.length = 0;
    const running = svc.run({
      kind: 'sequence',
      steps: [
        { kind: 'power', on: false },
        { kind: 'brightness', value: 30 }, // while off: no change of what the lamp shows
        { kind: 'power', on: true }, // dark -> red at 30 %: the 6th swing, at once
        { kind: 'power', on: false }, // red at 30 % -> dark: a reversal of 0.3, the 7th swing: waits
      ],
    });
    await jest.advanceTimersByTimeAsync(3 * SEQUENCE_MIN_STEP_MS + 100);
    expect(cmds(log)).toEqual([
      ['power', false],
      ['brightness', 30],
      ['power', true],
    ]);
    expect(svc.getState()).toMatchObject({ on: true, brightness: 30 });
    await jest.advanceTimersByTimeAsync(2 * FLASH_RULE.windowMs);
    await running;
    expect(cmds(log)).toHaveLength(4);
  });

  test('a brightness step during an animated program runs at the deadline and is recorded in the limiter', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    await svc.setColor(red);
    registerProgramRunner(fakeRunner(true));
    // The program's frames keep the window full, like the player does at exactly the rule's rate
    // (6 swings per second: every 1 s window holds 6, and each new frame is the 6th of its own).
    const gaps = [166, 167, 167, 166, 167, 167];
    let n = 0;
    let frames: ReturnType<typeof setTimeout>;
    const nextFrame = () => {
      svc.flashLimiter.admit(frame(n % 2 ? red : black), monotonicNow());
      frames = setTimeout(nextFrame, gaps[n++ % gaps.length]);
    };
    frames = setTimeout(nextFrame, gaps[gaps.length - 1]);
    await jest.advanceTimersByTimeAsync(1200);
    log.length = 0;
    const forced = jest.spyOn(svc.flashLimiter, 'admitLevels');
    // red at 40 % is a swing from a red frame (0.8 -> 0.4) and from a black one (0 -> 0.4): blocked while the window is full
    const running = svc.run({ kind: 'sequence', steps: [{ kind: 'brightness', value: 40 }] });
    await jest.advanceTimersByTimeAsync(FLASH_RULE.windowMs);
    expect(cmds(log)).toEqual([]); // waiting
    await jest.advanceTimersByTimeAsync(200);
    await running;
    clearTimeout(frames);
    expect(cmds(log)).toEqual([['brightness', 40]]);
    expect(forced.mock.calls.some(([, , force]) => force === true)).toBe(true);
  });

  test('property: for 2000 random steps (native programs included) the judged level is the level of the state the service ends in', async () => {
    jest.useFakeTimers();
    const { svc } = await lampWith();
    const natives: Record<string, NativeStart> = {
      'n-dim': { native: { kind: 'scene', scene: { code: 22 } }, brightness: 1 },
      'n-bright': { native: { kind: 'scene', scene: { code: 5, name: 'Sunrise' } }, brightness: 100 },
      'n-music': { native: { kind: 'music', music: { mode: 2, sensitivity: 60, rgb: red } }, brightness: null },
    };
    registerProgramRunner({
      play: async (id) => {
        if (natives[id]) await svc.playNative(natives[id]);
      },
      stop: () => {},
      isPlaying: () => false,
      nativeStart: (id) => natives[id] ?? null,
    });
    let seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const int = (n: number) => Math.floor(rnd() * n);
    const hex = () => `#${int(0x1000000).toString(16).padStart(6, '0')}`;
    const colorValue = () => [hex, () => 'red', () => `kelvin:${2000 + int(7000)}`, () => 'banana'][int(4)]();
    const randomStep = (): PrimitiveAction => {
      switch (int(10)) {
        case 0:
          return { kind: 'power', on: rnd() < 0.5 };
        case 1:
          return { kind: 'brightness', value: int(120) - 10 };
        case 2:
          return { kind: 'color', color: colorValue() };
        case 3:
          return { kind: 'white', kelvin: 1000 + int(9000) };
        case 4:
          return { kind: 'segments', colors: Array.from({ length: int(16) }, () => (rnd() < 0.3 ? '' : colorValue())) };
        case 5:
          return { kind: 'segmentBrightness', segments: Array.from({ length: 1 + int(4) }, () => int(16)), value: int(101) };
        case 6:
          return { kind: 'scene', code: int(100) };
        case 7:
          return { kind: 'music', mode: 1 + int(6), sensitivity: int(101), autoColor: rnd() < 0.5 };
        case 8:
          return { kind: 'runProgram', programId: ['n-dim', 'n-bright', 'n-music', 'unknown'][int(4)] };
        default:
          return { kind: 'gradient', on: rnd() < 0.5 };
      }
    };
    for (let i = 0; i < 2000; i++) {
      const step = randomStep();
      const before = svc.getLook();
      const changes =
        step.kind === 'runProgram'
          ? nativeChanges(natives[step.programId] ?? {})
          : [resolveStep(step, svc.profile)].filter((c): c is NonNullable<typeof c> => c !== null);
      const done = svc.run(step);
      await jest.advanceTimersByTimeAsync(FLASH_RULE.windowMs + 100); // a native start may wait for the limiter
      await done;
      const after = svc.getLook();
      const predicted = changes.reduce((l, c) => applyChange(l, c, svc.profile), before);
      expect([i, step.kind, lookLevels(after, svc.profile.segments)]).toEqual([i, step.kind, lookLevels(predicted, svc.profile.segments)]);
      const { updatedAt: _a, source: _b, reachable: _c, ...actual } = after.state;
      const { updatedAt: _d, source: _e, reachable: _f, ...expected } = predicted.state;
      expect([i, step.kind, actual, after.segmentBrightness]).toEqual([i, step.kind, expected, predicted.segmentBrightness]);
    }
  });
});

describe('native programs judged, manual taps recorded, waiting steps first (fix round 5)', () => {
  const white: RGB = { r: 255, g: 255, b: 255 };
  const frame = (rgb: RGB) => ({ colors: fill(rgb), brightness: 80, kelvin: null });
  /** Feeds `n` swings (red/black frames, ending on red for an even n) to the limiter, as a program would. */
  const fillBudget = (svc: LampService, n = 6) => {
    for (let i = 0; i <= n; i++) expect(svc.flashLimiter.admit(frame(i % 2 === 0 ? red : black), monotonicNow() + i * 10)).toBe(true);
  };
  const useBudget = (svc: LampService) => fillBudget(svc, 6);
  /** The whole-lamp level the demo lamp shows, sampled every `stepMs` while the fake clock runs `ms`. */
  async function sampleTransport(demo: DemoTransport, ms: number, each?: (t: number) => Promise<void>, stepMs = 5) {
    const samples: { t: number; v: number }[] = [];
    for (let t = 0; t < ms; t += stepMs) {
      if (each) await each(t);
      await jest.advanceTimersByTimeAsync(stepMs);
      const st = await demo.queryState();
      if (st) samples.push({ t: monotonicNow(), v: lampLevelsOfState({ ...INITIAL_LAMP_STATE, ...st }, 15).r });
    }
    return samples;
  }
  const dimStart: NativeStart = { native: { kind: 'scene', scene: { code: 22 } }, brightness: 1 };
  const nativeRunner = (svc: LampService, starts: Record<string, NativeStart>) => {
    const runner = {
      play: jest.fn(async (id: string) => {
        if (starts[id]) await svc.playNative(starts[id]);
      }),
      stop: jest.fn(),
      isPlaying: jest.fn(() => false),
      nativeStart: jest.fn((id: string) => starts[id] ?? null),
    } satisfies ProgramRunner;
    registerProgramRunner(runner);
    return runner;
  };

  afterEach(() => {
    registerProgramRunner(null);
    jest.useRealTimers();
  });

  test('a runProgram step of a native program is judged as the scene at its brightness: one opaque swing, recorded once, waiting like any step; brightness goes first', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    await svc.setColor(red);
    nativeRunner(svc, { dim: dimStart });
    useBudget(svc); // the window is full
    log.length = 0;
    const opaque = jest.spyOn(svc.flashLimiter, 'admitOpaque');
    const running = svc.run({ kind: 'sequence', steps: [{ kind: 'runProgram', programId: 'dim' }] });
    await jest.advanceTimersByTimeAsync(500);
    expect(cmds(log)).toEqual([]); // waiting for the window to drain
    await jest.advanceTimersByTimeAsync(FLASH_RULE.windowMs);
    await running;
    expect(cmds(log)).toEqual([
      ['brightness', 1],
      ['scene', { code: 22 }],
    ]);
    expect(opaque.mock.results.filter((r) => r.value === true)).toHaveLength(1); // judged once, not again when it ran
    expect(svc.getState()).toMatchObject({ on: true, brightness: 1, scene: { code: 22 } });
    expect(svc.getLook().state.scene).toEqual({ code: 22 });
  });

  test('a native start from the UI (playNative outside a sequence) is judged and recorded too, and waits while the window is full', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    await svc.setColor(red);
    useBudget(svc);
    log.length = 0;
    const started = svc.playNative(dimStart);
    await jest.advanceTimersByTimeAsync(500);
    expect(cmds(log)).toEqual([]);
    await jest.advanceTimersByTimeAsync(FLASH_RULE.windowMs);
    await started;
    expect(cmds(log)).toEqual([
      ['brightness', 1],
      ['scene', { code: 22 }],
    ]);
    // the next output is judged after the opaque look: a color is a swing and the window holds it
    expect(svc.flashLimiter.wouldSwing({ r: 0.8, g: 0, b: 0 })).toBe(true);
    // a newer look while a native start waits makes it moot
    fillBudget(svc, 2); // the scene at 1 % left red dark (the entry and the drop), the red frame out of it is two more (the exit and the rise): the window is full again
    log.length = 0;
    const waiting = svc.playNative({ native: { kind: 'music', music: { mode: 2, sensitivity: 50 } }, brightness: 50 });
    await jest.advanceTimersByTimeAsync(100);
    await svc.setColor(white);
    await jest.advanceTimersByTimeAsync(2 * FLASH_RULE.windowMs);
    await waiting;
    expect(cmds(log).map((c) => c[0])).toEqual(['color']);
    expect(svc.getState().music).toBeNull();
  });

  test('manual taps are recorded in the limiter but never delayed: a sequence step after a tap is judged against the real lamp', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    await svc.setColor(red);
    const recorded = jest.spyOn(svc.flashLimiter, 'admitLevels');
    const before = log.length;
    const tap = svc.setColor(black); // red -> dark: a swing
    await jest.advanceTimersByTimeAsync(0);
    expect(cmds(log).slice(before)).toEqual([['color', black]]); // sent at once
    await tap;
    expect(recorded.mock.calls.some(([, , force]) => force === true)).toBe(true);
    expect(svc.flashLimiter.wouldSwing({ r: 0.8, g: 0, b: 0 })).toBe(true); // the limiter knows the lamp is dark now
    // taps fill the window like anything else: 5 more swings, then a sequence step that is a swing waits
    for (let i = 0; i < 5; i++) await svc.setColor(i % 2 === 0 ? red : black);
    log.length = 0;
    const running = svc.run({ kind: 'sequence', steps: [{ kind: 'color', color: '#000000' }] }); // red -> dark: a 7th swing
    await jest.advanceTimersByTimeAsync(500);
    expect(cmds(log)).toEqual([]);
    await jest.advanceTimersByTimeAsync(FLASH_RULE.windowMs);
    await running;
    expect(cmds(log)).toEqual([['color', black]]);
  });

  test("the reviewer's tap scenario: [brightness 100] x 40 on a white lamp with setBrightness(1) tapped 4x/s (offset 125 ms): taps go out at once and, once the limiter counts them, the transport stays within FLASH_RULE after the first second", async () => {
    jest.useFakeTimers();
    const { svc, demo, log } = await lampWith();
    await svc.setColor(white);
    await svc.setBrightness(100);
    const running = svc.run({ kind: 'sequence', repeat: 40, steps: [{ kind: 'brightness', value: 100 }] });
    let taps = 0;
    const tapLatencies: number[] = [];
    const samples = await sampleTransport(demo, 10_500, async (t) => {
      if (t % 250 !== 125) return;
      taps++;
      const before = log.length;
      const at = monotonicNow();
      void svc.setBrightness(1);
      await flushPromises();
      const sent = cmds(log).slice(before).find((c) => c[0] === 'brightness' && c[1] === 1);
      expect(sent).toBeDefined();
      tapLatencies.push(monotonicNow() - at);
    });
    await jest.advanceTimersByTimeAsync(60_000); // the steps judged after the taps may each wait up to 1 s
    await running;
    expect(taps).toBe(42);
    expect(tapLatencies.every((ms) => ms === 0)).toBe(true);
    // The whole run: a tap right after an admitted 6th swing is the only way to a 7th (taps are never delayed).
    expect(maxSwingsInWindow(samples)).toBeLessThanOrEqual(FLASH_RULE.maxSwings + 1);
    // Steady state (from 1 s on): the steps are judged after the recorded taps and the lamp stays within the rule.
    expect(maxSwingsInWindow(samples.filter((s) => s.t >= 1000))).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
    expect(cmds(log).filter((c) => c[0] === 'brightness' && c[1] === 100).length).toBeGreaterThan(30); // the sequence still ran
  }, 120_000);

  test('a waiting step takes priority over program frames: frames that would add a swing are held, the step goes out within windowMs without a forced record, frames resume after', async () => {
    jest.useFakeTimers();
    const { svc, demo, log } = await lampWith();
    await svc.setColor(red);
    registerProgramRunner(fakeRunner(true));
    // The program's frames arrive at exactly the rule's rate through the player's path (admitFrame, then sendFrame).
    const gaps = [166, 167, 167, 166, 167, 167];
    let n = 0;
    const frames: { t: number; admitted: boolean }[] = [];
    let timer: ReturnType<typeof setTimeout>;
    const nextFrame = () => {
      const sent = svc.admitFrame(frame(n % 2 ? red : black));
      frames.push({ t: monotonicNow(), admitted: sent !== null });
      if (sent) void svc.sendFrame(sent);
      timer = setTimeout(nextFrame, gaps[n++ % gaps.length]);
    };
    timer = setTimeout(nextFrame, gaps[gaps.length - 1]);
    const warmup = await sampleTransport(demo, 1200);
    expect(frames.filter((f) => !f.admitted)).toHaveLength(0); // at the rule's rate every frame passes
    const forced = jest.spyOn(svc.flashLimiter, 'admitLevels');
    const stepAt = monotonicNow();
    const before = log.length;
    // gray at 80 % is a swing from a red frame (0.8 -> 0.4) and from a black one (0 -> 0.4)
    const running = svc.run({ kind: 'sequence', steps: [{ kind: 'color', color: '#808080' }] });
    const during = await sampleTransport(demo, FLASH_RULE.windowMs);
    await running; // admitted within windowMs: the held frames let the window drain
    const sentAt = during.find((s) => s.v > 0.35 && s.v < 0.45)?.t;
    expect(sentAt).toBeDefined();
    expect(cmds(log).slice(before).filter((c) => c[0] === 'color')).toEqual([['color', { r: 128, g: 128, b: 128 }]]);
    expect(forced.mock.calls.some(([, , force]) => force === true)).toBe(false);
    expect(frames.some((f) => f.t > stepAt && f.t < (sentAt as number) && !f.admitted)).toBe(true); // held while the step waited
    const after = await sampleTransport(demo, 1500);
    clearTimeout(timer);
    expect(frames.some((f) => f.t > (sentAt as number) && f.admitted)).toBe(true); // frames resume
    expect(maxSwingsInWindow([...warmup, ...during, ...after])).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
  });

  test('frames that are no change pass while a step waits; nothing is held when no step waits', async () => {
    jest.useFakeTimers();
    const { svc } = await lampWith();
    await svc.setColor(red);
    useBudget(svc); // ends on red, window full
    const same = frame(red);
    expect(svc.admitFrame(same)).toEqual(same); // no change: passes even with a full window
    const running = svc.run({ kind: 'sequence', steps: [{ kind: 'brightness', value: 10 }] }); // red 80 % -> 10 %: waits
    await jest.advanceTimersByTimeAsync(10);
    expect(svc.admitFrame(same)).toEqual(same); // still no change
    expect(svc.admitFrame(frame(black))).toBeNull(); // a swing: held for the step
    await jest.advanceTimersByTimeAsync(2 * FLASH_RULE.windowMs);
    await running;
    expect(svc.getState().brightness).toBe(10);
  });

  test('cancelNative() makes a native start still waiting moot: nothing is sent and nothing is recorded', async () => {
    jest.useFakeTimers();
    const { svc, log } = await lampWith();
    await svc.setColor(red);
    useBudget(svc);
    log.length = 0;
    const opaque = jest.spyOn(svc.flashLimiter, 'admitOpaque');
    const waiting = svc.playNative(dimStart);
    await jest.advanceTimersByTimeAsync(100);
    svc.cancelNative(); // the player stopped or started something else
    await jest.advanceTimersByTimeAsync(2 * FLASH_RULE.windowMs);
    await waiting;
    expect(cmds(log)).toEqual([]);
    expect(opaque.mock.results.filter((r) => r.value === true)).toHaveLength(0);
    expect(svc.getState().scene).toBeNull();
  });

  test('a native start hands its brightness and its look to the lamp together, at admission: a tap during the lamp\'s latency lands after both, never between them', async () => {
    jest.useFakeTimers();
    const demo = createDemoTransport({ latencyMs: 300 });
    const connecting = demo.connect();
    await jest.advanceTimersByTimeAsync(301);
    await connecting;
    const svc = createLampService();
    const setting = svc.setTransport(demo, 'Test lamp');
    await jest.advanceTimersByTimeAsync(605);
    await setting;
    const log = demo.log;
    log.length = 0;
    const started = svc.playNative(dimStart);
    await jest.advanceTimersByTimeAsync(50);
    const tap = svc.setColor(red);
    await jest.advanceTimersByTimeAsync(1500);
    await started;
    await tap;
    expect(cmds(log).map((c) => c[0])).toEqual(['brightness', 'scene', 'color']);
    expect(svc.getState()).toMatchObject({ scene: null, color: red, brightness: 1 });
  });
});

describe('turning off holds a look still waiting (plan 2 task 6)', () => {
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  /** A slow lamp (30 ms): red in flight, blue waiting on the look lane, then power off; all three settled. */
  async function offWithBlueWaiting(overrides: Partial<LampTransport> = {}) {
    const { svc, demo, log } = await lampWith(overrides, 30);
    log.length = 0;
    await Promise.all([svc.setColor(red), svc.setColor(blue), svc.power(false)]);
    return { svc, demo, log };
  }

  test('power(false) holds a look still waiting: the log after drain is [color red, power false], no blue', async () => {
    const { svc, demo, log } = await offWithBlueWaiting();
    expect(cmds(log)).toEqual([
      ['color', red],
      ['power', false],
    ]);
    expect(svc.getState()).toMatchObject({ on: false, color: blue });
    expect((await demo.queryState())?.color).toEqual(red); // the lamp never saw blue
  });

  test('power(true) then sends the held look after power: log ends [power true, color blue]; state.color is blue', async () => {
    const { svc, demo, log } = await offWithBlueWaiting();
    await svc.power(true);
    expect(cmds(log).slice(2)).toEqual([
      ['power', true],
      ['color', blue],
    ]);
    expect(svc.getState()).toMatchObject({ on: true, color: blue });
    expect((await demo.queryState())?.color).toEqual(blue);
    await svc.power(false);
    await svc.power(true);
    expect(cmds(log).slice(4)).toEqual([
      ['power', false],
      ['power', true],
    ]); // sent once, not held again
  });

  test('a new color while off replaces the held look: power(true) path sends green, never blue', async () => {
    const { svc, demo, log } = await offWithBlueWaiting();
    await svc.setColor(green); // turns the lamp on itself
    await svc.power(true);
    expect(cmds(log).slice(2)).toEqual([
      ['power', true],
      ['color', green],
      ['power', true],
    ]);
    expect((await demo.queryState())?.color).toEqual(green);
  });

  test('a segment paint while off sends the held look first, then the paint', async () => {
    const { svc, demo, log } = await offWithBlueWaiting();
    await svc.setSegments([green]);
    expect(cmds(log).slice(2)).toEqual([
      ['power', true],
      ['color', blue],
      ['segmentColors', [{ segments: [0], rgb: green }]],
    ]);
    expect((await demo.queryState())?.segments).toEqual([green, ...fill(blue, SEGMENTS - 1)]);
    expect(svc.getState().segments).toEqual([green, ...fill(blue, SEGMENTS - 1)]);
  });

  test('sendFrame drops the held look', async () => {
    const { svc, log } = await offWithBlueWaiting(noStreaming);
    await svc.sendFrame({ colors: fill(green), brightness: 80 });
    await svc.power(true);
    expect(cmds(log).slice(2)).toEqual([
      ['power', true],
      ['color', green],
      ['power', true],
    ]);
  });

  test('a new transport drops the held look', async () => {
    const { svc } = await offWithBlueWaiting();
    const fresh = createDemoTransport({ latencyMs: 0 });
    await fresh.connect();
    await svc.setTransport(fresh, 'Fresh lamp');
    fresh.log.length = 0;
    await svc.power(true);
    expect(cmds(fresh.log)).toEqual([['power', true]]);
  });

  test('the held look is recorded by the flash limiter only when it is sent (flashLimiter.recorded(t) unchanged while held)', async () => {
    const { svc, log } = await lampWith({}, 30);
    log.length = 0;
    const levels = jest.spyOn(svc.flashLimiter, 'admitLevels');
    const opaque = jest.spyOn(svc.flashLimiter, 'admitOpaque');
    await Promise.all([svc.setColor(red), svc.setColor(blue), svc.power(false)]);
    // Three manual controls, recorded when tapped (red, blue, off); holding blue records nothing of its own.
    expect(levels).toHaveBeenCalledTimes(3);
    const held = svc.flashLimiter.recorded(monotonicNow());
    await sleep(50);
    expect(svc.flashLimiter.recorded(monotonicNow())).toEqual(held); // nothing recorded while held
    expect(levels).toHaveBeenCalledTimes(3);
    await svc.power(true);
    // The power change is recorded once more (a manual control); sending the held look records nothing.
    expect(levels).toHaveBeenCalledTimes(4);
    expect(opaque).not.toHaveBeenCalled();
    expect(cmds(log).slice(2)).toEqual([
      ['power', true],
      ['color', blue],
    ]);
  });

  test('an off tap then an on tap within one round trip: the transport gets [power false, power true, color blue], never a colour while off', async () => {
    const { svc, demo, log } = await offWithBlueWaiting();
    await Promise.all([svc.power(false), svc.power(true)]);
    expect(cmds(log).slice(2)).toEqual([
      ['power', false],
      ['power', true],
      ['color', blue],
    ]);
    expect(await demo.queryState()).toMatchObject({ on: true, color: blue });
  });

  test('a paint the lamp missed while it was being turned off is retried after power on, not while off', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const demo = createDemoTransport({ latencyMs: 30 });
    await demo.connect();
    let failOnce = true;
    const segmentColors = jest.fn(async (groups: Parameters<LampTransport['segmentColors']>[0]) => {
      if (!failOnce) return demo.segmentColors(groups);
      failOnce = false;
      await sleep(30);
      throw new LampError('The lamp dropped off Wi-Fi.', 'unreachable');
    });
    const svc = createLampService();
    await svc.setTransport({ ...demo, segmentColors }, 'Test lamp');
    const log = demo.log;
    log.length = 0;
    await Promise.all([svc.setSegments([green]), svc.power(false)]); // the paint fails while power off is in flight
    expect(segmentColors).toHaveBeenCalledTimes(1);
    expect(cmds(log)).toEqual([['power', false]]);
    await svc.power(true);
    expect(cmds(log).slice(1)).toEqual([
      ['power', true],
      ['segmentColors', [{ segments: [0], rgb: green }]],
    ]);
    expect((await demo.queryState())?.segments?.[0]).toEqual(green);
  });
});
