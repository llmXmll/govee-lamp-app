/**
 * Web screenshots of every screen at iPhone size (390 x 844 @2x, plus a `-full` image of the whole
 * scroll content) from the exported web build (dist-web; build it first with `npm run web:build`).
 * Usage: node scripts/screens.mjs [--out <dir>] [--prefix <name->]
 */
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveWeb } from './serve-web.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const out = resolve(flag('--out', join(root, 'e2e', 'screenshots', 'screens')));
const prefix = flag('--prefix', '');

/** [name, path, setup(page)]: setup gets the screen into the state to picture. */
const SCREENS = [
  ['home', '/', null],
  ['collection-red', '/collection/red', async (page) => page.getByTestId('collection-play-builtin-red-blood-moon').click()],
  ['collection-fire', '/collection/fire', async (page) => page.getByTestId('collection-play-builtin-fire-campfire').click()],
  ['collection-trip', '/collection/trip', async (page) => page.getByTestId('collection-play-builtin-trip-acid-river').click()],
  ['program', '/program/builtin-red-blood-moon', async (page) => page.getByTestId('program-play').click()],
  ['studio-effects', '/studio', async (page) => page.getByTestId('studio-tab-effects').click()],
  ['studio-segments', '/studio', null],
  ['studio-scenes', '/studio', async (page) => page.getByTestId('studio-tab-scenes').click()],
  ['ideas', '/ai', null],
  ['library', '/library', null],
  ['panel', '/panel/panel-screens-movie', null],
  ['settings', '/settings', null],
  ['connect', '/connect', null],
  ['lab', '/lab', null],
  ['engine', '/engine', null],
];

/** The panel screen needs a panel in the persisted store: the e2e's Movie Night panel. */
const PANEL = {
  id: 'panel-screens-movie',
  name: 'Movie Night',
  description: 'Dim, warm, ready for the film.',
  createdBy: 'ai',
  createdAt: 1,
  sections: [
    {
      title: 'Lights',
      widgets: [
        { type: 'button', label: 'Dim to 20', action: { kind: 'brightness', value: 20 } },
        { type: 'toggle', label: 'Lamp', onAction: { kind: 'power', on: true }, offAction: { kind: 'power', on: false } },
        { type: 'slider', label: 'Brightness', target: 'brightness' },
        { type: 'palette', label: 'Moods', colors: ['#ff0000', '#ff7a00', '#ffb547'] },
        { type: 'program', label: 'Campfire', programId: 'builtin-fire-campfire' },
        { type: 'scene', label: 'Sunrise', code: 7 },
        { type: 'note', text: 'Popcorn first.' },
      ],
    },
  ],
};

await mkdir(out, { recursive: true });
const server = await serveWeb(join(root, 'dist-web'));
const browser = await chromium.launch();
for (const [name, path, setup] of SCREENS) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript((panel) => {
    if (!localStorage.getItem('lamp-studio')) localStorage.setItem('lamp-studio', JSON.stringify({ state: { panels: [panel] }, version: 1 }));
  }, PANEL);
  await page.goto(server.url + path);
  await page.waitForSelector('#root *');
  await page.waitForTimeout(800);
  if (setup) await setup(page);
  await page.waitForTimeout(1200);
  // The screen scrolls inside a ScrollView, not the document: picture the viewport from the top,
  // then the whole content as one tall image (`-full`).
  const height = await page.evaluate(() => {
    const scrollers = [...document.querySelectorAll('div')].filter((e) => e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.clientHeight > 300);
    for (const s of scrollers) s.scrollTop = 0; // a tap may have scrolled the tapped card into view (scrollTo is a no-op on the ScrollView)
    return scrollers.reduce((h, s) => Math.max(h, s.scrollHeight + (window.innerHeight - s.clientHeight)), window.innerHeight);
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, `${prefix}${name}.png`) });
  await page.setViewportSize({ width: 390, height: Math.min(6000, Math.ceil(height)) });
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, `${prefix}${name}-full.png`) });
  await context.close();
  console.log('  ', name);
}
await browser.close();
await server.close();
console.log('screens written to', out);
