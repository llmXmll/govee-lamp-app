/**
 * Keeps this client's optimistic values on screen while its own calls are in flight: per group, a
 * hub value is ignored while a call of that group is pending and for HOLD_MS after its result, so a
 * stale broadcast does not snap a slider or a program back. After the hold the next broadcast wins
 * (free for all: another client's later change still shows). createHoldTimer runs a callback once a
 * hold has ended (to apply a broadcast it held back); a timer that fires a moment early reschedules
 * for the time left instead of giving up. Pure.
 */
export const HOLD_MS = 300;

export type Holds<G extends string> = {
  /** Wraps a call of `group`: held from now until HOLD_MS after it settles. */
  track<T>(group: G, call: Promise<T>): Promise<T>;
  held(group: G): boolean;
  /**
   * Ms left of `group`'s hold after its last call settled; 0 when not held, and 0 while a call is
   * still pending (that call's settle starts a new hold and its caller schedules again, so a hold
   * timer never polls a call that hangs).
   */
  remaining(group: G): number;
  clear(): void;
};

export function createHolds<G extends string>(now: () => number = Date.now): Holds<G> {
  const pending = new Map<G, number>();
  const until = new Map<G, number>();
  return {
    track(group, call) {
      pending.set(group, (pending.get(group) ?? 0) + 1);
      const settle = () => {
        pending.set(group, (pending.get(group) ?? 1) - 1);
        until.set(group, now() + HOLD_MS);
      };
      return call.then(
        (v) => {
          settle();
          return v;
        },
        (e: unknown) => {
          settle();
          throw e;
        },
      );
    },
    held: (group) => (pending.get(group) ?? 0) > 0 || now() < (until.get(group) ?? 0),
    remaining: (group) => ((pending.get(group) ?? 0) > 0 ? 0 : Math.max(0, (until.get(group) ?? 0) - now())),
    clear() {
      pending.clear();
      until.clear();
    },
  };
}

export interface TimerFns {
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

export const DEFAULT_TIMERS: TimerFns = {
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export type HoldTimer = {
  /** (Re)starts the one timer: fires after `ms`, or after the time left if still held then. */
  schedule(ms?: number): void;
  dispose(): void;
};

/**
 * One timer that runs `fn` once `remaining()` (ms left in the hold) is 0. A timer that fires while
 * the hold still has time left (timers can fire a millisecond early) reschedules for that time.
 */
export function createHoldTimer(remaining: () => number, fn: () => void, timers: TimerFns = DEFAULT_TIMERS): HoldTimer {
  let handle: unknown = null;
  let disposed = false;
  const clear = () => {
    if (handle !== null) timers.clearTimer(handle);
    handle = null;
  };
  const schedule = (ms: number = HOLD_MS) => {
    if (disposed) return;
    clear();
    handle = timers.setTimer(() => {
      handle = null;
      const left = remaining();
      if (left > 0) schedule(left);
      else fn();
    }, ms);
  };
  return {
    schedule,
    dispose() {
      disposed = true;
      clear();
    },
  };
}
