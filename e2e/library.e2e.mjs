/**
 * Library: the four tabs switch, the Programs grid groups the Red collection first, a built-in card
 * opens its program detail, and the idea form adds an idea.
 */
export default async (t) => {
  await t.page.emulateMedia({ reducedMotion: 'reduce' });
  await t.step('open the Library', async () => {
    await t.goto('/library');
    await t.expectVisible('library-screen');
    await t.expectVisible('library-tabs-programs');
  });

  await t.step('Programs: Red collection first, then the other collections', async () => {
    const red = await t.page.getByText('Red collection').first().boundingBox();
    const ocean = await t.page.getByText('Ocean collection').first().boundingBox();
    if (!red || !ocean || red.y > ocean.y) throw new Error(`Red should come before Ocean: ${JSON.stringify({ red, ocean })}`);
    await t.expectVisible('program-card-builtin-red-plasma-blade');
    const a = await t.page.getByTestId('program-card-builtin-red-plasma-blade').boundingBox();
    const b = await t.page.getByTestId('program-card-builtin-red-heartbeat').boundingBox();
    if (Math.abs(a.width - b.width) > 1 || Math.abs(a.y - b.y) > 1) throw new Error(`cards not a 2-column grid: ${JSON.stringify({ a, b })}`);
    const left = a.x;
    const right = 393 - (b.x + b.width);
    if (Math.abs(left - right) > 1) throw new Error(`grid margins differ: ${left} vs ${right}`);
  });
  await t.screenshot('library-programs');

  await t.step('the other tabs show', async () => {
    for (const tab of ['panels', 'favorites', 'ideas']) {
      await t.page.getByTestId(`library-tabs-${tab}`).click();
      await t.expectVisible(`library-${tab}`);
    }
  });

  await t.step('a new idea is added from the form', async () => {
    await t.page.getByTestId('library-ideas-title').fill('Rain on the window');
    await t.page.getByTestId('library-ideas-details').fill('Soft blue drips from the top');
    await t.page.getByTestId('library-ideas-add').click();
    await t.expectVisible('Rain on the window');
    const title = await t.page.getByTestId('library-ideas-title').inputValue();
    if (title !== '') throw new Error('the form should clear after adding');
  });
  await t.screenshot('library-ideas');

  await t.step('a built-in card opens its program', async () => {
    await t.page.getByTestId('library-tabs-programs').click();
    await t.page.getByTestId('program-card-builtin-rainbow-flow').scrollIntoViewIfNeeded();
    await t.page.getByTestId('program-card-builtin-rainbow-flow').click();
    await t.page.waitForURL(/\/program\/builtin-rainbow-flow$/);
    await t.expectVisible('program-screen');
    // The Library stays mounted under the stack, so look inside the program screen.
    await t.page.getByTestId('program-screen').getByText('Rainbow Flow').first().waitFor({ state: 'visible', timeout: 10000 });
  });
};
