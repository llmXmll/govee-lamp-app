/**
 * Pure helper: what the lamp preview shows for a LampState when no program is playing.
 *
 * CONTRACT STUB: implemented test-first by the plan task that owns this file.
 */
import type { RGB } from '../color';
import type { LampState } from '../govee/types';
import { notImplemented } from '../notImplemented';

/** One color per segment (index 0 = bottom). Off lamp = all black. Scene/music = a fixed hint palette. */
export function previewColorsFromState(_state: LampState, _segmentCount: number): RGB[] {
  return notImplemented('previewColorsFromState');
}
