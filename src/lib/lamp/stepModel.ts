/**
 * The one model of what a lamp control or sequence step does to the lamp (pure). The lamp service
 * uses it both for its optimistic state when a change runs and to judge the change with the flash
 * limiter before it runs, so the two can never drift apart.
 */
import { clamp, kelvinToRgb, parseColorValue, type RGB } from '../color';
import { lampLevelsOfState, type Levels } from '../engine/flash';
import type { Frame, LampProfile, LampState, MusicOptions, SceneRef } from '../govee/types';
import type { PrimitiveAction } from './actions';

/** What the lamp shows, as the app believes it: the state plus per-segment brightness (0-100, not part of LampState). */
export interface LampLook {
  state: LampState;
  segmentBrightness: number[];
}

/** A change to the lamp with its colors parsed; applyChange clamps the numbers to the profile. */
export type LampChange =
  | { kind: 'power'; on: boolean }
  | { kind: 'brightness'; value: number }
  | { kind: 'color'; rgb: RGB }
  | { kind: 'white'; kelvin: number }
  /** One entry per segment (index 0 = bottom); null = leave unchanged. */
  | { kind: 'segments'; colors: (RGB | null)[] }
  | { kind: 'segmentBrightness'; segments: number[]; value: number }
  | { kind: 'scene'; scene: SceneRef }
  | { kind: 'music'; music: MusicOptions }
  | { kind: 'gradient'; on: boolean }
  /** A player frame as the service sends it, and the whole-lamp color it leaves in the state. */
  | { kind: 'frame'; frame: Frame; color: RGB | null };

/** A native program's scene or music, as a lamp change. */
export type NativeChange = Extract<LampChange, { kind: 'scene' } | { kind: 'music' }>;

/** What a native program does to the lamp when it starts: its scene or music, and its own brightness if it sets one. */
export interface NativeStart {
  native: NativeChange;
  brightness: number | null;
}

/**
 * The changes a native program start (or a part of one: the music color or the brightness alone)
 * makes, in the order the lamp gets them: the brightness first, so the lamp dims (or brightens)
 * before the scene lights every segment, then the scene or music.
 */
export function nativeChanges(start: Partial<NativeStart>): LampChange[] {
  const changes: LampChange[] = [];
  if (start.brightness != null) changes.push({ kind: 'brightness', value: start.brightness });
  if (start.native) changes.push(start.native);
  return changes;
}

/** The step kinds that are lamp changes (the others: runProgram, stopProgram, wait). */
export const CHANGE_STEP_KINDS: ReadonlySet<string> = new Set([
  'power',
  'brightness',
  'color',
  'white',
  'segments',
  'segmentBrightness',
  'scene',
  'music',
  'gradient',
]);

/** The largest scene code the lamp protocol carries. */
export const MAX_SCENE_CODE = 0xffff;

/** Whether `code` is a scene code the lamp protocol can carry. */
export function isSceneCode(code: number): boolean {
  return Number.isInteger(code) && code >= 0 && code <= MAX_SCENE_CODE;
}

/**
 * The change a sequence step (or a top-level primitive action) makes, with its colors parsed and
 * its numbers clamped to the profile; null for steps that change nothing on the lamp (a paint with
 * no color set, runProgram, stopProgram, wait) and for steps the lamp cannot take: an unreadable
 * color, an unknown scene code or music mode (each reported through `onError`; a segment with an
 * unreadable color is left unchanged). Malformed input throws.
 */
export function resolveStep(
  step: PrimitiveAction,
  profile: LampProfile,
  onError: (message: string) => void = () => {},
): LampChange | null {
  const parse = (value: string) => {
    const parsed = parseColorValue(value);
    if (!parsed) onError(`Unknown color "${value}".`);
    return parsed;
  };
  switch (step.kind) {
    case 'power':
      return { kind: 'power', on: step.on };
    case 'brightness':
      return { kind: 'brightness', value: clamp(Math.round(step.value), profile.brightness.min, profile.brightness.max) };
    case 'color': {
      const parsed = parse(step.color);
      if (!parsed) return null;
      return parsed.kelvin !== null ? { kind: 'white', kelvin: clampKelvin(parsed.kelvin, profile) } : { kind: 'color', rgb: parsed.rgb };
    }
    case 'white':
      return { kind: 'white', kelvin: clampKelvin(step.kelvin, profile) };
    case 'segments': {
      const colors = step.colors.slice(0, profile.segments).map((c) => (c.trim() === '' ? null : (parse(c)?.rgb ?? null)));
      return colors.some(Boolean) ? { kind: 'segments', colors } : null;
    }
    case 'segmentBrightness': {
      const { segments, value } = resolveSegmentBrightness(step, profile);
      return segments.length === 0 ? null : { kind: 'segmentBrightness', segments, value };
    }
    case 'scene':
      if (!isSceneCode(step.code)) {
        onError(`Unknown scene ${step.code}.`);
        return null;
      }
      return { kind: 'scene', scene: step.name === undefined ? { code: step.code } : { code: step.code, name: step.name } };
    case 'music': {
      if (!profile.musicModes.some((m) => m.id === step.mode)) {
        onError(`Unknown music mode ${step.mode}.`);
        return null;
      }
      const parsed = step.color === undefined ? null : parse(step.color);
      if (step.color !== undefined && !parsed) return null;
      return {
        kind: 'music',
        music: {
          mode: step.mode,
          sensitivity: clamp(Math.round(step.sensitivity), 0, 100),
          autoColor: step.autoColor,
          ...(parsed && { rgb: parsed.rgb }),
        },
      };
    }
    case 'gradient':
      return { kind: 'gradient', on: step.on };
    default:
      return null;
  }
}

function clampKelvin(kelvin: number, profile: LampProfile): number {
  return clamp(Math.round(kelvin), profile.kelvin.min, profile.kelvin.max);
}

/** The segment indexes a segmentBrightness change can address, and its value, clamped. */
export function resolveSegmentBrightness(
  change: { segments: number[]; value: number },
  profile: LampProfile,
): { segments: number[]; value: number } {
  const segments = change.segments.filter((i) => Number.isInteger(i) && i >= 0 && i < profile.segments);
  return { segments, value: clamp(Math.round(change.value), 0, 100) };
}

/**
 * The look after `change`: the optimistic state the service commits, and what the flash limiter
 * judges. Numbers are clamped to the profile here. A color, white, paint, scene, music or frame
 * turns the lamp on and replaces a scene or music; brightness and gradient never imply power on.
 * `updatedAt` and `source` are left to the service.
 */
export function applyChange(look: LampLook, change: LampChange, profile: LampProfile): LampLook {
  const { state } = look;
  const n = profile.segments;
  const fill = <T>(c: T): T[] => Array.from({ length: n }, () => c);
  const lit = { scene: null, music: null, on: true } as const;
  const patch = (p: Partial<LampState>): LampLook => ({ ...look, state: { ...state, ...p } });
  switch (change.kind) {
    case 'power':
      return patch({ on: change.on });
    case 'brightness':
      return patch({ brightness: clamp(Math.round(change.value), profile.brightness.min, profile.brightness.max) });
    case 'color':
      return patch({ ...lit, color: change.rgb, kelvin: null, segments: fill(change.rgb) });
    case 'white': {
      const kelvin = clampKelvin(change.kelvin, profile);
      return patch({ ...lit, kelvin, color: null, segments: fill(kelvinToRgb(kelvin)) });
    }
    case 'segments': {
      const current = state.segments ?? fill(state.color);
      const segments = fill(null).map((_, i) => change.colors[i] ?? current[i] ?? null);
      return patch({ ...lit, segments, kelvin: null });
    }
    case 'segmentBrightness': {
      const { segments, value } = resolveSegmentBrightness(change, profile);
      const segmentBrightness = [...look.segmentBrightness];
      for (const i of segments) segmentBrightness[i] = value;
      return { ...look, segmentBrightness };
    }
    case 'scene':
      return patch({ ...lit, scene: change.scene, color: null, kelvin: null, segments: null });
    case 'music':
      return patch({
        ...lit,
        music: { ...change.music, sensitivity: clamp(Math.round(change.music.sensitivity), 0, 100) },
        color: null,
        kelvin: null,
        segments: null,
      });
    case 'gradient':
      return patch({ gradient: change.on });
    case 'frame':
      return patch({
        ...lit,
        brightness: change.frame.brightness,
        segments: change.frame.colors.slice(0, n),
        kelvin: change.frame.kelvin,
        color: change.color,
      });
  }
}

/** A lit lamp showing a scene or music: its real look is unknown (entering or leaving it is a full swing). */
export function looksOpaque(look: LampLook): boolean {
  return look.state.on && (look.state.scene !== null || look.state.music !== null);
}

/** Whether both looks are the same opaque one (the same scene code or music mode, lit): a brightness apart, no change of look. */
export function sameOpaqueLook(a: LampLook, b: LampLook): boolean {
  if (!looksOpaque(a) || !looksOpaque(b)) return false;
  if (a.state.scene && b.state.scene) return a.state.scene.code === b.state.scene.code;
  return a.state.music !== null && b.state.music !== null && a.state.music.mode === b.state.music.mode;
}

/** The whole-lamp level the look shows (flash.ts lampLevelsOfState with the per-segment brightness). */
export function lookLevels(look: LampLook, segmentCount: number): Levels {
  return lampLevelsOfState(look.state, segmentCount, look.segmentBrightness);
}
