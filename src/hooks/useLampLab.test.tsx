import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { DEFAULT_CAPABILITIES, type LampCapabilities } from '@/lib/govee/capabilities';
import { isLanAvailable } from '@/lib/govee/discoveryApp';
import { LAB_ORDER, startLampLab, type LabProgress, type LampLabDeps, type LampLabRun } from '@/lib/govee/lampLab';
import { getLanClient, holdSuspend } from '@/lib/govee/lanShared';
import { vecBytes } from '@/lib/govee/vectors.testutil';
import { lamp, type ConnectionStatus } from '@/lib/lamp/service';
import { useAppStore } from '@/lib/store/store';
import { DEFAULT_CONNECTION, type LampLabProbeId, type LampLabResult } from '@/lib/store/types';

import { useLampLab } from './useLampLab';

const mockStopStreaming = jest.fn(async () => undefined);
const mockRest = jest.fn();

jest.mock('@/lib/govee/lanShared', () => ({ getLanClient: jest.fn(), holdSuspend: jest.fn() }));
jest.mock('@/lib/govee/discoveryApp', () => ({ isLanAvailable: jest.fn(() => true) }));
jest.mock('@/lib/govee/lampLab', () => ({
  ...jest.requireActual('@/lib/govee/lampLab'),
  startLampLab: jest.fn(),
}));
jest.mock('@/lib/lamp/service', () => {
  const statusListeners = new Set<() => void>();
  const takeoverListeners = new Set<() => void>();
  let status = { kind: 'lan', connected: true, connecting: false, error: null, detail: null };
  return {
    lamp: {
      profile: { marker: 'lamp.profile' },
      getTransport: jest.fn(() => ({ kind: 'lan', stopStreaming: mockStopStreaming, rest: mockRest })),
      getStatus: jest.fn(() => status),
      subscribeStatus: (fn: () => void) => {
        statusListeners.add(fn);
        return () => statusListeners.delete(fn);
      },
      setStatus: (patch: Record<string, unknown>) => {
        status = { ...status, ...patch };
        statusListeners.forEach((fn) => fn());
      },
      refresh: jest.fn(async () => undefined),
      run: jest.fn(async () => ({ ok: true })),
      cancelSequence: jest.fn(() => takeoverListeners.forEach((fn) => fn())),
      subscribeTakeover: jest.fn((fn: () => void) => {
        takeoverListeners.add(fn);
        return () => takeoverListeners.delete(fn);
      }),
    },
  };
});

const mockLamp = lamp as unknown as {
  profile: unknown;
  setStatus(patch: Partial<ConnectionStatus>): void;
  refresh: jest.Mock;
  run: jest.Mock;
  cancelSequence: jest.Mock;
  subscribeTakeover: jest.Mock;
};
const mockStart = startLampLab as jest.MockedFunction<typeof startLampLab>;
const mockLanAvailable = isLanAvailable as jest.MockedFunction<typeof isLanAvailable>;
const fakeClient = { marker: 'client' };

/** A controllable stand-in for a lampLab run: the test settles `result` and reads what the hook passed. */
type FakeRun = LampLabRun & {
  deps: LampLabDeps;
  probes: LampLabProbeId[] | undefined;
  finish(result: LampLabResult | null): void;
  fail(error: unknown): void;
  publish(p: Partial<LabProgress>): void;
  /** Aborted by `stop()`, like the real run's root controller; pass it to deps.ask/confirm. */
  signal: AbortSignal;
  settled: boolean;
};
let runs: FakeRun[];

function installFakeRun() {
  runs = [];
  mockStart.mockImplementation((deps, probes) => {
    let progress: LabProgress = { probe: 'latency', step: 'Finding the lamp', done: [], running: true };
    const listeners = new Set<(p: LabProgress) => void>();
    let resolve!: (r: LampLabResult | null) => void;
    let reject!: (e: unknown) => void;
    const result = new Promise<LampLabResult | null>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const ac = new AbortController();
    const run: FakeRun = {
      deps,
      probes,
      progress: () => progress,
      subscribe: (fn) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      stop: jest.fn(() => ac.abort()),
      result,
      signal: ac.signal,
      settled: false,
      finish: (r) => {
        run.settled = true;
        resolve(r);
      },
      fail: (e) => {
        run.settled = true;
        reject(e);
      },
      publish: (p) => {
        progress = { ...progress, ...p };
        listeners.forEach((fn) => fn(progress));
      },
    };
    runs.push(run);
    return run;
  });
}

const storedCaps: LampCapabilities = { ...DEFAULT_CAPABILITIES, maxFrameHz: 30 };

function fakeResult(maxFrameHz = 45): LampLabResult {
  return {
    startedAt: 1,
    finishedAt: 2,
    ip: '192.168.1.42',
    sku: 'H8076',
    firmware: null,
    probes: LAB_ORDER.map((id) => ({ id, status: 'ok', summary: 'fine', detail: '', data: {} })),
    capabilities: { ...DEFAULT_CAPABILITIES, maxFrameHz, measuredAt: 2 },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  installFakeRun();
  (getLanClient as jest.Mock).mockReturnValue(fakeClient);
  mockLanAvailable.mockReturnValue(true);
  mockLamp.setStatus({ kind: 'lan', connected: true });
  useAppStore.setState({ connection: { ...DEFAULT_CONNECTION, ip: '192.168.1.42' }, capabilities: storedCaps, lampLab: null });
});

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

afterEach(async () => {
  // the hook keeps one active run per app (module scope): end every unsettled fake run
  for (const run of runs) if (!run.settled) run.finish(null);
  await settle();
});

test('available is false on web / when the transport is not LAN; runAll then does nothing', async () => {
  mockLanAvailable.mockReturnValue(false);
  const { result, rerender } = await renderHook(() => useLampLab());
  expect(result.current.available).toBe(false);
  await act(() => result.current.runAll());
  expect(mockStart).not.toHaveBeenCalled();
  expect(mockLamp.cancelSequence).not.toHaveBeenCalled();

  mockLanAvailable.mockReturnValue(true);
  await act(async () => mockLamp.setStatus({ kind: 'cloud', connected: true }));
  await rerender(undefined);
  expect(result.current.available).toBe(false);
  await act(() => result.current.runAll());
  expect(mockStart).not.toHaveBeenCalled();

  await act(async () => mockLamp.setStatus({ kind: 'lan', connected: false }));
  expect(result.current.available).toBe(false);

  await act(async () => mockLamp.setStatus({ kind: 'lan', connected: true }));
  expect(result.current.available).toBe(true);
  expect(result.current.progress.running).toBe(false);
  expect(result.current.sheet).toBeNull();
  expect(result.current.frame).toBeNull();
});

test('runAll: cancelSequence called, startLampLab called with ip from the store, caps from the store, profile from lamp', async () => {
  const { result } = await renderHook(() => useLampLab());
  await act(() => result.current.runAll());

  expect(mockLamp.cancelSequence).toHaveBeenCalledTimes(1);
  expect(mockLamp.run).toHaveBeenCalledTimes(1);
  expect(mockLamp.run).toHaveBeenCalledWith({ kind: 'stopProgram' });
  expect(mockStopStreaming).toHaveBeenCalledTimes(1); // out of the DreamView channel before the probes talk to the lamp
  expect(mockRest).toHaveBeenCalledTimes(1); // and no keep-fresh frame of the old program lands mid-probe
  expect(mockRest.mock.invocationCallOrder[0]).toBeLessThan(mockStart.mock.invocationCallOrder[0]);
  expect(mockStart).toHaveBeenCalledTimes(1);
  const run = runs[0];
  expect(run.probes).toBeUndefined();
  expect(run.deps.ip).toBe('192.168.1.42');
  expect(run.deps.caps).toBe(storedCaps);
  expect(run.deps.profile).toBe(mockLamp.profile);
  expect(run.deps.client).toBe(fakeClient);
  expect(run.deps.vector('razer.arm')).toEqual(vecBytes('razer.arm'));
  expect(() => run.deps.vector('no.such.vector')).toThrow();
  expect(typeof run.deps.now()).toBe('number');
  expect(result.current.progress).toEqual({ probe: 'latency', step: 'Finding the lamp', done: [], running: true });

  // progress follows the run; a second runAll while running starts nothing new
  await act(() => run.publish({ probe: 'color', step: 'Reading the lamp' }));
  expect(result.current.progress.probe).toBe('color');
  await act(() => result.current.runAll());
  expect(mockStart).toHaveBeenCalledTimes(1);

  // frames reach the hero
  const frame = { colors: [], brightness: 100 };
  await act(() => run.deps.onFrame?.(frame));
  expect(result.current.frame).toBe(frame);
  await act(() => run.deps.onFrame?.(null));
  expect(result.current.frame).toBeNull();

  // between streams the hero shows the look the probe set; a streamed frame wins over it
  const look = { colors: [{ r: 255, g: 0, b: 0 }], brightness: 1 };
  await act(() => run.deps.onLook?.(look));
  expect(result.current.frame).toBe(look);
  await act(() => run.deps.onFrame?.(frame));
  expect(result.current.frame).toBe(frame);
  await act(() => run.deps.onFrame?.(null));
  expect(result.current.frame).toBe(look);

  // the run holds the socket open on the way to the background until its restore went out
  expect(holdSuspend).toHaveBeenCalledWith(run.result);

  // a finished run clears the hero
  await act(() => run.finish(null));
  expect(result.current.frame).toBeNull();
});

test('sleep waits ms on setTimeout and rejects on abort', async () => {
  jest.useFakeTimers();
  try {
    const { result } = await renderHook(() => useLampLab());
    await act(() => result.current.runAll());
    const { deps } = runs[0];

    let settled = false;
    const ok = deps.sleep(500, new AbortController().signal).then(() => {
      settled = true;
    });
    await jest.advanceTimersByTimeAsync(499);
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await ok;
    expect(settled).toBe(true);

    const ac = new AbortController();
    const aborted = deps.sleep(10_000, ac.signal);
    ac.abort();
    await expect(aborted).rejects.toBeDefined();
    await expect(deps.sleep(1, ac.signal)).rejects.toBeDefined(); // already aborted
  } finally {
    jest.useRealTimers();
  }
});

test('a question from deps.ask shows sheet.kind "question" with its text and answers; answer(1) resolves ask with 1 and clears the sheet', async () => {
  const { result } = await renderHook(() => useLampLab());
  await act(() => result.current.runAll());
  const { deps } = runs[0];

  let answered!: Promise<number>;
  await act(async () => {
    answered = deps.ask({ text: 'Is the whole lamp green?', answers: ['Yes', 'No'] }, new AbortController().signal);
  });
  const sheet = result.current.sheet;
  expect(sheet?.kind).toBe('question');
  if (sheet?.kind !== 'question') throw new Error('expected a question sheet');
  expect(sheet.text).toBe('Is the whole lamp green?');
  expect(sheet.answers).toEqual(['Yes', 'No']);

  await act(() => sheet.answer(1));
  await expect(answered).resolves.toBe(1);
  expect(result.current.sheet).toBeNull();
});

test('a confirm shows sheet.kind "confirm"; answer(false) resolves false', async () => {
  const { result } = await renderHook(() => useLampLab());
  await act(() => result.current.runAll());
  const { deps } = runs[0];

  let confirmed!: Promise<boolean>;
  await act(async () => {
    confirmed = deps.confirm('Arm streaming?', new AbortController().signal);
  });
  const sheet = result.current.sheet;
  expect(sheet?.kind).toBe('confirm');
  if (sheet?.kind !== 'confirm') throw new Error('expected a confirm sheet');
  expect(sheet.text).toBe('Arm streaming?');

  await act(() => sheet.answer(false));
  await expect(confirmed).resolves.toBe(false);
  expect(result.current.sheet).toBeNull();
});

test('ask and confirm reject on abort and clear the sheet (Stop mid-question)', async () => {
  const { result } = await renderHook(() => useLampLab());
  await act(() => result.current.runAll());
  const { deps } = runs[0];

  const ac = new AbortController();
  let asked!: Promise<number>;
  await act(async () => {
    asked = deps.ask({ text: 'Is the lamp blue now?', answers: ['Yes', 'No, still red'] }, ac.signal);
  });
  expect(result.current.sheet?.kind).toBe('question');
  await act(() => ac.abort());
  await expect(asked).rejects.toBeDefined();
  expect(result.current.sheet).toBeNull();

  const ac2 = new AbortController();
  let confirmed!: Promise<boolean>;
  await act(async () => {
    confirmed = deps.confirm('Arm streaming?', ac2.signal);
  });
  expect(result.current.sheet?.kind).toBe('confirm');
  await act(() => ac2.abort());
  await expect(confirmed).rejects.toBeDefined();
  expect(result.current.sheet).toBeNull();

  const ac3 = new AbortController();
  ac3.abort();
  let late!: Promise<number>;
  await act(async () => {
    late = deps.ask({ text: 'x', answers: ['a'] }, ac3.signal);
    late.catch(() => undefined);
  });
  await expect(late).rejects.toBeDefined();
  expect(result.current.sheet).toBeNull();
});

test('result -> setLampLab(result) and lamp.refresh(); last reflects store.lampLab', async () => {
  const { result } = await renderHook(() => useLampLab());
  expect(result.current.last).toBeNull();
  await act(() => result.current.runAll());
  const run = runs[0];
  await act(() => run.publish({ probe: null, step: '', running: false }));

  const r = fakeResult(45);
  run.finish(r);
  await settle();

  expect(useAppStore.getState().lampLab).toBe(r);
  expect(useAppStore.getState().capabilities).toBe(r.capabilities);
  expect(result.current.last).toBe(r);
  expect(mockLamp.refresh).toHaveBeenCalledTimes(1);
  expect(result.current.progress.running).toBe(false);

  // the run is over: a new runAll starts a new run
  await act(() => result.current.runAll());
  expect(mockStart).toHaveBeenCalledTimes(2);
});

test('result null (stopped) -> store unchanged', async () => {
  const previous = fakeResult(20);
  useAppStore.setState({ lampLab: previous, capabilities: previous.capabilities });
  const { result } = await renderHook(() => useLampLab());
  await act(() => result.current.runAll());
  const run = runs[0];

  await act(() => result.current.stop());
  expect(run.stop).toHaveBeenCalledTimes(1);
  await act(() => run.publish({ probe: null, step: 'Lamp stopped answering', running: false }));
  run.finish(null);
  await settle();

  expect(useAppStore.getState().lampLab).toBe(previous);
  expect(useAppStore.getState().capabilities).toBe(previous.capabilities);
  expect(result.current.last).toBe(previous);
  expect(mockLamp.refresh).not.toHaveBeenCalled();
  expect(result.current.progress.step).toBe('Lamp stopped answering');
  expect(result.current.progress.running).toBe(false);
});

test('a takeover during a run -> run.stop(); AppState background -> run.stop()', async () => {
  const listeners: ((s: string) => void)[] = [];
  const remove = jest.fn();
  // The preset's AppState.addEventListener is already a jest.fn, so spyOn returns that very mock and
  // mockRestore would wipe the preset's `{ remove }` implementation: save it and put it back instead.
  const spy = AppState.addEventListener as unknown as jest.Mock;
  const previous = spy.getMockImplementation();
  spy.mockImplementation(((_: string, fn: (s: string) => void) => {
    listeners.push(fn);
    return { remove };
  }) as never);

  const { result, unmount } = await renderHook(() => useLampLab());
  await act(() => result.current.runAll());
  const run = runs[0];
  expect(run.stop).not.toHaveBeenCalled(); // our own cancelSequence takeover did not stop the new run

  // another takeover (a program started from the UI)
  await act(() => mockLamp.cancelSequence());
  expect(run.stop).toHaveBeenCalledTimes(1);

  // AppState leaving 'active'
  await act(() => listeners.forEach((fn) => fn('inactive')));
  expect(run.stop).toHaveBeenCalledTimes(2);
  await act(() => listeners.forEach((fn) => fn('active')));
  expect(run.stop).toHaveBeenCalledTimes(2);
  await act(() => listeners.forEach((fn) => fn('background')));
  expect(run.stop).toHaveBeenCalledTimes(3);

  // unmount stops a running lab and drops the listeners
  await act(async () => unmount());
  expect(run.stop).toHaveBeenCalledTimes(4);
  expect(remove).toHaveBeenCalled();
  spy.mockImplementation(previous);
});

test('one run per app: a remounted hook cannot start while the previous run is still settling (restore window)', async () => {
  const first = await renderHook(() => useLampLab());
  await act(() => first.result.current.runAll());
  expect(mockStart).toHaveBeenCalledTimes(1);
  const run = runs[0];

  await act(async () => first.unmount());
  expect(run.stop).toHaveBeenCalledTimes(1); // the run is restoring the lamp now; its result is unsettled

  const second = await renderHook(() => useLampLab());
  await act(() => second.result.current.runAll());
  await act(() => second.result.current.runOne('latency'));
  expect(mockStart).toHaveBeenCalledTimes(1);
  expect(mockLamp.cancelSequence).toHaveBeenCalledTimes(1);

  run.finish(null);
  await settle();
  await act(() => second.result.current.runAll());
  expect(mockStart).toHaveBeenCalledTimes(2);
  expect(runs[1]).not.toBe(run);
});

test('a rejected result stores nothing and leaves progress not running', async () => {
  const { result } = await renderHook(() => useLampLab());
  await act(() => result.current.runAll());
  const run = runs[0];
  await act(() => run.publish({ probe: null, step: '', running: false }));

  run.fail(new Error('boom'));
  await settle();

  expect(useAppStore.getState().lampLab).toBeNull();
  expect(useAppStore.getState().capabilities).toBe(storedCaps);
  expect(mockLamp.refresh).not.toHaveBeenCalled();
  expect(result.current.progress.running).toBe(false);
  expect(result.current.sheet).toBeNull();

  await act(() => result.current.runAll()); // the failed run is gone: a new one can start
  expect(mockStart).toHaveBeenCalledTimes(2);
});

test('unmount with a sheet open stops the run; the pending ask rejects and nothing is logged', async () => {
  const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    const { result, unmount } = await renderHook(() => useLampLab());
    await act(() => result.current.runAll());
    const run = runs[0];
    let asked!: Promise<number>;
    await act(async () => {
      asked = run.deps.ask({ text: 'Is the whole lamp green?', answers: ['Yes', 'No'] }, run.signal);
      asked.catch(() => undefined);
    });
    expect(result.current.sheet?.kind).toBe('question');

    await act(async () => unmount());
    expect(run.stop).toHaveBeenCalled();
    await expect(asked).rejects.toBeDefined();
    run.finish(null);
    await settle();
    expect(errors).not.toHaveBeenCalled();
  } finally {
    errors.mockRestore();
  }
});

test('runOne("streaming") passes ["streaming"] to startLampLab', async () => {
  const { result } = await renderHook(() => useLampLab());
  await act(() => result.current.runOne('streaming'));
  expect(mockLamp.cancelSequence).toHaveBeenCalledTimes(1);
  expect(mockStart).toHaveBeenCalledTimes(1);
  expect(runs[0].probes).toEqual(['streaming']);
  expect(runs[0].deps.profile).toBe(mockLamp.profile);
});

test('runAll does nothing without a stored ip', async () => {
  useAppStore.setState({ connection: { ...DEFAULT_CONNECTION, ip: null } });
  const { result } = await renderHook(() => useLampLab());
  expect(result.current.available).toBe(true);
  await act(() => result.current.runAll());
  expect(mockStart).not.toHaveBeenCalled();
});
