import { kelvinToRgb, type RGB } from '../color';
import { H8076_PROFILE } from '../govee/profile';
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

const N = H8076_PROFILE.segments; // 7
const fill = (c: RGB, n = N): RGB[] => Array.from({ length: n }, () => c);

test('off -> every segment black', () => {
  expect(previewColorsFromState({ ...ON, on: false, segments: fill(RED) }, N)).toEqual(fill(BLACK));
});

test('segments known -> those (nulls filled with color)', () => {
  const segments = [RED, null, BLUE, ...Array.from({ length: N - 3 }, () => null)];
  expect(previewColorsFromState({ ...ON, color: GREEN, segments }, N)).toEqual([RED, GREEN, BLUE, ...fill(GREEN, N - 3)]);
});

test('color -> every segment', () => {
  expect(previewColorsFromState({ ...ON, color: BLUE }, N)).toEqual(fill(BLUE));
});

test('kelvin -> kelvinToRgb', () => {
  // a white temperature wins over a stale color
  expect(previewColorsFromState({ ...ON, color: RED, kelvin: 2700 }, N)).toEqual(fill(kelvinToRgb(2700)));
});

test('scene/music -> hint palette', () => {
  const scene = previewColorsFromState({ ...ON, scene: { code: 22, name: 'Rainbow' } }, N);
  expect(scene).toHaveLength(N);
  expect(new Set(scene.map((c) => `${c.r},${c.g},${c.b}`)).size).toBeGreaterThanOrEqual(3);
  expect(scene).not.toContainEqual(BLACK);

  // the lamp runs the scene itself: old colors and painted segments do not show
  expect(previewColorsFromState({ ...ON, color: RED, segments: fill(BLUE), scene: { code: 2 } }, N)).toEqual(scene);
  expect(previewColorsFromState({ ...ON, music: { mode: 1, sensitivity: 50 } }, N)).toEqual(scene);
});

test('on with no known color -> warm white', () => {
  expect(previewColorsFromState({ ...ON, color: null }, N)).toEqual(fill(kelvinToRgb(2700)));
});
