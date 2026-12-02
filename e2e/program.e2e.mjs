/**
 * Program detail (the player page): the hero preview animates on its own, play / pause toggles
 * "Now playing", the setlist row shows its collection, and Duplicate makes a user copy that the
 * Library lists.
 */
export default async (t) => {
  await t.page.emulateMedia({ reducedMotion: 'reduce' });

  /** Average r, g, b over the hero canvas (read from the canvas itself). */
  const sample = () =>
    t.page.evaluate(() => {
      const canvas = document.querySelector('canvas[data-testid="program-hero-canvas"]');
      if (!canvas) throw new Error('no hero canvas');
      const ctx = canvas.getContext('2d');
      const d = ctx.getImageData(0, 0, canvas.width, Math.floor(canvas.height * 0.6)).data;
      let r = 0;
      let g = 0;
      let b = 0;
      const n = d.length / 4;
      for (let i = 0; i < d.length; i += 4) {
        r += d[i];
        g += d[i + 1];
        b += d[i + 2];
      }
      return { r: r / n, g: g / n, b: b / n };
    });

  await t.step('open Rainbow Flow', async () => {
    await t.goto('/program/builtin-rainbow-flow');
    await t.expectVisible('program-screen');
    await t.expectVisible('Rainbow Flow');
  });

  await t.step('the preview animates by itself', async () => {
    let first = null;
    for (let i = 0; i < 40; i++) {
      first = await sample();
      if (first.r + first.g + first.b > 15) break;
      await t.page.waitForTimeout(100);
    }
    if (!first || first.r + first.g + first.b <= 15) throw new Error(`hero is dark: ${JSON.stringify(first)}`);
    let moved = false;
    for (let i = 0; i < 30 && !moved; i++) {
      await t.page.waitForTimeout(200);
      const next = await sample();
      moved = Math.abs(next.r - first.r) + Math.abs(next.g - first.g) + Math.abs(next.b - first.b) > 3;
    }
    if (!moved) throw new Error('the hero did not change over 6 s');
  });
  await t.screenshot('program-detail');

  await t.step('Play and Stop toggle Now playing', async () => {
    if (await t.page.getByTestId('program-now-playing').isVisible()) throw new Error('should not be playing yet');
    await t.page.getByTestId('program-play').click();
    await t.expectVisible('program-now-playing');
    await t.page.getByTestId('program-stop').click();
    await t.page.getByTestId('program-now-playing').waitFor({ state: 'hidden', timeout: 5000 });
  });

  await t.step('the setlist row holds the Everyday programs, this one marked', async () => {
    await t.expectVisible('program-setlist');
    const cards = await t.page.locator('[data-testid^="program-setlist-builtin-"]').count();
    if (cards < 5) throw new Error(`setlist has ${cards} cards`);
    await t.expectVisible('Part of Everyday');
  });

  await t.step('Duplicate makes a copy the Library lists', async () => {
    await t.page.getByTestId('program-duplicate').scrollIntoViewIfNeeded();
    await t.page.getByTestId('program-duplicate').click();
    await t.page.waitForURL(/\/program\/prog-/);
    await t.expectVisible('Rainbow Flow copy');
    await t.expectVisible('program-delete');
    await t.goto('/library');
    await t.expectVisible('library-tabs-programs');
    await t.expectVisible('Your programs');
    await t.page.getByText('Rainbow Flow copy').first().scrollIntoViewIfNeeded();
    await t.expectVisible('Rainbow Flow copy');
  });
};
