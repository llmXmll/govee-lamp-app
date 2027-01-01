/** @jest-environment node */
import { BUILTIN_PROGRAMS } from '../engine/builtins';
import type { LightProgram } from '../engine/program';
import { createRemotePlayer } from './remotePlayer';
import { createFakeHubClient, IDLE_WIRE_PLAYER, welcomeMessage } from './testing/fakeHubClient';

const builtin = BUILTIN_PROGRAMS.find((p) => p.kind === 'animated')!;
const custom: LightProgram = { ...builtin, id: 'draft-1', name: 'Draft' };

describe('createRemotePlayer', () => {
  test('state follows player messages and resolves a builtin program', () => {
    const hub = createFakeHubClient();
    const player = createRemotePlayer(hub);
    const seen = jest.fn();
    player.subscribe(seen);
    hub.emit({
      t: 'player',
      state: { ...IDLE_WIRE_PLAYER, programId: builtin.id, programName: builtin.name, playing: true, params: { speed: 2 }, startedAt: 5, fps: 40, startedBy: 'Rahul' },
    });
    const s = player.getState();
    expect(s.programId).toBe(builtin.id);
    expect(s.program).toBe(builtin);
    expect(s.playing).toBe(true);
    expect(s.params).toEqual({ speed: 2 });
    expect(s.fps).toBe(40);
    expect(seen).toHaveBeenLastCalledWith(s);

    hub.emit({ t: 'player', state: IDLE_WIRE_PLAYER });
    expect(player.getState().program).toBeNull();
  });

  test('the welcome snapshot sets the state and stored programs resolve through findProgram', () => {
    const hub = createFakeHubClient();
    const stored = { ...custom, id: 'mine' };
    const player = createRemotePlayer(hub, { findProgram: (id) => (id === 'mine' ? stored : undefined) });
    hub.emit(welcomeMessage({ player: { ...IDLE_WIRE_PLAYER, programId: 'mine', programName: 'Draft' } }));
    expect(player.getState().program).toBe(stored);
  });

  test('builtin and stored programs play by id, others whole', async () => {
    const hub = createFakeHubClient();
    const stored = { ...custom, id: 'mine' };
    const player = createRemotePlayer(hub, { findProgram: (id) => (id === 'mine' ? stored : undefined) });

    void player.play(builtin, { speed: 1 });
    expect(hub.calls[0]).toMatchObject({ method: 'player.playById', args: [builtin.id, { speed: 1 }] });
    expect(player.getState().programId).toBe(builtin.id);

    void player.play(stored);
    expect(hub.calls[1]).toMatchObject({ method: 'player.playById', args: ['mine'] });

    // an unsaved edit of a stored program goes whole, so the hub plays what is on screen
    const edited = { ...stored, name: 'Edited' };
    void player.play(edited);
    expect(hub.calls[2]).toMatchObject({ method: 'player.play', args: [edited] });

    void player.play(custom);
    expect(hub.calls[3]).toMatchObject({ method: 'player.play', args: [custom] });
    // the hub reports the program it got by id: the one sent whole resolves too
    hub.emit({ t: 'player', state: { ...IDLE_WIRE_PLAYER, programId: custom.id, programName: custom.name } });
    expect(player.getState().program).toBe(custom);
  });

  test('stop and setParam go to the hub; a failure goes to onError', async () => {
    const hub = createFakeHubClient();
    const onError = jest.fn();
    const player = createRemotePlayer(hub, { onError });
    player.stop();
    expect(hub.calls[0].method).toBe('player.stop');
    player.setParam('speed', 3);
    expect(hub.calls[1]).toMatchObject({ method: 'player.setParam', args: ['speed', 3] });
    hub.calls[1].reject(new Error('Not connected to the lamp hub.'));
    await new Promise((r) => setImmediate(r));
    expect(onError).toHaveBeenCalledWith('Not connected to the lamp hub.');
  });

  test('onFrame fires from frame messages', () => {
    const hub = createFakeHubClient();
    const player = createRemotePlayer(hub);
    const fn = jest.fn();
    player.onFrame(fn);
    hub.emit({ t: 'frame', colors: [[255, 0, 0], [0, 0, 255]], brightness: 60, on: true });
    expect(fn).toHaveBeenCalledWith({ colors: [{ r: 255, g: 0, b: 0 }, { r: 0, g: 0, b: 255 }], brightness: 60 });
  });

  test('dispose stops listening', () => {
    const hub = createFakeHubClient();
    const player = createRemotePlayer(hub);
    player.dispose();
    expect(hub.listenerCount()).toBe(0);
  });

  test('keeps its own program while playById is in flight and 300 ms after; then the next broadcast wins', async () => {
    let t = 0;
    const hub = createFakeHubClient();
    const player = createRemotePlayer(hub, { now: () => t });
    const done = player.play(builtin);
    expect(hub.calls[0].method).toBe('player.playById');
    hub.emit({ t: 'player', state: { ...IDLE_WIRE_PLAYER, fps: 40 } });
    expect(player.getState().programId).toBe(builtin.id);
    expect(player.getState().fps).toBe(40);
    hub.calls[0].resolve(undefined);
    await done;
    t += 299;
    hub.emit({ t: 'player', state: IDLE_WIRE_PLAYER });
    expect(player.getState().programId).toBe(builtin.id);
    t += 1;
    const other = BUILTIN_PROGRAMS.find((p) => p.id !== builtin.id)!;
    hub.emit({ t: 'player', state: { ...IDLE_WIRE_PLAYER, programId: other.id, programName: other.name } });
    expect(player.getState().program).toBe(other);
  });

  test('a broadcast held back by the hold applies once the hold ends (Play all on the hub right after Stop)', async () => {
    let t = 0;
    const timers: { fn: () => void; ms: number }[] = [];
    const hub = createFakeHubClient();
    const player = createRemotePlayer(hub, { now: () => t, setTimer: (fn, ms) => timers.push({ fn, ms }) });
    hub.emit({ t: 'player', state: { ...IDLE_WIRE_PLAYER, programId: builtin.id, programName: builtin.name, playing: true } });
    player.stop();
    hub.calls[0].resolve(undefined);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(timers).toHaveLength(1);
    expect(timers[0].ms).toBe(300);
    // the hub starts the tour's first program within the hold: this client still shows its stop
    const other = BUILTIN_PROGRAMS.find((p) => p.id !== builtin.id)!;
    t += 100;
    hub.emit({ t: 'player', state: { ...IDLE_WIRE_PLAYER, programId: other.id, programName: other.name, playing: true } });
    expect(player.getState().programId).toBeNull();
    // the hold ends: the held-back broadcast shows, with no further broadcast needed
    t += 200;
    timers[0].fn();
    expect(player.getState().programId).toBe(other.id);
    expect(player.getState().playing).toBe(true);
  });

  test('the end of a hold changes nothing when no broadcast was held back, or a newer call holds again', async () => {
    let t = 0;
    const timers: (() => void)[] = [];
    const hub = createFakeHubClient();
    const player = createRemotePlayer(hub, { now: () => t, setTimer: (fn) => timers.push(fn) });
    const done = player.play(builtin);
    hub.calls[0].resolve(undefined);
    await done;
    await Promise.resolve();
    t += 300;
    timers.shift()?.();
    expect(player.getState().programId).toBe(builtin.id);

    // held back by the first call, but a second call is in flight when the first hold ends
    const other = BUILTIN_PROGRAMS.find((p) => p.id !== builtin.id)!;
    player.stop();
    hub.emit({ t: 'player', state: { ...IDLE_WIRE_PLAYER, programId: other.id, programName: other.name } });
    hub.calls[1].resolve(undefined);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    void player.play(builtin);
    t += 300;
    timers.shift()?.();
    expect(player.getState().programId).toBe(builtin.id);
  });
});

describe('createRemotePlayer hold timer', () => {
  test('a hold timer that fires a moment early retries, and the held-back broadcast still shows', async () => {
    let t = 0;
    const timers: { fn: () => void; ms: number }[] = [];
    const hub = createFakeHubClient();
    const player = createRemotePlayer(hub, { now: () => t, setTimer: (fn, ms) => timers.push({ fn, ms }), clearTimer: () => {} });
    player.stop();
    hub.calls[0].resolve(undefined);
    for (let i = 0; i < 4; i++) await Promise.resolve();
    const other = BUILTIN_PROGRAMS.find((p) => p.id !== builtin.id)!;
    hub.emit({ t: 'player', state: { ...IDLE_WIRE_PLAYER, programId: other.id, programName: other.name, playing: true } });
    expect(player.getState().programId).toBeNull();
    t += 299;
    timers[0].fn();
    expect(player.getState().programId).toBeNull();
    expect(timers).toHaveLength(2);
    expect(timers[1].ms).toBe(1);
    t += 1;
    timers[1].fn();
    expect(player.getState().programId).toBe(other.id);
  });

  test('dispose clears the hold timer', async () => {
    const cleared: unknown[] = [];
    const hub = createFakeHubClient();
    const player = createRemotePlayer(hub, { setTimer: () => 'h1', clearTimer: (h) => cleared.push(h) });
    player.stop();
    hub.calls[0].resolve(undefined);
    for (let i = 0; i < 4; i++) await Promise.resolve();
    player.dispose();
    expect(cleared).toContain('h1');
  });
});
