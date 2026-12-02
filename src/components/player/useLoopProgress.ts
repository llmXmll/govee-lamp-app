/** The loop bar's position for a program started at `startedAt` (the player's clock), refreshed 4 times a second while it runs. */
import { useEffect, useState } from 'react';

import { monotonicNow } from '@/lib/engine/flash';
import type { ParamValues, ProgramSpec } from '@/lib/engine/program';

import { loopProgress } from './playerLogic';

const REFRESH_MS = 250;

export function useLoopProgress(program: ProgramSpec, startedAt: number | null, params?: ParamValues): number | null {
  const [now, setNow] = useState(() => monotonicNow());
  const ticking = startedAt !== null && program.kind === 'animated';
  useEffect(() => {
    if (!ticking) return;
    setNow(monotonicNow());
    const handle = setInterval(() => setNow(monotonicNow()), REFRESH_MS);
    return () => clearInterval(handle);
  }, [ticking, startedAt]);
  return loopProgress(program, startedAt, now, params);
}
