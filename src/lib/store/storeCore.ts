/**
 * The app's data store, free of React Native and AsyncStorage so the Mac hub can run it in plain
 * Node: programs, panels, favorites, ideas, chat, settings, lamp connection. `createAppStore`
 * builds the zustand store over any `StateStorage` (persist key "lamp-studio"), or with none
 * (null: memory only). The app's instance over AsyncStorage is `useAppStore` in store.ts.
 * Secrets are NOT here (see secrets.ts).
 *
 * Data from disk or an import goes through `sanitize` (defaults for missing fields, bad items
 * dropped), so another app version's data loads and a bad import changes nothing.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import type { Mutate, StateCreator } from 'zustand/vanilla';
import type { ZodType } from 'zod';

import { LightProgramSchema, type LightProgram } from '../engine/program';
import { cleanEngineProfiles, cleanEngineValues } from '../engine/engineProfile';
import { INITIAL_CAPABILITIES, sanitizeCapabilities, upgradeUnmeasured, type LampCapabilities } from '../govee/capabilities';
import { FavoriteSchema, type Favorite } from '../lamp/actions';
import { PanelSchema, type Panel } from '../panels/panel';
import {
  DEFAULT_CONNECTION,
  DEFAULT_SETTINGS,
  MAX_FPS_RANGE,
  type AppData,
  type ChatActionResult,
  type ChatMessage,
  type Idea,
  type LampConnection,
  type LampLabProbeResult,
  type LampLabResult,
  type Settings,
} from './types';

/**
 * A run that leaves some stored probe untouched (a row re-run) is merged into the stored run: its
 * probes replace the stored entries of the same id (new ids are appended), its capabilities and
 * finishedAt become the run's, and the stored scan facts (ip, sku, firmware) stay unless the re-run
 * brought its own. A run that covers every stored probe, or the first run, replaces the run whole.
 */
export function mergeLampLab(prev: LampLabResult | null, result: LampLabResult): LampLabResult {
  if (!prev) return result;
  const ids = new Set(result.probes.map((p) => p.id));
  if (prev.probes.every((p) => ids.has(p.id))) return result;
  const probes = prev.probes.map((p) => result.probes.find((r) => r.id === p.id) ?? p);
  for (const r of result.probes) if (!prev.probes.some((p) => p.id === r.id)) probes.push(r);
  return {
    ...prev,
    finishedAt: result.finishedAt,
    ip: result.ip || prev.ip,
    sku: result.sku ?? prev.sku,
    firmware: result.firmware ?? prev.firmware,
    probes,
    capabilities: result.capabilities,
  };
}

export interface AppActions {
  /** add* upserts: an item with an existing id replaces the old one in place. */
  addProgram(p: LightProgram): void;
  updateProgram(id: string, patch: Partial<LightProgram>): void;
  deleteProgram(id: string): void;
  addPanel(p: Panel): void;
  updatePanel(id: string, patch: Partial<Panel>): void;
  deletePanel(id: string): void;
  addFavorite(f: Favorite): void;
  updateFavorite(id: string, patch: Partial<Favorite>): void;
  deleteFavorite(id: string): void;
  addIdea(i: Idea): void;
  updateIdea(id: string, patch: Partial<Idea>): void;
  deleteIdea(id: string): void;
  /** Keeps at most MAX_CHAT_MESSAGES (oldest dropped). */
  appendChat(m: ChatMessage): void;
  updateChat(id: string, patch: Partial<ChatMessage>): void;
  clearChat(): void;
  setConnection(patch: Partial<LampConnection>): void;
  /** maxFps is clamped into MAX_FPS_RANGE; engine and engineProfiles are cleaned into their ranges. */
  setSettings(patch: Partial<Settings>): void;
  /** The merged result is sanitized (out-of-range fields take their defaults). */
  setCapabilities(patch: Partial<LampCapabilities>): void;
  /** Stores the run (a row re-run is merged into the stored one: mergeLampLab); when non-null its capabilities become the store's. null clears the run only. */
  setLampLab(result: LampLabResult | null): void;
  /** Most recent first, lowercase hex, unique, at most MAX_RECENT_COLORS. */
  addRecentColor(hex: string): void;
  setOnboardingDone(v: boolean): void;
  /** JSON backup of all AppData (never secrets). */
  exportData(): string;
  /** Restores a backup made by exportData. Invalid items are skipped; bad input changes nothing. */
  importData(json: string): { ok: boolean; error?: string };
}

export type AppStore = AppData & AppActions;

export const MAX_CHAT_MESSAGES = 200;
/** MAX_FPS_RANGE (types.ts) as the two numbers the Settings slider takes. */
export const MIN_FPS: number = MAX_FPS_RANGE.min;
export const MAX_FPS: number = MAX_FPS_RANGE.max;
export const MAX_RECENT_COLORS = 12;

export const INITIAL_DATA: AppData = {
  connection: DEFAULT_CONNECTION,
  settings: DEFAULT_SETTINGS,
  capabilities: INITIAL_CAPABILITIES,
  lampLab: null,
  favorites: [],
  programs: [],
  panels: [],
  ideas: [],
  chat: [],
  recentColors: [],
  onboardingDone: false,
};

type Item = { id: string };

const upsert = <T extends Item>(list: T[], item: T): T[] =>
  list.some((x) => x.id === item.id)
    ? list.map((x) => (x.id === item.id ? item : x))
    : [...list, item];

/** Patches the item with `id`; the id itself can never change. */
const patchItem = <T extends Item>(list: T[], id: string, patch: Partial<T>, stamp = false): T[] =>
  list.map((x) =>
    x.id === id ? { ...x, ...patch, id, ...(stamp ? { updatedAt: Date.now() } : {}) } : x,
  );

const without = <T extends Item>(list: T[], id: string): T[] => list.filter((x) => x.id !== id);

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Keeps the items that pass `schema`, as the parsed value (unknown keys stripped). */
function validItems<T>(v: unknown[], schema: ZodType<T>): T[] {
  return v.flatMap((x) => {
    const r = schema.safeParse(x);
    return r.success ? [r.data] : [];
  });
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
const strOrNull = (v: unknown): string | null | undefined => (v === null ? null : str(v));
const numOrNull = (v: unknown): number | null | undefined => (v === null ? null : num(v));
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | undefined =>
  allowed.find((a) => a === v);

/** Drops keys whose value is undefined. */
const defined = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/** The validated value, or `base` when it was invalid (null is a valid value). */
const orBase = <T>(v: T | undefined, base: T): T => (v === undefined ? base : v);

const TRANSPORTS = ['auto', 'lan', 'cloud', 'ble', 'demo'] as const;
const EFFORTS = ['low', 'medium', 'high', 'xhigh'] as const;

const clampFps = (fps: number): number => Math.min(MAX_FPS_RANGE.max, Math.max(MAX_FPS_RANGE.min, fps));

/** Known settings fields only; invalid values fall back to `base`. */
function cleanSettings(v: Record<string, unknown>, base: Settings): Settings {
  const fps = num(v.maxFps);
  return {
    aiModel: str(v.aiModel)?.trim() ? (v.aiModel as string) : base.aiModel,
    aiEffort: oneOf(v.aiEffort, EFFORTS) ?? base.aiEffort,
    transportPreference: oneOf(v.transportPreference, TRANSPORTS) ?? base.transportPreference,
    maxFps: fps === undefined ? base.maxFps : clampFps(fps),
    engine: cleanEngineValues(v.engine, base.engine),
    engineProfiles: v.engineProfiles === undefined ? base.engineProfiles : cleanEngineProfiles(v.engineProfiles),
    haptics: bool(v.haptics) ?? base.haptics,
    githubRepo: orBase(strOrNull(v.githubRepo), base.githubRepo),
    developerMode: bool(v.developerMode) ?? base.developerMode,
  };
}

function cleanConnection(v: Record<string, unknown>, base: LampConnection): LampConnection {
  return {
    ip: orBase(strOrNull(v.ip), base.ip),
    device: orBase(strOrNull(v.device), base.device),
    sku: orBase(strOrNull(v.sku), base.sku),
    lastSeenAt: orBase(numOrNull(v.lastSeenAt), base.lastSeenAt),
    useHub: bool(v.useHub) ?? base.useHub,
    hubAddress: orBase(strOrNull(v.hubAddress), base.hubAddress),
    directArmed: bool(v.directArmed) ?? base.directArmed,
  };
}

function cleanAction(x: unknown): ChatActionResult | undefined {
  if (!isObject(x) || !str(x.type) || str(x.label) === undefined || bool(x.ok) === undefined) {
    return undefined;
  }
  return defined({
    type: x.type as ChatActionResult['type'],
    label: x.label as string,
    ok: x.ok as boolean,
    error: str(x.error),
    refId: str(x.refId),
    autoOpen: bool(x.autoOpen),
  });
}

function cleanChat(x: unknown): ChatMessage | undefined {
  if (!isObject(x)) return undefined;
  const role = oneOf(x.role, ['user', 'assistant'] as const);
  const id = str(x.id);
  const text = str(x.text);
  const createdAt = num(x.createdAt);
  if (!role || id === undefined || text === undefined || createdAt === undefined) return undefined;
  return defined({
    id,
    role,
    text,
    createdAt,
    actions: Array.isArray(x.actions)
      ? x.actions.flatMap((a) => cleanAction(a) ?? [])
      : undefined,
    suggestions: Array.isArray(x.suggestions)
      ? x.suggestions.filter((s): s is string => typeof s === 'string')
      : undefined,
    error: str(x.error),
  });
}

function cleanIdea(x: unknown): Idea | undefined {
  if (!isObject(x)) return undefined;
  const status = oneOf(x.status, ['new', 'shared', 'done'] as const);
  const source = oneOf(x.source, ['ai', 'user'] as const);
  const id = str(x.id);
  const title = str(x.title);
  const details = str(x.details);
  const createdAt = num(x.createdAt);
  if (
    !status || !source || id === undefined || title === undefined ||
    details === undefined || createdAt === undefined
  ) {
    return undefined;
  }
  return defined({ id, title, details, createdAt, status, source, githubIssueUrl: str(x.githubIssueUrl) });
}

const PROBE_IDS = ['latency', 'color', 'white', 'frameRate', 'segments', 'scenes', 'streaming'] as const;
const PROBE_STATUSES = ['ok', 'warn', 'fail', 'skipped'] as const;
const FIRMWARE_KEYS = ['bleVersionHard', 'bleVersionSoft', 'wifiVersionHard', 'wifiVersionSoft'] as const;

function cleanProbe(x: unknown): LampLabProbeResult | undefined {
  if (!isObject(x)) return undefined;
  const id = oneOf(x.id, PROBE_IDS);
  const status = oneOf(x.status, PROBE_STATUSES);
  const summary = str(x.summary);
  const detail = str(x.detail);
  if (!id || !status || summary === undefined || detail === undefined) return undefined;
  const data: LampLabProbeResult['data'] = {};
  if (isObject(x.data)) {
    for (const [k, v] of Object.entries(x.data)) {
      if (v === null || typeof v === 'string' || typeof v === 'boolean' || num(v) !== undefined) data[k] = v as number | string | boolean | null;
    }
  }
  return { id, status, summary, detail, data };
}

/** A stored Lamp Lab run, or undefined when it is not one; its capabilities are sanitized too. */
function cleanLampLab(x: unknown): LampLabResult | undefined {
  if (!isObject(x)) return undefined;
  const startedAt = num(x.startedAt);
  const finishedAt = num(x.finishedAt);
  const ip = str(x.ip);
  const sku = strOrNull(x.sku);
  if (startedAt === undefined || finishedAt === undefined || ip === undefined || sku === undefined) return undefined;
  const fw = x.firmware;
  const firmware: LampLabResult['firmware'] = isObject(fw)
    ? defined(Object.fromEntries(FIRMWARE_KEYS.map((k) => [k, str(fw[k])])))
    : null;
  return {
    startedAt,
    finishedAt,
    ip,
    sku,
    firmware,
    probes: Array.isArray(x.probes) ? x.probes.flatMap((p) => cleanProbe(p) ?? []) : [],
    capabilities: sanitizeCapabilities(x.capabilities),
  };
}

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * Turns untrusted data (from disk or an import file) into valid AppData fields. A key is included
 * only when its value has the right outer type; bad items are dropped; a non-empty list with no
 * valid items is left out so it can never wipe existing data. `base` supplies fallbacks for
 * invalid settings/connection fields.
 */
export function sanitize(
  raw: unknown,
  base: Pick<AppData, 'settings' | 'connection'> = {
    settings: DEFAULT_SETTINGS,
    connection: DEFAULT_CONNECTION,
  },
): Partial<AppData> {
  if (!isObject(raw)) return {};
  const out: Partial<AppData> = {};
  const list = <T>(key: keyof AppData, clean: (items: unknown[]) => T[]): T[] | undefined => {
    const v = raw[key];
    if (!Array.isArray(v)) return undefined;
    const items = clean(v);
    return v.length > 0 && items.length === 0 ? undefined : items;
  };
  if (isObject(raw.connection)) out.connection = cleanConnection(raw.connection, base.connection);
  if (isObject(raw.settings)) out.settings = cleanSettings(raw.settings, base.settings);
  if ('lampLab' in raw) out.lampLab = cleanLampLab(raw.lampLab) ?? null;
  if ('capabilities' in raw) {
    const caps = sanitizeCapabilities(raw.capabilities);
    // Data saved by a build before INITIAL_CAPABILITIES, never measured: lift it to the 14-zone defaults.
    out.capabilities = out.lampLab ? caps : upgradeUnmeasured(caps);
  }
  const favorites = list('favorites', (v) => validItems(v, FavoriteSchema));
  if (favorites) out.favorites = favorites;
  const programs = list('programs', (v) => validItems(v, LightProgramSchema));
  if (programs) out.programs = programs;
  const panels = list('panels', (v) => validItems(v, PanelSchema));
  if (panels) out.panels = panels;
  const ideas = list('ideas', (v) => v.flatMap((x) => cleanIdea(x) ?? []));
  if (ideas) out.ideas = ideas;
  const chat = list('chat', (v) => v.flatMap((x) => cleanChat(x) ?? []));
  if (chat) out.chat = chat.slice(-MAX_CHAT_MESSAGES);
  const colors = list('recentColors', (v) => [
    ...new Set(
      v.filter((x): x is string => typeof x === 'string' && HEX.test(x)).map((x) => x.toLowerCase()),
    ),
  ]);
  if (colors) out.recentColors = colors.slice(0, MAX_RECENT_COLORS);
  if (typeof raw.onboardingDone === 'boolean') out.onboardingDone = raw.onboardingDone;
  return out;
}

const pickData = (s: AppData): AppData => ({
  connection: s.connection,
  settings: s.settings,
  capabilities: s.capabilities,
  lampLab: s.lampLab,
  favorites: s.favorites,
  programs: s.programs,
  panels: s.panels,
  ideas: s.ideas,
  chat: s.chat,
  recentColors: s.recentColors,
  onboardingDone: s.onboardingDone,
});

/** Fields an import may replace (never the lamp connection, chat or onboarding state); capabilities and lampLab arrive sanitized. */
const IMPORT_KEYS = ['settings', 'capabilities', 'lampLab', 'favorites', 'programs', 'panels', 'ideas', 'recentColors'] as const;

const initializer: StateCreator<AppStore> = (set, get) => ({
  ...INITIAL_DATA,
  addProgram: (p) => set((s) => ({ programs: upsert(s.programs, p) })),
  updateProgram: (id, patch) =>
    set((s) => ({ programs: patchItem(s.programs, id, patch, true) })),
  deleteProgram: (id) => set((s) => ({ programs: without(s.programs, id) })),
  addPanel: (p) => set((s) => ({ panels: upsert(s.panels, p) })),
  updatePanel: (id, patch) => set((s) => ({ panels: patchItem(s.panels, id, patch, true) })),
  deletePanel: (id) => set((s) => ({ panels: without(s.panels, id) })),
  addFavorite: (f) => set((s) => ({ favorites: upsert(s.favorites, f) })),
  updateFavorite: (id, patch) => set((s) => ({ favorites: patchItem(s.favorites, id, patch) })),
  deleteFavorite: (id) => set((s) => ({ favorites: without(s.favorites, id) })),
  addIdea: (i) => set((s) => ({ ideas: upsert(s.ideas, i) })),
  updateIdea: (id, patch) => set((s) => ({ ideas: patchItem(s.ideas, id, patch) })),
  deleteIdea: (id) => set((s) => ({ ideas: without(s.ideas, id) })),
  appendChat: (m) => set((s) => ({ chat: [...s.chat, m].slice(-MAX_CHAT_MESSAGES) })),
  updateChat: (id, patch) => set((s) => ({ chat: patchItem(s.chat, id, patch) })),
  clearChat: () => set({ chat: [] }),
  setConnection: (patch) => set((s) => ({ connection: { ...s.connection, ...patch } })),
  setSettings: (patch) =>
    set((s) => {
      const settings = { ...s.settings, ...patch };
      return { settings: { ...settings, maxFps: clampFps(settings.maxFps), engine: cleanEngineValues(settings.engine), engineProfiles: cleanEngineProfiles(settings.engineProfiles) } };
    }),
  setCapabilities: (patch) => set((s) => ({ capabilities: sanitizeCapabilities({ ...s.capabilities, ...patch }) })),
  setLampLab: (result) =>
    set((s) => {
      if (!result) return { lampLab: null };
      return { lampLab: mergeLampLab(s.lampLab, result), capabilities: result.capabilities };
    }),
  addRecentColor: (hex) =>
    set((s) => {
      const c = hex.toLowerCase();
      return {
        recentColors: [c, ...s.recentColors.filter((x) => x !== c)].slice(0, MAX_RECENT_COLORS),
      };
    }),
  setOnboardingDone: (v) => set({ onboardingDone: v }),
  exportData: () => JSON.stringify({ app: 'lamp-studio', version: 1, data: pickData(get()) }),
  importData: (json) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      return { ok: false, error: 'That is not valid JSON.' };
    }
    const source = isObject(parsed) && isObject(parsed.data) ? parsed.data : parsed;
    const clean = sanitize(source, get());
    const patch: Partial<AppData> = {};
    for (const k of IMPORT_KEYS) {
      if (k in clean) Object.assign(patch, { [k]: clean[k] });
    }
    if (Object.keys(patch).length === 0) {
      return { ok: false, error: 'No Lamp Studio data found in that file.' };
    }
    set(patch);
    return { ok: true };
  },
});

/** The persisted store: zustand's store with its `persist` API (rehydrate, onHydrate, ...). */
export type PersistedAppStore = UseBoundStore<Mutate<StoreApi<AppStore>, [['zustand/persist', unknown]]>>;

export interface AppStoreOptions {
  /** Called when loading persisted data ends, whether it succeeded or failed. */
  onRehydrated?(): void;
}

/**
 * A new store with INITIAL_DATA. With `storage`, persisted under "lamp-studio" (version 1); what
 * is read back goes through `sanitize`. With null, the data lives in memory only.
 */
export function createAppStore(storage: StateStorage, options?: AppStoreOptions): PersistedAppStore;
export function createAppStore(storage: null, options?: AppStoreOptions): UseBoundStore<StoreApi<AppStore>>;
export function createAppStore(storage: StateStorage | null, options: AppStoreOptions = {}): UseBoundStore<StoreApi<AppStore>> {
  if (storage === null) return create<AppStore>()(initializer);
  return create<AppStore>()(
    persist(initializer, {
      name: 'lamp-studio',
      version: 1,
      storage: createJSONStorage(() => storage),
      partialize: (s) => pickData(s) as AppStore,
      // Other persist versions are read the same way: `merge` sanitizes whatever shape it finds.
      migrate: (persisted) => persisted as AppStore,
      merge: (persisted, current) => ({ ...current, ...sanitize(persisted) }),
      onRehydrateStorage: () => () => options.onRehydrated?.(),
    }),
  );
}
