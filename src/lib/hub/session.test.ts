/**
 * What the hub UI reads from the session: the person's name (loaded once, saved, announced), what
 * the others did, the invite link's origin and pairing as owner. Fresh modules per test (session.ts
 * keeps the identity and the connection in module scope).
 */
import type { HubClient, HubClientOptions } from './client';
import { createFakeHubClient, type FakeHubClient } from './testing/fakeHubClient';

let session: typeof import('./session');
let store: typeof import('../store/store');
let storage: typeof import('@react-native-async-storage/async-storage').default;
let clients: { options: HubClientOptions; client: FakeHubClient }[];

beforeEach(async () => {
  jest.resetModules();
  const mocked = jest.requireMock<{ default?: typeof storage } & typeof storage>('@react-native-async-storage/async-storage');
  storage = mocked.default ?? mocked;
  await storage.clear();
  store = jest.requireActual('../store/store');
  session = jest.requireActual('./session');
  clients = [];
  session.setHubSessionDeps({
    createClient: (options: HubClientOptions): HubClient => {
      const client = createFakeHubClient();
      client.connect = jest.fn();
      client.close = jest.fn();
      clients.push({ options, client });
      return client;
    },
  });
  await store.useAppStore.persist.rehydrate();
});

test('the name is null until loaded, empty when none is stored, and saved once given', async () => {
  const seen: (string | null)[] = [];
  session.subscribeHubIdentity(() => seen.push(session.getHubNameSnapshot()));
  expect(session.getHubNameSnapshot()).toBeNull();
  await session.getHubIdentity();
  expect(session.getHubNameSnapshot()).toBe('');

  await session.setHubName('  Rahul ');
  expect(session.getHubNameSnapshot()).toBe('Rahul');
  expect(await storage.getItem(session.IDENTITY_KEYS.name)).toBe('Rahul');
  expect(seen).toEqual(['', 'Rahul']);
});

test('a stored name is read back', async () => {
  await storage.setItem(session.IDENTITY_KEYS.name, 'Apurv');
  await session.getHubIdentity();
  expect(session.getHubNameSnapshot()).toBe('Apurv');
});

test('activity from the others reaches the listeners, whichever hub is active', async () => {
  const heard: unknown[] = [];
  const off = session.onHubActivity((a) => heard.push(a));
  await session.enterHub('ws://192.168.1.40:8080/ws');
  clients[0]!.client.emit({ t: 'activity', who: 'Rahul', what: 'played Blood Moon', at: 5 });
  await session.enterHub('ws://192.168.1.41:8080/ws');
  clients[1]!.client.emit({ t: 'activity', who: 'Maya', what: 'turned the lamp off', at: 6 });
  clients[0]!.client.emit({ t: 'activity', who: 'Old', what: 'hub', at: 7 }); // the replaced hub is not heard
  expect(heard).toEqual([
    { who: 'Rahul', what: 'played Blood Moon', at: 5 },
    { who: 'Maya', what: 'turned the lamp off', at: 6 },
  ]);
  off();
  clients[1]!.client.emit({ t: 'activity', who: 'Maya', what: 'set brightness to 40%', at: 8 });
  expect(heard).toHaveLength(2);
});

test('the invite link is the hub address over http; none in direct mode', async () => {
  expect(session.getHubOrigin()).toBeNull();
  await session.enterHub('ws://192.168.1.40:8080/ws');
  expect(session.getHubOrigin()).toBe('http://192.168.1.40:8080');
  session.leaveHub();
  expect(session.getHubOrigin()).toBeNull();
});

test("entering hub mode clears the phone's own-arm marker: the hub drives the lamp now", async () => {
  store.useAppStore.getState().setConnection({ directArmed: true });
  await session.enterHub('ws://192.168.1.40:8080/ws');
  expect(store.useAppStore.getState().connection.directArmed).toBe(false);
});

test('callHub rejects in direct mode', async () => {
  await expect(session.callHub('hub.release')).rejects.toThrow('Not connected to the lamp hub.');
});

test('pairAsOwner keeps the token and says hello again; a wrong code changes nothing', async () => {
  await session.enterHub('ws://192.168.1.40:8080/ws');
  const { client, options } = clients[0]!;
  (client.connect as jest.Mock).mockClear();

  const wrong = session.pairAsOwner('000000');
  client.calls[0]!.reject(new Error('That pairing code is not right.'));
  await expect(wrong).rejects.toThrow('That pairing code is not right.');
  expect(options.pairToken?.()).toBeNull();
  expect(client.connect).not.toHaveBeenCalled();

  const right = session.pairAsOwner(' 482913 ');
  expect(client.calls[1]).toMatchObject({ method: 'hub.pair', args: ['482913'] });
  client.calls[1]!.resolve({ owner: true, token: 'tok-1' });
  await right;
  expect(options.pairToken?.()).toBe('tok-1');
  expect(await storage.getItem(session.IDENTITY_KEYS.pairToken)).toBe('tok-1');
  expect(client.close).toHaveBeenCalled();
  expect(client.connect).toHaveBeenCalledTimes(1);
});
