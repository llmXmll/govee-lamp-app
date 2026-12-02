/**
 * How the Scenes tab is laid out, kept on the phone: grouped under pills or everything in one
 * list, the pill last open, and the scenes played most recently. Its own small persisted store:
 * a view preference, not app data (it is not part of the export).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { pushRecent, type SceneShelfId } from './studioLogic';

export type ScenesView = 'grouped' | 'all';
export type ScenesPill = SceneShelfId | 'recent';

export type ScenesPrefs = {
  view: ScenesView;
  /** The pill last open; null = the default (Recent when there is one, else the first shelf). */
  pill: ScenesPill | null;
  /** Scene codes, most recent first. */
  recent: number[];
  setView(view: ScenesView): void;
  setPill(pill: ScenesPill): void;
  played(code: number): void;
};

const PILLS: readonly ScenesPill[] = ['recent', 'nature', 'life', 'mood', 'festival', 'fun', 'art'];

/** Stored data to valid prefs: anything missing or malformed takes its default. */
export function sanitizeScenesPrefs(raw: unknown): Pick<ScenesPrefs, 'view' | 'pill' | 'recent'> {
  const v = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    view: v.view === 'all' ? 'all' : 'grouped',
    pill: PILLS.find((p) => p === v.pill) ?? null,
    recent: Array.isArray(v.recent) ? v.recent.filter((c): c is number => Number.isInteger(c)).slice(0, 8) : [],
  };
}

export const useScenesPrefs = create<ScenesPrefs>()(
  persist(
    (set) => ({
      view: 'grouped',
      pill: null,
      recent: [],
      setView: (view) => set({ view }),
      setPill: (pill) => set({ pill }),
      played: (code) => set((s) => ({ recent: pushRecent(s.recent, code) })),
    }),
    {
      name: 'lamp-studio-scenes',
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({ view: s.view, pill: s.pill, recent: s.recent }) as ScenesPrefs,
      merge: (persisted, current) => ({ ...current, ...sanitizeScenesPrefs(persisted) }),
    },
  ),
);
