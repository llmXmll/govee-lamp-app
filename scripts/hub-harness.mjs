/**
 * The e2e lamp hub: the fake lamp (hub/test/fakeLamp.ts, bundled to a temp .mjs so plain Node can
 * run it) and the built hub (hub/dist/lamp-hub.mjs) as a child process pointed at it with the
 * test-only LAMP_HUB_TEST_PORTS, on a temp data dir, serving the web export. Every e2e spec runs
 * against one of these (the web build is always a remote of the hub that served it).
 */
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { build } from 'esbuild';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A port nothing listens on right now. */
export function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

let fakeLampModule = null;

/** hub/test/fakeLamp.ts as a module (bundled once per run into a temp dir, removed once loaded). */
export async function loadFakeLamp(root) {
  if (fakeLampModule) return fakeLampModule;
  const dir = await mkdtemp(join(tmpdir(), 'lamp-fake-'));
  const outfile = join(dir, 'fakeLamp.mjs');
  await build({
    entryPoints: [join(root, 'hub', 'test', 'fakeLamp.ts')],
    outfile,
    platform: 'node',
    format: 'esm',
    bundle: true,
    target: 'node20',
    logLevel: 'warning',
  });
  fakeLampModule = await import(pathToFileURL(outfile).href);
  await rm(dir, { recursive: true, force: true });
  return fakeLampModule;
}

/** The built hub as a child process; `ready` resolves once it prints its link. */
export function startHubProcess({ root, port, dataDir, webDir, lampPorts }) {
  const proc = spawn(
    process.execPath,
    [join(root, 'hub', 'dist', 'lamp-hub.mjs'), '--port', String(port), '--lamp-ip', '127.0.0.1', '--data-dir', dataDir, '--web', webDir],
    { cwd: root, env: { ...process.env, LAMP_HUB_TEST_PORTS: JSON.stringify(lampPorts) }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let out = '';
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`hub did not start:\n${out}`)), 15000);
    const onData = (chunk) => {
      out += chunk.toString();
      if (out.includes('Lamp hub running.')) {
        clearTimeout(timer);
        resolve();
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`hub exited (${code}) before it was ready:\n${out}`));
    });
  });
  ready.catch(() => {});
  const exited = new Promise((resolve) => proc.once('exit', (code, signal) => resolve({ code, signal })));
  return { proc, ready, exited, output: () => out };
}

/** SIGTERM (the hub disarms and saves), SIGKILL after 5 s. */
export async function stopHubProcess(hub) {
  if (!hub || hub.proc.exitCode !== null || hub.proc.signalCode !== null) return;
  hub.proc.kill('SIGTERM');
  const done = await Promise.race([hub.exited, sleep(5000).then(() => null)]);
  if (!done) {
    hub.proc.kill('SIGKILL');
    await hub.exited;
  }
}

/**
 * A fake lamp and a hub on it, on a fresh temp data dir. `state` (optional) is written as the
 * store's persisted data first (storeCore: zustand persist "lamp-studio", version 1, in data.json).
 * Returns { url, fake, restart(), close() }.
 */
export async function startLampHub({ root, webDir, state, fakeLamp = {} }) {
  const tmp = await mkdtemp(join(tmpdir(), 'lamp-hub-e2e-'));
  const dataDir = join(tmp, 'data');
  await mkdir(dataDir, { recursive: true });
  if (state) await writeFile(join(dataDir, 'data.json'), JSON.stringify({ state, version: 1 }));
  const { startFakeLamp } = await loadFakeLamp(root);
  const fake = await startFakeLamp(fakeLamp);
  const port = await freePort();
  const options = { root, port, dataDir, webDir, lampPorts: { scan: fake.ports.scan, listen: 0, command: fake.ports.command } };
  let hub = startHubProcess(options);
  try {
    await hub.ready;
  } catch (e) {
    await stopHubProcess(hub);
    await fake.close();
    await rm(tmp, { recursive: true, force: true });
    throw e;
  }
  return {
    url: `http://127.0.0.1:${port}`,
    fake,
    /** Stops the hub (the page loses it). */
    stopHub: () => stopHubProcess(hub),
    /** Starts it again on the same port and data dir; resolves once it is up. */
    startHub: async () => {
      hub = startHubProcess(options);
      await hub.ready;
    },
    close: async () => {
      await stopHubProcess(hub).catch(() => {});
      await fake.close().catch(() => {});
      await rm(tmp, { recursive: true, force: true }).catch(() => {});
    },
  };
}

/** Pre-names a browser context so the hub's name prompt does not cover the screens (the hub spec types names itself). */
export const nameInitScript = (name) => {
  const key = 'lampstudio.hub.name';
  if (localStorage.getItem(key) === null) localStorage.setItem(key, name);
};
