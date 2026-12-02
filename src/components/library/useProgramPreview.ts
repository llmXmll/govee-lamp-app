/**
 * Live program previews for cards and the program hero, without the lamp: one shared ticker renders
 * every subscribed program at PREVIEW_FPS and writes the frame into a Reanimated shared value, which
 * RoomLamp applies on the UI thread (no React re-render per frame).
 */
import { useEffect, useMemo, useRef } from 'react';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';

import type { RGB } from '@/lib/color';
import { defaultParamValues } from '@/lib/engine/normalize';
import type { ParamValues, ProgramSpec } from '@/lib/engine/program';
import { renderFrame } from '@/lib/engine/render';

/** Cards and the hero animate at this rate: enough to read the motion, light on the JS thread. */
export const PREVIEW_FPS = 8;

const subscribers = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(fn: () => void): () => void {
  subscribers.add(fn);
  if (!timer) {
    timer = setInterval(() => {
      for (const s of [...subscribers]) s();
    }, 1000 / PREVIEW_FPS);
  }
  return () => {
    subscribers.delete(fn);
    if (subscribers.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

export type ProgramPreview = {
  /** The program's first frame (t = 0): what RoomLamp labels and shows before the ticker runs. */
  colors: RGB[];
  brightness: number;
  /** The live frame for RoomLamp's `animatedFrame`; undefined for programs that do not animate. */
  frame: SharedValue<RGB[]> | undefined;
};

/**
 * Renders `program` live for `segments` segments. `params` default to the program's own;
 * `active` false freezes it on its first frame. Static and native programs do not tick.
 */
export function useProgramPreview(program: ProgramSpec | null, segments: number, params?: ParamValues, active = true): ProgramPreview {
  const values = useMemo(() => params ?? (program ? defaultParamValues(program) : {}), [params, program]);
  const first = useMemo(() => (program ? renderFrame(program, 0, values, segments) : null), [program, values, segments]);
  const frame = useSharedValue<RGB[]>([]);
  // The clock starts once per program, so a param change mid-loop does not restart the motion.
  const startedAt = useRef(Date.now());
  useEffect(() => {
    startedAt.current = Date.now();
  }, [program]);

  useEffect(() => {
    if (!program || !active || program.kind !== 'animated') {
      frame.set([]);
      return;
    }
    return subscribe(() => {
      frame.set(renderFrame(program, Date.now() - startedAt.current, values, segments).colors);
    });
  }, [program, values, segments, active, frame]);

  const animated = !!program && active && program.kind === 'animated';
  return { colors: first?.colors ?? [], brightness: first?.brightness ?? 100, frame: animated ? frame : undefined };
}
