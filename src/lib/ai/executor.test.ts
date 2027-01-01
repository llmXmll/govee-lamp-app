import { BUILTIN_PROGRAMS } from '../engine/builtins';
import { createProgramRunner, IDLE_PLAYER_STATE, type Player } from '../engine/player';
import type { LightProgram, ProgramSpec } from '../engine/program';
import { createDemoTransport } from '../govee/demo';
import { createLampService, registerProgramRunner, type RunOutcome } from '../lamp/service';
import type { Action, Favorite } from '../lamp/actions';
import type { Panel, PanelSpec } from '../panels/panel';
import { INITIAL_DATA, type AppActions, type AppStore } from '../store/store';
import type { AppData } from '../store/types';
import { executeAssistantTurn, type ExecutorDeps } from './executor';
import type { AssistantAction, AssistantTurn } from './schema';

const NOW = 1_764_600_000_000;

const SPEC: ProgramSpec = {
  name: 'Sunset Drift',
  emoji: '🌅',
  kind: 'animated',
  layers: [{ effect: 'gradient', colors: ['#ff5e3a', '#ffb547'], speed: 20 }],
};

const PANEL_SPEC: PanelSpec = {
  name: 'Movie Night',
  sections: [{ widgets: [{ type: 'button', label: 'Dim', action: { kind: 'brightness', value: 20 } }] }],
};

const RED: Action = { kind: 'color', color: 'red' };

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  return list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item];
}

/** In-memory stand-in for useAppStore: every getStore() is a fresh snapshot, like getState(). */
function createFakeStore(seed: Partial<AppData> = {}, overrides: Partial<AppActions> = {}) {
  let data: AppData = { ...INITIAL_DATA, ...seed };
  const update = (patch: Partial<AppData>) => {
    data = { ...data, ...patch };
  };
  const actions: Partial<AppActions> = {
    addProgram: (p) => update({ programs: upsert(data.programs, p) }),
    deleteProgram: (id) => update({ programs: data.programs.filter((p) => p.id !== id) }),
    addPanel: (p) => update({ panels: upsert(data.panels, p) }),
    deletePanel: (id) => update({ panels: data.panels.filter((p) => p.id !== id) }),
    addFavorite: (f) => update({ favorites: upsert(data.favorites, f) }),
    deleteFavorite: (id) => update({ favorites: data.favorites.filter((f) => f.id !== id) }),
    addIdea: (i) => update({ ideas: upsert(data.ideas, i) }),
    ...overrides,
  };
  return {
    getStore: () => ({ ...data, ...actions }) as AppStore,
    get data() {
      return data;
    },
  };
}

/** A fake lamp service: `run` as given, plus takeover listeners the test fires with takeOver(). */
function fakeLamp(run: (action: Action) => Promise<RunOutcome | void>) {
  const listeners = new Set<() => void>();
  return {
    run,
    subscribeTakeover: jest.fn((fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    }),
    /** The user changes the lamp by hand (a manual control's synchronous takeover path). */
    takeOver() {
      for (const fn of [...listeners]) fn();
    },
    listenerCount: () => listeners.size,
  };
}

/** Recording lamp and player, counter ids per prefix ("prog-1", "fav-1", ...), a fixed clock. */
function createDeps(store = createFakeStore(), overrides: Partial<ExecutorDeps> = {}) {
  const counts = new Map<string, number>();
  const lamp = {
    ...fakeLamp(jest.fn(async (_action: Action) => {})),
    run: jest.fn(async (_action: Action): Promise<RunOutcome | void> => {}),
  };
  const player = { play: jest.fn(async (_program: LightProgram) => {}) };
  const deps: ExecutorDeps = {
    lamp,
    getStore: store.getStore,
    player,
    normalize: (input: unknown) => ({ program: input as ProgramSpec, warnings: [] }),
    newId: (prefix: string) => {
      const n = (counts.get(prefix) ?? 0) + 1;
      counts.set(prefix, n);
      return `${prefix}-${n}`;
    },
    now: () => NOW,
    ...overrides,
  };
  return { deps, lamp, player };
}

const turn = (...actions: AssistantAction[]): AssistantTurn => ({ reply: 'Done.', actions });

describe('applyNow', () => {
  test('applyNow -> lamp.run(action); result {type, label, ok:true}', async () => {
    const { deps, lamp } = createDeps();
    const action: Action = { kind: 'white', kelvin: 2700 };

    const results = await executeAssistantTurn(turn({ type: 'applyNow', label: 'Warm white', action }), deps);

    expect(lamp.run).toHaveBeenCalledWith(action);
    expect(results).toEqual([{ type: 'applyNow', label: 'Warm white', ok: true }]);
  });

  test('a lamp outcome {ok:false, error} becomes a failed chip with that reason; the rest of the turn still runs', async () => {
    const store = createFakeStore();
    const { deps, lamp } = createDeps(store);
    lamp.run.mockImplementation(async (action: Action) =>
      action.kind === 'color' ? { ok: false, error: 'Unknown color "banana".' } : { ok: true },
    );

    const results = await executeAssistantTurn(
      turn(
        { type: 'applyNow', label: 'Banana', action: { kind: 'color', color: 'banana' } },
        { type: 'applyNow', label: 'Half', action: { kind: 'brightness', value: 50 } },
        { type: 'saveFavorite', name: 'Half', emoji: '', action: { kind: 'brightness', value: 50 } },
      ),
      deps,
    );

    expect(lamp.run).toHaveBeenCalledTimes(2);
    expect(results).toEqual([
      { type: 'applyNow', label: 'Banana', ok: false, error: 'Unknown color "banana".' },
      { type: 'applyNow', label: 'Half', ok: true },
      { type: 'saveFavorite', label: 'Saved favorite Half', ok: true, refId: 'fav-1' },
    ]);
  });

  test('the final review repro on the real lamp service (demo transport): banana, an unknown program and an unknown scene fail with reasons; brightness 50 succeeds; the chips keep their errors', async () => {
    const demo = createDemoTransport({ latencyMs: 0 });
    await demo.connect();
    const svc = createLampService();
    await svc.setTransport(demo, 'Test lamp');
    const player: Player = {
      play: jest.fn(async () => {}),
      stop: jest.fn(),
      setParam: jest.fn(),
      getState: () => IDLE_PLAYER_STATE,
      subscribe: () => () => {},
      onFrame: () => () => {},
      nativeStart: () => null,
    };
    registerProgramRunner(createProgramRunner(player, (id) => BUILTIN_PROGRAMS.find((p) => p.id === id), svc));
    try {
      const { deps } = createDeps(createFakeStore(), { lamp: svc });
      const results = await executeAssistantTurn(
        turn(
          { type: 'applyNow', label: 'Banana', action: { kind: 'color', color: 'banana' } },
          { type: 'applyNow', label: 'Run program', action: { kind: 'runProgram', programId: 'nope' } },
          { type: 'applyNow', label: 'Scene', action: { kind: 'scene', code: 999999 } },
          { type: 'applyNow', label: 'Half', action: { kind: 'brightness', value: 50 } },
        ),
        deps,
      );

      expect(results.map((r) => r.ok)).toEqual([false, false, false, true]);
      expect(results[0].error).toMatch(/banana/);
      expect(results[1].error).toMatch(/Program not found/);
      expect(results[2].error).toMatch(/999999/);
      expect(results[3].error).toBeUndefined();
      expect(player.play).not.toHaveBeenCalled();
      expect(svc.getState().brightness).toBe(50);
    } finally {
      registerProgramRunner(null);
    }
  }, 10_000);

  test('a blank label falls back to a description of the action', async () => {
    const { deps } = createDeps();

    const results = await executeAssistantTurn(
      turn({ type: 'applyNow', label: '  ', action: { kind: 'white', kelvin: 2700 } }),
      deps,
    );

    expect(results[0].label).toBe('White 2700K');
  });
});

describe('saveProgram', () => {
  test('saveProgram -> normalized, id newId("prog"), createdBy "ai", saved; runNow plays it; label "Saved program <name>"; refId', async () => {
    const store = createFakeStore();
    const normalize = jest.fn((input: unknown) => ({
      program: { ...(input as ProgramSpec), brightness: 100 },
      warnings: ['brightness clamped to 100'],
    }));
    const { deps, player } = createDeps(store, { normalize });

    const results = await executeAssistantTurn(
      turn({ type: 'saveProgram', program: { ...SPEC, brightness: 500 }, runNow: true }),
      deps,
    );

    const saved: LightProgram = {
      ...SPEC,
      brightness: 100,
      id: 'prog-1',
      createdBy: 'ai',
      createdAt: NOW,
      updatedAt: NOW,
    };
    expect(normalize).toHaveBeenCalledWith({ ...SPEC, brightness: 500 });
    expect(store.data.programs).toEqual([saved]);
    expect(player.play).toHaveBeenCalledWith(saved);
    expect(results).toEqual([{ type: 'saveProgram', label: 'Saved program Sunset Drift', ok: true, refId: 'prog-1' }]);
  });

  test('runNow false only saves', async () => {
    const store = createFakeStore();
    const { deps, player } = createDeps(store);

    await executeAssistantTurn(turn({ type: 'saveProgram', program: SPEC, runNow: false }), deps);

    expect(store.data.programs).toHaveLength(1);
    expect(player.play).not.toHaveBeenCalled();
  });

  test('saveProgram with replacesProgramId of a user program keeps that id', async () => {
    const old: LightProgram = { ...SPEC, name: 'Old Sunset', id: 'prog-old', createdBy: 'user', createdAt: 5 };
    const other: LightProgram = { ...SPEC, name: 'Other', id: 'prog-other' };
    const store = createFakeStore({ programs: [old, other] });
    const { deps } = createDeps(store);

    const results = await executeAssistantTurn(
      turn({
        type: 'saveProgram',
        program: { ...SPEC, name: 'Slow Sunset' },
        runNow: false,
        replacesProgramId: 'prog-old',
      }),
      deps,
    );

    expect(store.data.programs).toEqual([
      { ...SPEC, name: 'Slow Sunset', id: 'prog-old', createdBy: 'user', createdAt: 5, updatedAt: NOW },
      other,
    ]);
    expect(results).toEqual([{ type: 'saveProgram', label: 'Saved program Slow Sunset', ok: true, refId: 'prog-old' }]);
  });

  test('saveProgram with replacesProgramId of a builtin saves a copy with a new id', async () => {
    // Built-ins live outside the store; even a stored entry with a built-in id (an import) stays untouched.
    const stored: LightProgram = { ...SPEC, name: 'Rainbow Flow', id: 'builtin-rainbow-flow', createdBy: 'builtin' };
    const store = createFakeStore({ programs: [stored] });
    const { deps } = createDeps(store);

    const results = await executeAssistantTurn(
      turn({
        type: 'saveProgram',
        program: { ...SPEC, name: 'Slow Rainbow' },
        runNow: false,
        replacesProgramId: 'builtin-rainbow-flow',
      }),
      deps,
    );

    expect(store.data.programs).toEqual([
      stored,
      { ...SPEC, name: 'Slow Rainbow', id: 'prog-1', createdBy: 'ai', createdAt: NOW, updatedAt: NOW },
    ]);
    expect(results[0].refId).toBe('prog-1');
  });

  test('an unknown replacesProgramId saves a new program', async () => {
    const store = createFakeStore();
    const { deps } = createDeps(store);

    await executeAssistantTurn(
      turn({ type: 'saveProgram', program: SPEC, runNow: false, replacesProgramId: 'prog-made-up' }),
      deps,
    );

    expect(store.data.programs.map((p) => p.id)).toEqual(['prog-1']);
  });
});

describe('savePanel', () => {
  test('savePanel -> newId("panel") saved; openNow -> autoOpen true', async () => {
    const store = createFakeStore();
    const { deps } = createDeps(store);

    const results = await executeAssistantTurn(turn({ type: 'savePanel', panel: PANEL_SPEC, openNow: true }), deps);

    expect(store.data.panels).toEqual([
      { ...PANEL_SPEC, id: 'panel-1', createdBy: 'ai', createdAt: NOW, updatedAt: NOW },
    ]);
    expect(results).toEqual([
      { type: 'savePanel', label: 'Saved panel Movie Night', ok: true, refId: 'panel-1', autoOpen: true },
    ]);
  });

  test('replacesPanelId reused when it exists, a new id otherwise; no autoOpen without openNow', async () => {
    const old: Panel = { ...PANEL_SPEC, name: 'Old remote', id: 'panel-old', createdBy: 'user', createdAt: 5 };
    const store = createFakeStore({ panels: [old] });
    const { deps } = createDeps(store);

    const results = await executeAssistantTurn(
      turn(
        { type: 'savePanel', panel: PANEL_SPEC, openNow: false, replacesPanelId: 'panel-old' },
        { type: 'savePanel', panel: { ...PANEL_SPEC, name: 'Party' }, openNow: false, replacesPanelId: 'panel-gone' },
      ),
      deps,
    );

    expect(store.data.panels).toEqual([
      { ...PANEL_SPEC, id: 'panel-old', createdBy: 'user', createdAt: 5, updatedAt: NOW },
      { ...PANEL_SPEC, name: 'Party', id: 'panel-1', createdBy: 'ai', createdAt: NOW, updatedAt: NOW },
    ]);
    expect(results.map((r) => [r.refId, r.autoOpen ?? false])).toEqual([
      ['panel-old', false],
      ['panel-1', false],
    ]);
  });
});

test('saveFavorite -> newId("fav") saved with createdAt', async () => {
  const store = createFakeStore();
  const { deps, lamp } = createDeps(store);
  const action: Action = { kind: 'scene', code: 9, name: 'Sunrise' };

  const results = await executeAssistantTurn(
    turn({ type: 'saveFavorite', name: 'Morning', emoji: '☀️', action }),
    deps,
  );

  const favorite: Favorite = { id: 'fav-1', name: 'Morning', emoji: '☀️', action, createdAt: NOW };
  expect(store.data.favorites).toEqual([favorite]);
  expect(lamp.run).not.toHaveBeenCalled();
  expect(results).toEqual([{ type: 'saveFavorite', label: 'Saved favorite Morning', ok: true, refId: 'fav-1' }]);
});

test('fileIdea -> idea {status:"new", source:"ai"}', async () => {
  const store = createFakeStore();
  const { deps } = createDeps(store);

  const results = await executeAssistantTurn(
    turn({ type: 'fileIdea', title: 'Sunrise alarm', details: 'Fade the lamp in at a set wake-up time.' }),
    deps,
  );

  expect(store.data.ideas).toEqual([
    {
      id: 'idea-1',
      title: 'Sunrise alarm',
      details: 'Fade the lamp in at a set wake-up time.',
      createdAt: NOW,
      status: 'new',
      source: 'ai',
    },
  ]);
  expect(results).toEqual([{ type: 'fileIdea', label: 'Saved idea Sunrise alarm', ok: true, refId: 'idea-1' }]);
});

describe('deleteItem program/panel/favorite by id; builtin -> ok:false "Built-in programs can\'t be deleted."; unknown id -> ok:false "Not found."', () => {
  test('deletes a program, a panel and a favorite by id', async () => {
    const keep: LightProgram = { ...SPEC, name: 'Keep', id: 'prog-b' };
    const store = createFakeStore({
      programs: [{ ...SPEC, id: 'prog-a' }, keep],
      panels: [{ ...PANEL_SPEC, id: 'panel-a' }],
      favorites: [{ id: 'fav-a', name: 'Reading', action: { kind: 'white', kelvin: 4000 } }],
    });
    const { deps } = createDeps(store);

    const results = await executeAssistantTurn(
      turn(
        { type: 'deleteItem', itemType: 'program', id: 'prog-a' },
        { type: 'deleteItem', itemType: 'panel', id: 'panel-a' },
        { type: 'deleteItem', itemType: 'favorite', id: 'fav-a' },
      ),
      deps,
    );

    expect(store.data.programs).toEqual([keep]);
    expect(store.data.panels).toEqual([]);
    expect(store.data.favorites).toEqual([]);
    expect(results).toEqual([
      { type: 'deleteItem', label: 'Deleted program Sunset Drift', ok: true },
      { type: 'deleteItem', label: 'Deleted panel Movie Night', ok: true },
      { type: 'deleteItem', label: 'Deleted favorite Reading', ok: true },
    ]);
  });

  test('a built-in program -> ok:false "Built-in programs can\'t be deleted."', async () => {
    const { deps } = createDeps();

    const results = await executeAssistantTurn(
      turn({ type: 'deleteItem', itemType: 'program', id: 'builtin-rainbow-flow' }),
      deps,
    );

    expect(results).toEqual([
      { type: 'deleteItem', label: 'Delete program', ok: false, error: "Built-in programs can't be deleted." },
    ]);
  });

  test('an unknown id (or an id of another item type) -> ok:false "Not found." and nothing changes', async () => {
    const programs: LightProgram[] = [{ ...SPEC, id: 'prog-a' }];
    const store = createFakeStore({ programs });
    const { deps } = createDeps(store);

    const results = await executeAssistantTurn(
      turn(
        { type: 'deleteItem', itemType: 'program', id: 'prog-nope' },
        { type: 'deleteItem', itemType: 'panel', id: 'prog-a' },
      ),
      deps,
    );

    expect(results).toEqual([
      { type: 'deleteItem', label: 'Delete program', ok: false, error: 'Not found.' },
      { type: 'deleteItem', label: 'Delete panel', ok: false, error: 'Not found.' },
    ]);
    expect(store.data.programs).toEqual(programs);
  });
});

test('one failing action does not stop the next ones', async () => {
  const store = createFakeStore(
    {},
    {
      addPanel: () => {
        throw new Error('Storage is full');
      },
    },
  );
  const { deps } = createDeps(store, {
    lamp: fakeLamp(async () => {
      throw new Error('Lamp unplugged');
    }),
    normalize: () => {
      // Non-Error throws are reported too.
      throw 'Bad program';
    },
  });

  const results = await executeAssistantTurn(
    turn(
      { type: 'applyNow', label: 'Red', action: RED },
      { type: 'saveFavorite', name: 'Red', action: RED },
      { type: 'saveProgram', program: SPEC, runNow: true },
      { type: 'deleteItem', itemType: 'favorite', id: 'fav-nope' },
      { type: 'savePanel', panel: PANEL_SPEC, openNow: true },
      { type: 'fileIdea', title: 'Lamp alarm', details: 'Wake me up with light.' },
    ),
    deps,
  );

  expect(results).toEqual([
    { type: 'applyNow', label: 'Red', ok: false, error: 'Lamp unplugged' },
    { type: 'saveFavorite', label: 'Saved favorite Red', ok: true, refId: 'fav-1' },
    { type: 'saveProgram', label: 'Save program Sunset Drift', ok: false, error: 'Bad program' },
    { type: 'deleteItem', label: 'Delete favorite', ok: false, error: 'Not found.' },
    { type: 'savePanel', label: 'Save panel Movie Night', ok: false, error: 'Storage is full' },
    { type: 'fileIdea', label: 'Saved idea Lamp alarm', ok: true, refId: 'idea-1' },
  ]);
  expect(store.data.favorites).toHaveLength(1);
  expect(store.data.ideas).toHaveLength(1);
});

describe('lamp and player calls', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const FLASHES: Action = {
    kind: 'sequence',
    steps: [
      { kind: 'color', color: '#ff0000' },
      { kind: 'wait', ms: 500 },
      { kind: 'power', on: false },
      { kind: 'wait', ms: 500 },
    ],
    repeat: 3,
  };
  const WHITE: Action = { kind: 'white', kelvin: 2700 };

  /** Fake lamp that logs its calls: a sequence takes 3 s (then fails when asked to), anything else settles at once. */
  function slowSequenceLamp(log: string[], sequenceFails = false) {
    return fakeLamp((action: Action) => {
      log.push(`start ${action.kind}`);
      if (action.kind !== 'sequence') return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        setTimeout(() => {
          log.push(sequenceFails ? 'sequence failed' : 'sequence done');
          if (sequenceFails) reject(new Error('Lamp dropped off Wi-Fi'));
          else resolve();
        }, 3000);
      });
    });
  }

  test('lamp or player work that never settles does not hold up the rest of the turn', async () => {
    const store = createFakeStore();
    const never = () => new Promise<void>(() => {});
    const { deps } = createDeps(store, { lamp: fakeLamp(never), player: { play: never } });

    const pending = executeAssistantTurn(
      turn(
        { type: 'applyNow', label: 'Red', action: RED },
        { type: 'saveProgram', program: SPEC, runNow: true },
        { type: 'saveFavorite', name: 'Red', action: RED },
      ),
      deps,
    );
    await jest.advanceTimersByTimeAsync(10_000);

    await expect(pending).resolves.toEqual([
      { type: 'applyNow', label: 'Red', ok: true },
      { type: 'saveProgram', label: 'Saved program Sunset Drift', ok: true, refId: 'prog-1' },
      { type: 'saveFavorite', label: 'Saved favorite Red', ok: true, refId: 'fav-1' },
    ]);
    expect(store.data.favorites).toHaveLength(1);
  });

  test('[3 s sequence, white] -> white starts only after the sequence settled; the turn still resolves within 2 s per lamp action', async () => {
    const log: string[] = [];
    const { deps } = createDeps(undefined, { lamp: slowSequenceLamp(log) });
    let resolved = false;

    const pending = executeAssistantTurn(
      turn(
        { type: 'applyNow', label: 'Red flashes', action: FLASHES },
        { type: 'applyNow', label: 'Warm white', action: WHITE },
      ),
      deps,
    ).finally(() => {
      resolved = true;
    });

    await jest.advanceTimersByTimeAsync(2000);
    expect(log).toEqual(['start sequence']);
    await jest.advanceTimersByTimeAsync(1000);
    expect(log).toEqual(['start sequence', 'sequence done', 'start white']);
    await jest.advanceTimersByTimeAsync(1000); // 2 lamp actions x 2 s
    expect(resolved).toBe(true);
    await jest.advanceTimersByTimeAsync(0);
    await expect(pending).resolves.toEqual([
      { type: 'applyNow', label: 'Red flashes', ok: true },
      { type: 'applyNow', label: 'Warm white', ok: true },
    ]);
  });

  test('[3 s sequence, saveProgram runNow] -> the program is saved at once but plays only after the sequence settled', async () => {
    const log: string[] = [];
    const store = createFakeStore();
    const play = async (program: LightProgram) => {
      log.push(`play ${program.name}`);
    };
    const { deps } = createDeps(store, { lamp: slowSequenceLamp(log), player: { play } });

    const pending = executeAssistantTurn(
      turn(
        { type: 'applyNow', label: 'Red flashes', action: FLASHES },
        { type: 'saveProgram', program: SPEC, runNow: true },
      ),
      deps,
    );

    await jest.advanceTimersByTimeAsync(2000);
    expect(store.data.programs.map((p) => p.id)).toEqual(['prog-1']);
    expect(log).toEqual(['start sequence']);
    await jest.advanceTimersByTimeAsync(1000);
    expect(log).toEqual(['start sequence', 'sequence done', 'play Sunset Drift']);
    await expect(pending).resolves.toHaveLength(2);
  });

  test('a lamp call that fails does not stop the later ones, which still run in order (no unhandled rejection)', async () => {
    // Jest fails a test when a promise rejection goes unhandled, so passing also proves there is none.
    const log: string[] = [];
    const { deps } = createDeps(undefined, { lamp: slowSequenceLamp(log, true) });

    const pending = executeAssistantTurn(
      turn(
        { type: 'applyNow', label: 'Red', action: RED },
        { type: 'applyNow', label: 'Red flashes', action: FLASHES },
        { type: 'applyNow', label: 'Warm white', action: WHITE },
      ),
      deps,
    );
    await jest.advanceTimersByTimeAsync(6000);

    expect(log).toEqual(['start color', 'start sequence', 'sequence failed', 'start white']);
    await expect(pending).resolves.toEqual([
      { type: 'applyNow', label: 'Red', ok: true },
      // Still running when reported (after 2 s); its later failure is the lamp service's to show.
      { type: 'applyNow', label: 'Red flashes', ok: true },
      { type: 'applyNow', label: 'Warm white', ok: true },
    ]);
  });

  test('each turn has its own queue: a call still hanging from an earlier turn does not block the next turn', async () => {
    const log: string[] = [];
    const run = (action: Action) => {
      log.push(`start ${action.kind}`);
      return action.kind === 'sequence' ? new Promise<void>(() => {}) : Promise.resolve();
    };
    const { deps } = createDeps(undefined, { lamp: fakeLamp(run) });

    const first = executeAssistantTurn(turn({ type: 'applyNow', label: 'Red flashes', action: FLASHES }), deps);
    await jest.advanceTimersByTimeAsync(2000);
    await first;
    const second = executeAssistantTurn(turn({ type: 'applyNow', label: 'Warm white', action: WHITE }), deps);
    await jest.advanceTimersByTimeAsync(2000);

    expect(log).toEqual(['start sequence', 'start white']);
    await expect(second).resolves.toEqual([{ type: 'applyNow', label: 'Warm white', ok: true }]);
  });

  test('two lamp actions in one turn start at least 250 ms apart (fake timers); store-only actions are not delayed', async () => {
    const log: [string, number][] = [];
    const store = createFakeStore(
      {},
      {
        addFavorite: () => {
          log.push(['favorite', Date.now()]);
        },
      },
    );
    const lamp = fakeLamp(async (action: Action) => {
      log.push([action.kind, Date.now()]);
    });
    const play = async (program: LightProgram) => {
      log.push([`play ${program.name}`, Date.now()]);
    };
    const { deps } = createDeps(store, { lamp, player: { play } });
    const t0 = Date.now();

    const pending = executeAssistantTurn(
      turn(
        { type: 'applyNow', label: 'Red', action: RED },
        { type: 'saveFavorite', name: 'Red', action: RED },
        { type: 'applyNow', label: 'Warm white', action: WHITE },
        { type: 'saveProgram', program: SPEC, runNow: true },
      ),
      deps,
    );
    await jest.advanceTimersByTimeAsync(1000);

    expect(log).toEqual([
      ['color', t0],
      ['favorite', t0],
      ['white', t0 + 250],
      ['play Sunset Drift', t0 + 500],
    ]);
    await expect(pending).resolves.toHaveLength(4);
  });

  test('a takeover during a turn skips its remaining lamp and player calls ("Skipped: you changed the lamp."); store-only actions still run', async () => {
    const log: string[] = [];
    const store = createFakeStore();
    const lamp = slowSequenceLamp(log);
    const play = async (program: LightProgram) => {
      log.push(`play ${program.name}`);
    };
    const { deps } = createDeps(store, { lamp, player: { play } });

    const pending = executeAssistantTurn(
      turn(
        { type: 'applyNow', label: 'Red flashes', action: FLASHES },
        { type: 'applyNow', label: 'Warm white', action: WHITE },
        { type: 'saveFavorite', name: 'Red', action: RED },
        { type: 'saveProgram', program: SPEC, runNow: true },
        { type: 'fileIdea', title: 'Lamp alarm', details: 'Wake me up with light.' },
      ),
      deps,
    );
    await jest.advanceTimersByTimeAsync(1000);
    lamp.takeOver(); // the user taps a color while the sequence runs
    await jest.advanceTimersByTimeAsync(10_000);

    expect(log).toEqual(['start sequence', 'sequence done']);
    await expect(pending).resolves.toEqual([
      { type: 'applyNow', label: 'Red flashes', ok: true },
      { type: 'applyNow', label: 'Warm white', ok: false, error: 'Skipped: you changed the lamp.' },
      { type: 'saveFavorite', label: 'Saved favorite Red', ok: true, refId: 'fav-1' },
      { type: 'saveProgram', label: 'Saved program Sunset Drift', ok: false, error: 'Skipped: you changed the lamp.', refId: 'prog-1' },
      { type: 'fileIdea', label: 'Saved idea Lamp alarm', ok: true, refId: 'idea-1' },
    ]);
    expect(store.data.programs.map((p) => p.id)).toEqual(['prog-1']);
    expect(store.data.favorites).toHaveLength(1);
  });

  test('a takeover while the next lamp call waits in the queue skips it too', async () => {
    const log: string[] = [];
    const lamp = slowSequenceLamp(log);
    const { deps } = createDeps(undefined, { lamp });

    const pending = executeAssistantTurn(
      turn(
        { type: 'applyNow', label: 'Red flashes', action: FLASHES },
        { type: 'applyNow', label: 'Warm white', action: WHITE },
      ),
      deps,
    );
    await jest.advanceTimersByTimeAsync(2500); // the sequence's result is in (2 s cap); white is queued behind it
    lamp.takeOver();
    await jest.advanceTimersByTimeAsync(10_000);

    expect(log).toEqual(['start sequence', 'sequence done']);
    await expect(pending).resolves.toEqual([
      { type: 'applyNow', label: 'Red flashes', ok: true },
      { type: 'applyNow', label: 'Warm white', ok: false, error: 'Skipped: you changed the lamp.' },
    ]);
  });

  test("a takeover fired from inside the executor's own lamp or player call is not the user's", async () => {
    // Like the real service: a color or scene command fires the takeover synchronously, before its first await.
    const log: string[] = [];
    const lamp = fakeLamp(async (action: Action) => {
      log.push(`start ${action.kind}`);
    });
    const ownRun = lamp.run;
    lamp.run = (action: Action) => {
      lamp.takeOver();
      return ownRun(action);
    };
    const play = async (program: LightProgram) => {
      lamp.takeOver();
      log.push(`play ${program.name}`);
    };
    const { deps } = createDeps(undefined, { lamp, player: { play } });

    const pending = executeAssistantTurn(
      turn(
        { type: 'applyNow', label: 'Red', action: RED },
        { type: 'saveProgram', program: SPEC, runNow: true },
        { type: 'applyNow', label: 'Warm white', action: WHITE },
      ),
      deps,
    );
    await jest.advanceTimersByTimeAsync(1000);

    expect(log).toEqual(['start color', 'play Sunset Drift', 'start white']);
    await expect(pending).resolves.toEqual([
      { type: 'applyNow', label: 'Red', ok: true },
      { type: 'saveProgram', label: 'Saved program Sunset Drift', ok: true, refId: 'prog-1' },
      { type: 'applyNow', label: 'Warm white', ok: true },
    ]);
  });

  test("the executor listens for takeovers only while the turn's lamp calls run", async () => {
    const log: string[] = [];
    const lamp = slowSequenceLamp(log);
    const { deps } = createDeps(undefined, { lamp });

    await executeAssistantTurn(turn({ type: 'fileIdea', title: 'A', details: 'B' }), deps);
    expect(lamp.listenerCount()).toBe(0);

    const pending = executeAssistantTurn(turn({ type: 'applyNow', label: 'Red flashes', action: FLASHES }), deps);
    await jest.advanceTimersByTimeAsync(2500);
    await pending; // reported after the 2 s cap, the sequence still running
    expect(lamp.listenerCount()).toBe(1);
    await jest.advanceTimersByTimeAsync(1000);
    expect(lamp.listenerCount()).toBe(0);
  });

  test("a program started from the UI (player.play) during a turn skips the turn's remaining lamp calls; the turn's own saveProgram runNow does not", async () => {
    const log: string[] = [];
    const lamp = slowSequenceLamp(log);
    // Like the real player: play() cancels the sequence, which the service reports as a takeover.
    const play = async (program: LightProgram) => {
      lamp.takeOver();
      log.push(`play ${program.name}`);
    };
    const { deps } = createDeps(undefined, { lamp, player: { play } });

    const own = executeAssistantTurn(
      turn(
        { type: 'saveProgram', program: SPEC, runNow: true },
        { type: 'applyNow', label: 'Warm white', action: WHITE },
      ),
      deps,
    );
    await jest.advanceTimersByTimeAsync(1000);
    expect(log).toEqual(['play Sunset Drift', 'start white']);
    await expect(own).resolves.toEqual([
      { type: 'saveProgram', label: 'Saved program Sunset Drift', ok: true, refId: 'prog-1' },
      { type: 'applyNow', label: 'Warm white', ok: true },
    ]);

    log.length = 0;
    const taken = executeAssistantTurn(
      turn(
        { type: 'applyNow', label: 'Red flashes', action: FLASHES },
        { type: 'applyNow', label: 'Warm white', action: WHITE },
      ),
      deps,
    );
    await jest.advanceTimersByTimeAsync(1000);
    await play({ ...SPEC, id: 'prog-ui', name: 'Mine' }); // the user taps a program
    await jest.advanceTimersByTimeAsync(10_000);
    expect(log).toEqual(['start sequence', 'play Mine', 'sequence done']);
    await expect(taken).resolves.toEqual([
      { type: 'applyNow', label: 'Red flashes', ok: true },
      { type: 'applyNow', label: 'Warm white', ok: false, error: 'Skipped: you changed the lamp.' },
    ]);
  });

  test('a tap during the 250 ms gap before the next lamp call skips it', async () => {
    const log: string[] = [];
    const lamp = fakeLamp(async (action: Action) => {
      log.push(`start ${action.kind}`);
    });
    const { deps } = createDeps(undefined, { lamp });

    const pending = executeAssistantTurn(
      turn(
        { type: 'applyNow', label: 'Red', action: RED },
        { type: 'applyNow', label: 'Warm white', action: WHITE },
      ),
      deps,
    );
    await jest.advanceTimersByTimeAsync(100); // red started at once; white waits out the gap
    lamp.takeOver();
    await jest.advanceTimersByTimeAsync(1000);

    expect(log).toEqual(['start color']);
    await expect(pending).resolves.toEqual([
      { type: 'applyNow', label: 'Red', ok: true },
      { type: 'applyNow', label: 'Warm white', ok: false, error: 'Skipped: you changed the lamp.' },
    ]);
  });
});
