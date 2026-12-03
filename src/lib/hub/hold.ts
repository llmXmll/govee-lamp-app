/**
 * Keeps this client's optimistic values on screen while its own calls are in flight: per group, a
 * hub value is ignored while a call of that group is pending and for HOLD_MS after its result, so a
 * stale broadcast does not snap a slider or a program back. After the hold the next broadcast wins
 * (free for all: another client's later change still shows). Pure.
 */
export const HOLD_MS = 300;

export type Holds<G extends string> = {
  /** Wraps a call of `group`: held from now until HOLD_MS after it settles. */
  track<T>(group: G, call: Promise<T>): Promise<T>;
  held(group: G): boolean;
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
    clear() {
      pending.clear();
      until.clear();
    },
  };
}
