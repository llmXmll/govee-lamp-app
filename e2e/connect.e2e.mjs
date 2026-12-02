/**
 * Connect wizard in the v1 build (demo lamp only): the next-update note, LAN Control help, Scan and
 * Connect disabled, a Govee key saved for the next update (no connect), demo lamp.
 */
const isDisabled = async (locator) => {
  await locator.waitFor({ state: 'visible' });
  const disabled = await locator.evaluate((el) => el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true' || !!el.closest('[aria-disabled="true"], :disabled'));
  if (!disabled) throw new Error('expected the button to be disabled');
};

export default async (t) => {
  await t.step('open /connect', async () => {
    await t.goto('/connect');
    await t.expectVisible('connect-screen');
    await t.expectVisible('LAN Control');
  });

  await t.step('says the real lamp connects in the next update; no "works in the iPhone app"', async () => {
    await t.expectVisible('connect-next-update');
    await t.expectVisible('arrives in the next update');
    if ((await t.page.getByText('works in the iPhone app').count()) !== 0) throw new Error('stale copy: "works in the iPhone app"');
  });

  await t.step('Scan and manual Connect are disabled', async () => {
    await isDisabled(t.page.getByTestId('connect-scan'));
    const ip = t.page.getByTestId('connect-ip');
    await ip.waitFor({ state: 'visible' });
    await ip.fill('192.168.1.42');
    await isDisabled(t.page.getByTestId('connect-manual'));
    if ((await t.page.getByTestId('connect-manual-error').count()) !== 0) throw new Error('a disabled Connect must not probe');
  });

  await t.step('a Govee key is saved for the next update and the screen stays', async () => {
    const field = t.page.getByTestId('connect-cloud-key');
    await field.waitFor({ state: 'visible' });
    await field.fill('govee-key-123');
    await t.expectVisible('Save key for the next update');
    await t.page.getByTestId('connect-cloud-save').click();
    await t.expectVisible('connect-cloud-note');
    await t.expectVisible('Key saved for the next update');
    await t.expectVisible('connect-screen');
  });

  await t.screenshot('connect');

  await t.step('Use demo lamp returns home', async () => {
    await t.page.getByTestId('connect-demo').click();
    await t.expectVisible('home-screen');
  });
};
