/**
 * @jest-environment node
 *
 * Stopping the hub process: every stop signal (closing the Terminal window is SIGHUP) runs the same
 * stop once; a failing step is logged and the rest still run; a second signal exits at once.
 */
import { EventEmitter } from 'node:events';

import { createStop, LIFECYCLE_COPY, nodeTooOld, onStopSignals } from '../src/lifecycle';

function setup(failing?: string) {
  const ran: string[] = [];
  const exits: number[] = [];
  const logs: string[] = [];
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  const step = (name: string, wait = false) => ({
    name,
    run: async () => {
      if (wait) await held;
      ran.push(name);
      if (name === failing) throw new Error('disk full');
    },
  });
  const stop = createStop({
    steps: [step('close the web server'), step('stop the lamp', true), step('save the data')],
    exit: (code) => exits.push(code),
    log: (m) => logs.push(m),
  });
  const proc = new EventEmitter();
  onStopSignals(proc, stop);
  return { ran, exits, logs, release, proc };
}

const settle = () => new Promise<void>((r) => setImmediate(r));

test.each(['SIGHUP', 'SIGINT', 'SIGTERM'])('%s stops the hub: every step in order, then exit 0', async (signal) => {
  const { ran, exits, logs, release, proc } = setup();
  proc.emit(signal);
  release();
  await settle();
  expect(ran).toEqual(['close the web server', 'stop the lamp', 'save the data']);
  expect(exits).toEqual([0]);
  expect(logs).toEqual([LIFECYCLE_COPY.stopping]);
});

test('a second signal while stopping exits at once', async () => {
  const { ran, exits, release, proc } = setup();
  proc.emit('SIGHUP');
  await settle();
  proc.emit('SIGINT');
  expect(exits).toEqual([1]);
  release();
  await settle();
  expect(ran).toHaveLength(3);
});

test('a failing step is logged and the rest still run', async () => {
  const { ran, exits, logs, release, proc } = setup('close the web server');
  proc.emit('SIGTERM');
  release();
  await settle();
  expect(ran).toEqual(['close the web server', 'stop the lamp', 'save the data']);
  expect(logs).toContain('Lamp hub: could not close the web server (disk full)');
  expect(exits).toEqual([0]);
});

test('Node older than 20 is too old', () => {
  expect(nodeTooOld('18.19.0')).toBe(true);
  expect(nodeTooOld('20.0.0')).toBe(false);
  expect(nodeTooOld('22.23.5')).toBe(false);
  expect(LIFECYCLE_COPY.oldNode).toBe('Lamp hub needs Node 20 or newer. Install the LTS from nodejs.org.');
});
