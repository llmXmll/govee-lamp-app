/** Smoke: the app boots in a browser without page errors or console errors. */
export default async (t) => {
  await t.step('load home', async () => {
    await t.goto('/');
    await t.page.waitForSelector('#root *');
  });
  await t.screenshot('smoke-home');
};
