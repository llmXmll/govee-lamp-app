/**
 * @jest-environment node
 *
 * The hub's web server and WebSocket against a real HubLamp on the fake lamp (Review Focus 2 and 4).
 * Clients are real `ws` sockets on 127.0.0.1.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import WebSocket from 'ws';

import type { HubMessage } from '../../src/lib/hub/protocol';
import { INITIAL_LAMP_STATE } from '../../src/lib/lamp/service';
import { createHubLamp, type HubLamp } from '../src/lampCore';
import { createSecretsFile, filePairTokens } from '../src/secrets';
import { lampFrameOnly, startHubServer, type HubServer, type HubServerOptions } from '../src/server';
import { createNodeUdpSocket } from '../src/udpNode';
import { startFakeLamp, type FakeLamp } from './fakeLamp';

jest.setTimeout(8000);

const BLOOD_MOON = 'builtin-red-blood-moon';
const ANIMATED = 'builtin-rainbow-flow';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

let fake: FakeLamp | null = null;
let hub: HubLamp | null = null;
let server: HubServer | null = null;
const sockets: WebSocket[] = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  await server?.close();
  server = null;
  await hub?.stop();
  hub = null;
  await fake?.close();
  fake = null;
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function start(o: Partial<HubServerOptions> = {}): Promise<HubServer> {
  fake = await startFakeLamp();
  hub = createHubLamp({ lampIp: fake.ip, socket: createNodeUdpSocket({ port: 0 }), storage: null, ports: fake.ports });
  hub.store.getState().setCapabilities({ razer: 'confirmed', icCount: 14 });
  await hub.start();
  server = await startHubServer({
    hub,
    port: 0,
    webDir: null,
    hubName: 'Test Mac',
    pairCode: '123456',
    ownerAddresses: () => [],
    ...o,
  });
  return server;
}

/** A GET with node:http (the test environment's global fetch is not the real one). */
function get(url: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (body += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      })
      .on('error', reject);
  });
}

interface Client {
  ws: WebSocket;
  messages: HubMessage[];
  /** Resolves with the first message (already received or still to come) that matches. */
  next<T extends HubMessage['t']>(t: T, match?: (m: Extract<HubMessage, { t: T }>) => boolean, timeoutMs?: number): Promise<Extract<HubMessage, { t: T }>>;
  send(v: unknown): void;
  call(id: number, method: string, ...args: unknown[]): Promise<Extract<HubMessage, { t: 'result' }>>;
}

async function connect(
  port: number,
  hello: { clientId: string; name: string; pairToken?: string } | null,
  options: WebSocket.ClientOptions = {},
): Promise<Client> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, options);
  sockets.push(ws);
  const messages: HubMessage[] = [];
  ws.on('message', (raw) => messages.push(JSON.parse(String(raw)) as HubMessage));
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  const client: Client = {
    ws,
    messages,
    async next(t, match = () => true, timeoutMs = 2000) {
      const end = Date.now() + timeoutMs;
      for (;;) {
        const found = messages.find((m) => m.t === t && match(m as never));
        if (found) return found as never;
        if (Date.now() > end) throw new Error(`no "${t}" message in time`);
        await sleep(10);
      }
    },
    send: (v) => ws.send(typeof v === 'string' ? v : JSON.stringify(v)),
    call(id, method, ...args) {
      client.send({ t: 'call', id, method, args });
      return client.next('result', (m) => m.id === id);
    },
  };
  if (hello) {
    client.send({ t: 'hello', ...hello });
    await client.next('welcome');
  }
  return client;
}

test('serves index.html and hub.json', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lamp-hub-web-'));
  dirs.push(dir);
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Lamp Studio</title>');
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'assets', 'app.js'), 'console.log(1)');
  const s = await start({ webDir: dir });
  const base = `http://127.0.0.1:${s.port}`;

  const index = await get(`${base}/`);
  expect(index.status).toBe(200);
  expect(index.headers['content-type']).toMatch(/text\/html/);
  expect(index.headers['cache-control']).toBe('no-cache');
  expect(index.body).toContain('Lamp Studio');

  const spa = await get(`${base}/studio/panels`); // a client route: the app's index.html
  expect(spa.status).toBe(200);
  expect(spa.body).toContain('Lamp Studio');

  const js = await get(`${base}/assets/app.js`);
  expect(js.headers['content-type']).toMatch(/javascript/);
  expect(js.headers['cache-control']).toBeUndefined();
  expect(js.body).toBe('console.log(1)');

  expect((await get(`${base}/assets/missing.js`)).status).toBe(404);
  const outside = await get(`${base}/..%2f..%2fetc%2fpasswd`);
  expect(outside.status).toBe(404);
  expect(outside.body).not.toContain('root:');

  const info = await get(`${base}/hub.json`);
  expect(JSON.parse(info.body)).toEqual({ app: 'lamp-studio-hub', version: 1, name: 'Test Mac' });
});

test('welcome carries the snapshot and owner=true from loopback', async () => {
  const s = await start();
  const a = await connect(s.port, { clientId: 'a', name: 'Apurv' });
  const welcome = await a.next('welcome');
  expect(welcome).toMatchObject({
    you: { clientId: 'a', owner: true },
    people: 1,
    names: ['Apurv'],
    hubName: 'Test Mac',
    status: { connected: true },
    player: { programId: null, programName: null, startedBy: null, playing: false },
  });
  expect(welcome.data.capabilities).toMatchObject({ razer: 'confirmed', icCount: 14 });
  expect(welcome.data.settings).not.toHaveProperty('haptics');
  expect(welcome.data).not.toHaveProperty('chat');
  expect(welcome.data).not.toHaveProperty('connection');
  expect(welcome.lamp).toHaveProperty('brightness');
  expect(s.clients()).toBe(1);

  const b = await connect(s.port, { clientId: 'b', name: 'Rahul' });
  expect(await a.next('people', (m) => m.count === 2)).toMatchObject({ names: ['Apurv', 'Rahul'] });
  b.ws.close();
  expect(await a.next('people', (m) => m.count === 1)).toMatchObject({ names: ['Apurv'] });
});

test('welcome says owner=false when the address is not local', async () => {
  const s = await start({ isLocal: () => false });
  const a = await connect(s.port, { clientId: 'a', name: 'Rahul' });
  expect((await a.next('welcome')).you.owner).toBe(false);
});

test('a call from A is applied, A gets result ok, B gets activity and the new player state', async () => {
  const s = await start();
  const a = await connect(s.port, { clientId: 'a', name: '  Rahul  ' });
  const b = await connect(s.port, { clientId: 'b', name: 'Apurv' });

  const result = await a.call(1, 'player.playById', BLOOD_MOON);
  expect(result).toMatchObject({ t: 'result', id: 1, ok: true });
  expect(hub!.player.getState().programId).toBe(BLOOD_MOON);

  const activity = await b.next('activity');
  expect(activity).toMatchObject({ who: 'Rahul', what: 'played Blood Moon' });
  expect(`${activity.who} ${activity.what}`).toBe('Rahul played Blood Moon');
  const player = await b.next('player', (m) => m.state.programId === BLOOD_MOON);
  expect(player.state).toMatchObject({ programName: 'Blood Moon', startedBy: 'Rahul', playing: true });
  expect(player.state).not.toHaveProperty('program');

  await sleep(100);
  expect(a.messages.some((m) => m.t === 'activity')).toBe(false); // not told about its own call

  // a lamp call: applied to the hub's lamp, the others hear about it
  expect(await a.call(2, 'lamp.power', false)).toMatchObject({ ok: true });
  expect(hub!.lamp.getState().on).toBe(false);
  await b.next('activity', (m) => m.what === 'turned the lamp off');
  await b.next('lamp', (m) => m.state.on === false);
});

test('hub.release from any client: ok, the player stops and the lamp gets one disarm', async () => {
  const s = await start();
  const phone = await connect(s.port, { clientId: 'phone', name: 'Apurv' });
  expect(await phone.call(1, 'player.playById', ANIMATED)).toMatchObject({ ok: true });
  await sleep(300);
  expect(fake!.razer.filter((r) => r.kind === 'arm')).toHaveLength(1);

  expect(await phone.call(2, 'hub.release')).toMatchObject({ t: 'result', id: 2, ok: true });
  await sleep(50);
  expect(fake!.razer.filter((r) => r.kind === 'disarm')).toHaveLength(1);
  expect(fake!.razer[fake!.razer.length - 1]!.kind).toBe('disarm');
  expect(hub!.player.getState().programId).toBeNull();
  expect(hub!.lamp.getStatus()).toMatchObject({ connected: false, detail: 'The iPhone app is driving the lamp.' });
});

test('store calls are validated, applied and broadcast as data patches', async () => {
  const s = await start({ isLocal: () => false });
  const a = await connect(s.port, { clientId: 'a', name: 'Rahul' });
  const b = await connect(s.port, { clientId: 'b', name: 'Apurv' });
  const fav = { id: 'f1', name: 'Movie time', action: { kind: 'power', on: false } };

  expect(await a.call(1, 'store.addFavorite', fav)).toMatchObject({ ok: true });
  expect(hub!.store.getState().favorites).toEqual([fav]);
  const patch = await b.next('data', (m) => 'favorites' in m.patch);
  expect(patch.patch).toEqual({ favorites: [fav] });

  const bad = await a.call(2, 'store.addFavorite', { id: 'f2', name: 'No action' });
  expect(bad).toMatchObject({ ok: false });
  expect(hub!.store.getState().favorites).toHaveLength(1);

  // haptics stay on each device: the hub ignores them
  const haptics = hub!.store.getState().settings.haptics;
  expect(await a.call(3, 'store.setSettings', { haptics: !haptics, developerMode: true })).toMatchObject({ ok: true });
  expect(hub!.store.getState().settings).toMatchObject({ haptics, developerMode: true });
  const settings = await b.next('data', (m) => 'settings' in m.patch);
  expect(settings.patch.settings).not.toHaveProperty('haptics');
});

test('non-owner store.importData is refused', async () => {
  const s = await start({ isLocal: () => false });
  const a = await connect(s.port, { clientId: 'a', name: 'Rahul' });
  const json = hub!.store.getState().exportData();
  expect(await a.call(1, 'store.importData', json)).toEqual({ t: 'result', id: 1, ok: false, error: 'Only the Mac can do that.' });
  expect(await a.call(2, 'secrets.has', 'anthropic')).toMatchObject({ ok: false, error: 'Only the Mac can do that.' });
});

test('garbage text and unknown method get error results, socket still open', async () => {
  const s = await start();
  const a = await connect(s.port, { clientId: 'a', name: 'Rahul' });

  a.send('this is not json');
  const garbage = await a.next('result');
  expect(garbage.ok).toBe(false);
  expect(garbage.error).toEqual(expect.any(String));

  expect(await a.call(7, 'store.clearChat')).toMatchObject({ id: 7, ok: false }); // per-device: not a hub method
  expect(await a.call(8, 'lamp.explode')).toMatchObject({ id: 8, ok: false });
  expect(await a.call(9, 'lamp.setBrightness', 'very')).toMatchObject({ id: 9, ok: false });
  expect(await a.call(10, 'player.play', { id: 'x', name: 'Bad' })).toMatchObject({ id: 10, ok: false });
  a.send('x'.repeat(2 * 1024 * 1024 + 1024)); // over the message limit, under the socket's
  await a.next('result', (m) => m.ok === false && m.id === 0 && a.messages.filter((x) => x.t === 'result' && x.id === 0).length >= 2);

  expect(a.ws.readyState).toBe(WebSocket.OPEN);
  expect(await a.call(11, 'lamp.setBrightness', 40)).toMatchObject({ id: 11, ok: true });
  expect(hub!.lamp.getState().brightness).toBe(40);
});

test('a call before hello is refused', async () => {
  const s = await start();
  const a = await connect(s.port, null);
  expect(await a.call(1, 'lamp.power', true)).toMatchObject({ ok: false });
  expect(a.ws.readyState).toBe(WebSocket.OPEN);
});

test('player.play takes a whole program', async () => {
  const s = await start();
  const a = await connect(s.port, { clientId: 'a', name: 'Rahul' });
  const b = await connect(s.port, { clientId: 'b', name: 'Apurv' });
  const program = { id: 'mine', name: 'Mine', description: '', kind: 'static', layers: [{ effect: 'solid', colors: ['#ff0000'] }] };
  expect(await a.call(1, 'player.play', program)).toMatchObject({ ok: true });
  expect(hub!.player.getState().programId).toBe('mine');
  await b.next('activity', (m) => m.what === 'played Mine');
});

test('secrets go to the secrets file (owner only, value never sent back); ai.ask goes to the AI handler', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lamp-hub-data-'));
  dirs.push(dir);
  const secrets = createSecretsFile(dir);
  const asked: { userText: string; owner: boolean; clientId: string }[] = [];
  const s = await start({
    secrets,
    ai: async ({ userText, owner, clientId }) => {
      asked.push({ userText, owner, clientId });
      if (!secrets.has('anthropicApiKey')) throw new Error("The AI needs Apurv's key on the Mac.");
      return { reply: 'Hi.', actions: [] };
    },
  });
  const mac = await connect(s.port, { clientId: 'mac', name: 'Apurv' });
  expect(await mac.call(1, 'secrets.has', 'anthropicApiKey')).toMatchObject({ ok: true, value: false });
  expect(await mac.call(2, 'ai.ask', [], 'hi')).toMatchObject({ ok: false, error: "The AI needs Apurv's key on the Mac." });
  expect(await mac.call(3, 'secrets.set', 'anthropicApiKey', 'sk-ant-1')).toEqual({ t: 'result', id: 3, ok: true });
  expect(await mac.call(4, 'secrets.has', 'anthropicApiKey')).toMatchObject({ ok: true, value: true });
  expect(secrets.get('anthropicApiKey')).toBe('sk-ant-1');
  expect(await mac.call(5, 'secrets.set', 'password', 'x')).toMatchObject({ ok: false, error: 'The hub cannot use those values.' });
  expect(await mac.call(6, 'secrets.has', 'password')).toMatchObject({ ok: false });
  expect(await mac.call(7, 'ai.ask', [], 'make it red')).toMatchObject({ ok: true, value: { reply: 'Hi.', actions: [] } });
  expect(asked.at(-1)).toEqual({ userText: 'make it red', owner: true, clientId: 'mac' });

  // size caps for everyone, owner too: the message, the number of earlier ones, each earlier one
  const tooLong = { ok: false, error: 'That message is too long.' };
  const msg = (text: string, i = 0) => ({ id: `m${i}`, role: i % 2 ? 'assistant' : 'user', text, createdAt: 1 });
  const before = asked.length;
  expect(await mac.call(8, 'ai.ask', [], 'x'.repeat(4001))).toMatchObject(tooLong);
  expect(await mac.call(9, 'ai.ask', Array.from({ length: 21 }, (_, i) => msg('hi', i)), 'hi')).toMatchObject(tooLong);
  expect(await mac.call(10, 'ai.ask', [msg('y'.repeat(4001))], 'hi')).toMatchObject(tooLong);
  expect(asked.length).toBe(before);
  expect(await mac.call(11, 'ai.ask', Array.from({ length: 20 }, (_, i) => msg('z'.repeat(4000), i)), 'x'.repeat(4000))).toMatchObject({ ok: true });

  await server!.close();
  server = await startHubServer({ hub: hub!, port: 0, webDir: null, hubName: 'Test Mac', pairCode: '123456', ownerAddresses: () => [], secrets, isLocal: () => false, ai: async ({ owner, clientId }) => {
    asked.push({ userText: '', owner, clientId });
    return { reply: 'Hi.', actions: [] };
  } });
  const friend = await connect(server.port, { clientId: 'f', name: 'Rahul' });
  expect(await friend.call(1, 'secrets.set', 'anthropicApiKey', 'mine')).toMatchObject({ ok: false, error: 'Only the Mac can do that.' });
  expect(await friend.call(2, 'ai.ask', [], 'hi')).toMatchObject({ ok: true });
  expect(await friend.call(3, 'ai.ask', [], 'x'.repeat(4001))).toMatchObject({ ok: false, error: 'That message is too long.' });
  expect(asked.at(-1)).toEqual({ userText: '', owner: false, clientId: 'f' });
  expect(secrets.get('anthropicApiKey')).toBe('sk-ant-1');
});

test('a hello that changes the client id after welcome is refused; the AI handler gets the caller address', async () => {
  const asked: { clientId: string; address: string }[] = [];
  const s = await start({
    isLocal: () => false,
    ai: async ({ clientId, address }) => {
      asked.push({ clientId, address });
      return { reply: 'Hi.', actions: [] };
    },
  });
  const friend = await connect(s.port, { clientId: 'f', name: 'Rahul' });
  const welcomes = () => friend.messages.filter((m) => m.t === 'welcome').length;
  // the same id again (a reconnect hello, or after pairing) is fine
  friend.send({ t: 'hello', clientId: 'f', name: 'Rahul' });
  await friend.next('welcome', () => welcomes() >= 2);
  friend.send({ t: 'hello', clientId: 'someone-else', name: 'Rahul' });
  await friend.next('result', (m) => m.id === 0 && m.ok === false);
  expect(welcomes()).toBe(2);
  expect(await friend.call(1, 'ai.ask', [], 'hi')).toMatchObject({ ok: true });
  expect(asked.at(-1)?.clientId).toBe('f');
  expect(asked.at(-1)?.address).toMatch(/127\.0\.0\.1/);
});

test('a paired phone stays owner after a hub restart (tokens in the data dir)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lamp-hub-data-'));
  dirs.push(dir);
  const s = await start({ isLocal: () => false, pairTokens: filePairTokens(dir) });
  const phone = await connect(s.port, { clientId: 'p', name: 'iPhone' });
  const { token } = (await phone.call(1, 'hub.pair', '123456')).value as { token: string };

  await server!.close();
  server = await startHubServer({ hub: hub!, port: 0, webDir: null, hubName: 'Test Mac', pairCode: '654321', ownerAddresses: () => [], isLocal: () => false, pairTokens: filePairTokens(dir) });
  const back = await connect(server.port, { clientId: 'p', name: 'iPhone', pairToken: token });
  expect((await back.next('welcome')).you.owner).toBe(true);
});

test('slow client is skipped for frames', async () => {
  const s = await start({
    onClient(ws, hello) {
      if (hello.clientId === 'slow') Object.defineProperty(ws, 'bufferedAmount', { get: () => 300_000 });
    },
  });
  const fast = await connect(s.port, { clientId: 'fast', name: 'Apurv' });
  const slow = await connect(s.port, { clientId: 'slow', name: 'Rahul' });
  await fast.call(1, 'player.playById', ANIMATED);
  const from = fast.messages.length;
  const slowFrom = slow.messages.length;
  await sleep(1000);
  const frames = fast.messages.slice(from).filter((m) => m.t === 'frame');
  expect(frames.length).toBeGreaterThanOrEqual(8);
  expect(frames.length).toBeLessThanOrEqual(12);
  expect(frames[0]).toMatchObject({ on: true, brightness: expect.any(Number) });
  expect((frames[0] as Extract<HubMessage, { t: 'frame' }>).colors[0]).toHaveLength(3);
  expect(slow.messages.slice(slowFrom).filter((m) => m.t === 'frame')).toHaveLength(0);
  // the slow client still gets everything else
  await fast.call(2, 'player.stop');
  await slow.next('activity', (m) => m.what === 'stopped the program');
});

test('while a program plays, lamp is not sent for frame-only changes; a control change still is, and the last look follows the stop', async () => {
  const s = await start();
  const a = await connect(s.port, { clientId: 'a', name: 'Apurv' });
  await a.call(1, 'player.playById', ANIMATED);
  await sleep(300); // the play's own changes (power, brightness) go out
  const from = a.messages.length;
  await sleep(1000);
  const during = a.messages.slice(from);
  expect(during.filter((m) => m.t === 'frame').length).toBeGreaterThanOrEqual(8);
  expect(during.filter((m) => m.t === 'lamp')).toHaveLength(0);

  await a.call(2, 'lamp.setBrightness', 33);
  await a.next('lamp', (m) => a.messages.indexOf(m) >= from && m.state.brightness === 33, 1000);

  await a.call(3, 'player.stop');
  await sleep(300);
  // the remote's last lamp state is the lamp's own (sent at the stop when frames were kept back)
  const last = a.messages.filter((m): m is Extract<HubMessage, { t: 'lamp' }> => m.t === 'lamp').at(-1)!;
  expect(last.state.segments).toEqual(hub!.lamp.getState().segments);
  expect(last.state.color).toEqual(hub!.lamp.getState().color);
});

test('lampFrameOnly: only segments, colour, time and source changed', () => {
  const base = INITIAL_LAMP_STATE;
  const red = { r: 255, g: 0, b: 0 };
  expect(lampFrameOnly(base, { ...base, color: red, segments: [red], updatedAt: base.updatedAt + 1, source: 'lan' })).toBe(true);
  expect(lampFrameOnly(base, { ...base, brightness: base.brightness + 1 })).toBe(false);
  expect(lampFrameOnly(base, { ...base, on: !base.on })).toBe(false);
  expect(lampFrameOnly(base, { ...base, kelvin: 2700 })).toBe(false);
  expect(lampFrameOnly(base, { ...base, scene: { code: 1 } as never })).toBe(false);
});

test('hub.pair with the right code makes the client owner', async () => {
  const s = await start({ isLocal: () => false });
  const a = await connect(s.port, { clientId: 'a', name: 'iPhone' });
  expect(await a.call(1, 'hub.pair', '000000')).toMatchObject({ ok: false });
  expect(await a.call(2, 'store.importData', '{}')).toMatchObject({ ok: false, error: 'Only the Mac can do that.' });

  const paired = await a.call(3, 'hub.pair', '123456');
  expect(paired).toMatchObject({ ok: true, value: { owner: true, token: expect.any(String) } });
  const imported = await a.call(4, 'store.importData', '{}');
  expect(imported.error).not.toBe('Only the Mac can do that.');

  // the token stands in for the code on the next visit
  const token = (paired.value as { token: string }).token;
  const again = await connect(s.port, { clientId: 'a', name: 'iPhone', pairToken: token });
  expect((await again.next('welcome')).you.owner).toBe(true);
  const stranger = await connect(s.port, { clientId: 'b', name: 'Rahul', pairToken: 'guess' });
  expect((await stranger.next('welcome')).you.owner).toBe(false);
});

test('a dead socket (no pong) is closed and the people count drops', async () => {
  const s = await start({ pingEveryMs: 100 });
  const a = await connect(s.port, { clientId: 'a', name: 'Apurv' });
  const dead = await connect(s.port, { clientId: 'b', name: 'Sleeping iPhone' }, { autoPong: false });
  await a.next('people', (m) => m.count === 2);
  const closed = new Promise<void>((resolve) => dead.ws.once('close', () => resolve()));
  await a.next('people', (m) => m.count === 1, 1500);
  await closed;
  expect(s.clients()).toBe(1);
  await sleep(350); // the live socket answers its pings and stays
  expect(a.ws.readyState).toBe(WebSocket.OPEN);
});

test('a stalled socket skips lamp and frame, then gets the latest lamp state once it drains', async () => {
  let buffered = 0;
  const s = await start({
    onClient(ws, hello) {
      if (hello.clientId === 'stalled') Object.defineProperty(ws, 'bufferedAmount', { get: () => buffered });
    },
  });
  const a = await connect(s.port, { clientId: 'a', name: 'Apurv' });
  const stalled = await connect(s.port, { clientId: 'stalled', name: 'Rahul' });
  buffered = 300_000;
  const from = stalled.messages.length;
  await a.call(1, 'player.playById', ANIMATED);
  await a.call(2, 'lamp.setBrightness', 30);
  await a.call(3, 'lamp.setBrightness', 55);
  await sleep(400);
  const during = stalled.messages.slice(from);
  expect(during.filter((m) => m.t === 'lamp' || m.t === 'frame')).toHaveLength(0);
  expect(during.some((m) => m.t === 'activity')).toBe(true); // other messages still go out

  buffered = 0;
  const lamp = await stalled.next('lamp', (m) => stalled.messages.indexOf(m) >= from, 1000);
  expect(lamp.state.brightness).toBe(hub!.lamp.getState().brightness);
});

test('a socket past the hard buffer cap is closed', async () => {
  let buffered = 0;
  const s = await start({
    onClient(ws, hello) {
      if (hello.clientId === 'stuck') Object.defineProperty(ws, 'bufferedAmount', { get: () => buffered });
    },
  });
  const a = await connect(s.port, { clientId: 'a', name: 'Apurv' });
  const stuck = await connect(s.port, { clientId: 'stuck', name: 'Rahul' });
  buffered = 5 * 1024 * 1024;
  const closed = new Promise<void>((resolve) => stuck.ws.once('close', () => resolve()));
  await a.call(1, 'lamp.power', false);
  await closed;
  await a.next('people', (m) => m.count === 1);
  expect(s.clients()).toBe(1);
});

test('loopback with a foreign Origin is not owner; the hub\'s own Origin is', async () => {
  const s = await start();
  const evil = await connect(s.port, { clientId: 'e', name: 'Page' }, { origin: 'http://evil.example' });
  expect((await evil.next('welcome')).you.owner).toBe(false);
  expect(await evil.call(1, 'store.importData', '{}')).toMatchObject({ ok: false, error: 'Only the Mac can do that.' });
  expect(evil.ws.readyState).toBe(WebSocket.OPEN);

  const own = await connect(s.port, { clientId: 'o', name: 'Apurv' }, { origin: `http://127.0.0.1:${s.port}` });
  expect((await own.next('welcome')).you.owner).toBe(true);

  // a page on another name for this Mac (DNS rebinding): loopback address, Origin matches Host, still not owner
  const rebound = await connect(s.port, { clientId: 'r', name: 'Page' }, { origin: 'http://evil.com', headers: { host: 'evil.com' } });
  expect((await rebound.next('welcome')).you.owner).toBe(false);
  const local = await connect(s.port, { clientId: 'l', name: 'Apurv' }, { origin: `http://apurvs-mac.local:${s.port}`, headers: { host: `apurvs-mac.local:${s.port}` } });
  expect((await local.next('welcome')).you.owner).toBe(true);
  const named = await connect(s.port, { clientId: 'n', name: 'Apurv' }, { origin: `http://localhost:${s.port}`, headers: { host: `localhost:${s.port}` } });
  expect((await named.next('welcome')).you.owner).toBe(true);

  // pairing still makes the foreign-origin client owner
  expect(await evil.call(2, 'hub.pair', '123456')).toMatchObject({ ok: true });
  expect((await evil.call(3, 'store.importData', '{}')).error).not.toBe('Only the Mac can do that.');
});
