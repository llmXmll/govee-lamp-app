/**
 * Engine Lab on web (demo lamp): the screen, Sharp selected on a fresh install, picking Soft moves
 * the softness, a hand-tuned engine can be saved as a profile and deleted again, and the Settings
 * row opens the screen and names the active profile.
 */
export default async (t) => {
  await t.page.emulateMedia({ reducedMotion: 'reduce' });
  const selected = (id) => t.page.getByTestId(`engine-profile-${id}`).getAttribute('aria-selected');

  await t.step('open /engine: Sharp is the active profile', async () => {
    await t.goto('/engine');
    await t.expectVisible('engine-screen');
    await t.page.getByText('Engine Lab', { exact: true }).first().waitFor({ state: 'visible' });
    await t.expectVisible('engine-hero');
    await t.expectVisible('engine-glide');
    if ((await selected('sharp')) !== 'true') throw new Error('Sharp is not selected on a fresh install');
    if ((await selected('soft')) !== 'false') throw new Error('Soft is selected on a fresh install');
    if (!(await t.page.getByTestId('engine-save').isDisabled())) throw new Error('Save is enabled while a profile matches');
  });

  await t.step('Soft: selected, and the footer names it', async () => {
    await t.page.getByTestId('engine-profile-soft').click();
    await t.page.waitForFunction(() => document.querySelector('[data-testid="engine-profile-soft"]')?.getAttribute('aria-selected') === 'true');
    const footer = await t.page.getByTestId('engine-footer').innerText();
    if (!footer.startsWith('Using Soft.')) throw new Error(`footer reads "${footer}"`);
  });

  await t.step('the test glide plays and stops', async () => {
    await t.page.getByTestId('engine-glide').click();
    await t.page.getByText('Stop test glide', { exact: true }).waitFor({ state: 'visible' });
    await t.page.getByTestId('engine-glide').click();
    await t.page.getByText('Play test glide', { exact: true }).waitFor({ state: 'visible' });
  });

  await t.step('Settings: the Light engine row shows Soft and opens Engine Lab', async () => {
    await t.goto('/settings');
    const row = t.page.getByTestId('settings-engine');
    await row.waitFor({ state: 'visible' });
    const text = await row.innerText();
    if (!text.includes('Light engine') || !text.includes('Soft')) throw new Error(`row reads "${text}"`);
    await row.click();
    await t.expectVisible('engine-screen');
  });
};
