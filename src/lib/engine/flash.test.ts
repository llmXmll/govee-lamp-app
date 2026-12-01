/**
 * Flash measurement: whole-lamp light per channel, and swings (big changes between reversals).
 */
import type { RGB } from '../color';
import type { Frame } from '../govee/types';
import { FLASH_RULE, countSwings, lampLevels, maxSwingsInWindow } from './flash';

const RED: RGB = { r: 255, g: 0, b: 0 };
const BLACK: RGB = { r: 0, g: 0, b: 0 };

const frame = (colors: RGB[], brightness = 100): Frame => ({ colors, brightness, kelvin: null });

test('FLASH_RULE is WCAG 2.3.1: at most 3 flashes (6 swings of 0.25 or more) in any second', () => {
  expect(FLASH_RULE).toEqual({ windowMs: 1000, maxSwings: 6, threshold: 0.25 });
});

test('lampLevels: each channel averaged over the lamp (0..1), times brightness', () => {
  const half = lampLevels(frame([...Array(5).fill(RED), ...Array(5).fill(BLACK)], 50));
  expect(half.r).toBeCloseTo(0.25, 10);
  expect([half.g, half.b]).toEqual([0, 0]);
  const orange = lampLevels(frame([{ r: 255, g: 51, b: 0 }]));
  expect(orange.r).toBeCloseTo(1, 10);
  expect(orange.g).toBeCloseTo(0.2, 10);
  expect(lampLevels(frame([]))).toEqual({ r: 0, g: 0, b: 0 });
});

test('a 4 Hz red/black square wave is 8 swings per second', () => {
  const samples: { t: number; v: number }[] = [];
  for (let t = 0; t <= 2000; t += 25) {
    const on = Math.floor(t / 125) % 2 === 0;
    samples.push({ t, v: lampLevels(frame(Array(15).fill(on ? RED : BLACK))).r });
  }
  expect(countSwings(samples.map((s) => s.v))).toBe(16);
  expect(maxSwingsInWindow(samples)).toBe(8);
});

test('changes below the threshold never count, however often they happen', () => {
  const noise = Array.from({ length: 400 }, (_, i) => ((i * 7919) % 101) / 500); // jumps around in 0..0.2
  expect(countSwings(noise)).toBe(0);
  expect(maxSwingsInWindow(noise.map((v, i) => ({ t: i * 10, v })))).toBe(0);
});

test('a slow sine is 2 swings per period; a small dip inside a rise does not split it', () => {
  const period = 4000;
  const values: number[] = [];
  for (let t = 0; t <= 3 * period; t += 50) values.push(0.5 - 0.5 * Math.cos((2 * Math.PI * t) / period));
  expect(countSwings(values)).toBe(6);
  // 0 -> 0.15, dip to 0.1, on to 0.3: one rise of 0.3
  expect(countSwings([0, 0.15, 0.1, 0.3])).toBe(1);
  expect(countSwings([0, 0.3, 0.1, 0.4], 0.25)).toBe(1);
  expect(countSwings([0, 0.3, 0.02, 0.4], 0.25)).toBe(3);
});

test('maxSwingsInWindow: the most swings completing inside any windowMs', () => {
  // swings complete at 100, 400, 700, 1000 and 1300 ms
  const samples = [0, 100, 400, 700, 1000, 1300].map((t, i) => ({ t, v: i % 2 }));
  expect(maxSwingsInWindow(samples, 1000)).toBe(4);
  expect(maxSwingsInWindow(samples, 1201)).toBe(5);
  expect(maxSwingsInWindow([])).toBe(0);
});

describe('non-finite numbers never switch the count off', () => {
  const series = [0, 1, 0, 1, 0, 1];
  // a 10 Hz square wave sampled every 10 ms for 2 s: 20 swings in any second
  const wave = Array.from({ length: 201 }, (_, i) => ({ t: i * 10, v: Math.floor(i / 5) % 2 }));

  test.each([NaN, Infinity, -Infinity])('countSwings skips %p values, first or anywhere else', (bad) => {
    expect(countSwings(series)).toBe(5);
    expect(countSwings([bad, ...series])).toBe(countSwings(series));
    expect(countSwings([0, bad, 1, 0, bad, 1, 0, 1, bad])).toBe(countSwings(series));
  });

  test.each([NaN, Infinity, -Infinity])('maxSwingsInWindow skips samples with a %p level or time', (bad) => {
    expect(maxSwingsInWindow(wave)).toBe(20);
    expect(maxSwingsInWindow([{ t: -10, v: bad }, ...wave])).toBe(maxSwingsInWindow(wave));
    expect(maxSwingsInWindow([...wave.slice(0, 100), { t: 995, v: bad }, ...wave.slice(100)])).toBe(20);
    expect(maxSwingsInWindow([...wave.slice(0, 100), { t: bad, v: 0.5 }, ...wave.slice(100)])).toBe(20);
  });

  test('lampLevels reads each number as the lamp shows it: channels 0-255 and brightness 0-100, NaN as 0', () => {
    const odd = lampLevels(frame([{ r: NaN, g: Infinity, b: -Infinity }, RED]));
    expect(odd.r).toBeCloseTo(0.5, 10); // NaN -> 0, next to 255
    expect(odd.g).toBeCloseTo(0.5, 10); // Infinity -> 255
    expect(odd.b).toBeCloseTo(0, 10); // -Infinity -> 0
    const outOfRange = lampLevels(frame([{ r: 510, g: -255, b: 0 }]));
    expect(outOfRange.r).toBeCloseTo(1, 10);
    expect(outOfRange.g).toBeCloseTo(0, 10);
    for (const brightness of [NaN, Infinity, -Infinity, 250, -5]) {
      const levels = lampLevels(frame([RED, { r: NaN, g: NaN, b: NaN }], brightness));
      expect([levels.r, levels.g, levels.b].every(Number.isFinite)).toBe(true);
    }
    expect(lampLevels(frame([RED], NaN)).r).toBeCloseTo(0, 10);
    expect(lampLevels(frame([RED], Infinity)).r).toBeCloseTo(1, 10);
    expect(lampLevels(frame([RED], 250)).r).toBeCloseTo(1, 10);
    expect(lampLevels(frame([RED], -5)).r).toBeCloseTo(0, 10);
  });
});
