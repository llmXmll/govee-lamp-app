/**
 * AI ("Ideas") screen in hub mode with no Claude key on the Mac: no no-key card (the Mac asks
 * Claude with its own key, so this device needs none), the six example prompts, and a send that
 * fails softly with the hub's no-key message and a Retry (no Settings button: the key is not here).
 */
export default async (t) => {
  await t.page.emulateMedia({ reducedMotion: 'reduce' });
  await t.step('open the AI tab', async () => {
    await t.goto('/ai');
    await t.expectVisible('ai-screen');
    await t.page.getByText('Ideas', { exact: true }).first().waitFor({ state: 'visible' });
  });

  await t.step('empty state shows six example prompts', async () => {
    for (let i = 0; i < 6; i++) await t.page.getByTestId(`ai-example-${i}`).waitFor({ state: 'visible' });
    if ((await t.page.getByTestId('ai-example-6').count()) !== 0) throw new Error('more than six examples');
  });

  await t.step('hub mode: no no-key card on this device', async () => {
    if ((await t.page.getByTestId('ai-no-key').count()) !== 0) throw new Error('no-key card shown in hub mode');
  });
  await t.screenshot('ai-empty');

  await t.step("sending without the Mac's key shows the hub's no-key error and Retry, no crash", async () => {
    await t.page.getByTestId('ai-input').fill('make a slow ember that breathes');
    await t.page.getByTestId('ai-send').click();
    await t.page.getByText('make a slow ember that breathes', { exact: true }).waitFor({ state: 'visible' });
    await t.page.getByTestId('ai-error').waitFor({ state: 'visible' });
    const text = await t.page.getByTestId('ai-error').innerText();
    if (!/key on the Mac/i.test(text)) throw new Error(`unexpected error text: ${text}`);
    await t.page.getByTestId('ai-retry').waitFor({ state: 'visible' });
    if ((await t.page.getByTestId('ai-no-key-settings').count()) !== 0) throw new Error('Settings button offered in hub mode');
    // the composer is usable again
    const disabled = await t.page.getByTestId('ai-input').isDisabled();
    if (disabled) throw new Error('composer stayed disabled');
  });
};
