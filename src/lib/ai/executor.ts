/**
 * Executes the actions of an AssistantTurn in order and reports one result per action.
 * Never throws: a failing action becomes { ok: false, error } and the next actions still run.
 * The turn's lamp and player calls run one after another, never overlapping, starting at least
 * LAMP_CALL_GAP_MS apart (flash safety), and stop once the user takes the lamp over (see lampQueue).
 */
import { normalizeProgram } from '../engine/normalize';
import { player, type Player } from '../engine/player';
import type { LightProgram } from '../engine/program';
import { newId } from '../ids';
import { describeAction, type Action } from '../lamp/actions';
import { lamp, type LampService, type RunOutcome } from '../lamp/service';
import type { Panel } from '../panels/panel';
import { useAppStore, type AppStore } from '../store/store';
import type { ChatActionResult } from '../store/types';
import type { AssistantAction, AssistantTurn } from './schema';

export interface ExecutorDeps {
  /** `run` may resolve void (a fake); a RunOutcome with ok:false fails the action's chip. */
  lamp: Pick<LampService, 'subscribeTakeover'> & { run(action: Action): Promise<RunOutcome | void> };
  getStore(): AppStore;
  player: Pick<Player, 'play'>;
  normalize: typeof normalizeProgram;
  newId(prefix: string): string;
  now(): number;
}

/** Built-in programs (engine/builtins.ts) have ids with this prefix; the AI never changes or deletes them. */
const BUILTIN_PREFIX = 'builtin-';

/**
 * Longest a turn waits for one lamp or player call (counted from when the call is queued). Longer work
 * (a long sequence, a lamp that stopped answering) keeps running in the background and the lamp
 * service reports its errors in the status.
 */
const LAMP_WAIT_MS = 2000;

/** Photosensitivity floor: consecutive lamp / player calls of one turn start at least this far apart. */
const LAMP_CALL_GAP_MS = 250;

/** Reported for the lamp / player calls a turn skips after the user took the lamp over. */
const SKIPPED = 'Skipped: you changed the lamp.';

type ActionOf<T extends AssistantAction['type']> = Extract<AssistantAction, { type: T }>;

interface LampQueue {
  /**
   * Queues a lamp or player call; resolves when it settled, or after LAMP_WAIT_MS at the latest.
   * Rejects with SKIPPED (without calling) once the user took the lamp over during the turn.
   */
  run<T>(call: () => Promise<T>): Promise<T | undefined>;
  /** No more calls will be queued: stops listening for takeovers once the queued ones settled. */
  close(): void;
}

/** deps defaults to the app singletons. */
export async function executeAssistantTurn(
  turn: AssistantTurn,
  deps: ExecutorDeps = appDeps(),
): Promise<ChatActionResult[]> {
  const queue = lampQueue(deps.lamp);
  const results: ChatActionResult[] = [];
  try {
    for (const action of turn.actions) {
      try {
        results.push(await execute(action, deps, queue));
      } catch (e) {
        results.push(failed(action, e instanceof Error ? e.message : String(e)));
      }
    }
  } finally {
    queue.close();
  }
  return results;
}

/** The app singletons, looked up when a turn runs (never at import). */
function appDeps(): ExecutorDeps {
  return {
    lamp,
    getStore: () => useAppStore.getState(),
    player,
    normalize: normalizeProgram,
    newId,
    now: () => Date.now(),
  };
}

async function execute(a: AssistantAction, deps: ExecutorDeps, queue: LampQueue): Promise<ChatActionResult> {
  switch (a.type) {
    case 'applyNow': {
      // The lamp's own outcome (bad input: an unknown colour, scene or program) makes the chip fail
      // with its reason; the turn goes on. Work still running after LAMP_WAIT_MS counts as ok here:
      // the lamp service reports anything that goes wrong later in its status.
      const outcome = await queue.run(() => deps.lamp.run(a.action));
      if (outcome && !outcome.ok) return failed(a, outcome.error ?? 'The lamp did not take it.');
      return { type: a.type, label: applyLabel(a), ok: true };
    }
    case 'saveProgram':
      return saveProgram(a, deps, queue);
    case 'savePanel':
      return savePanel(a, deps);
    case 'saveFavorite': {
      const id = deps.newId('fav');
      deps.getStore().addFavorite({ id, name: a.name, emoji: a.emoji, action: a.action, createdAt: deps.now() });
      return { type: a.type, label: `Saved favorite ${a.name}`, ok: true, refId: id };
    }
    case 'fileIdea': {
      const id = deps.newId('idea');
      deps
        .getStore()
        .addIdea({ id, title: a.title, details: a.details, createdAt: deps.now(), status: 'new', source: 'ai' });
      return { type: a.type, label: `Saved idea ${a.title}`, ok: true, refId: id };
    }
    case 'deleteItem':
      return deleteItem(a, deps);
  }
}

async function saveProgram(
  a: ActionOf<'saveProgram'>,
  deps: ExecutorDeps,
  queue: LampQueue,
): Promise<ChatActionResult> {
  const { program: spec } = deps.normalize(a.program);
  const replaced = isBuiltinId(a.replacesProgramId)
    ? undefined
    : deps.getStore().programs.find((p) => p.id === a.replacesProgramId);
  const program: LightProgram = { ...spec, ...stamp(replaced, 'prog', deps) };
  deps.getStore().addProgram(program);
  const result: ChatActionResult = {
    type: a.type,
    label: `Saved program ${program.name}`,
    ok: true,
    refId: program.id,
  };
  if (a.runNow) {
    try {
      await queue.run(() => deps.player.play(program));
    } catch (e) {
      // Saved all the same: the result keeps its id and says why it did not start.
      if (!isSkipped(e)) throw e;
      return { ...result, ok: false, error: SKIPPED };
    }
  }
  return result;
}

function isSkipped(e: unknown): boolean {
  return e instanceof Error && e.message === SKIPPED;
}

function savePanel(a: ActionOf<'savePanel'>, deps: ExecutorDeps): ChatActionResult {
  const replaced = deps.getStore().panels.find((p) => p.id === a.replacesPanelId);
  const panel: Panel = { ...a.panel, ...stamp(replaced, 'panel', deps) };
  deps.getStore().addPanel(panel);
  return { type: a.type, label: `Saved panel ${panel.name}`, ok: true, refId: panel.id, autoOpen: a.openNow };
}

function deleteItem(a: ActionOf<'deleteItem'>, deps: ExecutorDeps): ChatActionResult {
  if (a.itemType === 'program' && isBuiltinId(a.id)) return failed(a, "Built-in programs can't be deleted.");
  const { items, remove } = collection(deps.getStore(), a.itemType);
  const item = items.find((i) => i.id === a.id);
  if (!item) return failed(a, 'Not found.');
  remove(a.id);
  return { type: a.type, label: `Deleted ${a.itemType} ${item.name}`, ok: true };
}

type Stamp = { id: string; createdBy?: 'ai' | 'user' | 'builtin'; createdAt?: number; updatedAt?: number };

/** Keeps the id and creation info of the item being replaced, or starts new ones; updatedAt is now. */
function stamp(replaced: Stamp | undefined, prefix: string, deps: ExecutorDeps): Stamp {
  const now = deps.now();
  return {
    id: replaced?.id ?? deps.newId(prefix),
    createdBy: replaced?.createdBy ?? 'ai',
    createdAt: replaced?.createdAt ?? now,
    updatedAt: now,
  };
}

function isBuiltinId(id: string | undefined): boolean {
  return id?.startsWith(BUILTIN_PREFIX) ?? false;
}

function collection(
  store: AppStore,
  type: ActionOf<'deleteItem'>['itemType'],
): { items: { id: string; name: string }[]; remove(id: string): void } {
  switch (type) {
    case 'program':
      return { items: store.programs, remove: (id) => store.deleteProgram(id) };
    case 'panel':
      return { items: store.panels, remove: (id) => store.deletePanel(id) };
    case 'favorite':
      return { items: store.favorites, remove: (id) => store.deleteFavorite(id) };
  }
}

/** The AI's chip label, or a description of the action when the label is blank. */
function applyLabel(a: ActionOf<'applyNow'>): string {
  return a.label.trim() || describeAction(a.action);
}

function failed(a: AssistantAction, error: string): ChatActionResult {
  return { type: a.type, label: failedLabel(a), ok: false, error };
}

/** What a failed action tried to do, e.g. "Save program Sunset". */
function failedLabel(a: AssistantAction): string {
  switch (a.type) {
    case 'applyNow':
      return applyLabel(a);
    case 'saveProgram':
      return `Save program ${a.program.name}`;
    case 'savePanel':
      return `Save panel ${a.panel.name}`;
    case 'saveFavorite':
      return `Save favorite ${a.name}`;
    case 'fileIdea':
      return `Save idea ${a.title}`;
    case 'deleteItem':
      return `Delete ${a.itemType}`;
  }
}

/**
 * One queue per turn: call k+1 starts only after call k settled (resolved or rejected) and at least
 * LAMP_CALL_GAP_MS after call k started, so a long sequence is never overlapped by the next action's
 * lamp change or program start and the lamp never changes faster than the flash rule allows. Each
 * caller still waits for its own call at most LAMP_WAIT_MS, so a hung lamp never holds up the turn.
 *
 * Takeover: while the turn's calls run, a manual control by the user (lamp.subscribeTakeover) marks
 * the turn taken over and every call not yet started is skipped, so the AI never overrides the tap.
 * A takeover fired from the synchronous part of the turn's own call (the lamp service takes over for
 * a color or scene the AI itself asked for) is not the user's.
 */
function lampQueue(lamp: Pick<LampService, 'subscribeTakeover'>): LampQueue {
  let previous: Promise<void> = Promise.resolve();
  let lastStartedAt: number | null = null;
  let takenOver = false;
  let inOwnCall = false;
  const unsubscribe = lamp.subscribeTakeover(() => {
    if (!inOwnCall) takenOver = true;
  });
  const start = async <T>(call: () => Promise<T>): Promise<T> => {
    if (takenOver) throw new Error(SKIPPED);
    if (lastStartedAt !== null) {
      const gap = LAMP_CALL_GAP_MS - (Date.now() - lastStartedAt);
      if (gap > 0) await sleep(gap);
      if (takenOver) throw new Error(SKIPPED);
    }
    lastStartedAt = Date.now();
    inOwnCall = true; // only for the synchronous part: a takeover later in the call is the user's
    let work: Promise<T>;
    try {
      work = call();
    } finally {
      inOwnCall = false;
    }
    return work;
  };
  return {
    run(call) {
      const work = previous.then(() => start(call));
      previous = work.then(
        () => {},
        () => {},
      ); // later calls run even when this one fails
      return waitBriefly(work);
    },
    close() {
      void previous.then(unsubscribe);
    },
  };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Waits for lamp/player work for at most LAMP_WAIT_MS: resolves its result, or undefined when time
 * is up first; rejects only if it fails within that time. A later failure is handled by the race
 * (no unhandled rejection) and is the lamp service's to report.
 */
async function waitBriefly<T>(work: Promise<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeUp = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), LAMP_WAIT_MS);
  });
  try {
    return await Promise.race([work, timeUp]);
  } finally {
    clearTimeout(timer);
  }
}
