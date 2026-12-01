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
import { create } from 'zustand';

import type { LightProgram } from '../engine/program';
import type { Favorite } from '../lamp/actions';
import { notImplemented } from '../notImplemented';
import type { Panel } from '../panels/panel';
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

const todo =
  (name: string) =>
  (..._args: unknown[]): never =>
    notImplemented(`store.${name}`);

export const useAppStore = create<AppStore>()(() => ({
  ...INITIAL_DATA,
  addProgram: todo('addProgram'),
  updateProgram: todo('updateProgram'),
  deleteProgram: todo('deleteProgram'),
  addPanel: todo('addPanel'),
  updatePanel: todo('updatePanel'),
  deletePanel: todo('deletePanel'),
  addFavorite: todo('addFavorite'),
  updateFavorite: todo('updateFavorite'),
  deleteFavorite: todo('deleteFavorite'),
  addIdea: todo('addIdea'),
  updateIdea: todo('updateIdea'),
  deleteIdea: todo('deleteIdea'),
  appendChat: todo('appendChat'),
  updateChat: todo('updateChat'),
  clearChat: todo('clearChat'),
  setConnection: todo('setConnection'),
  setSettings: todo('setSettings'),
  addRecentColor: todo('addRecentColor'),
  setOnboardingDone: todo('setOnboardingDone'),
  exportData: todo('exportData'),
  importData: todo('importData'),
}));

/** True once persisted data has been loaded (the root layout waits for it). Stub: always true. */
export function isStoreHydrated(): boolean {
  return true;
}

/** Calls fn once hydration finishes (immediately if it already has). Returns unsubscribe. */
export function onStoreHydrated(fn: () => void): () => void {
  fn();
  return () => {};
}
