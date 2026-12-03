/** Smoke: the app boots in a browser without page errors or console errors; the tab bar has its four tabs. */
export default async (t) => {
  await t.step('load home', async () => {
    await t.goto('/');
    await t.page.waitForSelector('#root *');
  });
  await t.step('the tab bar is Home, Studio, Library, Settings, evenly spaced', async () => {
    const tabs = t.page.locator('[data-testid="tab-bar"] [role="tab"]');
    await tabs.first().waitFor({ state: 'visible' });
    const ids = await tabs.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
    const want = ['tab-index', 'tab-studio', 'tab-library', 'tab-settings'];
    if (JSON.stringify(ids) !== JSON.stringify(want)) throw new Error(`tabs: ${ids.join(', ')}`);
    const widths = await tabs.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
    if (Math.max(...widths) - Math.min(...widths) > 1) throw new Error(`tab widths differ: ${widths.join(', ')}`);
  });
  await t.screenshot('smoke-home');
};
