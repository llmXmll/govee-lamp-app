import research from '../../../docs/research/h8076_profile.json';

import { KELVIN_TRACK } from '@/components/color/palettes';
import { kelvinToRgb, toHex } from '../color';
import { H8076_PROFILE, isSupportedSku } from './profile';
import { LampError } from './types';

describe('H8076_PROFILE follows docs/research/h8076_profile.json (PROTOCOL.md §8.6.4)', () => {
  test('7 segments, bottom first', () => {
    expect(H8076_PROFILE.segments).toBe(research.segments);
    expect(H8076_PROFILE.segments).toBe(7);
    expect(H8076_PROFILE.segmentOrder).toBe(research.segmentOrder);
  });

  test('kelvin 2200-6500 (the cloud declares 2000-9000, never sent); brightness 1-100', () => {
    expect(H8076_PROFILE.kelvin).toEqual(research.kelvin);
    expect(H8076_PROFILE.kelvin).toEqual({ min: 2200, max: 6500 });
    expect(H8076_PROFILE.brightness).toEqual(research.brightness);
  });

  test('music modes carry the 33 05 0f packet code: 0, 4, 8, 2, 6, 7', () => {
    expect(H8076_PROFILE.musicModes.map(({ id, name, packetCode }) => ({ name, id, packetCode }))).toEqual(research.musicModes);
    expect(H8076_PROFILE.musicModes.map((m) => m.packetCode)).toEqual([0, 4, 8, 2, 6, 7]);
  });

  test('sku and aliases', () => {
    expect(H8076_PROFILE.sku).toBe(research.sku);
    expect(H8076_PROFILE.aliases).toEqual(research.aliases);
    expect(isSupportedSku('h8076a')).toBe(true);
    expect(isSupportedSku('H6076')).toBe(false);
  });
});

test('LampError accepts the permission_denied code', () => {
  expect(new LampError('x', 'permission_denied').code).toBe('permission_denied');
});

test('KELVIN_TRACK: 6 evenly spaced stops from the profile kelvin min to max', () => {
  const { min, max } = H8076_PROFILE.kelvin;
  expect(KELVIN_TRACK).toHaveLength(6);
  expect(KELVIN_TRACK[0]).toBe(toHex(kelvinToRgb(min)));
  expect(KELVIN_TRACK[5]).toBe(toHex(kelvinToRgb(max)));
  const step = (max - min) / 5;
  expect(KELVIN_TRACK).toEqual([0, 1, 2, 3, 4, 5].map((i) => toHex(kelvinToRgb(Math.round(min + i * step)))));
});
