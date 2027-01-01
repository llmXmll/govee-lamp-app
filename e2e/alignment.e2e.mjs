/**
 * Alignment on every tab and the detail screens (docs/DESIGN.md §2, Task 15): every section title
 * and card starts on the gutter (16 pt at 393 wide, ±0.5 pt), 2-column grids have equal gaps and
 * equal outer margins, and nothing overflows horizontally.
 */
const GUTTER = 16;

export default async (t) => {
  await t.page.emulateMedia({ reducedMotion: 'reduce' });
  const width = (await t.page.viewportSize()).width;

  const noOverflow = async (name) => {
    const w = await t.page.evaluate(() => document.documentElement.scrollWidth);
    if (w > width) throw new Error(`${name}: horizontal overflow (${w} > ${width})`);
  };
  const onGutter = async (name, locator) => {
    const n = await locator.count();
    for (let i = 0; i < n; i++) {
      const box = await locator.nth(i).boundingBox();
      if (!box) continue;
      if (Math.abs(box.x - GUTTER) > 0.5) throw new Error(`${name} #${i} starts at ${box.x}, not the ${GUTTER} pt gutter`);
    }
    return n;
  };
  const grid = async (name, locator) => {
    const n = await locator.count();
    if (n < 2) throw new Error(`${name}: ${n} cards`);
    const a = await locator.nth(0).boundingBox();
    const b = await locator.nth(1).boundingBox();
    const gap = b.x - (a.x + a.width);
    const left = a.x;
    const right = width - (b.x + b.width);
    if (Math.abs(a.width - b.width) > 0.5) throw new Error(`${name}: widths ${a.width} vs ${b.width}`);
    if (Math.abs(left - right) > 0.5) throw new Error(`${name}: outer margins ${left} vs ${right}`);
    if (gap < 8 || gap > 16) throw new Error(`${name}: gap ${gap}`);
    if (n >= 4) {
      const c = await locator.nth(2).boundingBox();
      const d = await locator.nth(3).boundingBox();
      if (Math.abs(d.x - (c.x + c.width) - gap) > 0.5) throw new Error(`${name}: gaps differ (${gap} vs ${d.x - (c.x + c.width)})`);
    }
  };

  await t.step('Home: titles and rows on the gutter, no overflow', async () => {
    await t.goto('/');
    await t.expectVisible('home-screen');
    await noOverflow('home');
    const n = await onGutter('home card/row', t.page.locator('[data-testid="home-hero"], [data-testid="home-studio"], [data-testid="home-ask-ai"]'));
    if (n < 3) throw new Error(`home rows found: ${n}`);
  });

  await t.step('Library: the Red grid is symmetric', async () => {
    await t.goto('/library');
    await t.expectVisible('program-card-builtin-red-plasma-blade');
    await noOverflow('library');
    await grid('library red grid', t.page.locator('button[data-testid^="program-card-builtin-red-"]:not([data-testid$="-play"])'));
  });

  await t.step('Collection: the header and the grid share the gutter', async () => {
    await t.goto('/collection/red');
    await t.expectVisible('collection-stage');
    await noOverflow('collection');
    const stage = await t.page.getByTestId('collection-stage').boundingBox();
    if (Math.abs(stage.x) > 0.5 || Math.abs(stage.width - width) > 0.5) throw new Error(`stage is not edge to edge: ${JSON.stringify(stage)}`);
    await onGutter('collection title', t.page.getByTestId('collection-title'));
    await onGutter('collection progress', t.page.getByTestId('collection-progress'));
    await onGutter('collection previous', t.page.getByTestId('collection-previous'));
    await onGutter('collection how', t.page.getByTestId('collection-how'));
    await grid('collection grid', t.page.locator('[data-testid^="collection-card-builtin-red-"]'));
    const loop = await t.page.getByTestId('collection-loop').boundingBox();
    if (Math.abs(width - (loop.x + loop.width) - GUTTER) > 0.5) throw new Error(`loop toggle is not on the right gutter: ${JSON.stringify(loop)}`);
  });

  await t.step('Program: the player page keeps the same left edge', async () => {
    await t.goto('/program/builtin-rainbow-flow');
    await t.expectVisible('program-stage');
    await noOverflow('program');
    await onGutter('program title', t.page.getByTestId('program-title'));
    await onGutter('program params', t.page.getByTestId('program-params'));
    await onGutter('program how', t.page.getByTestId('program-how'));
    const first = await t.page.locator('[data-testid^="program-setlist-builtin-"]').first().boundingBox();
    if (Math.abs(first.x - GUTTER) > 0.5) throw new Error(`setlist row starts at ${first.x}`);
  });

  await t.step('Studio, Ideas, Settings: no overflow', async () => {
    for (const [path, id] of [
      ['/studio', 'studio-screen'],
      ['/ai', 'ai-screen'],
      ['/settings', 'settings-screen'],
    ]) {
      await t.goto(path);
      await t.expectVisible(id);
      await noOverflow(path);
    }
  });
};
