/**
 * Light Program renderer (pure, deterministic): program + time -> one Frame.
 * Renders every effect in EFFECT_TYPES with layers (bottom first), per-layer segments, opacity,
 * blend modes, keyframes and "$param" references. Same inputs always give the same frame.
 *
 * CONTRACT STUB: implemented test-first by the plan task that owns this file.
 */
import type { Frame } from '../govee/types';
import { notImplemented } from '../notImplemented';
import type { ParamValues, ProgramSpec } from './program';

export function renderFrame(
  _program: ProgramSpec,
  _tMs: number,
  _params: ParamValues,
  _segmentCount: number,
): Frame {
  return notImplemented('renderFrame');
}
