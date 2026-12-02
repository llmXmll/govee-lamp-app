/**
 * Custom panel: a panel seeded into the persisted store (localStorage, the web AsyncStorage) opens
 * at /panel/<id>, shows its name (never its emoji) and its widgets, and a button widget runs
 * without errors. Edit JSON renames it; the panel then lists in the Library.
 */
const PANEL = {
  id: 'panel-e2e-movie',
  name: 'Movie Night',
  emoji: '🎬',
  description: 'Dim, warm, ready for the film.',
  createdBy: 'ai',
  createdAt: 1,
  sections: [
    {
      title: 'Lights',
      widgets: [
        { type: 'button', label: 'Dim to 20', action: { kind: 'brightness', value: 20 } },
        { type: 'toggle', label: 'Lamp', onAction: { kind: 'power', on: true }, offAction: { kind: 'power', on: false } },
        { type: 'slider', label: 'Brightness', target: 'brightness' },
        { type: 'palette', label: 'Moods', colors: ['#ff0000', '#ff7a00', '#ffb547'] },
        { type: 'program', label: 'Campfire', programId: 'builtin-fire-campfire' },
        { type: 'scene', label: 'Sunrise', code: 7 },
        { type: 'note', text: 'Popcorn first.' },
      ],
    },
  ],
};

export default async (t) => {
  await t.page.emulateMedia({ reducedMotion: 'reduce' });
  await t.step('seed the panel', async () => {
    await t.page.addInitScript((panel) => {
      if (!localStorage.getItem('lamp-studio')) {
        localStorage.setItem('lamp-studio', JSON.stringify({ state: { panels: [panel] }, version: 1 }));
      }
    }, PANEL);
    await t.goto(`/panel/${PANEL.id}`);
    await t.expectVisible('panel-screen');
    await t.expectVisible('Movie Night');
    if (await t.page.getByText('🎬').count()) throw new Error('the panel emoji must not render');
  });

  await t.step('the widgets render and a button runs', async () => {
    for (let i = 0; i < PANEL.sections[0].widgets.length; i++) await t.expectVisible(`panel-w-0-${i}`);
    await t.page.getByTestId('panel-w-0-0').click();
    await t.page.getByTestId('panel-w-0-4').click();
    await t.page.getByRole('switch', { name: 'Lamp' }).click();
    await t.page.waitForTimeout(300);
  });
  await t.screenshot('panel');

  await t.step('Edit JSON renames the panel', async () => {
    await t.page.getByTestId('panel-edit-json').click();
    await t.expectVisible('panel-json');
    const json = await t.page.getByTestId('panel-json').inputValue();
    await t.page.getByTestId('panel-json').fill(json.replace('Movie Night', 'Film Night'));
    await t.page.getByTestId('panel-json-save').click();
    await t.expectVisible('Film Night');
  });

  await t.step('the Library lists it under Panels', async () => {
    await t.goto('/library');
    await t.page.getByTestId('library-tabs-panels').click();
    await t.expectVisible(`panel-row-${PANEL.id}`);
    await t.expectVisible('Film Night');
  });
};
