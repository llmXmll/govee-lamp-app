/**
 * The light engine's tunables: how animations are sent to the lamp, whatever the effect. A profile
 * is a named set of them. Sharp and Soft are built in (the best crisp and the best smooth settings
 * found on a real H8076A); profiles made in Engine Lab are stored beside them and can be picked in
 * their place. Pure: no React Native imports.
 */
import type { LightProgram } from './program';

export interface EngineValues {
  /** Frames a second handed to the lamp (the transport's own ceiling still applies). */
  rateHz: number;
  /** 0-100: how far each segment blends into its neighbours (see softnessSigma). */
  softness: number;
  /** Animation speed in percent of the effect's own speed. */
  speed: number;
}

export interface EngineProfile extends EngineValues {
  id: string;
  name: string;
}

export const ENGINE_RANGE = {
  rateHz: { min: 10, max: 40, step: 1 },
  softness: { min: 0, max: 100, step: 5 },
  speed: { min: 25, max: 150, step: 5 },
} as const;

/** The blur at softness 100, in segments. */
const MAX_SIGMA = 2.5;
export const MAX_CUSTOM_PROFILES = 12;
export const MAX_PROFILE_NAME = 24;

/**
 * Sharp: 40 a second, frames as rendered (test runs Q and V: the smoothest crisp sending).
 * Soft: the same rate with the wide soft band of test round 7, run 4.
 */
export const BUILTIN_PROFILES: readonly EngineProfile[] = [
  { id: 'sharp', name: 'Sharp', rateHz: 40, softness: 0, speed: 100 },
  { id: 'soft', name: 'Soft', rateHz: 40, softness: 70, speed: 100 },
];

export const DEFAULT_ENGINE: EngineValues = { rateHz: 40, softness: 0, speed: 100 };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const snap = (v: unknown, r: { min: number; max: number; step: number }, base: number): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return base;
  return Math.min(r.max, Math.max(r.min, Math.round(v / r.step) * r.step));
};

/** Valid values: each field clamped into its range and snapped to its step, or `base`'s when not a number. */
export function cleanEngineValues(v: unknown, base: EngineValues = DEFAULT_ENGINE): EngineValues {
  const o = isRecord(v) ? v : {};
  return {
    rateHz: snap(o.rateHz, ENGINE_RANGE.rateHz, base.rateHz),
    softness: snap(o.softness, ENGINE_RANGE.softness, base.softness),
    speed: snap(o.speed, ENGINE_RANGE.speed, base.speed),
  };
}

/** The stored custom profiles: well-formed ones only, unique ids that are not a built-in's, at most MAX_CUSTOM_PROFILES. */
export function cleanEngineProfiles(v: unknown): EngineProfile[] {
  if (!Array.isArray(v)) return [];
  const out: EngineProfile[] = [];
  const taken = new Set(BUILTIN_PROFILES.map((p) => p.id));
  for (const item of v) {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.name !== 'string') continue;
    const name = item.name.trim().slice(0, MAX_PROFILE_NAME);
    if (item.id === '' || name === '' || taken.has(item.id)) continue;
    taken.add(item.id);
    out.push({ id: item.id, name, ...cleanEngineValues(item) });
    if (out.length === MAX_CUSTOM_PROFILES) break;
  }
  return out;
}

/** The blur for a softness, in segments (softenFrame's sigma). */
export const softnessSigma = (softness: number): number => (Math.min(100, Math.max(0, softness)) / 100) * MAX_SIGMA;

export const sameEngine = (a: EngineValues, b: EngineValues): boolean => a.rateHz === b.rateHz && a.softness === b.softness && a.speed === b.speed;

/** Built-ins first, then the custom ones in the order they were made. */
export const allProfiles = (custom: readonly EngineProfile[]): EngineProfile[] => [...BUILTIN_PROFILES, ...custom];

/** The first profile whose values are exactly the engine's, or null when the engine was tuned by hand. */
export const matchingProfile = (engine: EngineValues, custom: readonly EngineProfile[]): EngineProfile | null =>
  allProfiles(custom).find((p) => sameEngine(p, engine)) ?? null;

export const isBuiltinProfile = (id: string): boolean => BUILTIN_PROFILES.some((p) => p.id === id);

/** "Custom 1", "Custom 2", ...: the first number no profile uses yet. */
export function nextProfileName(custom: readonly EngineProfile[]): string {
  const names = new Set(allProfiles(custom).map((p) => p.name));
  for (let n = 1; ; n++) if (!names.has(`Custom ${n}`)) return `Custom ${n}`;
}

/** A new custom profile from the engine's values; null when the name is empty or the list is full. */
export function makeProfile(name: string, engine: EngineValues, custom: readonly EngineProfile[], id: string): EngineProfile | null {
  const clean = name.trim().slice(0, MAX_PROFILE_NAME);
  if (clean === '' || custom.length >= MAX_CUSTOM_PROFILES || allProfiles(custom).some((p) => p.id === id)) return null;
  return { id, name: clean, ...cleanEngineValues(engine) };
}

/** One line a person can paste into a chat: the engine's values and the profile they match. */
export function engineShareText(engine: EngineValues, custom: readonly EngineProfile[]): string {
  const name = matchingProfile(engine, custom)?.name ?? 'Unsaved';
  return `Lamp Studio engine "${name}": ${JSON.stringify({ rateHz: engine.rateHz, softness: engine.softness, speed: engine.speed })}`;
}

/** The slider captions. */
export const formatRate = (hz: number): string => `${hz} a second`;
export const formatSoftness = (s: number): string => (s === 0 ? 'Sharp' : `${s}%`);
export const formatSpeed = (s: number): string => `${s}%`;

/**
 * Engine Lab's test glide: one bright band rising over a dark red pole, the picture the real-lamp
 * smoothness tests used. Any catch in time shows on it, and so does every change of the engine.
 */
export const ENGINE_TEST_PROGRAM: LightProgram = {
  id: 'engine-lab-glide',
  name: 'Engine glide',
  kind: 'animated',
  layers: [{ effect: 'gradient', colors: ['#1c0006', '#1c0006', '#ff2438', '#ffe6d2', '#ff2438', '#1c0006', '#1c0006'], speed: 10, direction: 'up' }],
  brightness: 100,
  fps: 40,
  createdBy: 'builtin',
};
