/** Renders the app icon, splash icon and favicon from one SVG with Playwright. Run: node scripts/make-icon.mjs */
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'images');

const lamp = `
  <defs>
    <linearGradient id="bar" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FFC27A"/>
      <stop offset="0.55" stop-color="#FF7AB6"/>
      <stop offset="1" stop-color="#7A5CFF"/>
    </linearGradient>
    <filter id="glow" x="-200%" y="-30%" width="500%" height="160%">
      <feGaussianBlur stdDeviation="38"/>
    </filter>
  </defs>
  <rect x="452" y="170" width="120" height="640" rx="60" fill="url(#bar)" filter="url(#glow)" opacity="0.85"/>
  <rect x="472" y="190" width="80" height="600" rx="40" fill="url(#bar)"/>
  <rect x="496" y="215" width="14" height="520" rx="7" fill="#fff" opacity="0.35"/>
  <rect x="402" y="830" width="220" height="26" rx="13" fill="#2A2A3A"/>`;

const svg = (withBg) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="100%" height="100%">
  ${withBg ? '<rect width="1024" height="1024" rx="224" fill="#07070B"/>' : ''}${lamp}
</svg>`;

const jobs = [
  { file: 'icon.png', size: 1024, bg: true, transparent: false },
  { file: 'splash-icon.png', size: 512, bg: false, transparent: true },
  { file: 'favicon.png', size: 48, bg: true, transparent: true },
];

const browser = await chromium.launch();
for (const j of jobs) {
  const page = await browser.newPage({ viewport: { width: j.size, height: j.size } });
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}</style>${svg(j.bg)}`,
  );
  // The iOS icon must not have rounded transparent corners: fill the full square.
  if (j.file === 'icon.png') {
    await page.evaluate(() => document.querySelector('rect[rx="224"]').setAttribute('rx', '0'));
  }
  await page.screenshot({ path: join(out, j.file), omitBackground: j.transparent });
  await page.close();
}
await browser.close();
console.log('icons written to', out);
