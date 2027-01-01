/**
 * mac/smooth-wifi.sh with stubbed ifconfig and ps on PATH: turns awdl0 down at once, turns it down
 * again when macOS brings it back while the app lives, and turns it up once the app's pid is gone.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCRIPT = path.join(__dirname, '..', 'smooth-wifi.sh');
const UP = 'awdl0: flags=8943<UP,BROADCAST,RUNNING,PROMISC,SIMPLEX,MULTICAST> mtu 1500';
const DOWN = 'awdl0: flags=8902<BROADCAST,PROMISC,SIMPLEX,MULTICAST> mtu 1500';

let dir = '';

function stub(name: string, body: string) {
  fs.writeFileSync(path.join(dir, 'bin', name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
}

/** The ifconfig stub: records calls, flips a state file; the awdl state file may be edited by a test. */
const IFCONFIG = [
  'echo "ifconfig $*" >> "$STUB_DIR/calls"',
  'if [ "$2" = down ]; then echo down > "$STUB_DIR/awdl"; exit 0; fi',
  'if [ "$2" = up ]; then echo up > "$STUB_DIR/awdl"; exit 0; fi',
  `if [ "$(cat "$STUB_DIR/awdl")" = up ]; then echo '${UP}'; else echo '${DOWN}'; fi`,
].join('\n');

/** The ps stub: "alive" for the first $STUB_ALIVE_CHECKS calls, then gone. */
const PS = [
  'n=$(cat "$STUB_DIR/ps_calls" 2>/dev/null || echo 0)',
  'n=$((n + 1)); echo "$n" > "$STUB_DIR/ps_calls"',
  '[ "$n" -le "$STUB_ALIVE_CHECKS" ]',
].join('\n');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smooth-wifi-'));
  fs.mkdirSync(path.join(dir, 'bin'));
  stub('ifconfig', IFCONFIG);
  stub('ps', PS);
  fs.writeFileSync(path.join(dir, 'awdl'), 'up\n');
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function run(aliveChecks: number, env: Record<string, string> = {}) {
  const result = spawnSync('bash', [SCRIPT, '4242'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${path.join(dir, 'bin')}:${process.env.PATH ?? ''}`,
      STUB_DIR: dir,
      STUB_ALIVE_CHECKS: String(aliveChecks),
      SMOOTH_WIFI_EVERY: '0.05',
      ...env,
    },
    timeout: 10_000,
  });
  const calls = fs.existsSync(path.join(dir, 'calls')) ? fs.readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n') : [];
  return { status: result.status, stderr: result.stderr, calls, awdl: fs.readFileSync(path.join(dir, 'awdl'), 'utf8').trim() };
}

test('awdl0 goes down at once and comes back up when the app is gone', () => {
  // alive for 2 checks: the loop condition twice, then the exit check
  const r = run(2);
  expect(r.status).toBe(0);
  expect(r.calls[0]).toBe('ifconfig awdl0 down');
  expect(r.calls[r.calls.length - 1]).toBe('ifconfig awdl0 up');
  expect(r.awdl).toBe('up');
});

test('awdl0 is turned down again when macOS brought it back while the app lives', () => {
  // The ifconfig stub reads the state file: make the "check" see it up by resetting the file from ps.
  const [count, bump, alive] = PS.split('\n');
  stub('ps', [count, bump, 'if [ "$n" = 2 ]; then echo up > "$STUB_DIR/awdl"; fi', alive].join('\n'));
  const r = run(4);
  expect(r.status).toBe(0);
  const downs = r.calls.filter((c) => c === 'ifconfig awdl0 down');
  expect(downs.length).toBeGreaterThanOrEqual(2);
  expect(r.calls[r.calls.length - 1]).toBe('ifconfig awdl0 up');
});

test('without a pid it refuses', () => {
  const result = spawnSync('bash', [SCRIPT], { encoding: 'utf8', env: { ...process.env, STUB_DIR: dir } });
  expect(result.status).toBe(2);
  expect(result.stderr).toContain('usage');
});
