import { kelvinToRgb, type RGB } from '../color';
import { INITIAL_LAMP_STATE } from '../lamp/service';
import { createDemoTransport } from './demo';
import { H8076_PROFILE } from './profile';

const red: RGB = { r: 255, g: 0, b: 0 };
const green: RGB = { r: 0, g: 255, b: 0 };
const blue: RGB = { r: 0, g: 0, b: 255 };
const N = H8076_PROFILE.segments; // 7
const fill = <T>(value: T, n = N): T[] => Array.from({ length: n }, () => value);

afterEach(() => {
  jest.useRealTimers();
});

test('connect/isConnected/disconnect', async () => {
  const demo = createDemoTransport({ latencyMs: 0 });
  expect(demo.kind).toBe('demo');
  expect(demo.isConnected()).toBe(false);
  await demo.connect();
  expect(demo.isConnected()).toBe(true);
  await demo.disconnect();
  expect(demo.isConnected()).toBe(false);
});

test('starts where the app lamp state starts, so connecting does not change the UI', async () => {
  const state = await createDemoTransport({ latencyMs: 0 }).queryState();
  expect(state).toMatchObject({
    reachable: true,
    on: INITIAL_LAMP_STATE.on,
    brightness: INITIAL_LAMP_STATE.brightness,
    color: INITIAL_LAMP_STATE.color,
    source: 'demo',
  });
});

test('color() sets every segment and queryState returns them', async () => {
  const demo = createDemoTransport({ latencyMs: 0 });
  await demo.color(red);
  const state = await demo.queryState();
  expect(state?.color).toEqual(red);
  expect(state?.kelvin).toBeNull();
  expect(state?.segments).toEqual(fill(red));
});

test('segmentColors applies groups and ignores out-of-range indexes', async () => {
  const demo = createDemoTransport({ latencyMs: 0 });
  await demo.color(red);
  await demo.segmentColors([
    { segments: [0, N - 1], rgb: blue },
    { segments: [-1, N, 99, 2.5], rgb: green },
  ]);
  const segments = (await demo.queryState())?.segments;
  expect(segments).toEqual([blue, ...fill(red, N - 2), blue]);
});

test('white(2700) sets kelvin and clears color', async () => {
  const demo = createDemoTransport({ latencyMs: 0 });
  await demo.color(red);
  await demo.white(2700);
  const state = await demo.queryState();
  expect(state?.kelvin).toBe(2700);
  expect(state?.color).toBeNull();
  expect(state?.segments).toEqual(fill(kelvinToRgb(2700)));
});

test('power, brightness, scene, music, gradient and frame show up in queryState', async () => {
  const demo = createDemoTransport({ latencyMs: 0 });
  await demo.power(false);
  await demo.brightness(35);
  await demo.gradient(true);
  expect(await demo.queryState()).toMatchObject({ on: false, brightness: 35, gradient: true });

  await demo.scene({ code: 22, name: 'Rainbow' });
  expect(await demo.queryState()).toMatchObject({ scene: { code: 22, name: 'Rainbow' }, music: null, segments: null });

  await demo.music({ mode: 3, sensitivity: 60, autoColor: true });
  expect(await demo.queryState()).toMatchObject({ music: { mode: 3, sensitivity: 60, autoColor: true }, scene: null });

  const colors = [blue, ...fill(red, N - 1)];
  await demo.frame?.({ colors, brightness: 55 });
  expect(await demo.queryState()).toMatchObject({ segments: colors, brightness: 55, music: null, kelvin: null });
});

test('log records commands, capped at 500', async () => {
  const demo = createDemoTransport({ latencyMs: 0 });
  await demo.power(true);
  await demo.raw?.([new Uint8Array(20)]);
  expect(demo.log.map((e) => e.cmd)).toEqual(['power', 'raw']);
  expect(demo.log[0]).toEqual({ cmd: 'power', at: expect.any(Number), args: true });

  for (let i = 0; i < 510; i++) await demo.brightness((i % 100) + 1);
  expect(demo.log).toHaveLength(500);
  // 512 commands in total: the 12 oldest were dropped (power, raw and brightness #0-#9).
  expect(demo.log[0]).toMatchObject({ cmd: 'brightness', args: 11 });
  expect(demo.log[499]).toMatchObject({ cmd: 'brightness', args: 10 });
});

test('commands resolve after latencyMs; the default is not instant', async () => {
  jest.useFakeTimers();
  const settled = (p: Promise<void>) => {
    const box = { done: false };
    void p.then(() => {
      box.done = true;
    });
    return box;
  };

  const slow = settled(createDemoTransport({ latencyMs: 25 }).color(red));
  await jest.advanceTimersByTimeAsync(24);
  expect(slow.done).toBe(false);
  await jest.advanceTimersByTimeAsync(1);
  expect(slow.done).toBe(true);

  const byDefault = settled(createDemoTransport().color(red));
  await jest.advanceTimersByTimeAsync(0);
  expect(byDefault.done).toBe(false);
  await jest.advanceTimersByTimeAsync(100);
  expect(byDefault.done).toBe(true);
});
