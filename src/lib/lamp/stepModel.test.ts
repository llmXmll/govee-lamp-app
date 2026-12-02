/**
 * The one model of what a control or sequence step does to the lamp: the service uses it for the
 * optimistic state and the flash limiter's judging alike.
 */
import { kelvinToRgb, type RGB } from '../color';
import { H8076_PROFILE } from '../govee/profile';
import type { LampState } from '../govee/types';
import { INITIAL_LAMP_STATE } from './service';
import { applyChange, lookLevels, looksOpaque, nativeChanges, resolveStep, type LampLook } from './stepModel';

const red: RGB = { r: 255, g: 0, b: 0 };
const blue: RGB = { r: 0, g: 0, b: 255 };
const N = H8076_PROFILE.segments; // 7
const fill = <T>(value: T, n = N): T[] => Array.from({ length: n }, () => value);
const look = (patch: Partial<LampState> = {}, segmentBrightness = fill(100)): LampLook => ({
  state: { ...INITIAL_LAMP_STATE, on: true, brightness: 80, color: red, segments: fill(red), ...patch },
  segmentBrightness,
});
const P = H8076_PROFILE;

test('resolveStep parses and clamps a step into a change; steps without a lamp change or with an unreadable color are null', () => {
  expect(resolveStep({ kind: 'color', color: 'red' }, P)).toEqual({ kind: 'color', rgb: red });
  expect(resolveStep({ kind: 'color', color: 'kelvin:4000' }, P)).toEqual({ kind: 'white', kelvin: 4000 });
  expect(resolveStep({ kind: 'white', kelvin: 50_000 }, P)).toEqual({ kind: 'white', kelvin: P.kelvin.max });
  expect(resolveStep({ kind: 'brightness', value: 500 }, P)).toEqual({ kind: 'brightness', value: 100 });
  expect(resolveStep({ kind: 'segments', colors: ['#0000ff', '', 'banana'] }, P)).toEqual({ kind: 'segments', colors: [blue, null, null] });
  expect(resolveStep({ kind: 'segments', colors: ['', 'banana'] }, P)).toBeNull(); // paints nothing
  expect(resolveStep({ kind: 'segmentBrightness', segments: [99], value: 50 }, P)).toBeNull();
  expect(resolveStep({ kind: 'segmentBrightness', segments: [0, 99, -1, 2.5, 3], value: 250 }, P)).toEqual({
    kind: 'segmentBrightness',
    segments: [0, 3],
    value: 100,
  });
  expect(resolveStep({ kind: 'scene', code: 22, name: 'Rainbow' }, P)).toEqual({ kind: 'scene', scene: { code: 22, name: 'Rainbow' } });
  expect(resolveStep({ kind: 'music', mode: 2, sensitivity: 150, color: 'red' }, P)).toEqual({
    kind: 'music',
    music: { mode: 2, sensitivity: 100, rgb: red },
  });
  const errors: string[] = [];
  const report = (m: string) => errors.push(m);
  expect(resolveStep({ kind: 'color', color: 'banana' }, P, report)).toBeNull();
  expect(resolveStep({ kind: 'scene', code: 70_000 }, P, report)).toBeNull();
  expect(resolveStep({ kind: 'music', mode: 9, sensitivity: 50 }, P, report)).toBeNull();
  expect(errors).toEqual(['Unknown color "banana".', 'Unknown scene 70000.', 'Unknown music mode 9.']);
  expect(resolveStep({ kind: 'music', mode: 2, sensitivity: 50, color: 'banana' }, P)).toBeNull();
  expect(resolveStep({ kind: 'runProgram', programId: 'p' }, P)).toBeNull();
  expect(resolveStep({ kind: 'stopProgram' }, P)).toBeNull();
  expect(resolveStep({ kind: 'wait', ms: 10 }, P)).toBeNull();
  expect(() => resolveStep({ kind: 'segments' } as never, P)).toThrow(); // malformed: the service reports it
});

test('applyChange: power, brightness (never implies on), gradient', () => {
  const off = applyChange(look(), { kind: 'power', on: false }, P);
  expect(off.state.on).toBe(false);
  const dim = applyChange(off, { kind: 'brightness', value: 30 }, P);
  expect(dim.state).toMatchObject({ on: false, brightness: 30 });
  expect(lookLevels(dim, P.segments)).toEqual({ r: 0, g: 0, b: 0 });
  expect(applyChange(dim, { kind: 'power', on: true }, P).state).toMatchObject({ on: true, brightness: 30 });
  expect(applyChange(look(), { kind: 'gradient', on: true }, P).state.gradient).toBe(true);
});

test('applyChange: color, white and segments turn the lamp on and leave a scene or music; segments merge', () => {
  const scene = applyChange(look({ on: false }), { kind: 'scene', scene: { code: 22 } }, P);
  expect(scene.state).toMatchObject({ on: true, scene: { code: 22 }, music: null, color: null, kelvin: null, segments: null });
  expect(looksOpaque(scene)).toBe(true);
  const colored = applyChange(scene, { kind: 'color', rgb: blue }, P);
  expect(colored.state).toMatchObject({ scene: null, color: blue, kelvin: null, segments: fill(blue) });
  expect(looksOpaque(colored)).toBe(false);
  const white = applyChange(colored, { kind: 'white', kelvin: 4000 }, P);
  expect(white.state).toMatchObject({ kelvin: 4000, color: null, segments: fill(kelvinToRgb(4000)) });
  const painted = applyChange(look(), { kind: 'segments', colors: [blue, null, blue] }, P);
  expect(painted.state.segments).toEqual([blue, red, blue, ...fill(red, N - 3)]);
  expect(painted.state).toMatchObject({ color: red, kelvin: null, on: true });
  const music = applyChange(look(), { kind: 'music', music: { mode: 1, sensitivity: 50 } }, P);
  expect(music.state).toMatchObject({ music: { mode: 1, sensitivity: 50 }, scene: null, segments: null });
});

test('applyChange: segmentBrightness is per segment and judged per segment; a frame repaints the whole lamp', () => {
  const dim = applyChange(look(), { kind: 'segmentBrightness', segments: [0, 1, 2], value: 0 }, P);
  expect(dim.segmentBrightness).toEqual([0, 0, 0, ...fill(100, N - 3)]);
  expect(dim.state).toEqual(look().state);
  expect(lookLevels(dim, P.segments).r).toBeCloseTo((0.8 * (N - 3)) / N, 10);
  const frame = applyChange(
    applyChange(look(), { kind: 'scene', scene: { code: 22 } }, P),
    { kind: 'frame', frame: { colors: fill(blue), brightness: 50, kelvin: null }, color: blue },
    P,
  );
  expect(frame.state).toMatchObject({ on: true, brightness: 50, segments: fill(blue), color: blue, kelvin: null, scene: null, music: null });
});

test('lookLevels: a scene or music is an opaque lit lamp, off is dark', () => {
  expect(lookLevels(applyChange(look(), { kind: 'scene', scene: { code: 22 } }, P), P.segments)).toEqual({ r: 0.8, g: 0.8, b: 0.8 });
  expect(lookLevels(look({ on: false }), P.segments)).toEqual({ r: 0, g: 0, b: 0 });
  expect(lookLevels(look(), P.segments).r).toBeCloseTo(0.8, 10);
});

test('nativeChanges: a native program start is its own brightness first (the lamp dims before the scene lights it), then the scene or music', () => {
  const scene = { kind: 'scene', scene: { code: 22 } } as const;
  const music = { kind: 'music', music: { mode: 2, sensitivity: 50 } } as const;
  expect(nativeChanges({ native: scene, brightness: 1 })).toEqual([{ kind: 'brightness', value: 1 }, scene]);
  expect(nativeChanges({ native: music, brightness: null })).toEqual([music]);
  expect(nativeChanges({ brightness: 40 })).toEqual([{ kind: 'brightness', value: 40 }]);
  expect(nativeChanges({})).toEqual([]);
  // the look they leave: an opaque lamp at the program's brightness
  const after = nativeChanges({ native: scene, brightness: 1 }).reduce((l, c) => applyChange(l, c, P), look());
  expect(looksOpaque(after)).toBe(true);
  expect(after.state).toMatchObject({ on: true, brightness: 1, scene: { code: 22 } });
  expect(lookLevels(after, P.segments)).toEqual({ r: 0.01, g: 0.01, b: 0.01 });
});
