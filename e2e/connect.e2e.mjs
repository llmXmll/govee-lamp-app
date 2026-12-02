/** Connect wizard: LAN Control help, scan (not on web), manual IP, cloud key, demo lamp. */
export default async (t) => {
  await t.step('open /connect', async () => {
    await t.goto('/connect');
    await t.expectVisible('connect-screen');
    await t.expectVisible('LAN Control');
  });

  await t.step('scanning is explained as iPhone-only on web', async () => {
    await t.expectVisible('connect-scan');
    await t.expectVisible('Scanning works in the iPhone app');
  });

  await t.step('manual IP field and Connect button', async () => {
    const ip = t.page.getByTestId('connect-ip');
    await ip.waitFor({ state: 'visible' });
    await ip.fill('192.168.1.42');
    await t.page.getByTestId('connect-manual').click();
    // No lamp answers on web: the screen says so instead of crashing.
    await t.expectVisible('connect-manual-error');
  });

  await t.step('cloud key field exists', async () => {
    await t.expectVisible('connect-cloud-key');
  });

  await t.screenshot('connect');

  await t.step('Use demo lamp returns home', async () => {
    await t.page.getByTestId('connect-demo').click();
    await t.expectVisible('home-screen');
  });
};
