import { parseHex, toHex, type RGB } from '@/lib/color';
import { normalizeProgram } from '@/lib/engine/normalize';
import { EFFECT_TYPES } from '@/lib/engine/program';
import { SCENE_CATALOG } from '@/lib/govee/scenes';

import {
  EFFECT_LABELS,
  STUDIO_EFFECTS,
  describeDraft,
  draftFromProgram,
  draftProgram,
  filterScenes,
  formatPercent,
  formatSpeed,
  gradientFill,
  groupScenes,
  pushRecent,
  recentScenes,
  sceneShelf,
  shelveScenes,
  mirrorBottomToTop,
} from './studioLogic';

const red: RGB = { r: 255, g: 0, b: 0 };
const blue: RGB = { r: 0, g: 0, b: 255 };
const hex = (c: RGB) => toHex(c);

describe('gradientFill', () => {
  it('runs from a at the bottom to b at the top', () => {
    const g = gradientFill(red, blue, 15);
    expect(g).toHaveLength(15);
    expect(g[0]).toEqual(red);
    expect(g[14]).toEqual(blue);
    // the middle is a mix, every step monotone in r and b
    for (let i = 1; i < 15; i++) {
      expect(g[i]!.r).toBeLessThanOrEqual(g[i - 1]!.r);
      expect(g[i]!.b).toBeGreaterThanOrEqual(g[i - 1]!.b);
    }
    expect(g[7]!.r).toBeGreaterThan(100);
    expect(g[7]!.b).toBeGreaterThan(100);
  });
  it('handles short and empty fills', () => {
    expect(gradientFill(red, blue, 1)).toEqual([red]);
    expect(gradientFill(red, blue, 0)).toEqual([]);
    expect(gradientFill(red, blue, 2)).toEqual([red, blue]);
  });
  it('works for any segment count (7 and 14)', () => {
    expect(gradientFill(red, blue, 7)).toHaveLength(7);
    const g = gradientFill(red, blue, 14);
    expect(g[0]).toEqual(red);
    expect(g[13]).toEqual(blue);
  });
});

describe('mirrorBottomToTop', () => {
  it('copies the bottom half onto the top half (15 segments)', () => {
    const colors = gradientFill(red, blue, 15);
    const m = mirrorBottomToTop(colors);
    expect(m).toHaveLength(15);
    for (let i = 0; i < 7; i++) expect(m[14 - i]).toEqual(m[i]);
    for (let i = 0; i < 7; i++) expect(m[i]).toEqual(colors[i]);
    expect(m[7]).toEqual(colors[7]);
  });
  it('mirrors an even count without a middle', () => {
    const m = mirrorBottomToTop(gradientFill(red, blue, 14));
    for (let i = 0; i < 7; i++) expect(m[13 - i]).toEqual(m[i]);
  });
  it('does not mutate its input', () => {
    const colors = gradientFill(red, blue, 7);
    const copy = colors.map((c) => ({ ...c }));
    mirrorBottomToTop(colors);
    expect(colors).toEqual(copy);
  });
});

describe('draftProgram', () => {
  const base = { colors: ['#ff0000', '#0000ff'], speed: 50, intensity: 70, direction: 'up' as const };

  it.each(STUDIO_EFFECTS)('%s normalizes with no warnings', (effect) => {
    const draft = draftProgram({ ...base, effect });
    const { program, warnings } = normalizeProgram(draft);
    expect(warnings).toEqual([]);
    expect(program.layers[0]?.effect).toBe(effect);
  });
  it('is static for solid, gradient and segments, animated otherwise', () => {
    for (const effect of EFFECT_TYPES) {
      if (effect === 'keyframes') continue;
      const kind = draftProgram({ ...base, effect }).kind;
      expect(kind).toBe(['solid', 'gradient', 'segments'].includes(effect) ? 'static' : 'animated');
    }
  });
  it('exposes speed and intensity as params so a playing draft can be retuned without a restart', () => {
    const draft = draftProgram({ ...base, effect: 'wave' });
    expect(draft.layers[0]).toMatchObject({ speed: '$speed', intensity: '$intensity', direction: 'up' });
    expect(draft.params?.map((p) => [p.key, p.default])).toEqual([
      ['speed', 50],
      ['intensity', 70],
    ]);
    expect(draft.name).toBe(EFFECT_LABELS.wave);
    expect(draft.emoji).toBeUndefined();
  });
  it('takes a name and clamps the knobs', () => {
    const draft = draftProgram({ ...base, effect: 'fire', speed: 140, intensity: -5, name: 'Hearth' });
    expect(draft.name).toBe('Hearth');
    expect(draft.params?.map((p) => p.default)).toEqual([100, 0]);
    expect(normalizeProgram(draft).warnings).toEqual([]);
  });
  it('lists every effect but keyframes with a friendly name', () => {
    expect(STUDIO_EFFECTS).not.toContain('keyframes');
    expect(STUDIO_EFFECTS).toHaveLength(EFFECT_TYPES.length - 1);
    for (const effect of STUDIO_EFFECTS) expect(EFFECT_LABELS[effect]).toMatch(/^[A-Z]/);
  });
  it('describes a draft in one short line', () => {
    expect(describeDraft({ ...base, effect: 'wave' })).toBe('Wave · 2 colours · up');
    expect(describeDraft({ ...base, effect: 'solid', colors: ['#ff0000'] })).toBe('Solid · 1 colour');
    expect(describeDraft({ ...base, effect: 'rainbow', colors: [], direction: 'bounce' })).toBe('Rainbow · bounce');
  });
});

describe('filterScenes', () => {
  it('matches names case-insensitively', () => {
    const found = filterScenes('rain', SCENE_CATALOG);
    expect(found.map((s) => s.name)).toContain('Rainbow');
    expect(found.every((s) => s.name.toLowerCase().includes('rain'))).toBe(true);
    expect(filterScenes('RAIN', SCENE_CATALOG)).toEqual(found);
  });
  it('matches the category too, and trims', () => {
    const party = filterScenes(' party ', SCENE_CATALOG);
    expect(party.every((s) => s.category === 'party' || s.name.toLowerCase().includes('party'))).toBe(true);
    expect(party).toEqual(expect.arrayContaining(SCENE_CATALOG.filter((s) => s.category === 'party')));
    expect(party.length).toBeGreaterThan(1);
  });
  it('returns everything for an empty query and nothing for a miss', () => {
    expect(filterScenes('', SCENE_CATALOG)).toEqual(SCENE_CATALOG);
    expect(filterScenes('zzz', SCENE_CATALOG)).toEqual([]);
  });
});

describe('groupScenes', () => {
  it('groups by category in a fixed order with labels, skipping empty groups', () => {
    const groups = groupScenes(SCENE_CATALOG);
    expect(groups.map((g) => g.label)).toEqual(['Calm', 'Nature', 'Party', 'White', 'Other']);
    expect(groups.flatMap((g) => g.scenes)).toHaveLength(SCENE_CATALOG.length);
    expect(groupScenes([{ code: 1, name: 'X' }])[0]).toMatchObject({ label: 'Other', scenes: [{ code: 1 }] });
  });
});

describe('labels', () => {
  it('formats speed as a multiplier and intensity as a percent', () => {
    expect(formatSpeed(50)).toBe('1.0×');
    expect(formatSpeed(40)).toBe('0.8×');
    expect(formatSpeed(0)).toBe('0.0×');
    expect(formatPercent(70.4)).toBe('70%');
  });
  it('round-trips hex through the palette helpers', () => {
    expect(hex(parseHex('#ff0000')!)).toBe('#ff0000');
  });
});

describe('draftFromProgram (seeding the Effects draft from a playing draft)', () => {
  it('reads the effect, palette, direction and the running param values', () => {
    const program = draftProgram({ effect: 'fire', colors: ['#ff0000', '#ffb547'], speed: 20, intensity: 30, direction: 'down', name: 'Hearth' });
    expect(draftFromProgram(program, { speed: 90, intensity: 35 })).toEqual({
      effect: 'fire',
      colors: [],
      speed: 90,
      intensity: 35,
      direction: 'down',
      name: 'Hearth',
    });
  });
  it('falls back to the param defaults and uses an empty name for the effect label', () => {
    const program = draftProgram({ effect: 'wave', colors: ['#ff0000'], speed: 40, intensity: 60, direction: 'up' });
    expect(draftFromProgram(program, {})).toEqual({ effect: 'wave', colors: ['#ff0000'], speed: 40, intensity: 60, direction: 'up', name: '' });
  });
  it('returns null for programs Studio cannot edit (no layers, keyframes)', () => {
    expect(draftFromProgram({ name: 'x', kind: 'native', layers: [] }, {})).toBeNull();
    expect(draftFromProgram({ name: 'x', kind: 'animated', layers: [{ effect: 'keyframes', colors: [], keyframes: [] }] }, {})).toBeNull();
  });
});

describe('scene shelves (the grouped Scenes view)', () => {
  it('every scene sits on exactly one shelf, in the fixed order, and no shelf is empty', () => {
    const shelves = shelveScenes(SCENE_CATALOG);
    expect(shelves.map((s) => s.id)).toEqual(['nature', 'life', 'mood', 'festival', 'fun', 'art']);
    expect(shelves.map((s) => s.label)).toEqual(['Nature', 'Life', 'Mood', 'Festival', 'Fun', 'Art']);
    expect(shelves.flatMap((s) => s.scenes).length).toBe(SCENE_CATALOG.length);
    expect(new Set(shelves.flatMap((s) => s.scenes.map((x) => x.code))).size).toBe(SCENE_CATALOG.length);
    for (const s of shelves) expect(s.scenes.length).toBeGreaterThan(0);
  });

  it('follows the library group; a scene without one goes to Nature', () => {
    expect(sceneShelf({ code: 1, name: 'X', group: 'Emotion' })).toBe('mood');
    expect(sceneShelf({ code: 1, name: 'X', group: 'Art Styles' })).toBe('art');
    expect(sceneShelf({ code: 1, name: 'X', group: 'Funny' })).toBe('fun');
    expect(sceneShelf({ code: 1, name: 'X' })).toBe('nature');
    expect(sceneShelf({ code: 1, name: 'X', group: 'Something new' })).toBe('nature');
    expect(shelveScenes([{ code: 1, name: 'X', group: 'Festival' }])).toEqual([{ id: 'festival', label: 'Festival', scenes: [{ code: 1, name: 'X', group: 'Festival' }] }]);
  });

  it('recent: newest first, no doubles, at most 8, and only scenes the catalog still has', () => {
    expect(pushRecent([1, 2, 3], 2)).toEqual([2, 1, 3]);
    expect(pushRecent([1, 2, 3, 4, 5, 6, 7, 8], 9)).toEqual([9, 1, 2, 3, 4, 5, 6, 7]);
    const [a, b] = SCENE_CATALOG;
    expect(recentScenes([b.code, 999_999, a.code], SCENE_CATALOG)).toEqual([b, a]);
    expect(recentScenes([], SCENE_CATALOG)).toEqual([]);
  });
});
