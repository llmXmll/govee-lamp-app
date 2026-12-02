/**
 * How long one loop of a program lasts, as render.ts times it: a keyframes layer follows
 * durationMs as written, a colorCycle layer makes one pass over durationMs at speed 50 (scaled by
 * speed), every other effect cycles every 4000 * 50 / speed ms. With several layers the durationMs
 * layer sets the loop (the longest of them), else the slowest cycling layer; a frozen program
 * (speed 0 everywhere), a native program and a still have no loop (null). "$param" speeds read the
 * given param values, then the param's default. Pure: no React Native imports.
 */
import { clamp } from '../color';
import type { Layer, NumValue, ParamValues, ProgramSpec } from './program';
import { cycleMs, DEFAULT_DURATION_MS, DEFAULT_SPEED, PROGRAM_RANGES } from './render';

function speedOf(program: ProgramSpec, value: NumValue | undefined, params: ParamValues): number {
  let n: unknown = value;
  if (typeof value === 'string' && value.startsWith('$')) {
    const key = value.slice(1);
    n = params[key] ?? program.params?.find((p) => p.key === key)?.default;
  }
  const speed = typeof n === 'number' && Number.isFinite(n) ? n : DEFAULT_SPEED;
  return clamp(speed, PROGRAM_RANGES.percent.min, PROGRAM_RANGES.percent.max);
}

const hasKeyframes = (layer: Layer) => Array.isArray(layer.keyframes) && layer.keyframes.some((k) => k && typeof k === 'object' && Number.isFinite(k.at));

export function loopLengthMs(program: ProgramSpec, params: ParamValues): number | null {
  if (program.kind !== 'animated') return null;
  const duration = clamp(
    typeof program.durationMs === 'number' && Number.isFinite(program.durationMs) ? program.durationMs : DEFAULT_DURATION_MS,
    PROGRAM_RANGES.durationMs.min,
    PROGRAM_RANGES.durationMs.max,
  );
  let timed: number | null = null;
  let cycled: number | null = null;
  for (const layer of program.layers ?? []) {
    const speed = speedOf(program, layer.speed, params);
    if (layer.effect === 'keyframes' && hasKeyframes(layer)) {
      timed = Math.max(timed ?? 0, duration);
    } else if (layer.effect === 'colorCycle' || layer.effect === 'keyframes') {
      if (speed > 0) timed = Math.max(timed ?? 0, (duration * DEFAULT_SPEED) / speed);
    } else {
      const cycle = cycleMs(speed);
      if (Number.isFinite(cycle)) cycled = Math.max(cycled ?? 0, cycle);
    }
  }
  return timed ?? cycled;
}
