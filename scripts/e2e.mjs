/**
 * Web e2e runner. Builds the web export (unless --no-build) and the hub, then runs every
 * e2e/*.e2e.mjs spec in Chromium at iPhone size. The web build is always a remote of the hub that
 * served it, so each spec gets its own fake lamp and hub on a fresh data dir (scripts/hub-harness.mjs)
 * serving dist-web. Any pageerror or console.error fails the spec.
 *
 * Usage: npm run e2e [-- --no-build] [-- --trace <value>] [-- <name filter>]
 * (`npm run e2e -- hub` runs e2e/hub.e2e.mjs only.) `--trace` is accepted for the CI wrappers and
 * has no effect; any other flag is refused.
 *
 * A spec exports `default async (t) => {}` and may export `options`:
 * - `state`: the hub's persisted store data to start from, laid over BASE_STATE (the owner's lamp
 *   as Lamp Lab leaves it: razer confirmed, 14 ICs; otherwise the app's initial data);
 * - `fakeLamp`: startFakeLamp options;
 * - `page: false`: no page is opened for it (it opens its own with t.newPage);
 * - `name`: what the default page's person is called (default 'Apurv'; null: the name prompt shows).
 * t: { page, baseUrl, goto, expectVisible, screenshot(name, page?), step, newPage(label, { name }),
 *      tolerate(patterns), hub: { fake, stopHub, startHub }, root, distDir }.
 */
import { spawnSync } from 'node:child_process';
import { mkdir, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { nameInitScript, startLampHub } from './hub-harness.mjs';

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(root, 'dist-web');
const shotDir = join(root, 'e2e', 'screenshots');

/** Every spec's hub starts from the real lamp's capabilities, so the fake lamp is driven like the real one. */
const BASE_STATE = { capabilities: { razer: 'confirmed', icCount: 14 } };

const USAGE = 'Usage: npm run e2e [-- --no-build] [-- --trace <value>] [-- <name filter>]';
let noBuild = false;
let filter = null;
{
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--no-build') noBuild = true;
    else if (a === '--trace') {
      if (args[i + 1] === undefined || args[i + 1].startsWith('--')) {
        console.error(`--trace needs a value.\n${USAGE}`);
        process.exit(2);
      }
      i++;
    } else if (a.startsWith('--trace=')) continue;
    else if (a.startsWith('-')) {
      console.error(`Unknown flag ${a}.\n${USAGE}`);
      process.exit(2);
    } else if (filter === null) filter = a;
    else {
      console.error(`One name filter at most (got "${filter}" and "${a}").\n${USAGE}`);
      process.exit(2);
    }
  }
}

function run(label, cmd, cmdArgs, env = process.env) {
  console.log(label);
  const r = spawnSync(cmd, cmdArgs, { cwd: root, stdio: 'inherit', env });
  if (r.status !== 0) {
    console.error(`${label} failed`);
    process.exit(1);
  }
}

if (!noBuild) run('Building web export...', 'npm', ['run', 'web:build'], { ...process.env, EXPO_OFFLINE: '1', CI: '1' });
// The hub bundle takes about a second: always fresh, so a spec never runs an old hub.
run('Building the hub...', process.execPath, [join(root, 'hub', 'build.mjs')]);

const specs = (await readdir(join(root, 'e2e'))).filter((f) => f.endsWith('.e2e.mjs') && (!filter || f.includes(filter))).sort();
if (specs.length === 0) {
  console.error('No e2e specs found');
  process.exit(1);
}

await mkdir(shotDir, { recursive: true });
const { chromium } = require('playwright');
const browser = await chromium.launch();
const results = [];

for (const file of specs) {
  const errors = [];
  const steps = [];
  /** Console errors matching one of these are expected (a spec sets them around a hub restart). */
  let tolerated = [];
  const contexts = new Set();
  let failure = null;
  let lampHub = null;

  const newPage = async (label, o = {}) => {
    const context = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    contexts.add(context);
    if (o.name) await context.addInitScript(nameInitScript, o.name);
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`[${label}] pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const text = m.text();
      if (tolerated.some((re) => re.test(text))) {
        console.log(`    [${label}] expected: ${text}`);
        return;
      }
      errors.push(`[${label}] console.error: ${text}`);
    });
    return {
      page,
      close: async () => {
        contexts.delete(context);
        await context.close();
      },
    };
  };

  try {
    const mod = await import(pathToFileURL(join(root, 'e2e', file)).href);
    const options = mod.options ?? {};
    lampHub = await startLampHub({ root, webDir: distDir, state: { ...BASE_STATE, ...options.state }, fakeLamp: options.fakeLamp });
    const name = options.name === undefined ? 'Apurv' : options.name;
    const main = options.page === false ? null : await newPage('page', { name });
    const page = main?.page ?? null;
    const url = (path) => lampHub.url + (path.startsWith('/') ? path : `/${path}`);
    const t = {
      page,
      baseUrl: lampHub.url,
      root,
      distDir,
      hub: { fake: lampHub.fake, stopHub: lampHub.stopHub, startHub: lampHub.startHub },
      goto: (path) => page.goto(url(path)),
      /** Wait until an element with this testID, or this text, is visible. */
      expectVisible: async (idOrText, on = page) => {
        const byId = on.getByTestId(idOrText);
        const byText = on.getByText(idOrText, { exact: false });
        await byId.or(byText).first().waitFor({ state: 'visible', timeout: 10000 });
      },
      screenshot: (shot, on = page) => on.screenshot({ path: join(shotDir, `${shot}.png`) }),
      step: async (stepName, fn) => {
        steps.push(stepName);
        if (specs.length === 1) console.log(`  - ${stepName}`);
        await fn();
      },
      newPage,
      tolerate: (patterns) => {
        tolerated = patterns;
      },
    };
    await mod.default(t);
    if (page && !page.isClosed()) await page.waitForTimeout(100);
  } catch (e) {
    failure = e instanceof Error ? e.message : String(e);
    let i = 0;
    const base = file.replace('.e2e.mjs', '');
    for (const c of contexts) {
      for (const p of c.pages()) await p.screenshot({ path: join(shotDir, `FAIL-${base}${i++ ? `-${i}` : ''}.png`) }).catch(() => {});
    }
  }
  if (errors.length) failure = [failure, ...errors].filter(Boolean).join('\n');
  for (const c of contexts) await c.close().catch(() => {});
  await lampHub?.close();
  results.push({ file, failure, last: steps[steps.length - 1] });
  console.log(`  ${failure ? 'FAIL' : 'PASS'}  ${file}`);
}

await browser.close();

console.log('\nE2E summary');
for (const r of results) {
  console.log(`  ${r.failure ? 'FAIL' : 'PASS'}  ${r.file}`);
  if (r.failure) console.log(`        step: ${r.last ?? '-'}\n        ${r.failure.split('\n').join('\n        ')}`);
}
const failed = results.filter((r) => r.failure).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
