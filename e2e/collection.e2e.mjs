/**
 * The collection player page: the header shows the program on the lamp (or the first), previous /
 * next move through the setlist, the 2-column grid keeps its Play / Playing pills, the loop toggle is
 * Play all, and the other collections open by id.
 */
export default async (t) => {
  await t.page.emulateMedia({ reducedMotion: 'reduce' });

  await t.step('open the Red collection', async () => {
    await t.goto('/collection/red');
    await t.expectVisible('collection-screen');
    await t.expectVisible('collection-stage');
    const title = await t.page.getByTestId('collection-title').textContent();
    if (title !== 'Plasma Blade') throw new Error(`header shows: ${title}`);
    await t.expectVisible('Setlist');
  });

  await t.step('twelve cards with a live lamp, a name, a kind and Play', async () => {
    const cards = t.page.locator('[data-testid^="collection-card-"]');
    for (let i = 0; i < 50 && (await cards.count()) < 12; i++) await t.page.waitForTimeout(100);
    const n = await cards.count();
    if (n !== 12) throw new Error(`${n} cards`);
    const first = await cards.first().getAttribute('data-testid');
    if (first !== 'collection-card-builtin-red-plasma-blade') throw new Error(`first card: ${first}`);
    const segs = await t.page.locator('[data-testid^="collection-lamp-builtin-red-plasma-blade-seg-"]').count();
    if (segs < 7) throw new Error(`card lamp has ${segs} segments`);
    const plays = await t.page.locator('[data-testid^="collection-play-builtin-"]').count();
    if (plays !== 12) throw new Error(`${plays} play chips`);
    const a = await t.page.getByTestId('collection-card-builtin-red-plasma-blade').boundingBox();
    const b = await t.page.getByTestId('collection-card-builtin-red-heartbeat').boundingBox();
    if (Math.abs(a.width - b.width) > 1 || Math.abs(a.y - b.y) > 1) throw new Error(`cards not a 2-column grid: ${JSON.stringify({ a, b })}`);
    const left = a.x;
    const right = (await t.page.viewportSize()).width - (b.x + b.width);
    if (Math.abs(left - right) > 1) throw new Error(`grid margins differ: ${left} vs ${right}`);
  });

  await t.step('Play marks the card Playing and moves it into the header', async () => {
    await t.page.getByTestId('collection-play-builtin-red-stacked-reds').click();
    await t.page.waitForTimeout(200);
    const chip = await t.page.getByTestId('collection-play-builtin-red-stacked-reds').textContent();
    if (!chip?.includes('Stop')) throw new Error(`chip says: ${chip}`);
    const card = await t.page.getByTestId('collection-card-builtin-red-stacked-reds').textContent();
    if (!card?.includes('Playing')) throw new Error(`card says: ${card}`);
    const selected = await t.page.getByTestId('collection-card-builtin-red-stacked-reds').getAttribute('aria-selected');
    if (selected !== 'true') throw new Error(`card not marked playing: ${selected}`);
    const other = await t.page.getByTestId('collection-card-builtin-red-heartbeat').textContent();
    if (other?.includes('Playing')) throw new Error('another card says Playing');
    const title = await t.page.getByTestId('collection-title').textContent();
    if (title !== 'Stacked Reds') throw new Error(`header shows: ${title}`);
    await t.expectVisible('collection-stop');
    await t.screenshot('collection');
  });

  await t.step('next and previous step through the setlist; pause stops', async () => {
    await t.page.getByTestId('collection-next').click();
    await t.page.waitForTimeout(200);
    let title = await t.page.getByTestId('collection-title').textContent();
    if (title !== 'Magma Drift') throw new Error(`after next: ${title}`);
    await t.page.getByTestId('collection-previous').click();
    await t.page.waitForTimeout(200);
    title = await t.page.getByTestId('collection-title').textContent();
    if (title !== 'Stacked Reds') throw new Error(`after previous: ${title}`);
    await t.page.getByTestId('collection-stop').click();
    await t.page.waitForTimeout(200);
    await t.expectVisible('collection-play');
    const chip = await t.page.getByTestId('collection-card-builtin-red-stacked-reds').textContent();
    if (chip?.includes('Playing')) throw new Error('card still playing after pause');
  });

  await t.step('the loop toggle plays all from the first program and turns into stop', async () => {
    await t.page.getByTestId('collection-loop').click();
    // The tour runs on the hub: its first program shows once the hub's player state comes back.
    const first = t.page.getByTestId('collection-card-builtin-red-plasma-blade');
    for (let i = 0; i < 30 && !(await first.textContent())?.includes('Playing'); i++) await t.page.waitForTimeout(100);
    const chip = await first.textContent();
    if (!chip?.includes('Playing')) throw new Error(`first card after Play all: ${chip}`);
    await t.expectVisible('collection-loop-on');
    await t.expectVisible('Playing all · 30 s each');
    if (await t.page.getByTestId('collection-loop').count()) throw new Error('Play all still offered while the tour runs');
    await t.page.getByTestId('collection-loop-on').click();
    await t.page.waitForTimeout(300);
    await t.expectVisible('collection-loop');
    if (await t.page.getByTestId('collection-tour-hint').count()) throw new Error('hint still shown after Stop');
    const after = await t.page.getByTestId('collection-card-builtin-red-plasma-blade').textContent();
    if (after?.includes('Playing')) throw new Error('first card still playing after Stop');
  });

  await t.step('How it is made opens to the layers', async () => {
    await t.page.getByTestId('collection-how-toggle').click();
    await t.expectVisible('collection-how-body');
  });

  await t.step('the other collections open by id', async () => {
    for (const [id, title, count] of [
      ['fire', 'Fire collection', 4],
      ['ocean', 'Ocean collection', 6],
    ]) {
      await t.goto(`/collection/${id}`);
      await t.expectVisible('collection-eyebrow');
      const eyebrow = await t.page.getByTestId('collection-eyebrow').textContent();
      if (!eyebrow?.includes(title)) throw new Error(`${id} eyebrow: ${eyebrow}`);
      const cards = t.page.locator('[data-testid^="collection-card-"]');
      for (let i = 0; i < 50 && (await cards.count()) < count; i++) await t.page.waitForTimeout(100);
      if ((await cards.count()) < 1) throw new Error(`${id}: no cards`);
    }
  });

  await t.step('close goes back to the Home tab', async () => {
    await t.page.getByTestId('collection-close').click();
    await t.expectVisible('home-screen');
  });
};
