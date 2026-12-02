/** AI ("Ideas") screen on web with no Claude key: the no-key card, the six example prompts, and a send that fails softly. */
export default async (t) => {
  await t.page.emulateMedia({ reducedMotion: 'reduce' });
  await t.step('open the AI tab', async () => {
    await t.goto('/ai');
    await t.expectVisible('ai-screen');
    await t.page.getByText('Ideas', { exact: true }).first().waitFor({ state: 'visible' });
  });

  await t.step('no key: the card with a button to Settings shows', async () => {
    await t.expectVisible('ai-no-key');
    await t.page.getByTestId('ai-no-key-settings').waitFor({ state: 'visible' });
  });

  await t.step('empty state shows six example prompts', async () => {
    for (let i = 0; i < 6; i++) await t.page.getByTestId(`ai-example-${i}`).waitFor({ state: 'visible' });
    if ((await t.page.getByTestId('ai-example-6').count()) !== 0) throw new Error('more than six examples');
  });
  await t.screenshot('ai-empty');

  await t.step('sending without a key shows the no-key error, no crash', async () => {
    await t.page.getByTestId('ai-input').fill('make a slow ember that breathes');
    await t.page.getByTestId('ai-send').click();
    await t.page.getByText('make a slow ember that breathes', { exact: true }).waitFor({ state: 'visible' });
    await t.page.getByTestId('ai-error').waitFor({ state: 'visible' });
    const text = await t.page.getByTestId('ai-error').innerText();
    if (!/API key/i.test(text)) throw new Error(`unexpected error text: ${text}`);
    // the composer is usable again
    const disabled = await t.page.getByTestId('ai-input').isDisabled();
    if (disabled) throw new Error('composer stayed disabled');
  });

  await t.step('the Settings button on the no-key card navigates', async () => {
    await t.page.getByTestId('ai-no-key-settings').first().click();
    await t.page.waitForURL(/\/settings$/);
  });
};
