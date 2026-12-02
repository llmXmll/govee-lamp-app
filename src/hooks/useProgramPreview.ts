/**
 * A program playing by itself, for a RoomLamp card: its first frame as `colors` (labels, first
 * paint) and a Reanimated shared value the card's RoomLamp follows without re-rendering React.
 * Static and native programs render once; animated ones tick at `fps` (12 by default, like the
 * mockup's cards) from this hook's own clock, independent of the lamp player.
 */
import { useEffect, useMemo } from 'react';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';

import type { RGB } from '@/lib/color';
import { defaultParamValues } from '@/lib/engine/normalize';
import type { ProgramSpec } from '@/lib/engine/program';
import { renderFrame } from '@/lib/engine/render';

export const PREVIEW_FPS = 12;

export function useProgramPreview(
  program: ProgramSpec,
  segments: number,
  fps: number = PREVIEW_FPS,
): { colors: RGB[]; frame: SharedValue<RGB[]> } {
  const params = useMemo(() => defaultParamValues(program), [program]);
  const colors = useMemo(() => renderFrame(program, 0, params, segments).colors, [program, params, segments]);
  const frame = useSharedValue<RGB[]>(colors);

  useEffect(() => {
    frame.set(colors);
    if (program.kind !== 'animated' || !(fps > 0)) return;
    const t0 = Date.now();
    const handle = setInterval(() => {
      frame.set(renderFrame(program, Date.now() - t0, params, segments).colors);
    }, 1000 / fps);
    return () => clearInterval(handle);
  }, [program, params, segments, fps, colors, frame]);

  return { colors, frame };
}
