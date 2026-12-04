/**
 * Connect wizard on web (no UDP): Scan shows the web sentence, a bad IP and an empty Govee key are
 * refused before any network call (SETUP_COPY.badIp / emptyKey), and "Use demo lamp" returns home.
 * The copy is pinned to src/lib/lamp/setup.ts SETUP_COPY.
 */
const WEB = 'Scanning works in the phone app, not in the browser.';
const BAD_IP = 'That is not an IP address. It looks like 192.168.1.42.';
const EMPTY_KEY = 'Paste your Govee API key first.';

export default async (t) => {
  await t.step('open /connect', async () => {
    await t.goto('/connect');
    await t.expectVisible('connect-screen');
    await t.expectVisible('LAN Control');
    if ((await t.page.getByText('next update').count()) !== 0) throw new Error('stale v1 copy: "next update"');
  });

  await t.step('Scan says scanning works in the phone app', async () => {
    await t.page.getByTestId('connect-scan').click();
    await t.expectVisible('connect-scan-note');
    const text = await t.page.getByTestId('connect-scan-note').innerText();
    if (text.trim() !== WEB) throw new Error(`scan note: ${text}`);
  });

  await t.step('a bad IP shows SETUP_COPY.badIp', async () => {
    const ip = t.page.getByTestId('connect-ip');
    await ip.waitFor({ state: 'visible' });
    await ip.fill('192.168.1.300');
    await t.page.getByTestId('connect-ip-go').click();
    await t.expectVisible('connect-ip-note');
    const text = await t.page.getByTestId('connect-ip-note').innerText();
    if (text.trim() !== BAD_IP) throw new Error(`ip note: ${text}`);
  });

  await t.step('an empty Govee key shows SETUP_COPY.emptyKey', async () => {
    const field = t.page.getByTestId('connect-cloud-key');
    await field.waitFor({ state: 'visible' });
    await field.fill('');
    await t.page.getByTestId('connect-cloud-go').click();
    await t.expectVisible('connect-cloud-note');
    const text = await t.page.getByTestId('connect-cloud-note').innerText();
    if (text.trim() !== EMPTY_KEY) throw new Error(`cloud note: ${text}`);
    await t.expectVisible('connect-screen');
  });

  await t.screenshot('connect');

  await t.step('Use demo lamp returns home', async () => {
    await t.page.getByTestId('connect-demo').click();
    await t.expectVisible('home-screen');
  });
};
