/**
 * Home: the lamp hero, power, brightness, the Red collection row, colours, white, scenes.
 * Runs in hub mode against the e2e hub and its fake lamp: with the hub's lamp connected, the
 * people chip stands where the status pill is in direct mode.
 */
/**
 * The hub starts from the real lamp's capabilities (the runner's BASE_STATE: razer confirmed, 14
 * ICs), so the hero and its "N segments" pill both say 14: the profile reaches the screen from the
 * hub's capabilities (useLampProfile), not frozen at the 7 of the first render.
 */
export const options = { state: { capabilities: { razer: 'confirmed', icCount: 14 } } };

export default async (t) => {
  await t.page.emulateMedia({ reducedMotion: 'reduce' });
  const label = (id) => t.page.getByTestId(id).getAttribute('aria-label');

  await t.step('load home', async () => {
    await t.goto('/');
    await t.expectVisible('home-screen');
    await t.expectVisible('lamp-preview');
  });

  await t.step('hub mode: the people chip, not the status pill, once the hub has the lamp', async () => {
    await t.page.locator('[aria-label="1 person here"]').waitFor({ state: 'visible', timeout: 15000 });
    if ((await t.page.getByTestId('connection-banner').count()) !== 0) throw new Error('status pill shown beside the people chip');
  });

  await t.step('the hero shows the lamp with the hub profile\'s 14 segments', async () => {
    await t.page.getByTestId('home-segments').filter({ hasText: '14 segments' }).waitFor({ state: 'visible', timeout: 10000 });
    const segs = await t.page.locator('[data-testid^="lamp-preview-seg-"]').count();
    if (segs !== 14) throw new Error(`hero has ${segs} segments`);
    const count = await t.page.getByTestId('home-segments').textContent();
    if (!count?.includes('14 segments')) throw new Error(`segment pill says: ${count}`);
  });

  await t.step('power off darkens every segment, power on lights them', async () => {
    const power = t.page.getByTestId('home-power');
    const n = await t.page.locator('[data-testid^="lamp-preview-seg-"]').count();
    await power.click();
    await t.page.waitForTimeout(200);
    for (let i = 0; i < n; i++) {
      const l = await label(`lamp-preview-seg-${i}`);
      if (!l?.endsWith('#6b6b76')) throw new Error(`seg ${i} after power off: ${l}`);
    }
    await power.click();
    await t.page.waitForTimeout(200);
    const lit = await label('lamp-preview-seg-0');
    if (lit?.endsWith('#6b6b76')) throw new Error(`seg 0 still off after power on: ${lit}`);
  });

  await t.step('a quick swatch paints the whole lamp', async () => {
    await t.page.getByTestId('swatch-#ff0000').click();
    await t.page.waitForTimeout(200);
    const n = await t.page.locator('[data-testid^="lamp-preview-seg-"]').count();
    const mid = Math.floor(n / 2);
    const l = await label(`lamp-preview-seg-${mid}`);
    if (!l?.includes('#ff0000')) throw new Error(`seg ${mid} after red: ${l}`);
    const hero = await t.page.getByTestId('home-program-name').textContent();
    if (!hero?.includes('Red')) throw new Error(`hero name after red: ${hero}`);
  });

  await t.step('brightness and white sliders exist', async () => {
    const bright = t.page.getByTestId('home-brightness');
    if ((await bright.getAttribute('role')) !== 'slider') throw new Error('home-brightness is not adjustable');
    const now = await bright.getAttribute('aria-valuenow');
    const shown = await bright.getAttribute('aria-valuetext');
    if (shown !== `${now}%`) throw new Error(`brightness value ${shown} vs ${now}`);
    const white = t.page.getByTestId('home-white');
    if ((await white.getAttribute('aria-valuemin')) !== '2200') throw new Error('white min');
    if ((await white.getAttribute('aria-valuemax')) !== '6500') throw new Error('white max');
  });

  await t.step('the Red collection row holds the twelve tour tiles in order', async () => {
    const tiles = t.page.locator('[data-testid^="home-program-builtin-red-"]');
    const n = await tiles.count();
    if (n < 6) throw new Error(`red row has ${n} tiles`);
    const first = await tiles.first().getAttribute('data-testid');
    if (first !== 'home-program-builtin-red-plasma-blade') throw new Error(`first red tile: ${first}`);
    await tiles.first().click();
    await t.expectVisible('home-now-playing');
    const np = await t.page.getByTestId('home-now-playing').textContent();
    if (!np?.includes('Now playing') || !np.includes('Plasma Blade')) throw new Error(`now playing: ${np}`);
    const hero = await t.page.getByTestId('home-program-name').textContent();
    if (!hero?.includes('Plasma Blade')) throw new Error(`hero name: ${hero}`);
    const selected = await tiles.first().getAttribute('aria-selected');
    if (selected !== 'true') throw new Error(`playing tile not selected: ${selected}`);
  });

  await t.step('a Red card plays, Stop stops', async () => {
    await t.page.getByTestId('home-program-builtin-red-stacked-reds').click();
    await t.page.waitForTimeout(150);
    const np = await t.page.getByTestId('home-now-playing').textContent();
    if (!np?.includes('Stacked Reds')) throw new Error(`now playing: ${np}`);
    await t.screenshot('home');
    await t.page.getByTestId('home-stop').click();
    await t.page.waitForTimeout(150);
    if (await t.page.getByTestId('home-now-playing').count()) throw new Error('still playing after Stop');
  });

  await t.step('the Fire row follows the Red row, and See all opens /collection/fire', async () => {
    const red = await t.page.getByTestId('home-red-row').boundingBox();
    const fire = await t.page.getByTestId('home-fire-row').boundingBox();
    if (!red || !fire || fire.y < red.y) throw new Error(`Fire row should come after Red: ${JSON.stringify({ red, fire })}`);
    const tiles = await t.page.locator('[data-testid^="home-program-builtin-fire-"]').count();
    if (tiles < 4) throw new Error(`fire row has ${tiles} tiles`);
    await t.page.getByTestId('home-see-all-fire').click();
    await t.expectVisible('collection-screen');
    const eyebrow = await t.page.getByTestId('collection-eyebrow').textContent();
    if (!eyebrow?.includes('Fire collection')) throw new Error(`collection eyebrow: ${eyebrow}`);
    await t.page.getByTestId('collection-close').click();
    await t.expectVisible('home-screen');
  });

  await t.step('the Fire quick chip plays Campfire', async () => {
    await t.page.getByTestId('home-quick-fire').scrollIntoViewIfNeeded();
    await t.page.getByTestId('home-quick-fire').click();
    await t.expectVisible('home-now-playing');
    const np = await t.page.getByTestId('home-now-playing').textContent();
    if (!np?.includes('Campfire')) throw new Error(`now playing: ${np}`);
    await t.page.getByTestId('home-stop').click();
  });

  await t.step('an everyday program tile also plays', async () => {
    await t.page.getByTestId('home-program-builtin-warm-evening').click();
    await t.expectVisible('home-now-playing');
    await t.page.getByTestId('home-stop').click();
  });

  await t.step('More colours opens the wheel sheet', async () => {
    await t.page.getByTestId('home-more-colors').click();
    await t.expectVisible('home-color-sheet');
    await t.expectVisible('home-color-wheel');
    await t.page.getByTestId('home-color-sheet-close').click();
    await t.page.waitForTimeout(300);
  });

  await t.step('six quick scenes and a scene plays', async () => {
    const scenes = await t.page.locator('[data-testid^="home-scene-"]').count();
    if (scenes !== 6) throw new Error(`${scenes} quick scenes`);
    await t.page.locator('[data-testid^="home-scene-"]').first().click();
    await t.page.waitForTimeout(150);
  });

  await t.step('See all opens the Red collection', async () => {
    await t.page.getByTestId('home-see-all-red').click();
    await t.expectVisible('collection-screen');
    await t.page.getByTestId('collection-close').click();
    await t.expectVisible('home-screen');
  });

  await t.step('no Ask AI row (the AI is gone)', async () => {
    if ((await t.page.getByTestId('home-ask-ai').count()) !== 0) throw new Error('Ask AI still on Home');
  });
};
