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
  lamp?: Pick<LampService, 'getState' | 'subscribe' | 'profile'>;
  player?: Player;
}): { colors: RGB[]; brightness: number; on: boolean } {
  const svc = opts?.lamp ?? lamp;
  const p = opts?.player ?? player;
  const subscribeLamp = useCallback((onChange: () => void) => svc.subscribe(onChange), [svc]);
  const getLampState = useCallback(() => svc.getState(), [svc]);
  const lampState = useSyncExternalStore(subscribeLamp, getLampState, getLampState);
  const playerState = usePlayerState(p);
  const latest = useLatestFrame(p);
  const segmentCount = svc.profile.segments;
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

/** The player's latest frame, tagged with the program run it belongs to. */
function useLatestFrame(p: Player): TaggedFrame | null {
  const [latest, setLatest] = useState<TaggedFrame | null>(null);
  useEffect(
    () =>
      p.onFrame((frame) => {
        const { programId, startedAt } = p.getState();
        setLatest({ frame, programId, startedAt });
      }),
    [p],
  );
  return latest;
}
