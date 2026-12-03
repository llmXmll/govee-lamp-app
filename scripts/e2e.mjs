/**
 * Web e2e runner. Builds the web export (unless --no-build), serves it, and runs every
 * e2e/*.e2e.mjs spec in Chromium at iPhone size. Any pageerror or console.error fails the spec.
 * Usage: npm run e2e [-- --no-build] [-- <name filter>]
 *
 * `npm run e2e -- hub` runs e2e/hub.e2e.mjs alone, on its own harness: it also builds the hub
 * (hub/dist/lamp-hub.mjs) and hands the spec a browser to open several pages in; the spec starts
 * the fake lamp and the hub itself. The default run (and any other filter) leaves hub.e2e.mjs out:
 * it needs the hub, not the static server. Other flags (`--trace off`, ...) are accepted and ignored.
 */
import { spawnSync } from 'node:child_process';
import { mkdir, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { serveWeb } from './serve-web.mjs';

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const noBuild = args.includes('--no-build');
/** Flags that take a value (`--trace off`): the value is not a name filter. */
const VALUE_FLAGS = new Set(['--trace']);
const filter = args.find((a, i) => !a.startsWith('--') && !VALUE_FLAGS.has(args[i - 1]));
const HUB_SPEC = 'hub.e2e.mjs';
const hubTarget = filter === 'hub';
const distDir = join(root, 'dist-web');
const shotDir = join(root, 'e2e', 'screenshots');

if (!noBuild) {
  console.log('Building web export...');
  const r = spawnSync('npm', ['run', 'web:build'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, EXPO_OFFLINE: '1', CI: '1' },
  });
  if (r.status !== 0) {
    console.error('web:build failed');
    process.exit(1);
  }
}

if (hubTarget) process.exit(await runHub());

const specs = (await readdir(join(root, 'e2e')))
  .filter((f) => f.endsWith('.e2e.mjs') && f !== HUB_SPEC && (!filter || f.includes(filter)))
  .sort();
if (specs.length === 0) {
  console.error('No e2e specs found');
  process.exit(1);
}

await mkdir(shotDir, { recursive: true });
const { chromium } = require('playwright');
const server = await serveWeb(distDir);
const browser = await chromium.launch();
const results = [];

for (const file of specs) {
  const errors = [];
  const steps = [];
  const context = await browser.newContext({
    viewport: { width: 393, height: 852 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
  });

  const t = {
    page,
    baseUrl: server.url,
    goto: (path) => page.goto(server.url + (path.startsWith('/') ? path : `/${path}`)),
    /** Wait until an element with this testID, or this text, is visible. */
    expectVisible: async (idOrText) => {
      const byId = page.getByTestId(idOrText);
      const byText = page.getByText(idOrText, { exact: false });
      await byId.or(byText).first().waitFor({ state: 'visible', timeout: 10000 });
    },
    screenshot: (name) => page.screenshot({ path: join(shotDir, `${name}.png`) }),
    step: async (name, fn) => {
      steps.push(name);
      await fn();
    },
  };

  let failure = null;
  try {
    const mod = await import(pathToFileURL(join(root, 'e2e', file)).href);
    await mod.default(t);
    await page.waitForTimeout(100);
  } catch (e) {
    failure = e instanceof Error ? e.message : String(e);
    await page.screenshot({ path: join(shotDir, `FAIL-${file.replace('.e2e.mjs', '')}.png`) }).catch(() => {});
  }
  if (!failure && errors.length) failure = errors.join('\n');
  else if (failure && errors.length) failure += `\n${errors.join('\n')}`;
  results.push({ file, failure, last: steps[steps.length - 1] });
  await context.close();
}

await browser.close();
await server.close();

console.log('\nE2E summary');
for (const r of results) {
  console.log(`  ${r.failure ? 'FAIL' : 'PASS'}  ${r.file}`);
  if (r.failure) console.log(`        step: ${r.last ?? '-'}\n        ${r.failure.split('\n').join('\n        ')}`);
}
const failed = results.filter((r) => r.failure).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);

/** The hub spec: builds the hub, then gives the spec a browser for several pages; returns the exit code. */
async function runHub() {
  console.log('Building the hub...');
  const r = spawnSync(process.execPath, [join(root, 'hub', 'build.mjs')], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error('hub build failed');
    return 1;
  }
  await mkdir(shotDir, { recursive: true });
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const errors = [];
  const steps = [];
  /** Console errors matching one of these are expected (the spec sets them around a hub restart). */
  let tolerated = [];
  const contexts = new Set();

  const t = {
    root,
    distDir,
    /** A new browser context (its own storage: a new person) at iPhone size, its errors collected. */
    newPage: async (label) => {
      const context = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      contexts.add(context);
      const page = await context.newPage();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      page.on('pageerror', (e) => errors.push(`[${label}] pageerror: ${e.message}`));
      page.on('console', (m) => {
        if (m.type() !== 'error') return;
        const text = m.text();
        if (tolerated.some((re) => re.test(text))) {
          console.log(`    [${label}] expected while the hub restarts: ${text}`);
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
    },
    tolerate: (patterns) => {
      tolerated = patterns;
    },
    screenshot: (page, name) => page.screenshot({ path: join(shotDir, `${name}.png`) }),
    step: async (name, fn) => {
      steps.push(name);
      console.log(`  - ${name}`);
      await fn();
    },
  };

  let failure = null;
  try {
    const mod = await import(pathToFileURL(join(root, 'e2e', HUB_SPEC)).href);
    await mod.default(t);
  } catch (e) {
    failure = e instanceof Error ? e.message : String(e);
    let i = 0;
    for (const c of contexts) {
      for (const p of c.pages()) await p.screenshot({ path: join(shotDir, `FAIL-hub-${i++}.png`) }).catch(() => {});
    }
  }
  if (errors.length) failure = [failure, ...errors].filter(Boolean).join('\n');
  for (const c of contexts) await c.close().catch(() => {});
  await browser.close();

  console.log('\nE2E summary');
  console.log(`  ${failure ? 'FAIL' : 'PASS'}  ${HUB_SPEC}`);
  if (failure) console.log(`        step: ${steps[steps.length - 1] ?? '-'}\n        ${failure.split('\n').join('\n        ')}`);
  console.log(`${failure ? 0 : 1}/1 passed`);
  return failure ? 1 : 0;
}
