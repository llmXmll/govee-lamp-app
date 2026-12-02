import fs from 'node:fs';
import path from 'node:path';

import { Colors, gridItemWidth, gutter, Motion, Type } from './theme';

/** The spring table of docs/DESIGN.md §1, e.g. "| `press` | `{ duration: 250, dampingRatio: 0.7 }` |". */
function designSprings(): Record<string, { duration: number; dampingRatio: number }> {
  const doc = fs.readFileSync(path.resolve(__dirname, '..', '..', 'docs', 'DESIGN.md'), 'utf8');
  const rows = doc.matchAll(/\| `(\w+)` \| `\{ duration: (\d+), dampingRatio: ([\d.]+) \}` \|/g);
  return Object.fromEntries([...rows].map(([, name, duration, ratio]) => [name, { duration: Number(duration), dampingRatio: Number(ratio) }]));
}

describe('theme', () => {
  it('gutter(390) === 16 and gutter(430) === 20', () => {
    expect(gutter(390)).toBe(16);
    expect(gutter(430)).toBe(20);
    expect(gutter(413)).toBe(16);
    expect(gutter(414)).toBe(20);
  });

  it('gridItemWidth(358, 6, 8): 6 items + 5 gaps fit in 358 and leave < 3 pt', () => {
    const width = gridItemWidth(358, 6, 8);
    const used = 6 * width + 5 * 8;
    expect(used).toBeLessThanOrEqual(358);
    expect(358 - used).toBeLessThan(3);
  });

  it('gridItemWidth floors to the half point and never goes negative', () => {
    expect(gridItemWidth(361, 6, 8)).toBe(53.5);
    expect(gridItemWidth(360, 6, 8)).toBe(53);
    expect(gridItemWidth(358, 4, 12)).toBe(80.5);
    expect(gridItemWidth(0, 6, 8)).toBe(0);
    expect(gridItemWidth(358, 0, 8)).toBe(0);
  });

  it('Motion configs match DESIGN.md', () => {
    expect(Motion).toEqual({
      press: { duration: 250, dampingRatio: 0.7 },
      snappy: { duration: 350, dampingRatio: 0.85 },
      bouncy: { duration: 500, dampingRatio: 0.6 },
      gentle: { duration: 450, dampingRatio: 1 },
    });
    expect(Motion).toEqual(designSprings());
  });

  it('no two Colors tokens share a value (one glass set, one accentEdge)', () => {
    const values = Object.values(Colors);
    expect(new Set(values).size).toBe(values.length);
  });

  it('Type uses the Apple text-style sizes', () => {
    expect(Object.fromEntries(Object.entries(Type).map(([k, v]) => [k, v.fontSize]))).toEqual({
      title: 34,
      h2: 22,
      h3: 17,
      body: 17,
      callout: 16,
      caption: 13,
      tiny: 11,
    });
    expect(Type.h3.fontWeight).toBe('600');
  });
});
