import {
  applyCapabilities,
  DEFAULT_CAPABILITIES,
  ptRealGapMs,
  sanitizeCapabilities,
  wholeLampSegments,
  type LampCapabilities,
} from './capabilities';
import { H8076_PROFILE } from './profile';

describe('DEFAULT_CAPABILITIES', () => {
  test('PROTOCOL.md defaults: 20 Hz, 1000 ms wake, 7 segments bottom first, 2200-6500 K, min brightness 1, every verdict unknown', () => {
    expect(DEFAULT_CAPABILITIES).toEqual({
      maxFrameHz: 20,
      wakeMs: 1000,
      segments: 7,
      segmentOrder: 'bottom-to-top',
      kelvin: { min: 2200, max: 6500 },
      minBrightness: 1,
      lanPtReal: 'unknown',
      colorwcLocksPtReal: 'unknown',
      segmentBrightnessLan: 'unknown',
      firmwareScenes: 'unknown',
      libraryScenes: 'unknown',
      musicLan: 'unknown',
      razer: 'unknown',
      icCount: null,
      measuredAt: null,
    });
    expect(DEFAULT_CAPABILITIES).toMatchObject({ maxFrameHz: 20, wakeMs: 1000, segments: 7, lanPtReal: 'unknown', razer: 'unknown', icCount: null, measuredAt: null });
  });

  test('matches the H8076 profile', () => {
    expect(DEFAULT_CAPABILITIES.segments).toBe(H8076_PROFILE.segments);
    expect(DEFAULT_CAPABILITIES.kelvin).toEqual(H8076_PROFILE.kelvin);
    expect(DEFAULT_CAPABILITIES.minBrightness).toBe(H8076_PROFILE.brightness.min);
  });
});

describe('applyCapabilities', () => {
  test('writes segments, segmentOrder, kelvin and brightness.min onto a new profile; musicModes untouched', () => {
    const caps: LampCapabilities = { ...DEFAULT_CAPABILITIES, segments: 14, segmentOrder: 'top-to-bottom', kelvin: { min: 2700, max: 6500 }, minBrightness: 5 };
    const out = applyCapabilities(H8076_PROFILE, caps);
    expect(out).toMatchObject({ segments: 14, segmentOrder: 'top-to-bottom', kelvin: { min: 2700, max: 6500 }, brightness: { min: 5, max: 100 } });
    expect(out.musicModes).toBe(H8076_PROFILE.musicModes);
    expect(out).not.toBe(H8076_PROFILE);
    expect(H8076_PROFILE.segments).toBe(7);
    expect(out.kelvin).not.toBe(caps.kelvin);
  });

  test('with the defaults it reproduces the profile', () => {
    expect(applyCapabilities(H8076_PROFILE, DEFAULT_CAPABILITIES)).toEqual(H8076_PROFILE);
  });
});

test('wholeLampSegments: [0 .. segments-1]', () => {
  expect(wholeLampSegments(H8076_PROFILE)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  expect(wholeLampSegments({ ...H8076_PROFILE, segments: 14 })).toHaveLength(14);
});

test('ptRealGapMs: round(1000 / maxFrameHz), never below 16', () => {
  expect(ptRealGapMs(DEFAULT_CAPABILITIES)).toBe(50);
  expect(ptRealGapMs({ ...DEFAULT_CAPABILITIES, maxFrameHz: 60 })).toBe(17);
  expect(ptRealGapMs({ ...DEFAULT_CAPABILITIES, maxFrameHz: 200 })).toBe(16);
  expect(ptRealGapMs({ ...DEFAULT_CAPABILITIES, maxFrameHz: 30 })).toBe(33);
});

describe('sanitizeCapabilities', () => {
  test('defaults for anything missing or out of range', () => {
    expect(sanitizeCapabilities({ segments: 9, maxFrameHz: 'fast', lanPtReal: 'maybe' })).toEqual(DEFAULT_CAPABILITIES);
    expect(sanitizeCapabilities(undefined)).toEqual(DEFAULT_CAPABILITIES);
    expect(sanitizeCapabilities(null)).toEqual(DEFAULT_CAPABILITIES);
    expect(sanitizeCapabilities('x')).toEqual(DEFAULT_CAPABILITIES);
    expect(sanitizeCapabilities([])).toEqual(DEFAULT_CAPABILITIES);
    expect(sanitizeCapabilities({})).toEqual(DEFAULT_CAPABILITIES);
  });

  test('keeps valid values', () => {
    const measured: LampCapabilities = {
      maxFrameHz: 60,
      wakeMs: 300,
      segments: 14,
      segmentOrder: 'top-to-bottom',
      kelvin: { min: 2000, max: 9000 },
      minBrightness: 3,
      lanPtReal: 'confirmed',
      colorwcLocksPtReal: 'unlikely',
      segmentBrightnessLan: 'confirmed',
      firmwareScenes: 'confirmed',
      libraryScenes: 'unlikely',
      musicLan: 'confirmed',
      razer: 'confirmed',
      icCount: 14,
      measuredAt: 1_700_000_000_000,
    };
    expect(sanitizeCapabilities(measured)).toEqual(measured);
    expect(sanitizeCapabilities({ ...measured, extra: 1 })).toEqual(measured);
  });

  test('out-of-range numbers fall back one field at a time', () => {
    expect(sanitizeCapabilities({ maxFrameHz: 0, wakeMs: -1, minBrightness: 0 })).toEqual(DEFAULT_CAPABILITIES);
    expect(sanitizeCapabilities({ maxFrameHz: Infinity, wakeMs: NaN, icCount: 2.5 })).toEqual(DEFAULT_CAPABILITIES);
    expect(sanitizeCapabilities({ kelvin: { min: 6500, max: 2200 } })).toEqual(DEFAULT_CAPABILITIES);
    expect(sanitizeCapabilities({ kelvin: { min: 2700 } })).toEqual(DEFAULT_CAPABILITIES);
    expect(sanitizeCapabilities({ maxFrameHz: 1000, segments: 14 })).toEqual({ ...DEFAULT_CAPABILITIES, segments: 14 });
    expect(sanitizeCapabilities({ icCount: 0, measuredAt: 5 })).toEqual({ ...DEFAULT_CAPABILITIES, icCount: 0, measuredAt: 5 });
  });
});
