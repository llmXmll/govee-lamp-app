import { kelvinToRgb, type RGB } from '../color';
import { createDemoTransport, DEMO_CAPABILITIES, type DemoTransport } from '../govee/demo';
import { LampError, type LampState, type LampTransport } from '../govee/types';
import type { Action, PrimitiveAction } from './actions';
import {
  createLampService,
  groupSegmentColors,
  registerProgramRunner,
  type ConnectionStatus,
  type ProgramRunner,
} from './service';

const red: RGB = { r: 255, g: 0, b: 0 };
const green: RGB = { r: 0, g: 255, b: 0 };
const blue: RGB = { r: 0, g: 0, b: 255 };
const black: RGB = { r: 0, g: 0, b: 0 };
const warm: RGB = { r: 255, g: 167, b: 87 };
const fill = <T>(value: T, n = 15): T[] => Array.from({ length: n }, () => value);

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

  test('setWhite clamps to 2000..9000', async () => {
    const { svc, log } = await lampWith();
    log.length = 0;
    await svc.setWhite(50000);
    expect(svc.getState()).toMatchObject({ kelvin: 9000, color: null });
    await svc.setWhite(1200);
    expect(svc.getState().kelvin).toBe(2000);
    expect(cmds(log)).toEqual([
      ['white', 9000],
      ['white', 2000],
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
    expect(svc.getState().segments).toEqual([blue, blue, red, green, ...fill(red, 11)]);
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
  const painted = [red, red, red, blue, blue, ...fill(red, 4), green, ...fill(red, 5)];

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
          { segments: [9], rgb: green },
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
      { segments: [0, 1, 2, 5, 6, 7, 8, 10, 11, 12, 13, 14], rgb: red },
      { segments: [3, 4], rgb: blue },
      { segments: [9], rgb: green },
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
    const { svc, log } = await lampWith();
    log.length = 0;
    await svc.run({ kind: 'sequence', repeat: 500, steps: [{ kind: 'gradient', on: true }] });
    expect(log).toHaveLength(100);

    log.length = 0;
    await svc.run({ kind: 'sequence', repeat: 0, steps: [{ kind: 'gradient', on: true }] });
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

    await expect(svc.run({ kind: 'color', color: 'banana' })).resolves.toBeUndefined();
    expect(svc.getStatus().error).toMatch(/banana/);
    expect(log).toHaveLength(0);
    expect(svc.getState()).toBe(before);
  });

  test('run({kind:"segments", colors:[...40 entries]}) uses only the first 15', async () => {
    const { svc, log } = await lampWith();
    log.length = 0;
    const colors = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? '#ff0000' : '#0000ff'));

    await svc.run({ kind: 'segments', colors });
    expect(cmds(log)).toEqual([
      [
        'segmentColors',
        [
          { segments: [0, 2, 4, 6, 8, 10, 12, 14], rgb: red },
          { segments: [1, 3, 5, 7, 9, 11, 13], rgb: blue },
        ],
      ],
    ]);
    expect(svc.getState().segments).toHaveLength(15);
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
    await expect(svc.run({ kind: 'runProgram', programId: 'builtin-aurora' })).resolves.toBeUndefined();
    expect(svc.getStatus().error).toBeTruthy();
  });

  test.each<[string, Action, unknown[][]]>([
    ['power', { kind: 'power', on: false }, [['power', false]]],
    ['brightness', { kind: 'brightness', value: 500 }, [['brightness', 100]]],
    ['color hex', { kind: 'color', color: '#0000ff' }, [['color', blue]]],
    ['color name', { kind: 'color', color: 'red' }, [['color', red]]],
    ['color kelvin', { kind: 'color', color: 'kelvin:2700' }, [['white', 2700]]],
    ['white', { kind: 'white', kelvin: 50000 }, [['white', 9000]]],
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
      svc.setSegmentBrightness([7], 20),
      svc.setSegmentBrightness([0], 30),
    ]);

    const calls = log.map((e) => e.args as { segments: number[]; percent: number });
    expect(calls.length).toBeLessThanOrEqual(3);
    const lampShows = new Map<number, number>();
    for (const { segments, percent } of calls) for (const i of segments) lampShows.set(i, percent);
    expect(Object.fromEntries(lampShows)).toEqual({ 0: 30, 5: 20, 7: 20 });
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

    // blue waits behind red on the color lane; the scene's lane is free, so it goes out first.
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
    await svc.setSegmentBrightness([0, 14, 15, -1, 2.5], 150);
    await svc.setSegmentBrightness([40], 50); // nothing valid: nothing to send
    expect(cmds(log)).toEqual([['segmentBrightness', { segments: [0, 14], percent: 100 }]]);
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

  test('setTransport with a transport that cannot connect reports the error and keeps no transport', async () => {
    const svc = createLampService();
    const broken: LampTransport = {
      ...createDemoTransport({ latencyMs: 0 }),
      connect: async () => {
        throw new Error('No route to the lamp');
      },
    };
    await expect(svc.setTransport(broken, 'Broken lamp')).resolves.toBeUndefined();
    expect(svc.getTransport()).toBeNull();
    expect(svc.getStatus()).toMatchObject({ kind: null, connected: false, error: 'No route to the lamp' });
    expect(svc.getState().reachable).toBe(false);
  });

  test('malformed input and failing collaborators never throw into the caller', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { svc } = await lampWith();

    await expect(svc.run({ kind: 'explode' } as unknown as Action)).resolves.toBeUndefined();
    expect(svc.getStatus().error).toBeTruthy();
    await expect(svc.run({ kind: 'segments' } as unknown as Action)).resolves.toBeUndefined();
    await expect(svc.run({ kind: 'sequence' } as unknown as Action)).resolves.toBeUndefined();
    await expect(svc.setColor(undefined as unknown as RGB)).resolves.toBeUndefined();

    const runner = fakeRunner(true);
    runner.play.mockRejectedValue(new Error('Program crashed'));
    registerProgramRunner(runner);
    await expect(svc.run({ kind: 'runProgram', programId: 'builtin-aurora' })).resolves.toBeUndefined();
    expect(svc.getStatus().error).toBe('Program crashed');
  });

  test('a bad step in a sequence is reported and the other steps still run', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { svc, log } = await lampWith();
    log.length = 0;
    const errors: (string | null)[] = [];
    svc.subscribeStatus(() => errors.push(svc.getStatus().error));

    await svc.run({
      kind: 'sequence',
      steps: [{ kind: 'segments' } as unknown as PrimitiveAction, { kind: 'gradient', on: true }],
    });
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
