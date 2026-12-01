/**
 * RoomLamp: the corner-room render draws on web. The dev route shows the Stacked Reds colours at
 * lg (hero), md (cards) and sm (chip), plus an unlit md lamp. Checks the hero canvas is non-black
 * with red-dominant walls, the segment labels carry the colours, and the off lamp labels the off
 * colour. Reduce Motion is emulated so the picture does not breathe between the read and the shot.
 */
export default async (t) => {
  await t.page.emulateMedia({ reducedMotion: 'reduce' });
  await t.step('open the dev route', async () => {
    await t.goto('/dev-roomlamp');
    await t.expectVisible('roomlamp-hero');
  });

  /** Average r, g, b in a CSS-pixel rectangle of a canvas (read from the canvas itself). */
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
        return { r: r / n, g: g / n, b: bl / n, w: canvas.width, h: canvas.height };
      },
      [id, box],
    );

  await t.step('the hero has drawn: lit, red-dominant walls', async () => {
    const hero = t.page.getByTestId('roomlamp-hero');
    const box = await hero.boundingBox();
    if (!box || box.width < 300) throw new Error(`hero too small: ${JSON.stringify(box)}`);
    // Give the canvas a moment to paint, then read the left wall beside the bar (upper middle-left).
    let wall = null;
    for (let i = 0; i < 40; i++) {
      wall = await sample('roomlamp-hero', { x: box.width * 0.1, y: box.height * 0.3, w: box.width * 0.25, h: box.height * 0.25 });
      if (wall.r > 20) break;
      await t.page.waitForTimeout(100);
    }
    if (!wall || wall.r <= 20) throw new Error(`wall is dark: ${JSON.stringify(wall)}`);
    if (!(wall.r > wall.g * 1.8 && wall.r > wall.b * 1.8)) throw new Error(`wall is not red-dominant: ${JSON.stringify(wall)}`);
    // the two walls are lit alike (the room is symmetric about the lamp)
    const right = await sample('roomlamp-hero', { x: box.width * 0.65, y: box.height * 0.3, w: box.width * 0.25, h: box.height * 0.25 });
    if (Math.abs(right.r - wall.r) > wall.r * 0.2) throw new Error(`walls differ: left ${wall.r}, right ${right.r}`);
    // the bar itself is far brighter than the wall
    const bar = await sample('roomlamp-hero', { x: box.width / 2 - 2, y: box.height * 0.4, w: 4, h: box.height * 0.3 });
    if (bar.r < wall.r * 1.5) throw new Error(`bar not brighter than wall: ${JSON.stringify({ bar, wall })}`);
  });

  await t.step('segment labels carry the colours, bottom first', async () => {
    const seg0 = await t.page.getByTestId('roomlamp-hero-seg-0').getAttribute('aria-label');
    const seg14 = await t.page.getByTestId('roomlamp-hero-seg-14').getAttribute('aria-label');
    if (!/^Segment 1, #[0-9a-f]{6}$/.test(seg0 ?? '')) throw new Error(`seg 0 label: ${seg0}`);
    if (!/^Segment 15, #[0-9a-f]{6}$/.test(seg14 ?? '')) throw new Error(`seg 14 label: ${seg14}`);
    if (seg0 === seg14) throw new Error('bottom and top segments should differ in Stacked Reds');
    const off = await t.page.getByTestId('roomlamp-off-seg-3').getAttribute('aria-label');
    if (off !== 'Segment 4, #6b6b76') throw new Error(`off label: ${off}`);
    const offRoot = await t.page.getByTestId('roomlamp-off').getAttribute('aria-label');
    if (offRoot !== 'Lamp off') throw new Error(`off root label: ${offRoot}`);
  });

  await t.step('the other sizes draw too', async () => {
    for (const id of ['roomlamp-card-a', 'roomlamp-chip']) {
      const box = await t.page.getByTestId(id).boundingBox();
      const s = await sample(id, { x: 0, y: 0, w: box.width, h: box.height * 0.6 });
      if (s.r < 8) throw new Error(`${id} is dark: ${JSON.stringify(s)}`);
    }
    const off = await t.page.getByTestId('roomlamp-off').boundingBox();
    const dark = await sample('roomlamp-off', { x: 0, y: 0, w: off.width, h: off.height * 0.6 });
    if (dark.r > 30) throw new Error(`off lamp is lit: ${JSON.stringify(dark)}`);
  });

  await t.screenshot('roomlamp');
};
