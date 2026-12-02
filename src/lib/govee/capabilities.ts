/**
 * Runtime lamp capabilities: the lamp facts PROTOCOL.md could not confirm from sources, with its
 * defaults, measured by Lamp Lab (lampLab.ts) and kept in the store (AppData.capabilities).
 * The LAN transport reads them on every call; `applyCapabilities` lays them over the static profile.
 *
 * Pure: no react-native, no expo, no store imports.
 */
import type { LampProfile } from './types';

/** What Lamp Lab found out about a lamp fact: nothing yet, seen working, or seen not working. */
export type Verdict = 'unknown' | 'confirmed' | 'unlikely';

export interface LampCapabilities {
  /** Ceiling of the ptReal frame path, Hz (PROTOCOL.md §2.4.6). 20 until measured. */
  maxFrameHz: number;
  /** Wait after `turn` 1 before the next datagram, ms (§2.4.1). 1000 until measured. DEVICE-CHECK L3 */
  wakeMs: number;
  /** 7 until Lamp Lab lights bit 7 of the segment mask. DEVICE-CHECK L8 */
  segments: 7 | 14;
  /** DEVICE-CHECK L9 */
  segmentOrder: 'bottom-to-top' | 'top-to-bottom';
  /** Kelvin bounds the lamp renders. 2200-6500 until calibrated. DEVICE-CHECK L5 */
  kelvin: { min: number; max: number };
  /** Lowest master brightness the lamp accepts. 1 until measured. DEVICE-CHECK L2 */
  minBrightness: number;
  /** The lamp executes ptReal over LAN at all (the gate of §1.4 rule 3). DEVICE-CHECK L2a */
  lanPtReal: Verdict;
  /** A `colorwc` locks ptReal out until a power cycle. DEVICE-CHECK L10 */
  colorwcLocksPtReal: Verdict;
  /** Per-segment brightness frames work over LAN. DEVICE-CHECK L12 */
  segmentBrightnessLan: Verdict;
  /** DEVICE-CHECK L13 */
  firmwareScenes: Verdict;
  /** A3 uploads of library scenes play. DEVICE-CHECK L13 */
  libraryScenes: Verdict;
  /** Music frames over LAN. DEVICE-CHECK L15 */
  musicLan: Verdict;
  /** DreamView `razer` streaming. DEVICE-CHECK L14 */
  razer: Verdict;
  /** ICs behind the segments as razer zones showed them; null until measured. DEVICE-CHECK L14 */
  icCount: number | null;
  /** Date.now() of the Lamp Lab run that produced these; null for the defaults. */
  measuredAt: number | null;
}

export const DEFAULT_CAPABILITIES: LampCapabilities = {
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
};

/** A new profile with the measured segments, segmentOrder, kelvin and brightness.min; musicModes untouched. */
export function applyCapabilities(profile: LampProfile, caps: LampCapabilities): LampProfile {
  return {
    ...profile,
    segments: caps.segments,
    segmentOrder: caps.segmentOrder,
    kelvin: { ...caps.kelvin },
    brightness: { ...profile.brightness, min: caps.minBrightness },
  };
}

/** Every segment index of the profile: [0 .. segments-1]. */
export function wholeLampSegments(profile: LampProfile): number[] {
  return Array.from({ length: profile.segments }, (_, i) => i);
}

/** Floor of the gap between consecutive ptReal datagrams (Global Constraints: never below 16 ms). */
export const MIN_PT_REAL_GAP_MS = 16;

/** Gap between consecutive ptReal datagrams to one lamp: max(16, round(1000 / maxFrameHz)). */
export function ptRealGapMs(caps: LampCapabilities): number {
  return Math.max(MIN_PT_REAL_GAP_MS, Math.round(1000 / caps.maxFrameHz));
}

const VERDICTS: readonly Verdict[] = ['unknown', 'confirmed', 'unlikely'];
const ORDERS: readonly LampCapabilities['segmentOrder'][] = ['bottom-to-top', 'top-to-bottom'];
/** Above this the frame path is not credible for a UDP lamp. */
const MAX_FRAME_HZ = 240;
const MAX_WAKE_MS = 60_000;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const inRange = (v: unknown, min: number, max: number): v is number => finite(v) && v >= min && v <= max;
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | undefined => allowed.find((a) => a === v);

/**
 * Untrusted data (disk, an import) to valid capabilities: every field that is missing, has the
 * wrong type or lies out of range takes its default, one field at a time.
 */
export function sanitizeCapabilities(input: unknown): LampCapabilities {
  const d = DEFAULT_CAPABILITIES;
  if (!isObject(input)) return { ...d, kelvin: { ...d.kelvin } };
  const kelvin =
    isObject(input.kelvin) &&
    inRange(input.kelvin.min, 1000, 20_000) &&
    inRange(input.kelvin.max, 1000, 20_000) &&
    input.kelvin.min < input.kelvin.max
      ? { min: input.kelvin.min, max: input.kelvin.max }
      : { ...d.kelvin };
  const verdict = (v: unknown): Verdict => oneOf(v, VERDICTS) ?? 'unknown';
  return {
    maxFrameHz: inRange(input.maxFrameHz, 1, MAX_FRAME_HZ) ? input.maxFrameHz : d.maxFrameHz,
    wakeMs: inRange(input.wakeMs, 0, MAX_WAKE_MS) ? input.wakeMs : d.wakeMs,
    segments: input.segments === 14 ? 14 : 7,
    segmentOrder: oneOf(input.segmentOrder, ORDERS) ?? d.segmentOrder,
    kelvin,
    minBrightness: inRange(input.minBrightness, 1, 100) ? input.minBrightness : d.minBrightness,
    lanPtReal: verdict(input.lanPtReal),
    colorwcLocksPtReal: verdict(input.colorwcLocksPtReal),
    segmentBrightnessLan: verdict(input.segmentBrightnessLan),
    firmwareScenes: verdict(input.firmwareScenes),
    libraryScenes: verdict(input.libraryScenes),
    musicLan: verdict(input.musicLan),
    razer: verdict(input.razer),
    icCount: nullOr(input.icCount, (v) => Number.isInteger(v) && (v as number) >= 0, d.icCount),
    measuredAt: nullOr(input.measuredAt, (v) => inRange(v, 0, Number.MAX_SAFE_INTEGER), d.measuredAt),
  };
}

/** null stays null; a number passing `ok` stays; anything else is `fallback`. */
function nullOr(v: unknown, ok: (v: unknown) => boolean, fallback: number | null): number | null {
  if (v === null) return null;
  return typeof v === 'number' && ok(v) ? v : fallback;
}
