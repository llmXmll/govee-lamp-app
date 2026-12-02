/** Settings on web: Claude key saved and masked across a reload, effort persists, export/import, reconnect, Lamp Lab. */
export default async (t) => {
  await t.page.emulateMedia({ reducedMotion: 'reduce' });
  await t.step('open Settings', async () => {
    await t.goto('/settings');
    await t.expectVisible('settings-screen');
  });

  await t.step('lamp group shows the segment count and a Lamp Lab row', async () => {
    await t.expectVisible('settings-segments');
    const n = await t.page.getByTestId('settings-segments-value').innerText();
    if (!/^\d+$/.test(n.trim())) throw new Error(`segments value is not a number: ${n}`);
    await t.page.getByTestId('settings-lamp-lab').waitFor({ state: 'visible' });
  });

  await t.step('save a Claude key', async () => {
    await t.page.getByTestId('settings-anthropic-key-row').click();
    await t.page.getByTestId('settings-anthropic-key').fill('sk-ant-api03-test-key-9f2');
    await t.page.getByTestId('settings-anthropic-key-save').click();
    await t.page.getByText('Key saved', { exact: false }).first().waitFor({ state: 'visible' });
  });

  await t.step('pick the high effort', async () => {
    await t.page.getByTestId('settings-model-row').click();
    await t.page.getByTestId('settings-effort-high').click();
    await t.page.getByText('Opus · High', { exact: true }).waitFor({ state: 'visible' });
  });

  await t.step('reload: the key is masked and the effort kept', async () => {
    await t.page.reload();
    await t.expectVisible('settings-screen');
    await t.page.getByText('Key saved', { exact: false }).first().waitFor({ state: 'visible' });
    const masked = await t.page.getByTestId('settings-anthropic-key-row-value').innerText();
    if (masked.includes('test-key')) throw new Error(`key not masked: ${masked}`);
    if (!masked.includes('9f2')) throw new Error(`mask lost the tail: ${masked}`);
    await t.page.getByText('Opus · High', { exact: true }).waitFor({ state: 'visible' });
    await t.page.getByTestId('settings-model-row').click();
    const selected = await t.page.getByTestId('settings-effort-high').getAttribute('aria-selected');
    if (selected !== 'true') throw new Error(`effort not persisted: aria-selected=${selected}`);
  });

  await t.step('haptics switch is a switch', async () => {
    const sw = t.page.getByRole('switch', { name: 'Haptics' });
    await sw.waitFor({ state: 'visible' });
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

  await t.step('reconnect shows the banner status', async () => {
    await t.page.getByTestId('settings-connection-row').click();
    await t.page.getByTestId('settings-reconnect').click();
    await t.page.getByTestId('connection-banner').waitFor({ state: 'visible' });
    const text = await t.page.getByTestId('connection-banner').innerText();
    if (!/demo|connect/i.test(text)) throw new Error(`unexpected banner: ${text}`);
  });

  await t.step('Check my lamp opens Lamp Lab', async () => {
    await t.page.getByTestId('settings-lamp-lab').click();
    await t.page.waitForURL(/\/lab$/);
    await t.expectVisible('lab-screen');
    await t.page.getByText('What your lamp can really do', { exact: true }).waitFor({ state: 'visible' });
    await t.page.getByTestId('lab-close').click();
    await t.page.waitForURL(/\/settings$/);
  });
};
