/**
 * Web perf check (not a CI test): frames per second on each screen of the built web app, on a hub
 * with the fake lamp, while a program plays (the lamp sends `lamp` and `frame` 10 times a second).
 *
 *   npm run perf:web [-- --throttle 4] [-- --secs 6] [-- --screens home,library,studio,program,tabs] [-- --no-build]
 *
 * Phone viewport (393x852, DPR 2), Playwright Chromium headless, CPU throttled with CDP (default 4x,
 * roughly a phone). Each screen is opened, left 3 s to settle, then measured: requestAnimationFrame
 * frames a second, long-task ms a second (and the longest), React commits a second. "tabs" is Home,
 * then the Library tab, then the Studio tab (Home and Library stay mounted under Studio), measured
 * on Studio. A screen whose page does not answer within 30 s prints UNRESPONSIVE. Headless Chromium
 * draws canvas in software, so canvas-heavy screens read slower than on a phone with a GPU.
 * Target: 45 fps or more on every screen at 4x.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { nameInitScript, startLampHub } from './hub-harness.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const THROTTLE = Number(opt('throttle', '4'));
const SECS = Number(opt('secs', '6'));
const SCREENS = opt('screens', 'home,library,studio,program,tabs').split(',').filter(Boolean);
const PROGRAM = 'builtin-red-blood-moon';
const ROUTES = { home: '/', library: '/library', studio: '/studio', program: `/program/${PROGRAM}` };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function build(label, cmd, cmdArgs) {
  console.log(label);
  const r = spawnSync(cmd, cmdArgs, { cwd: root, stdio: 'inherit', env: { ...process.env, EXPO_OFFLINE: '1', CI: '1' } });
  if (r.status !== 0) process.exit(1);
}
if (!args.includes('--no-build')) build('Building web export...', 'npm', ['run', 'web:build']);
build('Building the hub...', process.execPath, [join(root, 'hub', 'build.mjs')]);

/** In the page before any script: counters for rAF frames, long tasks and React commits. */
function perfInit() {
  const P = (window.__perf = { frames: 0, long: [], commits: 0, t0: performance.now() });
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers: new Map(),
    inject: () => 1,
    checkDCE() {},
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onCommitFiberRoot() {
      P.commits++;
    },
  };
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) P.long.push(e.duration);
  }).observe({ type: 'longtask' });
  const raf = () => {
    P.frames++;
    requestAnimationFrame(raf);
  };
  requestAnimationFrame(raf);
  P.reset = () => {
    P.t0 = performance.now();
    P.frames = 0;
    P.long = [];
    P.commits = 0;
  };
}

const hub = await startLampHub({ root, webDir: join(root, 'dist-web'), state: { onboardingDone: true } });
const ws = new WebSocket(`${hub.url.replace('http', 'ws')}/ws`);
await new Promise((r) => ws.addEventListener('open', r));
ws.send(JSON.stringify({ t: 'hello', clientId: 'perf-cli', name: 'Perf' }));
await sleep(300);
ws.send(JSON.stringify({ t: 'call', id: 1, method: 'player.playById', args: [PROGRAM] }));
await sleep(1000);

const browser = await chromium.launch();
const rows = [];
for (const screen of SCREENS) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await context.addInitScript(nameInitScript, 'Apurv');
  await context.addInitScript(perfInit);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const evaluate = async (expression) => {
    const r = await Promise.race([cdp.send('Runtime.evaluate', { expression, returnByValue: true }), sleep(30000).then(() => null)]);
    return r ? r.result.value : null;
  };
  try {
    if (screen === 'tabs') {
      await page.goto(`${hub.url}/`);
      await page.getByTestId('home-screen').waitFor({ state: 'visible', timeout: 20000 });
      await sleep(1500);
      for (const label of ['Library', 'Studio']) {
        await page.getByRole('tab', { name: label }).first().click({ timeout: 10000 }).catch(() => page.getByText(label, { exact: true }).last().click({ timeout: 10000 }));
        await sleep(1500);
      }
    } else {
      await page.goto(hub.url + ROUTES[screen], { timeout: 60000 });
    }
    await sleep(3000);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
    await sleep(1000);
    const reset = await evaluate('window.__perf.reset(), 1');
    await sleep(SECS * 1000);
    const p = await evaluate('({ frames: __perf.frames, long: __perf.long, commits: __perf.commits, s: (performance.now() - __perf.t0) / 1000 })');
    if (!reset || !p) rows.push({ screen, unresponsive: true });
    else {
      rows.push({
        screen,
        fps: p.frames / p.s,
        longMsPerSec: p.long.reduce((a, b) => a + b, 0) / p.s,
        longMax: Math.max(0, ...p.long),
        commitsPerSec: p.commits / p.s,
      });
    }
  } catch (e) {
    rows.push({ screen, error: e instanceof Error ? e.message.split('\n')[0] : String(e) });
  }
  await context.close().catch(() => {});
}

ws.close();
await browser.close();
await hub.close();

console.log(`\nWeb perf, phone viewport, CPU throttle ${THROTTLE}x, ${SECS} s per screen, ${PROGRAM} playing`);
console.log('screen    fps    long-task ms/s (max)   commits/s');
for (const r of rows) {
  const name = r.screen.padEnd(9);
  if (r.unresponsive) console.log(`${name} UNRESPONSIVE (no answer within 30 s)`);
  else if (r.error) console.log(`${name} ERROR ${r.error}`);
  else console.log(`${name} ${r.fps.toFixed(1).padStart(5)}  ${Math.round(r.longMsPerSec).toString().padStart(6)} (${Math.round(r.longMax)})${''.padEnd(10)}${r.commitsPerSec.toFixed(1).padStart(6)}`);
}
process.exit(0);
