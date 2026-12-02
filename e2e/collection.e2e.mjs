/** The collection gallery: Red (twelve cards), Play / Playing, Play all, and the other collections by id. */
export default async (t) => {
  await t.page.emulateMedia({ reducedMotion: 'reduce' });

  await t.step('open the Red collection', async () => {
    await t.goto('/collection/red');
    await t.expectVisible('collection-screen');
    await t.expectVisible('Red collection');
  });

  await t.step('twelve cards with a live lamp, a name, a description and Play', async () => {
    const cards = t.page.locator('[data-testid^="collection-card-"]');
    for (let i = 0; i < 50 && (await cards.count()) < 12; i++) await t.page.waitForTimeout(100);
    const n = await cards.count();
    if (n !== 12) throw new Error(`${n} cards`);
    const first = await cards.first().getAttribute('data-testid');
    if (first !== 'collection-card-builtin-red-plasma-blade') throw new Error(`first card: ${first}`);
    const segs = await t.page.locator('[data-testid^="collection-lamp-builtin-red-plasma-blade-seg-"]').count();
    if (segs < 7) throw new Error(`card lamp has ${segs} segments`);
    await t.expectVisible('Plasma Blade');
    const plays = await t.page.locator('[data-testid^="collection-play-builtin-"]').count();
    if (plays !== 12) throw new Error(`${plays} play chips`);
  });

  await t.step('Play marks the card Playing', async () => {
    await t.page.getByTestId('collection-play-builtin-red-stacked-reds').click();
    await t.page.waitForTimeout(200);
    const chip = await t.page.getByTestId('collection-play-builtin-red-stacked-reds').textContent();
    if (!chip?.includes('Playing')) throw new Error(`chip says: ${chip}`);
    const selected = await t.page.getByTestId('collection-card-builtin-red-stacked-reds').getAttribute('aria-selected');
    if (selected !== 'true') throw new Error(`card not marked playing: ${selected}`);
    const other = await t.page.getByTestId('collection-play-builtin-red-heartbeat').textContent();
    if (other?.includes('Playing')) throw new Error('another card says Playing');
    await t.screenshot('collection');
  });

  await t.step('Play all starts the tour from the first program and turns into Stop', async () => {
    await t.page.getByTestId('collection-play-all').click();
    await t.page.waitForTimeout(300);
    const chip = await t.page.getByTestId('collection-play-builtin-red-plasma-blade').textContent();
    if (!chip?.includes('Playing')) throw new Error(`first chip after Play all: ${chip}`);
    await t.expectVisible('collection-stop-all');
    await t.expectVisible('Playing all · 30 s each');
    if (await t.page.getByTestId('collection-play-all').count()) throw new Error('Play all still offered while the tour runs');
    await t.page.getByTestId('collection-stop-all').click();
    await t.page.waitForTimeout(300);
    await t.expectVisible('collection-play-all');
    if (await t.page.getByTestId('collection-tour-hint').count()) throw new Error('hint still shown after Stop');
    const after = await t.page.getByTestId('collection-play-builtin-red-plasma-blade').textContent();
    if (after?.includes('Playing')) throw new Error('first card still playing after Stop');
  });

  await t.step('the other collections open by id', async () => {
    for (const [id, title, count] of [
      ['ocean', 'Ocean collection', 6],
      ['aurora', 'Aurora collection', 6],
    ]) {
      await t.goto(`/collection/${id}`);
      await t.expectVisible(title);
      const cards = t.page.locator('[data-testid^="collection-card-"]');
      for (let i = 0; i < 50 && (await cards.count()) < count; i++) await t.page.waitForTimeout(100);
      if ((await cards.count()) < 1) throw new Error(`${id}: no cards`);
    }
  });

  await t.step('Home goes back to the Home tab', async () => {
    await t.page.getByTestId('collection-back').click();
    await t.expectVisible('home-screen');
  });
};
