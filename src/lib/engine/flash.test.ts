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
