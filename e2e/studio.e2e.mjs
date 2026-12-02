/**
 * Studio: the five pills switch content; painting a segment and applying it reaches the lamp
 * preview; the Effects preview animates locally and "Save as program" lands in the Library store;
 * Scenes search filters; Music mode chips select; Advanced shows the gradient switch (by role) and
 * the state JSON. Reduce Motion is emulated so the room's breathe never fakes an animation.
 */
export default async (t) => {
  await t.page.emulateMedia({ reducedMotion: 'reduce' });
  const label = (id) => t.page.getByTestId(id).getAttribute('aria-label');

  /** Average r, g, b of a rectangle of the preview canvas (CSS pixels, read from the canvas). */
  const sample = (id, box) =>
    t.page.evaluate(
      ([testId, b]) => {
        const canvas = document.querySelector(`canvas[data-testid="${testId}-canvas"]`);
        if (!canvas) throw new Error(`no canvas for ${testId}`);
        const ctx = canvas.getContext('2d');
        const k = canvas.width / canvas.getBoundingClientRect().width;
        const d = ctx.getImageData(Math.round(b.x * k), Math.round(b.y * k), Math.max(1, Math.round(b.w * k)), Math.max(1, Math.round(b.h * k))).data;
        let r = 0;
        let g = 0;
        let bl = 0;
        const n = d.length / 4;
        for (let i = 0; i < d.length; i += 4) {
          r += d[i];
          g += d[i + 1];
          bl += d[i + 2];
        }
        return { r: r / n, g: g / n, b: bl / n };
      },
      [id, box],
    );

  await t.step('open Studio on the Segments tab', async () => {
    await t.goto('/studio');
    await t.expectVisible('studio-tab-segments');
    await t.expectVisible('painter-seg-0');
    await t.expectVisible('lamp-preview');
  });

  await t.step('paint segment 1 red and apply it to the lamp', async () => {
    const before = await label('lamp-preview-seg-0');
    await t.page.getByTestId('swatch-#ff0000').click();
    await t.page.getByTestId('painter-seg-0').click();
    if ((await label('painter-seg-0')) !== 'Segment 1, #ff0000') throw new Error(`painter did not paint: ${await label('painter-seg-0')}`);
    await t.page.getByTestId('studio-apply').click();
    await t.page.waitForFunction(
      () => document.querySelector('[data-testid="lamp-preview-seg-0"]')?.getAttribute('aria-label') === 'Segment 1, #ff0000',
      null,
      { timeout: 5000 },
    );
    const after = await label('lamp-preview-seg-0');
    if (after === before) throw new Error(`preview did not change from ${before}`);
    // the painter has as many cells as the "Segments n" count (the lamp profile's), no more
    const n = Number(await t.page.getByTestId('studio-segment-count').textContent());
    if (!(n >= 7)) throw new Error(`segment count: ${n}`);
    await t.expectVisible(`painter-seg-${n - 1}`);
    if ((await t.page.getByTestId(`painter-seg-${n}`).count()) !== 0) throw new Error('painter has more cells than segments');
  });

  await t.step('gradient fill and mirror are one tap each', async () => {
    await t.page.getByTestId('studio-gradient-fill').click();
    await t.page.getByTestId('studio-mirror').click();
    const n = Number(await t.page.getByTestId('studio-segment-count').textContent());
    const bottom = await label('painter-seg-0');
    const top = await label(`painter-seg-${n - 1}`);
    if (bottom.slice(-7) !== top.slice(-7)) throw new Error(`mirror failed: ${bottom} vs ${top}`);
  });

  await t.step('the Effects tab animates its preview locally', async () => {
    await t.page.getByTestId('studio-tab-effects').click();
    await t.expectVisible('studio-effect-wave');
    await t.page.getByTestId('studio-effect-wave').click();
    const box = await t.page.getByTestId('lamp-preview').boundingBox();
    const bar = { x: box.width / 2 - 2, y: box.height * 0.3, w: 4, h: box.height * 0.4 };
    await t.page.waitForTimeout(300);
    const a = await sample('lamp-preview', bar);
    const shotA = await t.page.getByTestId('lamp-preview').screenshot();
    await t.page.waitForTimeout(700);
    const b = await sample('lamp-preview', bar);
    const shotB = await t.page.getByTestId('lamp-preview').screenshot();
    const moved = Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
    if (moved < 2 && Buffer.compare(shotA, shotB) === 0) throw new Error(`preview is still: ${JSON.stringify({ a, b })}`);
    await t.expectVisible('studio-knob-speed');
    await t.expectVisible('studio-knob-intensity');
  });

  await t.step('Save as program adds it to the Library', async () => {
    await t.page.getByTestId('studio-save-program').click();
    await t.expectVisible('Saved to Library');
    await t.page.waitForFunction(
      () => {
        const raw = localStorage.getItem('lamp-studio');
        if (!raw) return false;
        const programs = JSON.parse(raw).state?.programs ?? [];
        return programs.some((p) => p.createdBy === 'user' && p.layers?.[0]?.effect === 'wave');
      },
      null,
      { timeout: 5000 },
    );
  });

  await t.step('Scenes search filters the catalog', async () => {
    await t.page.getByTestId('studio-tab-scenes').click();
    // grouped view: the open pill's scenes only; Life holds Night Light (2), Nature holds Rainbow (22)
    await t.expectVisible('studio-scene-view-grouped');
    await t.page.getByTestId('studio-scene-pill-nature').click();
    await t.expectVisible('studio-scene-22');
    await t.page.getByTestId('studio-scene-2').waitFor({ state: 'hidden' });
    await t.page.getByTestId('studio-scene-pill-life').click();
    await t.expectVisible('studio-scene-2');
    // All: everything in one list, as before
    await t.page.getByTestId('studio-scene-view-all').click();
    await t.expectVisible('studio-scene-22');
    await t.expectVisible('studio-scene-2');
    await t.page.getByTestId('studio-scene-search').fill('rain');
    await t.page.getByTestId('studio-scene-2').waitFor({ state: 'hidden' });
    await t.expectVisible('studio-scene-22');
    await t.page.getByTestId('studio-scene-22').click();
  });

  await t.step('Music mode chips select', async () => {
    await t.page.getByTestId('studio-tab-music').click();
    for (let i = 1; i <= 6; i++) await t.expectVisible(`studio-music-mode-${i}`);
    await t.page.getByTestId('studio-music-mode-3').click();
    const selected = await t.page.getByTestId('studio-music-mode-3').getAttribute('aria-selected');
    if (selected !== 'true') throw new Error(`mode 3 not selected: ${selected}`);
    await t.expectVisible('studio-music-sensitivity');
  });

  await t.step('the "…" item opens Advanced: the gradient switch (by role) and the state JSON', async () => {
    await t.page.getByTestId('studio-tab-advanced').click();
    await t.expectVisible('studio-advanced');
    await t.page.getByRole('switch', { name: /gradient/i }).waitFor({ state: 'visible' });
    await t.expectVisible('studio-state-json');
    const json = await t.page.getByTestId('studio-state-json').textContent();
    if (!json.includes('"brightness"')) throw new Error(`state JSON missing: ${json.slice(0, 80)}`);
    await t.expectVisible('studio-copy-state');
    await t.page.getByTestId('studio-advanced-close').click();
    await t.page.getByTestId('studio-advanced').waitFor({ state: 'hidden' });
  });

  await t.step('back on Segments for the screenshot', async () => {
    await t.page.getByTestId('studio-tab-effects').click();
    await t.page.waitForTimeout(300);
  });
  await t.screenshot('studio');
};
