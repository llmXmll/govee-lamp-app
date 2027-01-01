/**
 * Settings in hub mode, as the owner (the page comes from the Mac's loopback): the lamp row says
 * "Connected via Mac hub"; the rows that drive a lamp directly (Segments, Connection / Reconnect,
 * Check my lamp) are intentionally away; there is no AI section; the Govee key saves to the Mac and
 * stays set across a reload; the GitHub repo persists on the hub; Haptics is away (web); export /
 * import still work.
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

  await t.step('no AI section: no Claude key or model rows', async () => {
    for (const id of ['settings-anthropic-key-row', 'settings-model-row']) {
      if ((await t.page.getByTestId(id).count()) !== 0) throw new Error(`${id} still shown`);
    }
    if ((await t.page.getByText(/Claude/).count()) !== 0) throw new Error('Settings still mentions Claude');
  });

  await t.step('save a Govee key (to the Mac) and a GitHub repo (on the hub)', async () => {
    await t.page.getByTestId('settings-advanced-row').click();
    await t.page.getByTestId('settings-govee-key').fill('gv-test-key-9f2');
    await t.page.getByTestId('settings-govee-key-save').click();
    await t.page.getByTestId('settings-govee-key-remove').waitFor({ state: 'visible' });
    await t.page.getByTestId('settings-github-repo').fill('apurv/lamp-ideas');
  });

  await t.step('reload: the key is set on the Mac and the repo is kept', async () => {
    await t.page.waitForTimeout(300); // the repo write reaches the hub
    await t.page.reload();
    await t.expectVisible('settings-screen');
    await t.page.getByTestId('settings-advanced-row').click();
    await t.page.getByTestId('settings-govee-key-remove').waitFor({ state: 'visible' });
    const field = t.page.getByTestId('settings-govee-key');
    if ((await field.inputValue()) !== '') throw new Error('the key came back to the page');
    const repo = t.page.getByTestId('settings-github-repo');
    for (let i = 0; i < 50 && (await repo.inputValue()) !== 'apurv/lamp-ideas'; i++) await t.page.waitForTimeout(100);
    if ((await repo.inputValue()) !== 'apurv/lamp-ideas') throw new Error(`repo not persisted: ${await repo.inputValue()}`);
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
