/**
 * The app icon from the app's own corner-room render: RoomLamp.web's drawing (roomCanvas.ts,
 * roomLight.ts, color.ts, transpiled here and run in a Playwright page) with the lamp fully red, the
 * Red collection look. Writes assets/icon.png (1024 x 1024, no alpha, no text) and the identical
 * assets/adaptive-icon.png, plus the favicon at 48 px. Run: node scripts/make-icon.mjs [--out dir]
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ts = require('typescript');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outArg = process.argv.indexOf('--out');
const out = outArg > 0 ? resolve(process.argv[outArg + 1]) : join(root, 'assets');

/** The modules the drawing needs, as the page's `require` sees them. */
const MODULES = {
  '@/lib/color': 'src/lib/color.ts',
  './roomLight': 'src/components/lamp/roomLight.ts',
  './roomCanvas': 'src/components/lamp/roomCanvas.ts',
};
const SIZE = 1024;
const SEGMENTS = 15;
/** The lamp's red (Red collection, fully on). */
const RED = { r: 255, g: 0, b: 0 };

/** Reads the colour tokens the lamp body uses straight from theme.ts (it imports react-native). */
function paletteFromTheme() {
  const theme = readFileSync(join(root, 'src/constants/theme.ts'), 'utf8');
  const token = (name) => {
    const m = theme.match(new RegExp(`\\b${name}:\\s*'(#[0-9a-fA-F]{6})'`));
    if (!m) throw new Error(`theme.ts has no ${name}`);
    return m[1];
  };
  return { foot: token('roomFoot'), pole: token('roomPole'), cap: token('roomCap'), rim: token('roomRim'), background: token('background') };
}

/** One script: a tiny CommonJS loader over the transpiled modules. */
function bundle() {
  const parts = Object.entries(MODULES).map(([id, file]) => {
    const source = readFileSync(join(root, file), 'utf8');
    const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
    return `${JSON.stringify(id)}: function (require, exports) {\n${outputText}\n}`;
  });
  return `window.__lamp = (function () {
    const defs = { ${parts.join(',\n')} };
    const cache = {};
    function require(id) {
      if (cache[id]) return cache[id].exports;
      const m = (cache[id] = { exports: {} });
      defs[id](require, m.exports);
      return m.exports;
    }
    return { canvas: require('./roomCanvas'), light: require('./roomLight') };
  })();`;
}

const palette = paletteFromTheme();
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE }, deviceScaleFactor: 1 });
await page.setContent(`<style>html,body{margin:0;background:${palette.background}}canvas{display:block}</style><canvas id="icon" width="${SIZE}" height="${SIZE}"></canvas>`);
await page.addScriptTag({ content: bundle() });
await page.evaluate(
  ({ size, segments, red, palette }) => {
    const { canvas: rc, light } = window.__lamp;
    const canvas = document.getElementById('icon');
    // The picture is taller than the icon (the lamp's foot sits near the bottom of a frame); the icon
    // takes the band whose centre lands a little below the lamp bar's middle.
    const H = Math.round(size * 1.18);
    const scene = document.createElement('canvas');
    scene.width = size;
    scene.height = H;
    const stage = rc.makeStage(scene, size, H, segments, palette, 1);
    const colors = Array.from({ length: segments }, () => red);
    rc.paint(stage, light.linearLights(colors, 100, true, 1), 1);
    const barMid = (stage.geo.top + stage.geo.base) / 2;
    const top = Math.max(0, Math.min(H - size, Math.round(barMid - size * 0.46)));
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.drawImage(scene, 0, top, size, size, 0, 0, size, size);
  },
  { size: SIZE, segments: SEGMENTS, red: RED, palette },
);
const png = await page.locator('#icon').screenshot({ omitBackground: false });
writeFileSync(join(out, 'icon.png'), png);
writeFileSync(join(out, 'adaptive-icon.png'), png);
await page.setViewportSize({ width: 48, height: 48 });
await page.evaluate(() => {
  const c = document.getElementById('icon');
  c.style.width = '48px';
  c.style.height = '48px';
});
mkdirSync(join(out, 'images'), { recursive: true });
writeFileSync(join(out, 'images', 'favicon.png'), await page.locator('#icon').screenshot());
await browser.close();
console.log('icon written to', join(out, 'icon.png'));
