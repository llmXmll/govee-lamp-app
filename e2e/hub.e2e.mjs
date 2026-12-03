/**
 * Two browsers drive one lamp through the hub (run with `npm run e2e -- hub`, never in the default
 * static run). The runner has built the web export and hub/dist/lamp-hub.mjs; this spec starts the
 * fake lamp (hub/test/fakeLamp.ts, bundled to a temp .mjs) and the built hub as a child process,
 * pointed at the fake lamp with the test-only LAMP_HUB_TEST_PORTS, on a temp data dir seeded with
 * the real lamp's capabilities (razer confirmed, 14 ICs) so the hub streams razer frames.
 *
 * Apurv waits on Home, Rahul taps the first Red collection program (Plasma Blade): Apurv sees the
 * toast and the same now-playing title within 2 s; the lamp gets exactly one arm and 36-44 razer
 * frames a second over 3 s. Both browsers close and the stream runs on for 2 s. Then, with a page
 * open, the hub is killed and restarted: the page is back on it within 5 s.
 */
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { build } from 'esbuild';

const FIRST_RED = 'builtin-red-plasma-blade';
const FIRST_RED_NAME = 'Plasma Blade';
const MIN_FPS = 36;
const MAX_FPS = 44;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function until(what, check, timeoutMs) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (await check()) return;
    if (Date.now() > end) throw new Error(`${what}: not within ${timeoutMs} ms`);
    await sleep(20);
  }
}

/** The fake lamp, bundled from TypeScript to a temp .mjs so this plain-Node spec can run it. */
async function loadFakeLamp(root, dir) {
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
  return import(pathToFileURL(outfile).href);
}

/** The built hub as a child process; resolves once it prints its link. */
function startHub({ root, port, dataDir, webDir, lampPorts }) {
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
  const exited = new Promise((resolve) => proc.once('exit', (code, signal) => resolve({ code, signal })));
  return { proc, ready, exited, output: () => out };
}

async function stopHub(hub) {
  if (!hub || hub.proc.exitCode !== null || hub.proc.signalCode !== null) return;
  hub.proc.kill('SIGTERM');
  const done = await Promise.race([hub.exited, sleep(5000).then(() => null)]);
  if (!done) {
    hub.proc.kill('SIGKILL');
    await hub.exited;
  }
}

/** First visit: the name prompt; type the name and join. */
async function joinAs(page, name) {
  await page.getByTestId('name-prompt-field').waitFor({ state: 'visible', timeout: 15000 });
  await page.getByTestId('name-prompt-field').fill(name);
  await page.getByTestId('name-prompt-join').click();
  await page.getByTestId('name-prompt').waitFor({ state: 'detached', timeout: 5000 });
}

const fps = (records, from, ms) => records.filter((r) => r.kind === 'colors' && r.at >= from && r.at < from + ms).length / (ms / 1000);

export default async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'lamp-hub-e2e-'));
  const dataDir = join(tmp, 'data');
  let fake = null;
  let hub = null;
  try {
    const { startFakeLamp } = await loadFakeLamp(t.root, tmp);
    fake = await startFakeLamp();
    const port = await freePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const lampPorts = { scan: fake.ports.scan, listen: 0, command: fake.ports.command };
    const hubOptions = { root: t.root, port, dataDir, webDir: t.distDir, lampPorts };

    await t.step('start the hub on the fake lamp with the real lamp capabilities', async () => {
      // The store's persisted shape (storeCore: zustand persist "lamp-studio", version 1) in data.json.
      await mkdir(dataDir, { recursive: true });
      const seed = { state: { capabilities: { razer: 'confirmed', icCount: 14 }, onboardingDone: true }, version: 1 };
      await writeFile(join(dataDir, 'data.json'), JSON.stringify(seed));
      hub = startHub(hubOptions);
      await hub.ready;
    });

    const apurv = await t.newPage('Apurv');
    const rahul = await t.newPage('Rahul');

    await t.step('Apurv and Rahul each join with their name', async () => {
      await apurv.page.goto(baseUrl + '/');
      await joinAs(apurv.page, 'Apurv');
      await apurv.page.getByTestId('home-screen').waitFor({ state: 'visible', timeout: 10000 });
      await rahul.page.goto(baseUrl + '/');
      await joinAs(rahul.page, 'Rahul');
      await apurv.page.locator('[aria-label="2 people here"]').waitFor({ state: 'visible', timeout: 5000 });
      await rahul.page.goto(baseUrl + '/collection/red');
      await rahul.page.getByTestId(`collection-play-${FIRST_RED}`).waitFor({ state: 'visible', timeout: 10000 });
      if (fake.razer.length) throw new Error(`the lamp got razer datagrams before any play: ${fake.events.join(', ')}`);
    });

    let tappedAt = 0;
    await t.step('Rahul taps the first Red program; Apurv sees the toast and the title within 2 s', async () => {
      tappedAt = Date.now();
      await rahul.page.getByTestId(`collection-play-${FIRST_RED}`).click();
      const toast = apurv.page.getByTestId('activity-toast');
      await toast.waitFor({ state: 'visible', timeout: 2000 });
      const said = await toast.getAttribute('aria-label');
      if (said !== `Rahul played ${FIRST_RED_NAME}`) throw new Error(`Apurv's toast says: ${said}`);
      const nowPlaying = apurv.page.getByTestId('home-now-playing');
      await nowPlaying.waitFor({ state: 'visible', timeout: Math.max(1, 2000 - (Date.now() - tappedAt)) });
      const text = await nowPlaying.textContent();
      if (!text?.includes(FIRST_RED_NAME)) throw new Error(`Apurv's now playing says: ${text}`);
      if (Date.now() - tappedAt > 2000) throw new Error(`Apurv saw it after ${Date.now() - tappedAt} ms`);
      await t.screenshot(apurv.page, 'hub-apurv');
    });

    await t.step('the lamp gets exactly one arm and 36-44 razer frames a second over 3 s', async () => {
      await until('first razer frame', () => fake.razer.some((r) => r.kind === 'colors'), 2000);
      const from = fake.razer.find((r) => r.kind === 'colors').at;
      await sleep(3000 - (performance.now() - from) + 50);
      const rate = fps(fake.razer, from, 3000);
      const arms = fake.razer.filter((r) => r.kind === 'arm').length;
      const perSecond = [0, 1, 2].map((k) => fps(fake.razer, from + k * 1000, 1000));
      console.log(`    hub stream: ${arms} arm, ${rate.toFixed(1)} frames/s over 3 s (each second: ${perSecond.join(', ')})`);
      if (arms !== 1) throw new Error(`${arms} arms: ${fake.events.filter((e) => e.startsWith('razer:') && e !== 'razer:colors').join(', ')}`);
      if (rate < MIN_FPS || rate > MAX_FPS) throw new Error(`${rate.toFixed(1)} razer frames a second over 3 s (want ${MIN_FPS}-${MAX_FPS})`);
    });

    await t.step('both browsers close; the stream runs on for 2 more seconds', async () => {
      await apurv.close();
      await rahul.close();
      const from = performance.now();
      await sleep(2050);
      const rate = fps(fake.razer, from, 2000);
      console.log(`    after both closed: ${rate.toFixed(1)} frames/s over 2 s`);
      const disarms = fake.razer.filter((r) => r.kind === 'disarm').length;
      if (disarms) throw new Error(`the lamp was disarmed ${disarms} times after the browsers closed`);
      if (rate < MIN_FPS || rate > MAX_FPS) throw new Error(`${rate.toFixed(1)} razer frames a second after the browsers closed (want ${MIN_FPS}-${MAX_FPS})`);
    });

    await t.step('kill and restart the hub with a page open: it reconnects within 5 s', async () => {
      const again = await t.newPage('Apurv again');
      await again.page.goto(baseUrl + '/');
      await joinAs(again.page, 'Apurv');
      const banner = again.page.getByTestId('hub-banner');
      // Up and connected: Home shows, no banner.
      await again.page.getByTestId('home-screen').waitFor({ state: 'visible', timeout: 10000 });
      await banner.waitFor({ state: 'hidden', timeout: 5000 });
      await again.page.locator('[aria-label="1 person here"]').waitFor({ state: 'visible', timeout: 5000 });

      // Only while the hub is down: the browser's own log line for the WebSocket it cannot open,
      // and a refused page resource. Nothing else is tolerated.
      t.tolerate([/^WebSocket connection to 'ws:\/\/127\.0\.0\.1:\d+\/ws' failed/, /^Failed to load resource: net::ERR_CONNECTION_REFUSED$/]);
      await stopHub(hub);
      await banner.waitFor({ state: 'visible', timeout: 5000 });
      const restartedAt = Date.now();
      hub = startHub(hubOptions);
      await hub.ready;
      await banner.waitFor({ state: 'hidden', timeout: Math.max(1, 5000 - (Date.now() - restartedAt)) });
      const took = Date.now() - restartedAt;
      console.log(`    reconnected ${took} ms after the restart began`);
      if (took > 5000) throw new Error(`reconnected after ${took} ms`);
      await again.page.locator('[aria-label="1 person here"]').waitFor({ state: 'visible', timeout: 2000 });
      t.tolerate([]);
      await t.screenshot(again.page, 'hub-reconnected');
      await again.close();
    });
  } finally {
    await stopHub(hub).catch(() => {});
    await fake?.close().catch(() => {});
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
};
