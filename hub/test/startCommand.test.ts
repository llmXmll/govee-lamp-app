/**
 * hub/Start Lamp Hub.command, run with stubbed uname, ifconfig, sudo and node on PATH: on a Mac with
 * AirDrop's awdl0 up it turns awdl0 off before node starts and back on when the hub stops; without
 * sudo it carries on and says the lamp may stutter; elsewhere it touches nothing.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCRIPT = path.join(__dirname, '..', 'Start Lamp Hub.command');
const UP = 'awdl0: flags=8943<UP,BROADCAST,RUNNING,PROMISC,SIMPLEX,MULTICAST> mtu 1500';
const DOWN = 'awdl0: flags=8902<BROADCAST,PROMISC,SIMPLEX,MULTICAST> mtu 1500';

const STUBS: Record<string, string> = {
  uname: 'echo "$STUB_UNAME"',
  ifconfig: [
    'echo "ifconfig $*" >> "$STUB_DIR/calls"',
    'if [ "$2" = down ]; then echo down > "$STUB_DIR/awdl"; exit 0; fi',
    'if [ "$2" = up ]; then echo up > "$STUB_DIR/awdl"; exit 0; fi',
    `if [ "$(cat "$STUB_DIR/awdl")" = up ]; then echo '${UP}'; else echo '${DOWN}'; fi`,
  ].join('\n'),
  sudo: [
    'echo "sudo $*" >> "$STUB_DIR/calls"',
    'if [ "$1" = -v ]; then exit "$STUB_SUDO_V"; fi',
    'if [ "$1" = -n ]; then shift; fi',
    'if [ "$1" = -v ]; then exit 0; fi',
    '"$@"',
  ].join('\n'),
  node: 'echo "node $*" >> "$STUB_DIR/calls"\nif [ -n "$STUB_NODE_SLEEP" ]; then sleep "$STUB_NODE_SLEEP"; fi\nexit "$STUB_NODE_EXIT"',
};

let dir = '';

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'start-command-'));
  fs.mkdirSync(path.join(dir, 'bin'));
  for (const [name, body] of Object.entries(STUBS)) {
    fs.writeFileSync(path.join(dir, 'bin', name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  }
  fs.copyFileSync(SCRIPT, path.join(dir, 'Start Lamp Hub.command'));
  fs.writeFileSync(path.join(dir, 'calls'), '');
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function env(o: { uname?: string; awdl?: 'up' | 'down'; sudoV?: number; nodeExit?: number; nodeSleep?: number } = {}): NodeJS.ProcessEnv {
  fs.writeFileSync(path.join(dir, 'awdl'), `${o.awdl ?? 'up'}\n`);
  return {
    NODE_ENV: 'test',
    PATH: `${path.join(dir, 'bin')}:/usr/bin:/bin`,
    STUB_DIR: dir,
    STUB_UNAME: o.uname ?? 'Darwin',
    STUB_SUDO_V: String(o.sudoV ?? 0),
    STUB_NODE_EXIT: String(o.nodeExit ?? 0),
    STUB_NODE_SLEEP: o.nodeSleep ? String(o.nodeSleep) : '',
  };
}

function run(o: Parameters<typeof env>[0] = {}) {
  const r = spawnSync('/bin/bash', [path.join(dir, 'Start Lamp Hub.command'), '--port', '8080'], { env: env(o), encoding: 'utf8', timeout: 10000 });
  return { status: r.status, out: r.stdout + r.stderr, calls: fs.readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n').filter(Boolean) };
}

const awdlState = () => fs.readFileSync(path.join(dir, 'awdl'), 'utf8').trim();

test('on a Mac with awdl0 up: one line, awdl0 down before node, back up when node exits', () => {
  const r = run();
  expect(r.status).toBe(0);
  expect(r.out.trim()).toBe("Turning off AirDrop's Wi-Fi scanning while the hub runs, so the lamp stays smooth. Your Mac password may be asked once.");
  expect(r.calls).toEqual(['ifconfig awdl0', 'sudo -v', 'sudo -n ifconfig awdl0 down', 'ifconfig awdl0 down', 'node lamp-hub.mjs --port 8080', 'sudo -n ifconfig awdl0 up', 'ifconfig awdl0 up']);
  expect(awdlState()).toBe('up');
});

test("node's exit code is the script's, and awdl0 still comes back up", () => {
  const r = run({ nodeExit: 3 });
  expect(r.status).toBe(3);
  expect(r.calls.slice(-2)).toEqual(['sudo -n ifconfig awdl0 up', 'ifconfig awdl0 up']);
});

test('sudo declined: carries on without it and says the lamp may stutter', () => {
  const r = run({ sudoV: 1 });
  expect(r.status).toBe(0);
  expect(r.out).toContain("the lamp may stutter on this Mac's Wi-Fi");
  expect(r.calls).toEqual(['ifconfig awdl0', 'sudo -v', 'node lamp-hub.mjs --port 8080']);
  expect(awdlState()).toBe('up');
});

test('awdl0 already down: no sudo, nothing printed', () => {
  const r = run({ awdl: 'down' });
  expect(r.out).toBe('');
  expect(r.calls).toEqual(['ifconfig awdl0', 'node lamp-hub.mjs --port 8080']);
});

test('not a Mac: no ifconfig, no sudo', () => {
  const r = run({ uname: 'Linux' });
  expect(r.out).toBe('');
  expect(r.calls).toEqual(['node lamp-hub.mjs --port 8080']);
});

test('window closed (HUP to the process group) while the hub runs: awdl0 comes back up', async () => {
  const child = spawn('/bin/bash', [path.join(dir, 'Start Lamp Hub.command')], { env: env({ nodeSleep: 20 }), detached: true, stdio: 'ignore' });
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  const deadline = Date.now() + 5000;
  while (!fs.readFileSync(path.join(dir, 'calls'), 'utf8').includes('node lamp-hub.mjs')) {
    if (Date.now() > deadline) throw new Error('node never started');
    await new Promise((r) => setTimeout(r, 20));
  }
  expect(awdlState()).toBe('down');
  process.kill(-child.pid!, 'SIGHUP');
  await exited;
  expect(awdlState()).toBe('up');
  expect(fs.readFileSync(path.join(dir, 'calls'), 'utf8')).toContain('sudo -n ifconfig awdl0 up');
}, 15000);
