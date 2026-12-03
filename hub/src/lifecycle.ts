/**
 * Starting and stopping the hub process (main.ts), kept apart so tests can drive it without a real
 * process: the Node version check and the signal handlers.
 *
 * Closing the Terminal window sends SIGHUP, Ctrl+C SIGINT, a logout or `kill` SIGTERM. Each runs
 * the same stop (server, lamp core with its one disarm, data flush) and then exits; a second signal
 * while stopping exits at once. A failing stop step is logged and the rest still run.
 */
export const LIFECYCLE_COPY = {
  oldNode: 'Lamp hub needs Node 20 or newer. Install the LTS from nodejs.org.',
  stopping: 'Stopping the hub...',
  stopFailed: (step: string, e: unknown) => `Lamp hub: could not ${step} (${e instanceof Error ? e.message : String(e)})`,
};

export const MIN_NODE_MAJOR = 20;

/** True for a Node version (process.versions.node, e.g. "18.19.0") older than MIN_NODE_MAJOR. */
export function nodeTooOld(version: string): boolean {
  const major = Number.parseInt(version.split('.')[0] ?? '', 10);
  return !Number.isFinite(major) || major < MIN_NODE_MAJOR;
}

export const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

export interface StopOptions {
  /** Run in order; each one's failure is logged and the next still runs. */
  steps: { name: string; run(): Promise<void> | void }[];
  exit(code: number): void;
  log(message: string): void;
}

/** The stop to call on a signal: runs the steps once and exits 0; called again meanwhile, exits 1 at once. */
export function createStop(o: StopOptions): () => Promise<void> {
  let stopping = false;
  return async () => {
    if (stopping) {
      o.exit(1);
      return;
    }
    stopping = true;
    o.log(LIFECYCLE_COPY.stopping);
    for (const step of o.steps) {
      try {
        await step.run();
      } catch (e) {
        o.log(LIFECYCLE_COPY.stopFailed(step.name, e));
      }
    }
    o.exit(0);
  };
}

/** Calls `stop` on SIGINT, SIGTERM and SIGHUP. */
export function onStopSignals(proc: { on(signal: string, fn: () => void): unknown }, stop: () => Promise<void>) {
  for (const signal of STOP_SIGNALS) proc.on(signal, () => void stop());
}
