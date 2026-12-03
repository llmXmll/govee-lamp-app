/**
 * Two browsers drive one lamp through the hub. The runner starts the fake lamp and the built hub
 * on it (scripts/hub-harness.mjs) with the data dir seeded with the real lamp's capabilities
 * (razer confirmed, 14 ICs: `options.state`), so the hub streams razer frames.
 *
 * Apurv waits on Home, Rahul taps the first Red collection program (Plasma Blade): Apurv sees the
 * toast and the same now-playing title within 2 s; the lamp gets exactly one arm and 36-44 razer
 * frames a second over 3 s (and over seconds 2 and 3 each), every one carrying 14 zones. Both
 * browsers close and the stream runs on for 2 s. Then, with a page open, the hub is killed and
 * restarted: the page is back on it within 5 s.
 *
 * Second 1 is not checked on its own: Plasma Blade holds its opening colours for about 150 ms, and
 * the transport does not resend a frame the lamp already shows (lan.test.ts "a frame the lamp
 * already shows is not sent again"), so that second carries ~34 datagrams with no stall on the lamp.
 */
const FIRST_RED = 'builtin-red-plasma-blade';
const FIRST_RED_NAME = 'Plasma Blade';
const MIN_FPS = 36;
const MAX_FPS = 44;
const ZONES = 14;

export const options = {
  state: { capabilities: { razer: 'confirmed', icCount: ZONES }, onboardingDone: true },
  page: false,
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(what, check, timeoutMs) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (await check()) return;
    if (Date.now() > end) throw new Error(`${what}: not within ${timeoutMs} ms`);
    await sleep(20);
  }
}

/** First visit: the name prompt; type the name and join. */
async function joinAs(page, name) {
  await page.getByTestId('name-prompt-field').waitFor({ state: 'visible', timeout: 15000 });
  await page.getByTestId('name-prompt-field').fill(name);
  await page.getByTestId('name-prompt-join').click();
  await page.getByTestId('name-prompt').waitFor({ state: 'detached', timeout: 5000 });
}

const fps = (records, from, ms) => records.filter((r) => r.kind === 'colors' && r.at >= from && r.at < from + ms).length / (ms / 1000);

/** Zones in a razer colour frame: BB, length (2), B0, gradient flag, zone count, 3 bytes a zone, checksum. */
const zonesOf = (bytes) => (bytes.length === 7 + 3 * bytes[5] ? bytes[5] : -1);

export default async (t) => {
  const fake = t.hub.fake;
  const baseUrl = t.baseUrl;

  const apurv = await t.newPage('Apurv');
  const rahul = await t.newPage('Rahul');

  await t.step('Apurv and Rahul each join with their name', async () => {
    await apurv.page.goto(baseUrl + '/');
    await joinAs(apurv.page, 'Apurv');
    await apurv.page.getByTestId('home-screen').waitFor({ state: 'visible', timeout: 10000 });
    await rahul.page.goto(baseUrl + '/');
    await joinAs(rahul.page, 'Rahul');
    await apurv.page.locator('[aria-label="2 people here"]').waitFor({ state: 'visible', timeout: 5000 });
    // The collection page has no name prompt (it floats over the tabs): Rahul named himself on Home.
    await rahul.page.goto(baseUrl + '/collection/red');
    await rahul.page.getByTestId(`collection-play-${FIRST_RED}`).waitFor({ state: 'visible', timeout: 10000 });
    if (fake.razer.length) throw new Error(`the lamp got razer datagrams before any play: ${fake.events.join(', ')}`);
  });

  await t.step('Rahul taps the first Red program; Apurv sees the toast and the title within 2 s', async () => {
    const tappedAt = Date.now();
    await rahul.page.getByTestId(`collection-play-${FIRST_RED}`).click();
    const toast = apurv.page.getByTestId('activity-toast');
    await toast.waitFor({ state: 'visible', timeout: 2000 });
    const said = await toast.getAttribute('aria-label');
    if (said !== `Rahul played ${FIRST_RED_NAME}`) throw new Error(`Apurv's toast says: ${said}`);
    // Home's now-playing row only exists while a program plays (the collection header shows the
    // first program even when idle), so it is the real signal.
    const nowPlaying = apurv.page.getByTestId('home-now-playing');
    await nowPlaying.waitFor({ state: 'visible', timeout: Math.max(1, 2000 - (Date.now() - tappedAt)) });
    const text = await nowPlaying.textContent();
    if (!text?.includes(FIRST_RED_NAME)) throw new Error(`Apurv's now playing says: ${text}`);
    if (Date.now() - tappedAt > 2000) throw new Error(`Apurv saw it after ${Date.now() - tappedAt} ms`);
    await t.screenshot('hub-apurv', apurv.page);
  });

  await t.step('the lamp gets one arm and 36-44 razer frames of 14 zones a second over 3 s', async () => {
    await until('first razer frame', () => fake.razer.some((r) => r.kind === 'colors'), 2000);
    const from = fake.razer.find((r) => r.kind === 'colors').at;
    await sleep(3000 - (performance.now() - from) + 50);
    const rate = fps(fake.razer, from, 3000);
    const perSecond = [0, 1, 2].map((k) => fps(fake.razer, from + k * 1000, 1000));
    const arms = fake.razer.filter((r) => r.kind === 'arm').length;
    console.log(`    hub stream: ${arms} arm, ${rate.toFixed(1)} frames/s over 3 s (each second: ${perSecond.join(', ')})`);
    if (arms !== 1) throw new Error(`${arms} arms: ${fake.events.filter((e) => e.startsWith('razer:') && e !== 'razer:colors').join(', ')}`);
    if (rate < MIN_FPS || rate > MAX_FPS) throw new Error(`${rate.toFixed(1)} razer frames a second over 3 s (want ${MIN_FPS}-${MAX_FPS})`);
    for (const k of [1, 2]) {
      if (perSecond[k] < MIN_FPS || perSecond[k] > MAX_FPS) throw new Error(`second ${k + 1} carried ${perSecond[k]} razer frames (want ${MIN_FPS}-${MAX_FPS})`);
    }
    const wrong = fake.razer.filter((r) => r.kind === 'colors' && zonesOf(r.bytes) !== ZONES);
    if (wrong.length) throw new Error(`${wrong.length} colour frames without ${ZONES} zones (first: ${zonesOf(wrong[0].bytes)} zones, ${wrong[0].bytes.length} bytes)`);
  });

  await t.step('both browsers close; the stream runs on for 2 more seconds', async () => {
    await apurv.close();
    await rahul.close();
    const from = performance.now();
    await sleep(2050);
    const rate = fps(fake.razer, from, 2000);
    console.log(`    after both closed: ${rate.toFixed(1)} frames/s over 2 s`);
    const disarms = fake.razer.filter((r) => r.kind === 'disarm').length;
    if (disarms) throw new Error(`the lamp was disarmed ${disarms} times after the browsers closed`);
    if (rate < MIN_FPS || rate > MAX_FPS) throw new Error(`${rate.toFixed(1)} razer frames a second after the browsers closed (want ${MIN_FPS}-${MAX_FPS})`);
  });

  await t.step('kill and restart the hub with a page open: it reconnects within 5 s', async () => {
    const again = await t.newPage('Apurv again');
    await again.page.goto(baseUrl + '/');
    await joinAs(again.page, 'Apurv');
    const banner = again.page.getByTestId('hub-banner');
    await again.page.getByTestId('home-screen').waitFor({ state: 'visible', timeout: 10000 });
    await banner.waitFor({ state: 'hidden', timeout: 5000 });
    await again.page.locator('[aria-label="1 person here"]').waitFor({ state: 'visible', timeout: 5000 });

    // Only while the hub is down: the browser's own log line for the WebSocket it cannot open,
    // and a refused page resource. Nothing else is tolerated.
    t.tolerate([/^WebSocket connection to 'ws:\/\/127\.0\.0\.1:\d+\/ws' failed/, /^Failed to load resource: net::ERR_CONNECTION_REFUSED$/]);
    await t.hub.stopHub();
    await banner.waitFor({ state: 'visible', timeout: 5000 });
    const restartedAt = Date.now();
    await t.hub.startHub();
    await banner.waitFor({ state: 'hidden', timeout: Math.max(1, 5000 - (Date.now() - restartedAt)) });
    const took = Date.now() - restartedAt;
    console.log(`    reconnected ${took} ms after the restart began`);
    if (took > 5000) throw new Error(`reconnected after ${took} ms`);
    await again.page.locator('[aria-label="1 person here"]').waitFor({ state: 'visible', timeout: 2000 });
    t.tolerate([]);
    await t.screenshot('hub-reconnected', again.page);
    await again.close();
  });
};
