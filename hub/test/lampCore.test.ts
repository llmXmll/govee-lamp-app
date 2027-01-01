/**
 * @jest-environment node
 *
 * The hub's lamp core against a fake lamp on 127.0.0.1, real UDP and real timers (Review Focus 1
 * and 5). Timings carry the brief's tolerances: 40 frames a second gives 50-70 frames in 1.5 s and
 * no gap over 75 ms (three periods) once the stream runs.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { DEFAULT_CAPABILITIES } from '../../src/lib/govee/capabilities';
import { LAN_TRANSPORT_TIMING } from '../../src/lib/govee/lan';
import { razerColors } from '../../src/lib/govee/packets';
import type { Frame } from '../../src/lib/govee/types';
import { createFileStorage } from '../src/fileStorage';
import { ARM_MARKER_FILE, createHubLamp, H8076A_MEASURED_CAPABILITIES, HUB_LAMP_COPY, withMeasuredDefaults, memoryArmMarker, type HubLamp, type HubLampOptions } from '../src/lampCore';
import { createNodeUdpSocket } from '../src/udpNode';
import { startFakeLamp, type FakeLamp, type RazerRecord } from './fakeLamp';

jest.setTimeout(30_000);

const BLOOD_MOON = 'builtin-red-blood-moon';
const ANIMATED = 'builtin-rainbow-flow';
const OTHER_ANIMATED = 'builtin-ocean-wave';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// CI runners can stall for seconds; a passing wait still returns as soon as the condition holds.
const CI_HEADROOM = 5;

async function until(check: () => boolean, timeoutMs: number): Promise<void> {
  const end = Date.now() + timeoutMs * CI_HEADROOM;
  while (!check()) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await sleep(10);
  }
}

let fake: FakeLamp | null = null;
const hubs: HubLamp[] = [];

afterEach(async () => {
  for (const h of hubs.splice(0)) await h.stop();
  await fake?.close();
  fake = null;
});

/** A hub on the fake lamp, on the H8076A's measured capabilities (the hub's own defaults): razer confirmed, 14 ICs, ptReal left unknown. */
function hubOn(lamp: FakeLamp, o: Partial<HubLampOptions> = {}): HubLamp {
  const hub = createHubLamp({
    lampIp: lamp.ip,
    socket: createNodeUdpSocket({ port: 0 }),
    storage: null,
    ports: lamp.ports,
    ...o,
  });
  hubs.push(hub);
  return hub;
}

const ofKind = (records: RazerRecord[], kind: RazerRecord['kind']) => records.filter((r) => r.kind === kind);

function maxGap(records: RazerRecord[], from: number): number {
  let gap = 0;
  for (let i = Math.max(1, from); i < records.length; i++) gap = Math.max(gap, records[i]!.at - records[i - 1]!.at);
  return gap;
}

test('streams one arm then ~40 razer frames a second for an animated builtin', async () => {
  fake = await startFakeLamp();
  const hub = hubOn(fake);
  await hub.start();
  expect(hub.lamp.getStatus()).toMatchObject({ connected: true, kind: 'lan' });

  expect(await hub.playById(BLOOD_MOON)).toEqual({ ok: true });
  await sleep(1500);
  hub.player.stop();
  await sleep(50);

  const colors = ofKind(fake.razer, 'colors');
  expect(ofKind(fake.razer, 'arm')).toHaveLength(1);
  expect(colors.length).toBeGreaterThanOrEqual(50);
  expect(colors.length).toBeLessThanOrEqual(70);
  expect(maxGap(colors, 5)).toBeLessThanOrEqual(75);
});

test('switching programs twice within 100 ms keeps one arm and ends on the last program', async () => {
  fake = await startFakeLamp();
  const hub = hubOn(fake);
  await hub.start();
  const shown: Frame[] = [];
  hub.onFrame((f) => shown.push(f));

  await hub.playById(ANIMATED);
  await sleep(400);
  const switchAt = fake.razer.length;
  await hub.playById(OTHER_ANIMATED);
  await sleep(50);
  await hub.playById(ANIMATED);
  await sleep(400);
  hub.player.stop();
  await sleep(100);

  expect(ofKind(fake.razer, 'arm')).toHaveLength(1);
  expect(ofKind(fake.razer, 'disarm')).toHaveLength(0);
  expect(hub.player.getState().programId).toBeNull();
  const colors = ofKind(fake.razer, 'colors');
  // no hole across the switches: at most three frame periods between two frames
  expect(maxGap(fake.razer.slice(Math.max(0, switchAt - 1)), 1)).toBeLessThanOrEqual(75);
  // the lamp shows the last frame the last program rendered
  const last = shown[shown.length - 1]!;
  expect(Array.from(colors[colors.length - 1]!.bytes)).toEqual(Array.from(razerColors(last.colors)));
});

test('waits while the lamp is armed by someone else', async () => {
  fake = await startFakeLamp({ armed: true });
  const hub = hubOn(fake, { timing: { armedRetryMs: 200 } });
  await hub.start();
  expect(hub.lamp.getStatus()).toMatchObject({ connected: false, detail: HUB_LAMP_COPY.armedElsewhere });

  await hub.playById(ANIMATED); // plays for the preview only: the lamp is not the hub's
  await sleep(1000);
  expect(fake.razer).toHaveLength(0);
  expect(hub.lamp.getStatus()).toMatchObject({ connected: false, detail: HUB_LAMP_COPY.armedElsewhere });

  // the iPhone lets go: the next check connects and the running program streams
  fake.armed = false;
  await until(() => hub.lamp.getStatus().connected, 1500);
  await until(() => ofKind(fake!.razer, 'colors').length > 5, 1000);
  expect(ofKind(fake.razer, 'arm')).toHaveLength(1);
});

test('release(): one disarm, then no arm while the iPhone streams; arms again once the lamp is free', async () => {
  fake = await startFakeLamp();
  const hub = hubOn(fake, { timing: { armedRetryMs: 200 } });
  await hub.start();
  await hub.playById(ANIMATED);
  await until(() => ofKind(fake!.razer, 'colors').length > 3, 1000);

  await hub.release();
  await sleep(50);
  expect(ofKind(fake.razer, 'arm')).toHaveLength(1);
  expect(ofKind(fake.razer, 'disarm')).toHaveLength(1);
  expect(hub.player.getState().programId).toBeNull();
  expect(hub.lamp.getStatus()).toMatchObject({ connected: false, detail: HUB_LAMP_COPY.armedElsewhere });

  // the iPhone app arms and streams; a friend plays something on the hub meanwhile
  fake.armed = true;
  const before = fake.razer.length;
  await hub.playById(OTHER_ANIMATED);
  await sleep(700);
  expect(fake.razer.length).toBe(before);
  expect(hub.lamp.getStatus()).toMatchObject({ connected: false, detail: HUB_LAMP_COPY.armedElsewhere });

  // the iPhone lets go: the next check connects and the running program streams on one new arm
  fake.armed = false;
  await until(() => hub.lamp.getStatus().connected, 1500);
  await until(() => ofKind(fake!.razer, 'colors').length > 3 + before, 1000);
  expect(ofKind(fake.razer, 'arm')).toHaveLength(2);
});

test('after release(), an unanswered status counts as armed: no arm until the lamp says it is free', async () => {
  fake = await startFakeLamp();
  const hub = hubOn(fake, { timing: { armedRetryMs: 100, statusMs: 20, statusRetryMs: 10 } });
  await hub.start();
  await hub.playById(ANIMATED);
  await until(() => ofKind(fake!.razer, 'colors').length > 3, 1000);
  await hub.release();
  await sleep(50);
  const arms = ofKind(fake.razer, 'arm').length;
  const before = fake.razer.length;

  // the iPhone streams and the lamp skips every status reply for about 10 checks
  fake.armed = true;
  fake.statusDropRate = 1;
  await hub.playById(OTHER_ANIMATED);
  await sleep(1500);
  expect(fake.razer.length).toBe(before);
  expect(hub.lamp.getStatus()).toMatchObject({ connected: false, detail: HUB_LAMP_COPY.armedElsewhere });

  // the lamp answers again, not armed: the hub attaches and streams on exactly one new arm
  fake.armed = false;
  fake.statusDropRate = 0;
  await until(() => hub.lamp.getStatus().connected, 1500);
  await until(() => ofKind(fake!.razer, 'colors').length > 3 + before, 1000);
  expect(ofKind(fake.razer, 'arm')).toHaveLength(arms + 1);
});

test('retries when the lamp is missing', async () => {
  fake = await startFakeLamp({ online: false });
  const hub = hubOn(fake, { timing: { notFoundRetryMs: 200, probeMs: 300 } });
  await hub.start();
  expect(hub.lamp.getStatus()).toMatchObject({ connected: false, error: HUB_LAMP_COPY.notFound(fake.ip) });

  await sleep(1000);
  expect(hub.lamp.getStatus().connected).toBe(false);
  fake.online = true;
  await until(() => hub.lamp.getStatus().connected, 1500);
  expect(hub.lamp.getStatus()).toMatchObject({ connected: true, error: null });
});

test('stop() disarms a streaming lamp and nothing else', async () => {
  fake = await startFakeLamp();
  const hub = hubOn(fake);
  await hub.start();
  await hub.playById(ANIMATED);
  await sleep(300);
  await hub.stop();
  await sleep(50);
  const kinds = fake.razer.map((r) => r.kind);
  expect(kinds.filter((k) => k === 'disarm')).toHaveLength(1);
  expect(kinds[kinds.length - 1]).toBe('disarm');
  expect(hub.player.getState().programId).toBeNull();
  expect(hub.lamp.getStatus().connected).toBe(false);
});

test('store persists to the data dir and reloads', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lamp-hub-'));
  try {
    const storage = createFileStorage(dir);
    const first = createHubLamp({ lampIp: '127.0.0.1', socket: createNodeUdpSocket({ port: 0 }), storage });
    const engine = first.store.getState().settings.engine;
    first.store.getState().setSettings({ engine: { ...engine, rateHz: 30 } });
    await storage.flush();
    expect(fs.existsSync(path.join(dir, 'data.json'))).toBe(true);

    const second = createHubLamp({ lampIp: '127.0.0.1', socket: createNodeUdpSocket({ port: 0 }), storage: createFileStorage(dir) });
    expect(second.store.getState().settings.engine.rateHz).toBe(30);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a hub whose capabilities were never measured starts from the real H8076A values', () => {
  const hub = createHubLamp({ lampIp: '127.0.0.1', socket: createNodeUdpSocket({ port: 0 }), storage: null });
  expect(hub.store.getState().capabilities).toMatchObject({ razer: 'confirmed', icCount: 14, razerMaxHz: 40, lanPtReal: 'unknown' });
  expect(hub.store.getState().capabilities).toMatchObject(H8076A_MEASURED_CAPABILITIES);
});

test('a data dir saved with the earlier default (ptReal confirmed, never measured) drops ptReal back to unknown', async () => {
  const earlier = { ...DEFAULT_CAPABILITIES, razer: 'confirmed' as const, icCount: 14, razerMaxHz: 40, lanPtReal: 'confirmed' as const };
  expect(withMeasuredDefaults(earlier)).toEqual({ ...earlier, lanPtReal: 'unknown' });
  const measured = { ...earlier, measuredAt: 1234 };
  expect(withMeasuredDefaults(measured)).toBe(measured);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lamp-hub-'));
  try {
    const storage = createFileStorage(dir);
    const first = createHubLamp({ lampIp: '127.0.0.1', socket: createNodeUdpSocket({ port: 0 }), storage });
    first.store.getState().setCapabilities({ lanPtReal: 'confirmed' });
    await storage.flush();
    const second = createHubLamp({ lampIp: '127.0.0.1', socket: createNodeUdpSocket({ port: 0 }), storage: createFileStorage(dir) });
    expect(second.store.getState().capabilities).toMatchObject({ razer: 'confirmed', icCount: 14, razerMaxHz: 40, lanPtReal: 'unknown' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('measured or imported capabilities are kept as they are', async () => {
  const measured = { ...DEFAULT_CAPABILITIES, razer: 'unknown' as const, icCount: 7, measuredAt: 1234 };
  expect(withMeasuredDefaults(measured)).toBe(measured);
  const imported = { ...DEFAULT_CAPABILITIES, razer: 'unlikely' as const };
  expect(withMeasuredDefaults(imported)).toBe(imported);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lamp-hub-'));
  try {
    const storage = createFileStorage(dir);
    const first = createHubLamp({ lampIp: '127.0.0.1', socket: createNodeUdpSocket({ port: 0 }), storage });
    first.store.getState().setCapabilities({ razer: 'unlikely', icCount: null, razerMaxHz: 25 });
    await storage.flush();
    const second = createHubLamp({ lampIp: '127.0.0.1', socket: createNodeUdpSocket({ port: 0 }), storage: createFileStorage(dir) });
    expect(second.store.getState().capabilities).toMatchObject({ razer: 'unlikely', icCount: null, razerMaxHz: 25 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('re-arms after the lamp loses its stream', async () => {
  fake = await startFakeLamp();
  const hub = hubOn(fake, { timing: { watchdogMs: 200 } });
  await hub.start();
  await hub.playById(ANIMATED);
  await sleep(400);
  expect(ofKind(fake.razer, 'arm')).toHaveLength(1);

  fake.armed = false; // power cycle: the lamp is back, unarmed, and ignores colour frames
  await until(() => ofKind(fake!.razer, 'arm').length === 2, 1500);
  const rearmedAt = fake.razer.length;
  await sleep(500);
  expect(ofKind(fake.razer, 'arm')).toHaveLength(2);
  expect(ofKind(fake.razer.slice(rearmedAt), 'colors').length).toBeGreaterThan(10);
  expect(fake.armed).toBe(true);
  expect(hub.lamp.getStatus().connected).toBe(true);
});

test('reports lamp gone after 3 silent checks, then streams on its surviving arm', async () => {
  fake = await startFakeLamp();
  const hub = hubOn(fake, { timing: { watchdogMs: 100, statusMs: 50, statusRetryMs: 20, notFoundRetryMs: 200, probeMs: 300 } });
  await hub.start();
  await hub.playById(ANIMATED);
  await sleep(300);

  fake.online = false;
  await sleep(250); // at most one silent check (each asks 3 times, about 200 ms)
  expect(hub.lamp.getStatus().connected).toBe(true);
  await until(() => hub.lamp.getStatus().error === HUB_LAMP_COPY.notFound(fake!.ip), 2000);
  expect(hub.lamp.getStatus().connected).toBe(false);

  // the 10 s loop (200 ms here) finds it again, still armed by this hub: no disarm, no second arm
  fake.online = true;
  await until(() => hub.lamp.getStatus().connected, 1500);
  const back = fake.razer.length;
  await until(() => ofKind(fake!.razer.slice(back), 'colors').length > 5, 1000);
  expect(ofKind(fake.razer, 'arm')).toHaveLength(1);
  expect(ofKind(fake.razer, 'disarm')).toHaveLength(0);
});

test('a lamp that skips 45% of status replies is never declared gone and gets no extra arm', async () => {
  // Deterministic: the seeded drops decide which replies are lost. The waits are generous so a slow
  // machine does not lose replies on top of them (localhost answers in well under 1 ms).
  fake = await startFakeLamp({ statusDropRate: 0.45, seed: 7 });
  const hub = hubOn(fake, { timing: { watchdogMs: 20, statusMs: 60, statusRetryMs: 5 } });
  let dropped = false;
  hub.lamp.subscribeStatus((st) => {
    if (!st.connected) dropped = true;
  });
  await hub.start();
  await hub.playById(ANIMATED);
  // at least 60 checks: a check ends at its first answer, so every answer is one check
  await until(() => fake!.statusAnswered >= 60, 12_000);
  expect(fake.statusAnswered).toBeLessThan(fake.statusAsked * 0.75);
  expect(dropped).toBe(false);
  expect(ofKind(fake.razer, 'arm')).toHaveLength(1);
  expect(ofKind(fake.razer, 'disarm')).toHaveLength(0);
}, 15_000);

/** A hub that streamed, lost the lamp for 3 checks and found it again still armed (it resumes on that arm). */
async function resumedHub(): Promise<HubLamp> {
  fake = await startFakeLamp();
  const hub = hubOn(fake, { timing: { watchdogMs: 100, statusMs: 50, statusRetryMs: 20, notFoundRetryMs: 200, probeMs: 300 } });
  await hub.start();
  await hub.playById(ANIMATED);
  await until(() => ofKind(fake!.razer, 'colors').length > 5, 1000);
  fake.online = false;
  await until(() => hub.lamp.getStatus().error === HUB_LAMP_COPY.notFound(fake!.ip), 2000);
  return hub;
}

test('a solid colour right after resuming disarms first', async () => {
  const hub = await resumedHub();
  hub.player.stop(); // nothing streams: the first thing after the reconnect is a look
  fake!.online = true;
  await until(() => hub.lamp.getStatus().connected, 1500);
  const from = fake!.events.length;
  await hub.lamp.setColor({ r: 255, g: 0, b: 0 });
  await until(() => fake!.events.slice(from).includes('colorwc'), 1000);
  const after = fake!.events.slice(from).filter((e) => e === 'colorwc' || e === 'ptReal' || e.startsWith('razer:'));
  expect(after.slice(0, 2)).toEqual(['razer:disarm', 'colorwc']);
  expect(fake!.armed).toBe(false);
  expect(ofKind(fake!.razer, 'arm')).toHaveLength(1);
});

test('on the defaults a solid colour and white leave the stream as colorwc, never ptReal (ptReal lights 7 of 14 zones)', async () => {
  fake = await startFakeLamp();
  const hub = hubOn(fake);
  await hub.start();
  await hub.playById(ANIMATED);
  await until(() => ofKind(fake!.razer, 'colors').length > 5, 1000);
  hub.player.stop();
  const from = fake.events.length;
  await hub.lamp.setColor({ r: 255, g: 0, b: 0 });
  await until(() => fake!.events.slice(from).includes('colorwc'), 1000);
  await hub.lamp.setWhite(4000);
  await until(() => fake!.events.slice(from).filter((e) => e === 'colorwc').length >= 2, 1000);
  const after = fake.events.slice(from).filter((e) => e === 'colorwc' || e === 'ptReal' || e.startsWith('razer:'));
  expect(after).toEqual(['razer:disarm', 'colorwc', 'colorwc']);
  expect(fake.armed).toBe(false);
});

test('resumeArm is cleared by the first frame: the transport\'s own re-arm after a rest is sent', async () => {
  const rearmAfterMs = LAN_TRANSPORT_TIMING.rearmAfterMs;
  LAN_TRANSPORT_TIMING.rearmAfterMs = 300; // stands in for the 30 s rest
  try {
    const hub = await resumedHub();
    fake!.online = true;
    await until(() => hub.lamp.getStatus().connected, 1500);
    const back = fake!.razer.length;
    await until(() => ofKind(fake!.razer.slice(back), 'colors').length > 5, 1000);
    expect(ofKind(fake!.razer, 'arm')).toHaveLength(1); // resumed on the old arm

    hub.player.stop();
    await sleep(400); // a rest longer than rearmAfterMs: the next frame arms again
    await hub.playById(ANIMATED);
    await until(() => ofKind(fake!.razer, 'arm').length === 2, 1000); // sent, not swallowed
  } finally {
    LAN_TRANSPORT_TIMING.rearmAfterMs = rearmAfterMs;
  }
});

test('the marker follows the arm through lamp gone and a power cycle', async () => {
  fake = await startFakeLamp();
  const marker = memoryArmMarker();
  const hub = hubOn(fake, { marker, timing: { watchdogMs: 100, statusMs: 50, statusRetryMs: 20, notFoundRetryMs: 200, probeMs: 300 } });
  await hub.start();
  await hub.playById(ANIMATED);
  await until(() => ofKind(fake!.razer, 'colors').length > 5, 1000);
  expect(marker.exists()).toBe(true);

  fake.online = false;
  await until(() => hub.lamp.getStatus().error === HUB_LAMP_COPY.notFound(fake!.ip), 2000);
  fake.armed = false; // power cycled while away
  fake.online = true;
  await until(() => ofKind(fake!.razer, 'arm').length === 2, 2000);
  expect(marker.exists()).toBe(true); // a crash now would still be recognised as this hub's arm
});

test('recovers the stream after its own restart', async () => {
  fake = await startFakeLamp({ armed: true }); // the previous hub run left the lamp armed
  const marker = memoryArmMarker(true);
  const hub = hubOn(fake, { marker });
  await hub.start();
  expect(hub.lamp.getStatus()).toMatchObject({ connected: true });
  await hub.playById(ANIMATED);
  await until(() => ofKind(fake!.razer, 'colors').length > 5, 1500);
  expect(fake.razer.filter((r) => r.kind !== 'colors').map((r) => r.kind)).toEqual(['disarm', 'arm']);
  expect(marker.exists()).toBe(true);
  await hub.stop();
  expect(marker.exists()).toBe(false);
});

test('the arm marker is a file in the data dir while the hub has the lamp armed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lamp-hub-marker-'));
  try {
    fake = await startFakeLamp();
    const hub = hubOn(fake, { dataDir: dir });
    await hub.start();
    await hub.playById(ANIMATED);
    await until(() => fs.existsSync(path.join(dir, ARM_MARKER_FILE)), 1000);
    await hub.stop();
    expect(fs.existsSync(path.join(dir, ARM_MARKER_FILE))).toBe(false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
