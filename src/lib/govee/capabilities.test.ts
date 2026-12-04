import {
  applyCapabilities,
  DEFAULT_CAPABILITIES,
  INITIAL_CAPABILITIES,
  MIN_RAZER_GAP_MS,
  paintedSegments,
  RAZER_SMOOTH_MAX_HZ,
  ptRealGapMs,
  razerOpen,
  razerZones,
  streamGapMs,
  streamHz,
  sanitizeCapabilities,
  upgradeUnmeasured,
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
      razerMaxHz: 30,
      razerOrder: 'bottom-to-top',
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

describe('INITIAL_CAPABILITIES', () => {
  test('a fresh install starts from what the real H8076A showed: razer open on 14 ICs at 40/s; ptReal still unknown (the green check asks); never counts as measured', () => {
    expect(INITIAL_CAPABILITIES).toEqual({ ...DEFAULT_CAPABILITIES, razer: 'confirmed', icCount: 14, razerMaxHz: RAZER_SMOOTH_MAX_HZ });
    expect(INITIAL_CAPABILITIES.lanPtReal).toBe('unknown');
    expect(INITIAL_CAPABILITIES.measuredAt).toBeNull();
    expect(paintedSegments(INITIAL_CAPABILITIES)).toBe(14);
  });
});

describe('upgradeUnmeasured', () => {
  test('never-measured defaults become INITIAL_CAPABILITIES; anything measured or already decided on razer/icCount is returned as is', () => {
    expect(upgradeUnmeasured(DEFAULT_CAPABILITIES)).toEqual(INITIAL_CAPABILITIES);
    expect(upgradeUnmeasured({ ...DEFAULT_CAPABILITIES, lanPtReal: 'confirmed' })).toEqual({ ...INITIAL_CAPABILITIES, lanPtReal: 'confirmed' });
    const measured = { ...DEFAULT_CAPABILITIES, measuredAt: 1 };
    expect(upgradeUnmeasured(measured)).toBe(measured);
    const sevenIcs = { ...DEFAULT_CAPABILITIES, razer: 'confirmed' as const, icCount: 7 };
    expect(upgradeUnmeasured(sevenIcs)).toBe(sevenIcs);
    const denied = { ...DEFAULT_CAPABILITIES, razer: 'unlikely' as const };
    expect(upgradeUnmeasured(denied)).toBe(denied);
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

test('ptRealGapMs: half the frame period (the timer sets the rate, the queue only a floor), never below 16', () => {
  expect(ptRealGapMs(DEFAULT_CAPABILITIES)).toBe(25);
  expect(ptRealGapMs({ ...DEFAULT_CAPABILITIES, maxFrameHz: 10 })).toBe(50);
  expect(ptRealGapMs({ ...DEFAULT_CAPABILITIES, maxFrameHz: 60 })).toBe(16);
  expect(ptRealGapMs({ ...DEFAULT_CAPABILITIES, maxFrameHz: 30 })).toBe(17);
  expect(streamGapMs(60, MIN_RAZER_GAP_MS)).toBe(8);
  expect(streamGapMs(20, MIN_RAZER_GAP_MS)).toBe(25);
});

describe('the razer (DreamView) channel', () => {
  const confirmed: LampCapabilities = { ...DEFAULT_CAPABILITIES, razer: 'confirmed', icCount: 14, razerMaxHz: 45 };

  test('open only when Lamp Lab confirmed it', () => {
    expect(razerOpen(DEFAULT_CAPABILITIES)).toBe(false);
    expect(razerOpen({ ...DEFAULT_CAPABILITIES, razer: 'unlikely' })).toBe(false);
    expect(razerOpen(confirmed)).toBe(true);
  });

  test('14 zones once the ICs were told apart, else 7', () => {
    expect(razerZones(confirmed)).toBe(14);
    expect(razerZones({ ...confirmed, icCount: 7 })).toBe(7);
    expect(razerZones({ ...confirmed, icCount: null })).toBe(7);
  });

  test('the app paints 14 segments over an open 14-zone channel, although ptReal lights 7', () => {
    expect(paintedSegments(confirmed)).toBe(14);
    expect(paintedSegments({ ...confirmed, razer: 'unknown' })).toBe(7);
    expect(paintedSegments({ ...confirmed, icCount: 7 })).toBe(7);
    expect(paintedSegments({ ...DEFAULT_CAPABILITIES, segments: 14 })).toBe(14);
    expect(applyCapabilities(H8076_PROFILE, confirmed).segments).toBe(14);
  });

  test('streamHz: 40 over razer whatever rate the Lab sweep reported, else the ptReal ceiling; floor 1', () => {
    expect(streamHz(confirmed)).toBe(40);
    expect(streamHz({ ...confirmed, razerMaxHz: 20 })).toBe(40);
    expect(streamHz(DEFAULT_CAPABILITIES)).toBe(20);
    expect(streamHz({ ...DEFAULT_CAPABILITIES, maxFrameHz: 0.2 })).toBe(1);
  });

  test('sanitize: a bad razerMaxHz or razerOrder takes its default', () => {
    const s = sanitizeCapabilities({ ...confirmed, razerMaxHz: 900, razerOrder: 'sideways' });
    expect(s.razerMaxHz).toBe(30);
    expect(s.razerOrder).toBe('bottom-to-top');
  });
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
      razerMaxHz: 60,
      razerOrder: 'top-to-bottom',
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
