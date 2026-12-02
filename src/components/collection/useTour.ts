/**
 * The collection's "Play all" tour as screen state: `running` while the sequence runs on the
 * lamp, `start` (ignored while running, never a silent restart), `stop` (cancels the sequence
 * and the player). `running` clears by itself when the sequence ends or is cancelled elsewhere
 * (a card's Play, Home's Stop, a manual control), because `lamp.run` resolves then.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { tourAction, type Setlist } from '@/lib/collections';
import { player } from '@/lib/engine/player';
import { haptic } from '@/lib/haptics';
import type { Action } from '@/lib/lamp/actions';
import { lamp } from '@/lib/lamp/service';

export type TourDeps = {
  run: (action: Action) => Promise<void>;
  cancel: () => void;
  stopPlayer: () => void;
};

const appDeps: TourDeps = {
  run: async (action) => {
    await lamp.run(action);
  },
  cancel: () => lamp.cancelSequence(),
  stopPlayer: () => player.stop(),
};

/**
 * Tours running right now, by collection id: module scope, because the collection screen is a
 * Stack route that mounts afresh (Play all -> Home -> See all shows "Stop" and never restarts).
 */
const runningTours = new Set<string>();

export function useTour(collection: Setlist, deps: TourDeps = appDeps): { running: boolean; start: () => void; stop: () => void } {
  const [running, setRunning] = useState(() => runningTours.has(collection.id));
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const start = useCallback(() => {
    if (runningTours.has(collection.id)) return;
    runningTours.add(collection.id);
    setRunning(true);
    haptic('light');
    deps.run(tourAction(collection)).finally(() => {
      runningTours.delete(collection.id);
      if (mounted.current) setRunning(false);
    });
  }, [collection, deps]);

  const stop = useCallback(() => {
    haptic('light');
    deps.cancel();
    deps.stopPlayer();
    runningTours.delete(collection.id);
    setRunning(false);
  }, [collection.id, deps]);

  return { running, start, stop };
}
