/**
 * Pure helpers behind the Studio screen (no React Native imports): segment fills, the Effects
 * draft as a ProgramSpec, scene search and grouping, and the knob labels.
 */
import { clamp, mix, type RGB } from '@/lib/color';
import { EFFECT_TYPES, type EffectType, type ParamValues, type ProgramSpec } from '@/lib/engine/program';
import type { SceneInfo } from '@/lib/govee/scenes';

export type Direction = 'up' | 'down' | 'bounce';

export type DraftOptions = {
  effect: EffectType;
  /** "#rrggbb" palette, bottom first for gradient/segments; up to 6. */
  colors: string[];
  /** 0-100 */
  speed: number;
  /** 0-100 */
  intensity: number;
  direction: Direction;
  /** Defaults to the effect's friendly name. */
  name?: string;
};

/** Friendly names for the effect chips. */
export const EFFECT_LABELS: Record<EffectType, string> = {
  solid: 'Solid',
  gradient: 'Gradient',
  rainbow: 'Rainbow',
  breathe: 'Breathe',
  colorCycle: 'Colour cycle',
  wave: 'Wave',
  chase: 'Chase',
  meteor: 'Meteor',
  sparkle: 'Sparkle',
  fire: 'Fire',
  strobe: 'Strobe',
  aurora: 'Aurora',
  segments: 'Segments',
  keyframes: 'Keyframes',
};

/** Effects offered in Studio: everything but keyframes (a timeline needs the JSON editor). */
export const STUDIO_EFFECTS: EffectType[] = EFFECT_TYPES.filter((e) => e !== 'keyframes');

const STATIC_EFFECTS: ReadonlySet<EffectType> = new Set<EffectType>(['solid', 'gradient', 'segments']);

/** Effects that ignore a palette (they bring their own colours). */
export const PALETTE_FREE: ReadonlySet<EffectType> = new Set<EffectType>(['rainbow', 'fire', 'aurora']);

/** Effects that move along the lamp, so direction matters. */
export const DIRECTIONAL: ReadonlySet<EffectType> = new Set<EffectType>(['rainbow', 'wave', 'chase', 'meteor', 'colorCycle']);

export const MAX_PALETTE = 6;

/** n colours from a (index 0, the bottom) to b (the top). */
export function gradientFill(a: RGB, b: RGB, n: number): RGB[] {
  const count = Math.max(0, Math.floor(n));
  if (count === 0) return [];
  if (count === 1) return [{ ...a }];
  return Array.from({ length: count }, (_, i) => mix(a, b, i / (count - 1)));
}

/** The bottom half copied onto the top half (a middle segment, with an odd count, stays). */
export function mirrorBottomToTop(colors: RGB[]): RGB[] {
  const n = colors.length;
  const out = colors.map((c) => ({ ...c }));
  for (let i = 0; i < Math.floor(n / 2); i++) out[n - 1 - i] = { ...colors[i]! };
  return out;
}

/** Fills `mask` (bit i = segment i) with the brush. */
export function paintMask(colors: RGB[], mask: number, brush: RGB): RGB[] {
  return colors.map((c, i) => (mask & (1 << i) ? { ...brush } : c));
}

const pct = (v: number) => clamp(Math.round(Number.isFinite(v) ? v : 50), 0, 100);

/**
 * The Effects draft as a program: one layer, with speed and intensity as `$speed` / `$intensity`
 * params so a draft already playing on the lamp is retuned with `player.setParam` (no restart).
 */
export function draftProgram(opts: DraftOptions): ProgramSpec {
  const colors = PALETTE_FREE.has(opts.effect) ? [] : opts.colors.slice(0, MAX_PALETTE);
  return {
    name: opts.name?.trim() || EFFECT_LABELS[opts.effect],
    kind: STATIC_EFFECTS.has(opts.effect) ? 'static' : 'animated',
    layers: [{ effect: opts.effect, colors, speed: '$speed', intensity: '$intensity', direction: opts.direction }],
    params: [
      { key: 'speed', label: 'Speed', type: 'number', default: pct(opts.speed), min: 0, max: 100, step: 1 },
      { key: 'intensity', label: 'Intensity', type: 'number', default: pct(opts.intensity), min: 0, max: 100, step: 1 },
    ],
  };
}

export type SeededDraft = Pick<DraftOptions, 'effect' | 'colors' | 'speed' | 'intensity' | 'direction'> & { name: string };

/**
 * The Effects draft behind a program the player is running (its first layer, the live param values
 * or the param defaults), so the tab can show what plays instead of re-sending. Null when Studio
 * cannot edit it (no layers, keyframes).
 */
export function draftFromProgram(program: ProgramSpec, params: ParamValues): SeededDraft | null {
  const layer = program.layers[0];
  if (!layer || layer.effect === 'keyframes') return null;
  const knob = (key: 'speed' | 'intensity', fallback: number): number => {
    const live = params[key];
    if (typeof live === 'number') return pct(live);
    const def = program.params?.find((p) => p.key === key)?.default;
    if (typeof def === 'number') return pct(def);
    const own = layer[key];
    return pct(typeof own === 'number' ? own : fallback);
  };
  const label = EFFECT_LABELS[layer.effect];
  return {
    effect: layer.effect,
    colors: layer.colors.slice(0, MAX_PALETTE),
    speed: knob('speed', 50),
    intensity: knob('intensity', 50),
    direction: layer.direction ?? 'up',
    name: program.name === label ? '' : program.name,
  };
}

/** What a replay depends on: the effect, the palette and the direction (the knobs go through setParam). */
export function draftStructure(d: Pick<DraftOptions, 'effect' | 'colors' | 'direction'>): string {
  return `${d.effect}|${d.colors.join(',')}|${d.direction}`;
}

/** One line under the preview's name: "Wave · 3 colours · up". */
export function describeDraft(opts: DraftOptions): string {
  const parts = [EFFECT_LABELS[opts.effect]];
  if (!PALETTE_FREE.has(opts.effect)) {
    const n = Math.min(MAX_PALETTE, opts.colors.length);
    parts.push(`${n} ${n === 1 ? 'colour' : 'colours'}`);
  }
  if (DIRECTIONAL.has(opts.effect)) parts.push(opts.direction);
  return parts.join(' · ');
}

/** Scenes whose name or category contains the query (case-insensitive, trimmed); all for an empty query. */
export function filterScenes(query: string, scenes: SceneInfo[]): SceneInfo[] {
  const q = query.trim().toLowerCase();
  if (!q) return scenes;
  return scenes.filter((s) => s.name.toLowerCase().includes(q) || (s.category ?? 'other').includes(q));
}

export type SceneCategory = NonNullable<SceneInfo['category']>;
export type SceneGroup = { category: SceneCategory; label: string; scenes: SceneInfo[] };

const CATEGORY_ORDER: { category: SceneCategory; label: string }[] = [
  { category: 'calm', label: 'Calm' },
  { category: 'nature', label: 'Nature' },
  { category: 'party', label: 'Party' },
  { category: 'white', label: 'White' },
  { category: 'other', label: 'Other' },
];

/** Scenes grouped by category in a fixed order (empty groups left out). */
export function groupScenes(scenes: SceneInfo[]): SceneGroup[] {
  return CATEGORY_ORDER.map(({ category, label }) => ({
    category,
    label,
    scenes: scenes.filter((s) => (s.category ?? 'other') === category),
  })).filter((g) => g.scenes.length > 0);
}

/** The pills of the grouped Scenes view: Govee's own library groups under short names. */
export type SceneShelfId = 'nature' | 'life' | 'mood' | 'festival' | 'fun' | 'art';
export type SceneShelf = { id: SceneShelfId; label: string; scenes: SceneInfo[] };

const SHELF_ORDER: { id: SceneShelfId; label: string }[] = [
  { id: 'nature', label: 'Nature' },
  { id: 'life', label: 'Life' },
  { id: 'mood', label: 'Mood' },
  { id: 'festival', label: 'Festival' },
  { id: 'fun', label: 'Fun' },
  { id: 'art', label: 'Art' },
];

const SHELF_OF_GROUP: Record<string, SceneShelfId> = {
  Natural: 'nature',
  Life: 'life',
  Emotion: 'mood',
  Festival: 'festival',
  Funny: 'fun',
  'Art Styles': 'art',
};

/** A scene's shelf: its library group, else Nature (the ungrouped ones are seasons). */
export const sceneShelf = (scene: SceneInfo): SceneShelfId => (scene.group ? SHELF_OF_GROUP[scene.group] : undefined) ?? 'nature';

/** Scenes on their shelves in a fixed order (empty shelves left out); every scene is on exactly one. */
export function shelveScenes(scenes: SceneInfo[]): SceneShelf[] {
  return SHELF_ORDER.map(({ id, label }) => ({ id, label, scenes: scenes.filter((s) => sceneShelf(s) === id) })).filter((g) => g.scenes.length > 0);
}

/** The scenes of `codes` (most recent first) that the catalog still has. */
export function recentScenes(codes: number[], scenes: SceneInfo[]): SceneInfo[] {
  return codes.map((code) => scenes.find((s) => s.code === code)).filter((s): s is SceneInfo => s !== undefined);
}

/** `code` moved to the front of `codes`, at most `max` kept. */
export function pushRecent(codes: number[], code: number, max = 8): number[] {
  return [code, ...codes.filter((c) => c !== code)].slice(0, max);
}

/** Speed 50 is the engine's 1.0×. */
export const formatSpeed = (speed: number): string => `${(pct(speed) / 50).toFixed(1)}×`;
export const formatPercent = (v: number): string => `${Math.round(v)}%`;
