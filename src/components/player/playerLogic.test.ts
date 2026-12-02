import { findBuiltin } from '@/lib/engine/builtins';
import type { LightProgram } from '@/lib/engine/program';

import { describeLayers, kindLabel, loopProgress, neighbour, PROGRESS_DASHES } from './playerLogic';

const rainbow = findBuiltin('builtin-rainbow-flow')!;
const warm = findBuiltin('builtin-warm-evening')!;
const night = findBuiltin('builtin-night-light')!;
const music = findBuiltin('builtin-music-sync')!;

describe('kindLabel', () => {
  it('names the four kinds the setlist shows', () => {
    expect(kindLabel(rainbow)).toBe('Animated');
    expect(kindLabel(warm)).toBe('Still');
    expect(kindLabel(night)).toBe('Lamp scene');
    expect(kindLabel(music)).toBe('Music mode');
  });
});

describe('loopProgress', () => {
  it('is null (all dashes lit) for native and still programs, and when nothing has started', () => {
    expect(loopProgress(night, 0, 1000)).toBeNull();
    expect(loopProgress(warm, 0, 1000)).toBeNull();
    expect(loopProgress(rainbow, null, 1000)).toBeNull();
  });

  it('is the position in the loop as the renderer times it (Rainbow Flow: 4000 * 50 / pace ms), wrapping while it loops', () => {
    expect(loopProgress(rainbow, 1000, 1000)).toBe(0);
    expect(loopProgress(rainbow, 1000, 3500)).toBeCloseTo(0.25); // default pace 20: 10 s
    expect(loopProgress(rainbow, 1000, 13500)).toBeCloseTo(0.25);
    expect(loopProgress(rainbow, 0, 1000, { pace: 50 })).toBeCloseTo(0.25); // the player's pace: 4 s
    expect(loopProgress(rainbow, 0, 2500, { pace: 100 })).toBeCloseTo(0.25); // 2 s, not durationMs' 10
    const timed: LightProgram = { ...rainbow, layers: [{ effect: 'colorCycle', colors: ['#f00', '#00f'] }], durationMs: 4000 };
    expect(loopProgress(timed, 0, 1000)).toBeCloseTo(0.25);
    expect(loopProgress({ ...rainbow, layers: [{ effect: 'wave', colors: ['#f00', '#00f'], speed: 0 }] }, 0, 1000)).toBeNull();
  });

  it('holds at the end when the program does not loop', () => {
    const once: LightProgram = { ...rainbow, loop: false };
    expect(loopProgress(once, 0, 50_000)).toBe(1);
  });

  it('PROGRESS_DASHES is the reference bar', () => {
    expect(PROGRESS_DASHES).toBe(12);
  });
});

describe('neighbour', () => {
  const list = [rainbow, warm, night];
  it('moves through the setlist and wraps', () => {
    expect(neighbour(list, rainbow.id, 1)).toBe(warm);
    expect(neighbour(list, night.id, 1)).toBe(rainbow);
    expect(neighbour(list, rainbow.id, -1)).toBe(night);
  });
  it('starts from the first program when the current one is not in the list', () => {
    expect(neighbour(list, null, 1)).toBe(rainbow);
    expect(neighbour(list, 'nope', -1)).toBe(rainbow);
    expect(neighbour([], null, 1)).toBeNull();
  });
});

describe('describeLayers', () => {
  it('describes each layer in words, bottom first', () => {
    const lines = describeLayers(findBuiltin('builtin-aurora-night')!);
    expect(lines).toHaveLength(3);
    expect(lines[2]).toBe('Loops every 13.3 s.'); // the aurora layer at speed 15, the slower of the two
    expect(lines[0]).toMatch(/^1\. Aurora/);
    expect(lines[0]).toMatch(/#00ff9c/);
    expect(lines[0]).toMatch(/speed 15/);
    expect(lines[1]).toMatch(/^2\. Sparkle/);
    expect(lines[1]).toMatch(/added on top/);
  });
  it('explains native programs and fire fields', () => {
    expect(describeLayers(night)).toEqual(["The lamp's own scene Night Light (code 2)."]);
    expect(describeLayers(music)[0]).toMatch(/^Music mode/);
    const fire = describeLayers(findBuiltin('builtin-fire-campfire')!);
    expect(fire[0]).toMatch(/height from the .* param/);
    expect(fire[0]).toMatch(/ember 45/);
  });
  it('names params by their $key', () => {
    expect(describeLayers(rainbow)[0]).toMatch(/speed from the Speed param/);
  });
});
