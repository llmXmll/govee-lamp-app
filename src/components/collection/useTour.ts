/**
 * The collection's "Play all" tour as screen state: `running` while the sequence runs on the
 * lamp, `start` (ignored while running, never a silent restart), `stop` (cancels the sequence
 * and the player). `running` clears by itself when the sequence ends or is cancelled elsewhere
 * (a card's Play, Home's Stop, a manual control), because `lamp.run` resolves then.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { tourAction, type Collection } from '@/lib/collections';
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
  run: (action) => lamp.run(action),
  cancel: () => lamp.cancelSequence(),
  stopPlayer: () => player.stop(),
};

export function useTour(collection: Collection, deps: TourDeps = appDeps): { running: boolean; start: () => void; stop: () => void } {
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const start = useCallback(() => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    haptic('light');
    deps.run(tourAction(collection)).finally(() => {
      runningRef.current = false;
      if (mounted.current) setRunning(false);
    });
  }, [collection, deps]);

  const stop = useCallback(() => {
    haptic('light');
    deps.cancel();
    deps.stopPlayer();
    runningRef.current = false;
    setRunning(false);
  }, [deps]);

  return { running, start, stop };
}
