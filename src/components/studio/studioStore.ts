/**
 * Studio's drafts, kept outside the tab components so switching pills never discards work (and so
 * the lamp only changes when the user asks). Session state: not persisted. No React Native imports.
 */
import { create } from 'zustand';

import { LampSwatchColors } from '@/constants/theme';
import { parseHex, type RGB } from '@/lib/color';
import type { EffectType } from '@/lib/engine/program';

import type { Direction } from './studioLogic';

export type EffectsDraft = {
  effect: EffectType;
  /** "#rrggbb", up to MAX_PALETTE. */
  colors: string[];
  /** The ringed palette colour. */
  selected: number;
  speed: number;
  intensity: number;
  direction: Direction;
  /** Empty = the effect's friendly name. */
  name: string;
};

export type SegmentsDraft = {
  /** Painted colours, bottom first; null until the first paint (the tab seeds from the lamp). */
  colors: RGB[] | null;
  brush: RGB;
  /** The outlined cell (per-segment brightness). */
  selected: number | null;
};

export type StudioStore = {
  effects: EffectsDraft;
  segments: SegmentsDraft;
  /** Whether Advanced asked the transport to stream (the transport keeps no readable flag). */
  streaming: boolean;
  setEffects(patch: Partial<EffectsDraft>): void;
  setSegments(patch: Partial<SegmentsDraft>): void;
  setStreaming(on: boolean): void;
  reset(): void;
};

/** The mockup's reds: red, orange and warm white from the swatch colours. */
export const DEFAULT_EFFECTS: EffectsDraft = {
  effect: 'wave',
  colors: [LampSwatchColors.red, LampSwatchColors.orange, LampSwatchColors.warmWhite],
  selected: 0,
  speed: 50,
  intensity: 70,
  direction: 'up',
  name: '',
};

export const DEFAULT_SEGMENTS: SegmentsDraft = {
  colors: null,
  brush: parseHex(LampSwatchColors.red)!,
  selected: null,
};

export const useStudioStore = create<StudioStore>()((set) => ({
  effects: DEFAULT_EFFECTS,
  segments: DEFAULT_SEGMENTS,
  streaming: false,
  setEffects: (patch) => set((s) => ({ effects: { ...s.effects, ...patch } })),
  setSegments: (patch) => set((s) => ({ segments: { ...s.segments, ...patch } })),
  setStreaming: (on) => set({ streaming: on }),
  reset: () => set({ effects: DEFAULT_EFFECTS, segments: DEFAULT_SEGMENTS, streaming: false }),
}));
