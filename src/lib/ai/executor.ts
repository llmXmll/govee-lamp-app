/**
 * Executes the actions of an AssistantTurn in order and reports one result per action.
 * Never throws: a failing action becomes { ok: false, error } and the next actions still run.
 * The turn's lamp and player calls run one after another, never overlapping (see lampQueue).
 */
import { normalizeProgram } from '../engine/normalize';
import { player, type Player } from '../engine/player';
import type { LightProgram } from '../engine/program';
import { newId } from '../ids';
import { describeAction } from '../lamp/actions';
import { lamp, type LampService } from '../lamp/service';
import type { Panel } from '../panels/panel';
import { useAppStore, type AppStore } from '../store/store';
import type { ChatActionResult } from '../store/types';
import type { AssistantAction, AssistantTurn } from './schema';

export interface ExecutorDeps {
  lamp: Pick<LampService, 'run'>;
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

type ActionOf<T extends AssistantAction['type']> = Extract<AssistantAction, { type: T }>;

/** Queues a lamp or player call; resolves when it settled, or after LAMP_WAIT_MS at the latest. */
type LampQueue = (call: () => Promise<void>) => Promise<void>;

/** deps defaults to the app singletons. */
export async function executeAssistantTurn(
  turn: AssistantTurn,
  deps: ExecutorDeps = appDeps(),
): Promise<ChatActionResult[]> {
  const queue = lampQueue();
  const results: ChatActionResult[] = [];
  for (const action of turn.actions) {
    try {
      results.push(await execute(action, deps, queue));
    } catch (e) {
      results.push(failed(action, e instanceof Error ? e.message : String(e)));
    }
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
    case 'applyNow':
      await queue(() => deps.lamp.run(a.action));
      return { type: a.type, label: applyLabel(a), ok: true };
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
  if (a.runNow) await queue(() => deps.player.play(program));
  return { type: a.type, label: `Saved program ${program.name}`, ok: true, refId: program.id };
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
 * One queue per turn: call k+1 starts only after call k settled (resolved or rejected), so a long
 * sequence is never overlapped by the next action's lamp change or program start. Each caller still
 * waits for its own call at most LAMP_WAIT_MS, so a hung lamp never holds up the turn.
 */
function lampQueue(): LampQueue {
  let previous: Promise<void> = Promise.resolve();
  return (call) => {
    const work = previous.then(call);
    previous = work.catch(() => {}); // later calls run even when this one fails
    return waitBriefly(work);
  };
}

/**
 * Waits for lamp/player work for at most LAMP_WAIT_MS; rejects only if it fails within that time.
 * A later failure is handled by the race (no unhandled rejection) and is the lamp service's to report.
 */
async function waitBriefly(work: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeUp = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, LAMP_WAIT_MS);
  });
  try {
    await Promise.race([work, timeUp]);
  } finally {
    clearTimeout(timer);
  }
}
