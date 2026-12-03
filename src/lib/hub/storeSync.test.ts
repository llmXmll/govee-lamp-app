/** @jest-environment node */
import type { Favorite } from '../lamp/actions';
import { H8076_PROFILE } from '../govee/profile';
import { createAppStore } from '../store/storeCore';
import { createHubClient } from './client';
import type { HubMessage } from './protocol';
import { createRemoteLamp } from './remoteLamp';
import { createRemotePlayer } from './remotePlayer';
import { bindStoreToHub } from './storeSync';
import { createFakeHubClient, IDLE_WIRE_PLAYER, SHARED_DATA, welcomeMessage } from './testing/fakeHubClient';
import { BUILTIN_PROGRAMS } from '../engine/builtins';

const fav = (id: string): Favorite => ({ id, name: id, action: { kind: 'power', on: true } }) as unknown as Favorite;
const chat = { id: 'm1', role: 'user' as const, text: 'hi', createdAt: 1 };

describe('bindStoreToHub', () => {
  test('a welcome replaces shared keys and keeps chat, onboarding, connection and haptics', () => {
    const store = createAppStore(null);
    store.getState().appendChat(chat);
    store.getState().setOnboardingDone(true);
    store.getState().setConnection({ ip: '192.168.1.66' });
    store.getState().setSettings({ haptics: false, githubRepo: 'local/repo' });
    store.getState().addFavorite(fav('local'));
    const hub = createFakeHubClient();
    bindStoreToHub(store, hub);

    hub.emit(welcomeMessage({ data: { ...SHARED_DATA, favorites: [fav('shared')], settings: { ...SHARED_DATA.settings, githubRepo: 'hub/repo' } } }));
    const s = store.getState();
    expect(s.chat).toEqual([chat]);
    expect(s.onboardingDone).toBe(true);
    expect(s.connection.ip).toBe('192.168.1.66');
    expect(s.settings.haptics).toBe(false);
    expect(s.settings.githubRepo).toBe('hub/repo');
    expect(s.favorites.map((f) => f.id)).toEqual(['shared']);
    expect(hub.calls).toHaveLength(0);
  });

  test('a shared write applies locally and sends store.addFavorite', () => {
    const store = createAppStore(null);
    const hub = createFakeHubClient();
    bindStoreToHub(store, hub);
    store.getState().addFavorite(fav('f1'));
    expect(store.getState().favorites.map((f) => f.id)).toEqual(['f1']);
    expect(hub.calls).toHaveLength(1);
    expect(hub.calls[0]).toMatchObject({ method: 'store.addFavorite', args: [fav('f1')] });
  });

  test('per-device writes stay local; haptics never leave the device', () => {
    const store = createAppStore(null);
    const hub = createFakeHubClient();
    bindStoreToHub(store, hub);
    store.getState().appendChat(chat);
    store.getState().setConnection({ ip: '1.2.3.4' });
    store.getState().setOnboardingDone(true);
    store.getState().setSettings({ haptics: false });
    expect(hub.calls).toHaveLength(0);
    expect(store.getState().settings.haptics).toBe(false);
    store.getState().setSettings({ haptics: true, developerMode: true });
    expect(hub.calls).toHaveLength(1);
    expect(hub.calls[0]).toMatchObject({ method: 'store.setSettings', args: [{ developerMode: true }] });
  });

  test("the phone's own-arm marker (connection.directArmed) is never sent and a welcome keeps it", () => {
    const store = createAppStore(null);
    const hub = createFakeHubClient();
    bindStoreToHub(store, hub);
    store.getState().setConnection({ directArmed: true });
    expect(hub.calls).toHaveLength(0);
    hub.emit(welcomeMessage({ data: SHARED_DATA }));
    expect(store.getState().connection.directArmed).toBe(true);
    expect(Object.keys(SHARED_DATA)).not.toContain('connection');
    store.getState().setConnection({ directArmed: false });
    expect(hub.calls).toHaveLength(0);
  });

  test('data patches set state without sending anything back', () => {
    const store = createAppStore(null);
    store.getState().setSettings({ haptics: false });
    const hub = createFakeHubClient();
    bindStoreToHub(store, hub);
    hub.emit({ t: 'data', patch: { favorites: [fav('x')], settings: { ...SHARED_DATA.settings, developerMode: true } } });
    expect(store.getState().favorites.map((f) => f.id)).toEqual(['x']);
    expect(store.getState().settings.developerMode).toBe(true);
    expect(store.getState().settings.haptics).toBe(false);
    expect(hub.calls).toHaveLength(0);
  });

  test('a failed write goes to onError', async () => {
    const store = createAppStore(null);
    const hub = createFakeHubClient();
    const onError = jest.fn();
    bindStoreToHub(store, hub, { onError });
    store.getState().deleteIdea('i1');
    hub.calls[0].reject(new Error('Only the Mac can do that.'));
    await new Promise((r) => setImmediate(r));
    expect(onError).toHaveBeenCalledWith('Only the Mac can do that.');
  });

  test('unbinding restores the original actions and stops listening', () => {
    const store = createAppStore(null);
    const hub = createFakeHubClient();
    const unbind = bindStoreToHub(store, hub);
    unbind();
    store.getState().addFavorite(fav('f1'));
    expect(hub.calls).toHaveLength(0);
    expect(hub.listenerCount()).toBe(0);
  });
});

/** Review Focus 3: the hub restarts while a client is open; the second welcome replaces everything mirrored. */
describe('hub restart', () => {
  class FakeWS {
    static last: FakeWS | null = null;
    readyState = 0;
    sent: string[] = [];
    onopen: (() => void) | null = null;
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(public url: string) {
      FakeWS.last = this;
    }
    send(s: string) {
      this.sent.push(s);
    }
    close() {
      this.drop();
    }
    open() {
      this.readyState = 1;
      this.onopen?.();
    }
    recv(m: HubMessage) {
      this.onmessage?.({ data: JSON.stringify(m) });
    }
    drop() {
      this.readyState = 3;
      this.onclose?.();
    }
  }

  test('a second welcome after reconnect replaces mirrored store, lamp and player state', () => {
    jest.useFakeTimers();
    try {
      const client = createHubClient({ url: 'ws://mac:8080/ws', name: () => 'Apurv', clientId: 'c1', WebSocketImpl: FakeWS as unknown as typeof WebSocket });
      const store = createAppStore(null);
      store.getState().appendChat(chat);
      bindStoreToHub(store, client);
      const lamp = createRemoteLamp(client, H8076_PROFILE);
      const player = createRemotePlayer(client);
      client.connect();
      FakeWS.last!.open();
      const program = BUILTIN_PROGRAMS[0];
      FakeWS.last!.recv(
        welcomeMessage({
          lamp: { ...lamp.getState(), brightness: 20 },
          player: { ...IDLE_WIRE_PLAYER, programId: program.id, programName: program.name },
          data: { ...SHARED_DATA, favorites: [fav('before')] },
        }),
      );
      expect(store.getState().favorites.map((f) => f.id)).toEqual(['before']);
      expect(player.getState().programId).toBe(program.id);

      // hub restarts: the socket drops, the client retries within 5 s
      FakeWS.last!.drop();
      expect(client.getInfo().connected).toBe(false);
      const first = FakeWS.last;
      jest.advanceTimersByTime(5000);
      expect(FakeWS.last).not.toBe(first);
      FakeWS.last!.open();
      FakeWS.last!.recv(
        welcomeMessage({
          lamp: { ...lamp.getState(), brightness: 65 },
          status: { kind: 'lan', connected: false, connecting: true, error: null, detail: null },
          player: IDLE_WIRE_PLAYER,
          data: { ...SHARED_DATA, favorites: [fav('after')] },
        }),
      );
      expect(client.getInfo().connected).toBe(true);
      expect(store.getState().favorites.map((f) => f.id)).toEqual(['after']);
      expect(store.getState().chat).toEqual([chat]);
      expect(lamp.getState().brightness).toBe(65);
      expect(lamp.getStatus().connecting).toBe(true);
      expect(player.getState().programId).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});
