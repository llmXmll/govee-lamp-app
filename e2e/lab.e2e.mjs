/**
 * Lamp Lab in hub mode (the browser is always a remote of the hub): the Lab is intentionally not
 * offered (its probes talk to the lamp directly, and the hub holds the lamp; src/app/lab.tsx). /lab
 * shows only its title, Close and LAB_REMOTE_LINE: no hero, no Run all, no probe rows; and Settings
 * has no "Check my lamp" row.
 */
const REMOTE_LINE = 'Run Lamp Lab from the iPhone app with the hub off.';

export default async (t) => {
  await t.page.emulateMedia({ reducedMotion: 'reduce' });

  await t.step('open /lab: the title and the one line that says where it runs', async () => {
    await t.goto('/lab');
    await t.expectVisible('lab-screen');
    await t.page.getByText('Lamp Lab', { exact: true }).first().waitFor({ state: 'visible' });
    await t.page.getByText('What your lamp can really do', { exact: true }).waitFor({ state: 'visible' });
    // The hub mode decision lands after the first paint: wait for the remote line.
    await t.page.getByTestId('lab-remote').waitFor({ state: 'visible', timeout: 15000 });
    const line = await t.page.getByTestId('lab-remote').innerText();
    if (line.trim() !== REMOTE_LINE) throw new Error(`remote line: ${line}`);
  });

  await t.step('hidden in hub mode: no hero, no buttons, no probe rows', async () => {
    for (const id of ['lab-hero', 'lab-run-all', 'lab-stop', 'lab-caption']) {
      if ((await t.page.getByTestId(id).count()) !== 0) throw new Error(`${id} shown in hub mode`);
    }
    const rows = await t.page.locator('[data-testid^="lab-row-"]').count();
    if (rows !== 0) throw new Error(`${rows} probe rows in hub mode`);
    await t.page.getByTestId('lab-close').waitFor({ state: 'visible' });
  });
  await t.screenshot('lab');

  await t.step('Settings has no Check my lamp row in hub mode', async () => {
    await t.goto('/settings');
    await t.expectVisible('settings-screen');
    await t.expectVisible('settings-lamp-row');
    if ((await t.page.getByTestId('settings-lamp-lab').count()) !== 0) throw new Error('Check my lamp offered in hub mode');
  });
};
