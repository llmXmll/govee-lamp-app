import type { RGB } from '@/lib/color';

import { camera, exposureFor, lampGeometry, lightMatrix, linearLights, shadeRoom, thumbExposure, tone, toneRGB } from './roomLight';

const reds: RGB[] = Array.from({ length: 15 }, (_, i) => ({ r: 100 + i * 10, g: 0, b: 30 - i * 2 }));
const black: RGB[] = Array.from({ length: 15 }, () => ({ r: 0, g: 0, b: 0 }));

/** Sum of segment i's weight over the pixels of surface `kind` (0 left wall, 1 right wall, 2 floor, 3 ceiling). */
function surfaceWeight(m: ReturnType<typeof lightMatrix>, kind: number, i: number): number {
  let sum = 0;
  for (let p = 0; p < m.width * m.height; p++) if (m.kind[p] === kind) sum += m.M[p * m.segments + i];
  return sum;
}

describe('lightMatrix', () => {
  const m = lightMatrix(15, 40, 48);

  it.each([7, 14, 15])('has one weight per pixel per segment for %i segments', (n) => {
    const mm = lightMatrix(n, 24, 30);
    expect(mm.segments).toBe(n);
    expect(mm.M).toHaveLength(24 * 30 * n);
    expect(mm.tint).toHaveLength(24 * 30 * 3);
    expect(mm.ambient).toHaveLength(24 * 30 * 3);
    expect(mm.kind).toHaveLength(24 * 30);
    expect(mm.peak).toBeGreaterThan(0);
  });

  it('is deterministic', () => {
    const again = lightMatrix(15, 40, 48);
    expect(Array.from(again.M)).toEqual(Array.from(m.M));
    expect(Array.from(again.dither)).toEqual(Array.from(m.dither));
  });

  it('sees every room surface: both walls, the floor and the ceiling', () => {
    const kinds = new Set(Array.from(m.kind));
    expect(kinds).toEqual(new Set([0, 1, 2, 3]));
    expect(m.kind[0]).toBe(0); // top-left pixel: the left wall
    expect(m.kind[m.width - 1]).toBe(1); // top-right: the right wall
    expect(m.kind[Math.floor(m.width / 2)]).toBe(3); // top-centre: the ceiling corner
    expect(m.kind[m.width * m.height - 1]).toBe(2); // bottom-right: the floor
  });

  it('lights the walls symmetrically about the lamp axis (the room, the lamp and the camera sit on one diagonal)', () => {
    for (let py = 0; py < m.height; py++) {
      for (let px = 0; px < m.width / 2; px++) {
        const a = py * m.width + px;
        const b = py * m.width + (m.width - 1 - px);
        if (m.kind[a] !== 0 || m.kind[b] !== 1) continue;
        for (let i = 0; i < 15; i++) {
          const l = m.M[a * 15 + i];
          const r = m.M[b * 15 + i];
          expect(Math.abs(l - r)).toBeLessThanOrEqual(1e-3 * Math.max(l, r));
        }
      }
    }
  });

  it('a lit bottom segment contributes more to the floor than a top one', () => {
    expect(surfaceWeight(m, 2, 0)).toBeGreaterThan(surfaceWeight(m, 2, 14));
    expect(surfaceWeight(m, 3, 14)).toBeGreaterThan(surfaceWeight(m, 3, 0));
  });

  it('frames the corner: the lamp axis is the centre column, the foot near the bottom, the ceiling corner near the top', () => {
    const geo = lampGeometry(camera(361 / 432), 15, 361, 432, 1);
    expect(geo.x).toBeCloseTo(361 / 2, 3);
    expect(geo.floorY).toBeGreaterThan(432 * 0.85);
    expect(geo.floorY).toBeLessThan(432);
    expect(geo.top).toBeGreaterThan(0);
    expect(geo.top).toBeLessThan(geo.floorY);
    expect(geo.seg).toHaveLength(15);
    // segment 0 is the lowest on screen, segments stack upwards without gaps
    expect(geo.seg[0][0]).toBeGreaterThan(geo.seg[14][0]);
    for (let i = 1; i < 15; i++) expect(geo.seg[i][0]).toBeCloseTo(geo.seg[i - 1][1], 6);
  });
});

describe('lights and tone', () => {
  it('brightness 0 is off: no light at all', () => {
    const off = linearLights(reds, 100, false);
    const dark = linearLights(reds, 0, true);
    expect(off).toHaveLength(45);
    expect(Array.from(off)).toEqual(new Array(45).fill(0));
    expect(Array.from(dark)).toEqual(new Array(45).fill(0));
  });

  it('scales linear light with brightness', () => {
    const full = linearLights(reds, 100, true);
    const half = linearLights(reds, 50, true);
    expect(full[0]).toBeGreaterThan(0);
    expect(half[0]).toBeCloseTo(full[0] / 2, 6);
    expect(full[1]).toBe(0);
  });

  it('thumb exposure lands the brightest channel at 0.9 and never gains more than 4x', () => {
    const white: RGB[] = [{ r: 255, g: 255, b: 255 }];
    expect(thumbExposure(white, 100)).toBeCloseTo(0.9, 6);
    expect(thumbExposure(white, 50)).toBeCloseTo(1.8, 6);
    expect(thumbExposure(black, 100)).toBe(1);
    expect(thumbExposure([{ r: 20, g: 0, b: 0 }], 100)).toBe(4);
  });

  it('tone maps 0 to 0 and saturates to 255', () => {
    expect(tone(0)).toBe(0);
    expect(tone(-1)).toBe(0);
    expect(tone(100)).toBeCloseTo(255, 1);
    expect(tone(0.5)).toBeGreaterThan(100);
    expect(tone(0.5)).toBeLessThan(200);
    expect(toneRGB(3, 0, 0, 0.3)[1]).toBeGreaterThan(0); // hot cores spill toward orange
    expect(toneRGB(3, 0, 0, 0.3)[1]).toBeGreaterThan(toneRGB(3, 0, 0, 0.3)[2]);
  });

  it('exposure is deterministic and the same for every size of one aspect', () => {
    expect(exposureFor(15, 361 / 432)).toBe(exposureFor(15, 361 / 432));
    expect(exposureFor(15, 361 / 432)).toBeGreaterThan(0);
    expect(exposureFor(7, 1)).not.toBe(exposureFor(15, 1));
  });
});

describe('shadeRoom', () => {
  const m = lightMatrix(15, 24, 30);
  const out = new Uint8ClampedArray(24 * 30 * 4);

  it('all-black colours give the ambient-only image: dim but not black, opaque', () => {
    shadeRoom(m, linearLights(black, 100, true), 1, out);
    let max = 0;
    let sum = 0;
    for (let p = 0; p < 24 * 30; p++) {
      expect(out[p * 4 + 3]).toBe(255);
      max = Math.max(max, out[p * 4], out[p * 4 + 1], out[p * 4 + 2]);
      sum += out[p * 4] + out[p * 4 + 1] + out[p * 4 + 2];
    }
    expect(sum).toBeGreaterThan(0);
    expect(max).toBeLessThan(40);
    const off = new Uint8ClampedArray(24 * 30 * 4);
    shadeRoom(m, linearLights(reds, 100, false), 1, off);
    expect(Array.from(off)).toEqual(Array.from(out));
  });

  it('red lights make a red-dominant wall', () => {
    shadeRoom(m, linearLights(reds, 100, true), exposureFor(15, 24 / 30), out);
    let r = 0;
    let g = 0;
    let b = 0;
    for (let p = 0; p < 24 * 30; p++) {
      if (m.kind[p] > 1) continue;
      r += out[p * 4];
      g += out[p * 4 + 1];
      b += out[p * 4 + 2];
    }
    expect(r).toBeGreaterThan(g * 2);
    expect(r).toBeGreaterThan(b * 2);
  });
});
