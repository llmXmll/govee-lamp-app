/**
 * React hooks over the program player (src/lib/engine/player.ts) and the lamp preview.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import type { RGB } from '@/lib/color';
import { player, type Player, type PlayerState } from '@/lib/engine/player';
import type { Frame } from '@/lib/govee/types';
import { previewColorsFromState } from '@/lib/lamp/preview';
import { lamp, type LampService } from '@/lib/lamp/service';

/** The player's state; re-renders on play, stop and param changes. */
export function usePlayerState(p: Player = player): PlayerState {
  const subscribe = useCallback((onChange: () => void) => p.subscribe(onChange), [p]);
  const getState = useCallback(() => p.getState(), [p]);
  return useSyncExternalStore(subscribe, getState, getState);
}

/**
 * What the lamp preview shows: the player's frames while a program is active, else the lamp state.
 * Brightness follows the lamp unless the active program sets its own.
 */
export function usePreviewFrame(opts?: {
  lamp?: Pick<LampService, 'getState' | 'subscribe' | 'profile'> & Partial<Pick<LampService, 'subscribeProfile'>>;
  player?: Player;
}): { colors: RGB[]; brightness: number; on: boolean } {
  const svc = opts?.lamp ?? lamp;
  const p = opts?.player ?? player;
  const subscribeLamp = useCallback((onChange: () => void) => svc.subscribe(onChange), [svc]);
  const getLampState = useCallback(() => svc.getState(), [svc]);
  const lampState = useSyncExternalStore(subscribeLamp, getLampState, getLampState);
  const playerState = usePlayerState(p);
  const latest = useLatestFrame(p);
  const subscribeProfile = useCallback((onChange: () => void) => svc.subscribeProfile?.(onChange) ?? (() => {}), [svc]);
  const getProfile = useCallback(() => svc.profile, [svc]);
  const segmentCount = useSyncExternalStore(subscribeProfile, getProfile, getProfile).segments;
  const lampColors = useMemo(() => previewColorsFromState(lampState, segmentCount), [lampState, segmentCount]);

  // Only a frame from the current program run counts: none after stop(), none from an earlier
  // program (a native program sends no frames). Frames are only emitted while a program is active.
  const frame =
    latest?.programId === playerState.programId && latest.startedAt === playerState.startedAt ? latest.frame : null;
  if (!frame) return { colors: lampColors, brightness: lampState.brightness, on: lampState.on };
  const ownBrightness = playerState.program?.brightness !== undefined;
  return { colors: frame.colors, brightness: ownBrightness ? frame.brightness : lampState.brightness, on: lampState.on };
}

type TaggedFrame = { frame: Frame; programId: string | null; startedAt: number | null };

/**
 * The most often the on-screen preview follows the player. The lamp gets every frame (30 a second
 * over streaming); redrawing the room glow that often kept the main thread busy and made scrolling
 * catch, so the screen takes at most this many and always ends on the newest one. A new program shows at once.
 */
export const PREVIEW_FPS = 10;

/** The player's latest frame, tagged with the program run it belongs to, at most PREVIEW_FPS times a second. */
function useLatestFrame(p: Player): TaggedFrame | null {
  const [latest, setLatest] = useState<TaggedFrame | null>(null);
  useEffect(() => {
    const gapMs = 1000 / PREVIEW_FPS;
    let shownAt = -Infinity;
    let waiting: TaggedFrame | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let shown: TaggedFrame | null = null;
    const show = (tagged: TaggedFrame) => {
      shownAt = Date.now();
      shown = tagged;
      waiting = null;
      setLatest(tagged);
    };
    const off = p.onFrame((frame) => {
      const { programId, startedAt } = p.getState();
      const tagged = { frame, programId, startedAt };
      const wait = shownAt + gapMs - Date.now();
      const newRun = shown === null || shown.programId !== programId || shown.startedAt !== startedAt;
      if (newRun && timer !== null) {
        clearTimeout(timer); // a frame of the program before is not shown over the new one
        timer = null;
      }
      if (newRun || (wait <= 0 && timer === null)) return show(tagged);
      waiting = tagged; // the newest frame replaces the one waiting
      if (timer === null) {
        timer = setTimeout(() => {
          timer = null;
          if (waiting) show(waiting);
        }, Math.max(0, wait));
      }
    });
    return () => {
      off();
      if (timer !== null) clearTimeout(timer);
    };
  }, [p]);
  return latest;
}
