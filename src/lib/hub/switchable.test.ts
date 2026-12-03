/** @jest-environment node */
import { createPlayer, IDLE_PLAYER_STATE, type Player, type PlayerState } from '../engine/playerCore';
import { createLampService, type LampService } from '../lamp/service';
import { createSwitchableLamp, createSwitchablePlayer } from './switchable';
import { createFakeHubClient } from './testing/fakeHubClient';
import { createRemoteLamp } from './remoteLamp';
import { DEFAULT_CAPABILITIES } from '../govee/capabilities';
import { H8076_PROFILE } from '../govee/profile';
import type { LampState } from '../govee/types';

describe('createSwitchableLamp', () => {
  test('forwards to the local backend until another is used', async () => {
    const local = createLampService();
    const lamp = createSwitchableLamp(local);
    expect(lamp.isRemote()).toBe(false);
    await lamp.setBrightness(30);
    expect(local.getState().brightness).toBe(30);
    expect(lamp.getState().brightness).toBe(30);
    expect(lamp.profile).toBe(local.profile);
  });

  test('switching backends keeps a subscribe listener and fires it with the new state', async () => {
    const local = createLampService();
    const lamp = createSwitchableLamp(local);
    const seen: LampState[] = [];
    lamp.subscribe((s) => seen.push(s));
    const statuses: unknown[] = [];
    lamp.subscribeStatus((s) => statuses.push(s));

    const hub = createFakeHubClient();
    const remote = createRemoteLamp(hub, H8076_PROFILE);
    hub.emit({ t: 'lamp', state: { ...remote.getState(), brightness: 12 } });
    lamp.use(remote);

    expect(lamp.isRemote()).toBe(true);
    expect(seen.at(-1)?.brightness).toBe(12);
    expect(statuses).toHaveLength(1);

    // later changes on the new backend reach the same listener; the old backend's do not
    hub.emit({ t: 'lamp', state: { ...remote.getState(), brightness: 44 } });
    expect(seen.at(-1)?.brightness).toBe(44);
    const count = seen.length;
    await local.setBrightness(90);
    expect(seen).toHaveLength(count);

    lamp.use(local);
    expect(lamp.isRemote()).toBe(false);
    expect(seen.at(-1)?.brightness).toBe(90);
  });

  test('profile listeners follow the backend and hear the new backend\'s profile on a switch', () => {
    const local = createLampService();
    const lamp = createSwitchableLamp(local);
    const seen: number[] = [];
    lamp.subscribeProfile((p) => seen.push(p.segments));
    const hub = createFakeHubClient();
    const remote = createRemoteLamp(hub, H8076_PROFILE);
    hub.emit({ t: 'data', patch: { capabilities: { ...DEFAULT_CAPABILITIES, razer: 'confirmed', icCount: 14 } } });
    lamp.use(remote);
    expect(seen).toEqual([14]);
    expect(lamp.profile.segments).toBe(14);
    hub.emit({ t: 'data', patch: { capabilities: DEFAULT_CAPABILITIES } });
    expect(seen).toEqual([14, 7]);
    // setProfile goes to the local backend: not heard while the remote one is in use
    lamp.setProfile({ ...H8076_PROFILE, segments: 14 });
    expect(seen).toEqual([14, 7]);
    lamp.use(local);
    expect(seen).toEqual([14, 7, 14]);
  });

  test('takeover listeners follow the backend', () => {
    const local = createLampService();
    const lamp = createSwitchableLamp(local);
    const fn = jest.fn();
    lamp.subscribeTakeover(fn);
    const hub = createFakeHubClient();
    lamp.use(createRemoteLamp(hub, H8076_PROFILE));
    expect(fn).not.toHaveBeenCalled();
    hub.emit({ t: 'activity', who: 'Rahul', what: 'played Blood Moon', at: 1 });
    expect(fn).toHaveBeenCalledTimes(1);
    local.cancelSequence();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  test('unsubscribe stops the listener on every backend', () => {
    const local = createLampService();
    const lamp = createSwitchableLamp(local);
    const fn = jest.fn();
    const off = lamp.subscribe(fn);
    off();
    lamp.use(createRemoteLamp(createFakeHubClient(), H8076_PROFILE));
    expect(fn).not.toHaveBeenCalled();
  });

  test('setTransport, setStatus and setProfile keep working on the local backend; setTransport is ignored while remote', async () => {
    const local = createLampService();
    const lamp = createSwitchableLamp(local);
    lamp.setStatus({ detail: 'direct' });
    expect(local.getStatus().detail).toBe('direct');
    const remote = createRemoteLamp(createFakeHubClient(), H8076_PROFILE);
    lamp.use(remote);
    const setTransport = jest.spyOn(local, 'setTransport');
    await lamp.setTransport(null);
    expect(setTransport).not.toHaveBeenCalled();
    lamp.setStatus({ error: 'from connection.ts' });
    expect(remote.getStatus().error).toBeNull();
    expect(local.getStatus().error).toBe('from connection.ts');
  });

  test('a spy on the switchable replaces what callers get (tests spy on the singleton)', async () => {
    const lamp = createSwitchableLamp(createLampService());
    jest.spyOn(lamp, 'run').mockResolvedValue({ ok: false, error: 'spied' });
    await expect(lamp.run({ kind: 'power', on: true } as never)).resolves.toEqual({ ok: false, error: 'spied' });
  });
});

describe('createSwitchablePlayer', () => {
  const fakePlayer = (initial: PlayerState = IDLE_PLAYER_STATE) => {
    let state = initial;
    const subs = new Set<(s: PlayerState) => void>();
    const frames = new Set<(f: never) => void>();
    const p: Player & { set(s: PlayerState): void; frame(f: unknown): void } = {
      play: jest.fn(async () => undefined),
      stop: jest.fn(),
      setParam: jest.fn(),
      getState: () => state,
      subscribe: (fn) => {
        subs.add(fn);
        return () => subs.delete(fn);
      },
      onFrame: (fn) => {
        frames.add(fn as (f: never) => void);
        return () => frames.delete(fn as (f: never) => void);
      },
      nativeStart: () => null,
      set(s) {
        state = s;
        subs.forEach((fn) => fn(s));
      },
      frame(f) {
        frames.forEach((fn) => fn(f as never));
      },
    };
    return p;
  };

  test('forwards calls and keeps subscribe and onFrame listeners across a switch', () => {
    const a = fakePlayer();
    const b = fakePlayer({ ...IDLE_PLAYER_STATE, programId: 'x' });
    const player = createSwitchablePlayer(a);
    const states: PlayerState[] = [];
    const frames: unknown[] = [];
    player.subscribe((s) => states.push(s));
    player.onFrame((f) => frames.push(f));
    player.stop();
    expect(a.stop).toHaveBeenCalled();

    player.use(b);
    expect(states.at(-1)?.programId).toBe('x');
    expect(player.getState().programId).toBe('x');
    b.frame('f1');
    a.frame('stale');
    expect(frames).toEqual(['f1']);
    player.setParam('k', 1);
    expect(b.setParam).toHaveBeenCalledWith('k', 1);
    expect(a.setParam).not.toHaveBeenCalled();
  });

  test('works over the real player core', () => {
    const local = createPlayer({
      lamp: createLampService() as LampService,
      getMaxFps: () => 20,
      render: () => ({ colors: [], brightness: 100 }),
      defaults: () => ({}),
      now: () => 0,
      setInterval: () => 0,
      clearInterval: () => {},
      keepAwake: () => {},
      onBackground: () => () => {},
    });
    const player = createSwitchablePlayer(local);
    expect(player.getState()).toBe(local.getState());
  });
});
