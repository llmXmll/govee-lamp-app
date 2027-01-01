/** @jest-environment node */
import { DEFAULT_CAPABILITIES } from '../govee/capabilities';
import { H8076_PROFILE } from '../govee/profile';
import { createRemoteLamp } from './remoteLamp';
import { createFakeHubClient, SHARED_DATA, welcomeMessage } from './testing/fakeHubClient';

const flush = () => new Promise((r) => setImmediate(r));

describe('createRemoteLamp', () => {
  test('setColor shows the colour before the hub answers', async () => {
    const hub = createFakeHubClient();
    const lamp = createRemoteLamp(hub, H8076_PROFILE);
    const seen = jest.fn();
    lamp.subscribe(seen);
    const red = { r: 255, g: 0, b: 0 };
    const done = lamp.setColor(red);
    expect(lamp.getState().color).toEqual(red);
    expect(lamp.getState().on).toBe(true);
    expect(seen).toHaveBeenCalled();
    expect(hub.calls).toHaveLength(1);
    expect(hub.calls[0].method).toBe('lamp.setColor');
    expect(hub.calls[0].args).toEqual([red]);
    hub.calls[0].resolve(undefined);
    await expect(done).resolves.toBeUndefined();
  });

  test('a hub error lands in status.error and never throws', async () => {
    const hub = createFakeHubClient();
    const lamp = createRemoteLamp(hub, H8076_PROFILE);
    const done = lamp.power(false);
    hub.calls[0].reject(new Error('Not connected to the lamp hub.'));
    await expect(done).resolves.toBeUndefined();
    expect(lamp.getStatus().error).toBe('Not connected to the lamp hub.');
    // the next call that works clears it
    const next = lamp.setBrightness(40);
    hub.calls[1].resolve(undefined);
    await next;
    expect(lamp.getStatus().error).toBeNull();
  });

  test('run resolves the hub outcome', async () => {
    const hub = createFakeHubClient();
    const lamp = createRemoteLamp(hub, H8076_PROFILE);
    const action = { kind: 'runProgram', programId: 'nope' } as const;
    const done = lamp.run(action as never);
    expect(hub.calls[0]).toMatchObject({ method: 'lamp.run', args: [action] });
    hub.calls[0].resolve({ ok: false, error: 'Program not found.' });
    await expect(done).resolves.toEqual({ ok: false, error: 'Program not found.' });

    const failed = lamp.run(action as never);
    hub.calls[1].reject(new Error('The lamp hub did not answer.'));
    await expect(failed).resolves.toEqual({ ok: false, error: 'The lamp hub did not answer.' });
    expect(lamp.getStatus().error).toBe('The lamp hub did not answer.');
  });

  test('mirrors lamp and status messages and the welcome snapshot', () => {
    const hub = createFakeHubClient();
    const lamp = createRemoteLamp(hub, H8076_PROFILE);
    hub.emit(welcomeMessage({ lamp: { ...lamp.getState(), brightness: 7 }, status: { kind: 'lan', connected: true, connecting: false, error: null, detail: 'via hub' } }));
    expect(lamp.getState().brightness).toBe(7);
    expect(lamp.getStatus().detail).toBe('via hub');
    hub.emit({ t: 'lamp', state: { ...lamp.getState(), brightness: 9 } });
    expect(lamp.getState().brightness).toBe(9);
    hub.emit({ t: 'status', status: { kind: 'lan', connected: false, connecting: true, error: null, detail: null } });
    expect(lamp.getStatus().connecting).toBe(true);
  });

  test('profile and transport capabilities come from the hub capabilities', async () => {
    const hub = createFakeHubClient();
    const lamp = createRemoteLamp(hub, H8076_PROFILE);
    const caps = { ...DEFAULT_CAPABILITIES, segments: 14 as const, lanPtReal: 'confirmed' as const };
    hub.emit(welcomeMessage({ data: { ...SHARED_DATA, capabilities: caps } }));
    expect(lamp.profile.segments).toBe(14);
    const t = lamp.getTransport() as unknown as { kind: string; remote: boolean; capabilities: { frameStreaming: boolean } };
    expect(t.kind).toBe('lan');
    expect(t.remote).toBe(true);
    expect(t.capabilities.frameStreaming).toBe(true);
    await expect(lamp.getTransport()!.color({ r: 1, g: 2, b: 3 })).rejects.toMatchObject({ code: 'unsupported' });
    lamp.getTransport()!.stopStreaming!();
    expect(hub.calls.at(-1)?.method).toBe('lamp.cancelSequence');

    hub.emit({ t: 'data', patch: { capabilities: { ...caps, segments: 7 as const } } });
    expect(lamp.profile.segments).toBe(7);
  });

  test('subscribeTakeover fires on activity from another client and on own manual controls', () => {
    const hub = createFakeHubClient();
    const lamp = createRemoteLamp(hub, H8076_PROFILE);
    const fn = jest.fn();
    lamp.subscribeTakeover(fn);
    hub.emit({ t: 'activity', who: 'Rahul', what: 'turned the lamp off', at: 1 });
    expect(fn).toHaveBeenCalledTimes(1);
    void lamp.setBrightness(20);
    expect(fn).toHaveBeenCalledTimes(1);
    void lamp.setColor({ r: 0, g: 0, b: 255 });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  test('frames, native starts and transports stay on the hub', async () => {
    const hub = createFakeHubClient();
    const lamp = createRemoteLamp(hub, H8076_PROFILE);
    expect(lamp.admitFrame({ colors: [], brightness: 50 })).toBeNull();
    await expect(lamp.sendFrame({ colors: [], brightness: 50 })).resolves.toBeUndefined();
    await expect(lamp.playNative({})).resolves.toBeUndefined();
    await expect(lamp.setTransport(null)).resolves.toBeUndefined();
    expect(hub.calls).toHaveLength(0);
  });

  test('dispose stops listening', async () => {
    const hub = createFakeHubClient();
    const lamp = createRemoteLamp(hub, H8076_PROFILE);
    expect(hub.listenerCount()).toBeGreaterThan(0);
    lamp.dispose();
    expect(hub.listenerCount()).toBe(0);
    await flush();
  });

  test('keeps its own value while the call is in flight and 300 ms after; then the next broadcast wins', async () => {
    let t = 1000;
    const hub = createFakeHubClient();
    const lamp = createRemoteLamp(hub, H8076_PROFILE, { now: () => t });
    hub.emit({ t: 'lamp', state: { ...lamp.getState(), brightness: 30 } });
    const done = lamp.setBrightness(80);
    expect(lamp.getState().brightness).toBe(80);
    // stale 10/s broadcast from before the hub got the call: brightness kept, other fields apply
    hub.emit({ t: 'lamp', state: { ...lamp.getState(), brightness: 30, gradient: true } });
    expect(lamp.getState().brightness).toBe(80);
    expect(lamp.getState().gradient).toBe(true);
    hub.calls[0].resolve(undefined);
    await done;
    t += 299;
    hub.emit({ t: 'lamp', state: { ...lamp.getState(), brightness: 30 } });
    expect(lamp.getState().brightness).toBe(80);
    t += 1;
    // after the hold another client's change shows
    hub.emit({ t: 'lamp', state: { ...lamp.getState(), brightness: 55 } });
    expect(lamp.getState().brightness).toBe(55);
  });

  test('a held look group keeps colour while power from the hub still applies', () => {
    const hub = createFakeHubClient();
    const lamp = createRemoteLamp(hub, H8076_PROFILE, { now: () => 0 });
    const red = { r: 255, g: 0, b: 0 };
    void lamp.setColor(red);
    hub.emit({ t: 'lamp', state: { ...lamp.getState(), color: { r: 0, g: 0, b: 0 }, on: false } });
    expect(lamp.getState().color).toEqual(red);
    expect(lamp.getState().on).toBe(false);
  });

  test('a failed stopStreaming lands in status.error, not an unhandled rejection', async () => {
    const hub = createFakeHubClient();
    const lamp = createRemoteLamp(hub, H8076_PROFILE);
    const done = lamp.getTransport()!.stopStreaming!();
    hub.calls[0].reject(new Error('Not connected to the lamp hub.'));
    await expect(done).resolves.toBeUndefined();
    expect(lamp.getStatus().error).toBe('Not connected to the lamp hub.');
  });
  test('a broadcast held back during its own hold applies when the hold ends (A red, B blue within 350 ms)', async () => {
    let t = 1000;
    const timers: { fn: () => void; ms: number }[] = [];
    const hub = createFakeHubClient();
    const lamp = createRemoteLamp(hub, H8076_PROFILE, { now: () => t, setTimer: (fn, ms) => timers.push({ fn, ms }), clearTimer: () => {} });
    const red = { r: 255, g: 0, b: 0 };
    const blue = { r: 0, g: 0, b: 255 };
    const done = lamp.setColor(red);
    hub.calls[0].resolve(undefined);
    await done;
    // B taps blue: the hub broadcasts once (only on change), inside A's hold
    t += 50;
    hub.emit({ t: 'lamp', state: { ...lamp.getState(), color: blue } });
    expect(lamp.getState().color).toEqual(red);
    expect(timers.length).toBeGreaterThan(0);
    // the hold timer fires 1 ms early: still held, it retries
    t += 249;
    timers.at(-1)!.fn();
    expect(lamp.getState().color).toEqual(red);
    t += 1;
    timers.at(-1)!.fn();
    expect(lamp.getState().color).toEqual(blue);
  });

  test('dispose clears a pending hold timer', async () => {
    const cleared: unknown[] = [];
    const hub = createFakeHubClient();
    const lamp = createRemoteLamp(hub, H8076_PROFILE, { setTimer: () => 'h1', clearTimer: (h) => cleared.push(h) });
    const done = lamp.setColor({ r: 1, g: 2, b: 3 });
    hub.calls[0].resolve(undefined);
    await done;
    lamp.dispose();
    expect(cleared).toContain('h1');
  });
  test('subscribeProfile fires when the hub capabilities change the profile (welcome, data) and on setProfile', () => {
    const hub = createFakeHubClient();
    const lamp = createRemoteLamp(hub, H8076_PROFILE);
    const seen: number[] = [];
    lamp.subscribeProfile((p) => seen.push(p.segments));
    const caps14 = { ...DEFAULT_CAPABILITIES, razer: 'confirmed' as const, icCount: 14 as const };
    hub.emit(welcomeMessage({ data: { ...SHARED_DATA, capabilities: caps14 } }));
    expect(seen).toEqual([14]);
    // the same capabilities again change nothing
    hub.emit({ t: 'data', patch: { capabilities: caps14 } });
    expect(seen).toEqual([14]);
    hub.emit({ t: 'data', patch: { capabilities: DEFAULT_CAPABILITIES } });
    expect(seen).toEqual([14, 7]);
    lamp.setProfile({ ...H8076_PROFILE, segments: 14 });
    expect(seen).toEqual([14, 7, 14]);
  });
});
