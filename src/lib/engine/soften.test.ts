import type { RGB } from '@/lib/color';
import type { Frame } from '@/lib/govee/types';

import { softenFrame } from './soften';

const BLACK: RGB = { r: 0, g: 0, b: 0 };
const RED: RGB = { r: 255, g: 0, b: 0 };
const spike = (n = 14, at = 6): Frame => ({ colors: Array.from({ length: n }, (_, i) => (i === at ? RED : BLACK)), brightness: 80 });
const sum = (f: Frame) => f.colors.reduce((a, c) => a + c.r, 0);

describe('softenFrame', () => {
  test('zero softness: the very same frame comes back', () => {
    const f = spike();
    expect(softenFrame(f, 0)).toBe(f);
  });

  test('a little and a lot of softness spread one lit segment into its neighbours, soft wider, light kept', () => {
    const balanced = softenFrame(spike(), 0.7);
    const soft = softenFrame(spike(), 1.4);
    expect(balanced.colors[6]!.r).toBeLessThan(255);
    expect(balanced.colors[5]!.r).toBeGreaterThan(0);
    expect(balanced.colors[5]).toEqual(balanced.colors[7]);
    expect(soft.colors[6]!.r).toBeLessThan(balanced.colors[6]!.r);
    expect(soft.colors[8]!.r).toBeGreaterThan(balanced.colors[8]!.r);
    expect(Math.abs(sum(balanced) - 255)).toBeLessThanOrEqual(3);
    expect(Math.abs(sum(soft) - 255)).toBeLessThanOrEqual(3);
    expect(soft.brightness).toBe(80);
  });

  test('a solid frame stays exactly solid, ends included', () => {
    const f: Frame = { colors: Array.from({ length: 14 }, () => ({ r: 200, g: 31, b: 75 })), brightness: 50 };
    expect(softenFrame(f, 1.4).colors).toEqual(f.colors);
  });

  test('a white-temperature frame and a single segment are left alone', () => {
    const white: Frame = { ...spike(), kelvin: 2700 };
    expect(softenFrame(white, 1.4)).toBe(white);
    const one: Frame = { colors: [RED], brightness: 10 };
    expect(softenFrame(one, 1.4)).toBe(one);
  });

  test('the input frame is not changed', () => {
    const f = spike();
    softenFrame(f, 1.4);
    expect(f.colors[6]).toEqual(RED);
    expect(f.colors[5]).toEqual(BLACK);
  });
});
