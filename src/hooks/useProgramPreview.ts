/**
 * A program playing by itself, for a RoomLamp card or hero: its still (`colors`, `brightness`: the
 * first frame, what labels, the first paint and a paused card show; a native program shows a lit
 * still, see `stillFrame`) and a Reanimated shared value the RoomLamp follows without re-rendering
 * React. Static and native programs render once. Animated ones subscribe to one shared clock
 * (`previewClock`): a single interval renders every subscribed card, and it only runs while at
 * least one card is `active` (its screen on view, from `useIsFocused()`) and the app is in the
 * foreground. Unmount, `active: false` or the background unsubscribe. A subscriber that throws is
 * dropped so the others keep ticking (a throw from a timer would crash a release build).
 */
import { useEffect, useMemo, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';

import { useLampProfile } from '@/hooks/useLamp';
import { parseColorValue, type RGB } from '@/lib/color';
import { defaultParamValues } from '@/lib/engine/normalize';
import type { ParamValues, ProgramSpec } from '@/lib/engine/program';
import { renderFrame } from '@/lib/engine/render';
import type { Frame } from '@/lib/govee/types';
import { previewColorsFromState } from '@/lib/lamp/preview';
import { INITIAL_LAMP_STATE } from '@/lib/lamp/service';

/** The mockup's card rate. */
export const PREVIEW_FPS = 12;

export type UseProgramPreviewOptions = {
  program: ProgramSpec;
  /** True while the card's screen is on view (`useIsFocused()`); false pauses it on its last frame. */
  active: boolean;
  /** This card's own rate, at most PREVIEW_FPS (default PREVIEW_FPS). */
  fps?: number;
  /** Segment count (default lamp.profile.segments). */
  segments?: number;
  /** Param values (default: the program's own defaults). */
  params?: ParamValues;
};

export type ProgramPreview = {
  /** The program's still (t = 0): what RoomLamp labels and shows before the clock runs. */
  colors: RGB[];
  brightness: number;
  /** The live frame for RoomLamp's `animatedFrame`; holds the still for programs that do not animate. */
  frame: SharedValue<RGB[]>;
};

/**
 * The still a card shows: the first frame of a rendered program; for a native program (which the
 * lamp draws itself) the music colour, or the scene hint palette the lamp preview also uses.
 */
export function stillFrame(program: ProgramSpec, values: ParamValues, segments: number): Frame {
  if (program.kind === 'native') {
    const native = program.native;
    const colorValue = native?.kind === 'music' ? native.color : undefined;
    const resolved = colorValue?.startsWith('$') ? values[colorValue.slice(1)] : colorValue;
    const color = typeof resolved === 'string' ? parseColorValue(resolved)?.rgb : undefined;
    const colors = color
      ? Array.from({ length: segments }, () => color)
      : previewColorsFromState({ ...INITIAL_LAMP_STATE, on: true, scene: { code: native?.kind === 'scene' ? native.code : 0 } }, segments);
    return { colors, brightness: 100 };
  }
  return renderFrame(program, 0, values, segments);
}

export type PreviewSubscriber = {
  program: ProgramSpec;
  params: ParamValues;
  segments: number;
  /** Milliseconds between this card's frames. */
  period: number;
  frame: SharedValue<RGB[]>;
  startedAt: number;
  lastAt: number;
};

/**
 * The one clock behind every live card: an interval at PREVIEW_FPS while there are subscribers
 * and the app is active; each tick renders the subscribers whose period has elapsed.
 */
function createPreviewClock(now: () => number = () => Date.now()) {
  const subscribers = new Set<PreviewSubscriber>();
  let handle: ReturnType<typeof setInterval> | null = null;
  let foreground = true;
  /** The AppState listener, held only while there are subscribers. */
  let appState: { remove(): void } | null = null;

  const sync = () => {
    const shouldRun = foreground && subscribers.size > 0;
    if (shouldRun && handle === null) handle = setInterval(tick, 1000 / PREVIEW_FPS);
    else if (!shouldRun && handle !== null) {
      clearInterval(handle);
      handle = null;
    }
  };
  const watchAppState = () => {
    if (subscribers.size > 0 && !appState) {
      foreground = AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
      appState = AppState.addEventListener('change', (state: AppStateStatus) => {
        foreground = state === 'active';
        sync();
      });
    } else if (subscribers.size === 0 && appState) {
      appState.remove();
      appState = null;
    }
  };
  const unsubscribe = (sub: PreviewSubscriber) => {
    subscribers.delete(sub);
    watchAppState();
    sync();
  };
  const tick = () => {
    const t = now();
    for (const s of [...subscribers]) {
      if (t - s.lastAt < s.period) continue;
      s.lastAt = t;
      try {
        s.frame.set(renderFrame(s.program, t - s.startedAt, s.params, s.segments).colors);
      } catch {
        unsubscribe(s); // the offender leaves; the interval and the other cards survive
      }
    }
  };

  return {
    /** Adds a card; returns its unsubscribe. */
    subscribe(sub: PreviewSubscriber): () => void {
      subscribers.add(sub);
      watchAppState();
      sync();
      return () => unsubscribe(sub);
    },
    size: () => subscribers.size,
    running: () => handle !== null,
  };
}

export const previewClock = createPreviewClock();

export function useProgramPreview({ program, active, fps = PREVIEW_FPS, segments, params }: UseProgramPreviewOptions): ProgramPreview {
  const lampProfile = useLampProfile();
  const count = segments ?? lampProfile.segments;
  const values = useMemo(() => params ?? defaultParamValues(program), [params, program]);
  const still = useMemo(() => stillFrame(program, values, count), [program, values, count]);
  const frame = useSharedValue<RGB[]>(still.colors);
  /** Where the program's own clock was when the card last paused, so resuming does not jump. */
  const [elapsed] = useState({ ms: 0 });

  useEffect(() => {
    frame.set(still.colors);
  }, [still, frame]);

  // The clock starts once per program, so a param change mid-loop does not restart the motion.
  useEffect(() => {
    elapsed.ms = 0;
  }, [program, elapsed]);

  useEffect(() => {
    if (!active || program.kind !== 'animated' || !(fps > 0)) return;
    const startedAt = Date.now() - elapsed.ms;
    const unsubscribe = previewClock.subscribe({
      program,
      params: values,
      segments: count,
      period: 1000 / Math.min(fps, PREVIEW_FPS) - 1,
      frame,
      startedAt,
      lastAt: 0,
    });
    return () => {
      elapsed.ms = Date.now() - startedAt;
      unsubscribe();
    };
  }, [active, program, values, count, fps, frame, elapsed]);

  return { colors: still.colors, brightness: still.brightness, frame };
}
