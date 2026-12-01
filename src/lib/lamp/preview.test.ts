import { kelvinToRgb, type RGB } from '../color';
import type { LampState } from '../govee/types';
import { previewColorsFromState } from './preview';

const RED: RGB = { r: 255, g: 0, b: 0 };
const GREEN: RGB = { r: 0, g: 255, b: 0 };
const BLUE: RGB = { r: 0, g: 0, b: 255 };
const BLACK: RGB = { r: 0, g: 0, b: 0 };

const ON: LampState = {
  reachable: true,
  on: true,
  brightness: 80,
  color: GREEN,
  kelvin: null,
  segments: null,
  scene: null,
  music: null,
  gradient: null,
  updatedAt: 0,
  source: 'demo',
};

const fill = (c: RGB, n = 15): RGB[] => Array.from({ length: n }, () => c);

test('off -> 15 black', () => {
  expect(previewColorsFromState({ ...ON, on: false, segments: fill(RED) }, 15)).toEqual(fill(BLACK));
});

test('segments known -> those (nulls filled with color)', () => {
  const segments = [RED, null, BLUE, ...Array.from({ length: 12 }, () => null)];
  expect(previewColorsFromState({ ...ON, color: GREEN, segments }, 15)).toEqual([RED, GREEN, BLUE, ...fill(GREEN, 12)]);
});

test('color -> every segment', () => {
  expect(previewColorsFromState({ ...ON, color: BLUE }, 15)).toEqual(fill(BLUE));
});

test('kelvin -> kelvinToRgb', () => {
  // a white temperature wins over a stale color
  expect(previewColorsFromState({ ...ON, color: RED, kelvin: 2700 }, 15)).toEqual(fill(kelvinToRgb(2700)));
});

test('scene/music -> hint palette', () => {
  const scene = previewColorsFromState({ ...ON, scene: { code: 22, name: 'Rainbow' } }, 15);
  expect(scene).toHaveLength(15);
  expect(new Set(scene.map((c) => `${c.r},${c.g},${c.b}`)).size).toBeGreaterThanOrEqual(3);
  expect(scene).not.toContainEqual(BLACK);

  // the lamp runs the scene itself: old colors and painted segments do not show
  expect(previewColorsFromState({ ...ON, color: RED, segments: fill(BLUE), scene: { code: 2 } }, 15)).toEqual(scene);
  expect(previewColorsFromState({ ...ON, music: { mode: 1, sensitivity: 50 } }, 15)).toEqual(scene);
});

test('on with no known color -> warm white', () => {
  expect(previewColorsFromState({ ...ON, color: null }, 15)).toEqual(fill(kelvinToRgb(2700)));
});
