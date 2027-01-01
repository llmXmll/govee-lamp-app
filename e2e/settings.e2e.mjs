/**
 * Settings in hub mode, as the owner (the page comes from the Mac's loopback): the lamp row says
 * "Connected via Mac hub"; the rows that drive a lamp directly (Segments, Connection / Reconnect,
 * Check my lamp) are intentionally away; the Claude key saves to the Mac and reads "On your Mac"
 * across a reload; the effort persists on the hub; Haptics is away (web); export / import still work.
 */
export default async (t) => {
  await t.page.emulateMedia({ reducedMotion: 'reduce' });
  await t.step('open Settings', async () => {
    await t.goto('/settings');
    await t.expectVisible('settings-screen');
  });

  await t.step('the lamp row says it is reached through the Mac hub', async () => {
    const row = t.page.getByTestId('settings-lamp-row');
    await row.waitFor({ state: 'visible' });
    for (let i = 0; i < 100 && !(await row.innerText()).includes('Connected via Mac hub'); i++) await t.page.waitForTimeout(100);
    const text = await row.innerText();
    if (!text.includes('Connected via Mac hub') || !text.includes('Live')) throw new Error(`lamp row reads: ${text}`);
  });

  await t.step('hub mode: no Segments, Connection or Lamp Lab rows', async () => {
    for (const id of ['settings-segments', 'settings-connection-row', 'settings-reconnect', 'settings-lamp-lab']) {
      if ((await t.page.getByTestId(id).count()) !== 0) throw new Error(`${id} shown in hub mode`);
    }
  });

  await t.step('save a Claude key (to the Mac)', async () => {
    await t.page.getByTestId('settings-anthropic-key-row').click();
    await t.page.getByTestId('settings-anthropic-key').fill('sk-ant-api03-test-key-9f2');
    await t.page.getByTestId('settings-anthropic-key-save').click();
    // In hub mode the row names where the key is, never its tail (no "Key saved" subtitle).
    await t.page.getByTestId('settings-anthropic-key-row-value').getByText('On your Mac').waitFor({ state: 'visible' });
  });

  await t.step('pick the high effort', async () => {
    await t.page.getByTestId('settings-model-row').click();
    await t.page.getByTestId('settings-effort-high').click();
    await t.page.getByText('Opus · High', { exact: true }).waitFor({ state: 'visible' });
  });

  await t.step('reload: the key reads On your Mac and the effort is kept', async () => {
    await t.page.reload();
    await t.expectVisible('settings-screen');
    const value = t.page.getByTestId('settings-anthropic-key-row-value');
    await value.waitFor({ state: 'visible' });
    for (let i = 0; i < 100 && !(await value.innerText()).includes('On your Mac'); i++) await t.page.waitForTimeout(100);
    const shown = await value.innerText();
    if (!shown.includes('On your Mac')) throw new Error(`key row reads: ${shown}`);
    if (shown.includes('test-key')) throw new Error(`key not masked: ${shown}`);
    await t.page.getByText('Opus · High', { exact: true }).waitFor({ state: 'visible' });
    await t.page.getByTestId('settings-model-row').click();
    const selected = await t.page.getByTestId('settings-effort-high').getAttribute('aria-selected');
    if (selected !== 'true') throw new Error(`effort not persisted: aria-selected=${selected}`);
  });

  await t.step('no Haptics switch in the browser (it has no haptics)', async () => {
    if ((await t.page.getByTestId('settings-haptics').count()) !== 0) throw new Error('Haptics offered in the browser');
  });
  await t.screenshot('settings');

  await t.step('export shows JSON for lamp-studio', async () => {
    await t.page.getByTestId('settings-data-row').click();
    await t.page.getByTestId('settings-export').click();
    const json = await t.page.getByTestId('settings-export-json').inputValue();
    if (!json.includes('"lamp-studio"')) throw new Error(`export missing app marker: ${json.slice(0, 80)}`);
    if (json.includes('sk-ant')) throw new Error('export leaked a secret');
  });

  await t.step('import with invalid JSON shows the error', async () => {
    await t.page.getByTestId('settings-import').fill('{not json');
    await t.page.getByTestId('settings-import-apply').click();
    await t.page.getByTestId('settings-import-error').waitFor({ state: 'visible' });
  });
};
