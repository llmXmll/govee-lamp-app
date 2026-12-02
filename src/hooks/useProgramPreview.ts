/**
 * A program playing by itself, for a RoomLamp card: its first frame as `colors` (labels, first
 * paint, and what a paused card keeps showing) and a Reanimated shared value the card's RoomLamp
 * follows without re-rendering React. Static and native programs render once. Animated ones
 * subscribe to one shared clock (`previewClock`): a single interval renders every subscribed card,
 * and it only runs while at least one card is `active` (its screen on view, from `useIsFocused()`)
 * and the app is in the foreground. Unmount, `active: false` or the background unsubscribe.
 */
import { useEffect, useMemo, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';

import type { RGB } from '@/lib/color';
import { defaultParamValues } from '@/lib/engine/normalize';
import type { ParamValues, ProgramSpec } from '@/lib/engine/program';
import { renderFrame } from '@/lib/engine/render';
import { lamp } from '@/lib/lamp/service';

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
};

type Subscriber = {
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
  const subscribers = new Set<Subscriber>();
  let handle: ReturnType<typeof setInterval> | null = null;
  let foreground = true;
  /** The AppState listener, held only while there are subscribers. */
  let appState: { remove(): void } | null = null;

  const tick = () => {
    const t = now();
    for (const s of subscribers) {
      if (t - s.lastAt < s.period) continue;
      s.lastAt = t;
      s.frame.set(renderFrame(s.program, t - s.startedAt, s.params, s.segments).colors);
    }
  };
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

  return {
    /** Adds a card; returns its unsubscribe. */
    subscribe(sub: Subscriber): () => void {
      subscribers.add(sub);
      watchAppState();
      sync();
      return () => {
        subscribers.delete(sub);
        watchAppState();
        sync();
      };
    },
    size: () => subscribers.size,
    running: () => handle !== null,
  };
}

export const previewClock = createPreviewClock();

export function useProgramPreview({ program, active, fps = PREVIEW_FPS, segments }: UseProgramPreviewOptions): {
  colors: RGB[];
  frame: SharedValue<RGB[]>;
} {
  const count = segments ?? lamp.profile.segments;
  const params = useMemo(() => defaultParamValues(program), [program]);
  const colors = useMemo(() => renderFrame(program, 0, params, count).colors, [program, params, count]);
  const frame = useSharedValue<RGB[]>(colors);
  /** Where the program's own clock was when the card last paused, so resuming does not jump. */
  const [elapsed] = useState({ ms: 0, since: 0 });

  useEffect(() => {
    frame.set(colors);
    elapsed.ms = 0;
  }, [colors, frame, elapsed]);

  useEffect(() => {
    if (!active || program.kind !== 'animated' || !(fps > 0)) return;
    const startedAt = Date.now() - elapsed.ms;
    const unsubscribe = previewClock.subscribe({
      program,
      params,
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
  }, [active, program, params, count, fps, frame, elapsed]);

  return { colors, frame };
}
