/**
 * The app's persisted data: programs, panels, favorites, ideas, chat, settings, lamp connection.
 * zustand + persist (AsyncStorage, key "lamp-studio"). Secrets are NOT here (see secrets.ts).
 *
 * Use in React:   const programs = useAppStore((s) => s.programs);
 * Use elsewhere:  useAppStore.getState().addProgram(p)
 *
 * CONTRACT STUB: state reads work (INITIAL_DATA); the actions and persistence are implemented
 * test-first by the plan task that owns this file. Exported names and types are final.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { ZodType } from 'zod';

import { LightProgramSchema, type LightProgram } from '../engine/program';
import { FavoriteSchema, type Favorite } from '../lamp/actions';
import { PanelSchema, type Panel } from '../panels/panel';
import {
  DEFAULT_CONNECTION,
  DEFAULT_SETTINGS,
  type AppData,
  type ChatMessage,
  type Idea,
  type LampConnection,
  type Settings,
} from './types';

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
  setSettings(patch: Partial<Settings>): void;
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
export const MAX_RECENT_COLORS = 12;

export const INITIAL_DATA: AppData = {
  connection: DEFAULT_CONNECTION,
  settings: DEFAULT_SETTINGS,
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

/** Keeps the items that pass `schema` (or `check`); anything else is dropped. */
function validItems<T>(v: unknown, schema: ZodType<T>): T[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    const r = schema.safeParse(x);
    return r.success ? [x as T] : [];
  });
}

const isChat = (x: unknown): x is ChatMessage =>
  isObject(x) &&
  typeof x.id === 'string' &&
  (x.role === 'user' || x.role === 'assistant') &&
  typeof x.text === 'string' &&
  typeof x.createdAt === 'number';

const isIdea = (x: unknown): x is Idea =>
  isObject(x) &&
  typeof x.id === 'string' &&
  typeof x.title === 'string' &&
  typeof x.details === 'string' &&
  typeof x.createdAt === 'number' &&
  (x.status === 'new' || x.status === 'shared' || x.status === 'done') &&
  (x.source === 'ai' || x.source === 'user');

const itemsWhere = <T>(v: unknown, ok: (x: unknown) => x is T): T[] =>
  Array.isArray(v) ? v.filter(ok) : [];

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

const mergeOver = <T extends object>(defaults: T, v: unknown): T =>
  isObject(v) ? { ...defaults, ...v } : defaults;

/** Turns untrusted data (from disk or an import file) into valid AppData fields; bad parts are dropped. */
function sanitize(raw: unknown): Partial<AppData> {
  if (!isObject(raw)) return {};
  const out: Partial<AppData> = {};
  if ('connection' in raw) out.connection = mergeOver(DEFAULT_CONNECTION, raw.connection);
  if ('settings' in raw) out.settings = mergeOver(DEFAULT_SETTINGS, raw.settings);
  if ('favorites' in raw) out.favorites = validItems(raw.favorites, FavoriteSchema);
  if ('programs' in raw) out.programs = validItems(raw.programs, LightProgramSchema);
  if ('panels' in raw) out.panels = validItems(raw.panels, PanelSchema);
  if ('ideas' in raw) out.ideas = itemsWhere(raw.ideas, isIdea);
  if ('chat' in raw) out.chat = itemsWhere(raw.chat, isChat).slice(-MAX_CHAT_MESSAGES);
  if ('recentColors' in raw)
    out.recentColors = strings(raw.recentColors).slice(0, MAX_RECENT_COLORS);
  if (typeof raw.onboardingDone === 'boolean') out.onboardingDone = raw.onboardingDone;
  return out;
}

const pickData = (s: AppData): AppData => ({
  connection: s.connection,
  settings: s.settings,
  favorites: s.favorites,
  programs: s.programs,
  panels: s.panels,
  ideas: s.ideas,
  chat: s.chat,
  recentColors: s.recentColors,
  onboardingDone: s.onboardingDone,
});

/** Fields an import may replace (never the lamp connection, chat or onboarding state). */
const IMPORT_KEYS = ['settings', 'favorites', 'programs', 'panels', 'ideas', 'recentColors'] as const;

export const useAppStore = create<AppStore>()(
  persist(
    (set, get) => ({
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
      setSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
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
        const clean = sanitize(source);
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
    }),
    {
      name: 'lamp-studio',
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => pickData(s) as AppStore,
      merge: (persisted, current) => ({ ...current, ...sanitize(persisted) }),
    },
  ),
);

/** True once persisted data has been loaded (the root layout waits for it). */
export function isStoreHydrated(): boolean {
  return useAppStore.persist.hasHydrated();
}

/** Calls fn once hydration finishes (immediately if it already has). Returns unsubscribe. */
export function onStoreHydrated(fn: () => void): () => void {
  if (isStoreHydrated()) fn();
  return useAppStore.persist.onFinishHydration(fn);
}
