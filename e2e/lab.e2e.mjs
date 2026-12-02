/**
 * Lamp Lab on web (no UDP, demo lamp): the screen, the seven probe rows in LAB_ORDER with the
 * LAB_COPY titles, the webOnly caption, Run all disabled, no page errors; and the Settings row opens it.
 * Copy is pinned to src/lib/govee/lampLab.ts LAB_COPY / LAB_ORDER.
 */
const ROWS = [
  ['latency', 'Latency'],
  ['color', 'Colour range'],
  ['white', 'Warm white'],
  ['frameRate', 'Frame rate ceiling'],
  ['segments', 'Segments'],
  ['scenes', 'Scenes & music'],
  ['streaming', 'Streaming'],
];
const WEB_ONLY = 'Lamp Lab needs the iPhone app and your lamp on Wi-Fi.';

export default async (t) => {
  await t.page.emulateMedia({ reducedMotion: 'reduce' });

  await t.step('open /lab', async () => {
    await t.goto('/lab');
    await t.expectVisible('lab-screen');
    await t.page.getByText('Lamp Lab', { exact: true }).first().waitFor({ state: 'visible' });
    await t.page.getByText('What your lamp can really do', { exact: true }).waitFor({ state: 'visible' });
    await t.expectVisible('lab-hero');
  });

  await t.step('seven rows in LAB_ORDER with the LAB_COPY titles', async () => {
    let lastY = -1;
    for (const [id, title] of ROWS) {
      const row = t.page.getByTestId(`lab-row-${id}`);
      await row.waitFor({ state: 'visible' });
      const text = await row.innerText();
      if (!text.includes(title)) throw new Error(`row ${id} reads "${text}", expected "${title}"`);
      const box = await row.boundingBox();
      if (!box || box.y <= lastY) throw new Error(`row ${id} is out of order (y ${box?.y} after ${lastY})`);
      if (box.height < 44) throw new Error(`row ${id} is ${box.height} pt tall, under 44`);
      lastY = box.y;
    }
    const count = await t.page.locator('[data-testid^="lab-row-"]:not([data-testid$="-dot"])').count();
    if (count !== 7) throw new Error(`${count} rows, expected 7`);
  });

  await t.step('web: the caption and a disabled Run all', async () => {
    const caption = await t.page.getByTestId('lab-caption').innerText();
    if (caption.trim() !== WEB_ONLY) throw new Error(`caption: ${caption}`);
    if (!(await t.page.getByTestId('lab-run-all').isDisabled())) throw new Error('Run all tests is enabled on web');
    if (!(await t.page.getByTestId('lab-stop').isDisabled())) throw new Error('Stop is enabled while idle');
    await t.page.getByText('Not run yet', { exact: true }).waitFor({ state: 'visible' });
  });

  await t.step('the hero is on the gutter and 140 pt tall', async () => {
    const hero = await t.page.getByTestId('lab-hero').boundingBox();
    if (Math.abs(hero.x - 16) > 0.5) throw new Error(`hero starts at ${hero.x}`);
    if (Math.abs(hero.height - 140) > 0.5) throw new Error(`hero is ${hero.height} tall`);
    const [run, stop] = await Promise.all([t.page.getByTestId('lab-run-all').boundingBox(), t.page.getByTestId('lab-stop').boundingBox()]);
    if (Math.abs(run.width - stop.width) > 0.5) throw new Error(`buttons differ: ${run.width} vs ${stop.width}`);
  });
  await t.screenshot('lab');

  await t.step('Settings > Check my lamp opens Lamp Lab', async () => {
    await t.goto('/settings');
    await t.expectVisible('settings-screen');
    const row = t.page.getByTestId('settings-lamp-lab');
    const text = await row.innerText();
    if (!text.includes('Check my lamp') || !text.includes('Lamp Lab')) throw new Error(`settings row reads: ${text}`);
    await row.click();
    await t.page.waitForURL(/\/lab$/);
    await t.expectVisible('lab-screen');
    await t.page.getByTestId('lab-close').click();
    await t.page.waitForURL(/\/settings$/);
  });
};
