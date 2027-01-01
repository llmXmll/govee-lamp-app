/**
 * A Player that plays programs on the Mac hub (browser, or the iPhone app in hub mode). Only the hub
 * renders and streams; this one mirrors the hub's player and forwards each call.
 *
 * - play(program): a built-in, or a stored program exactly as stored, goes by id (`player.playById`);
 *   anything else (a draft, an unsaved edit) goes whole (`player.play`). The state shows the program
 *   at once; the hub's `player` broadcasts (and each `welcome`) replace it.
 * - The mirrored state's program is resolved by id: the store's programs (options.findProgram), then
 *   the built-ins, then the last program this client sent whole.
 * - While this client's play, stop or setParam is in flight, and HOLD_MS after its result (hold.ts),
 *   `player` broadcasts leave the program, params and playing as shown; a welcome applies whole.
 *   When the hold ends, the newest broadcast it held back applies: a program the hub started in
 *   that window (a Play all right after a Stop runs on the hub, not through this player) shows
 *   without waiting for the next broadcast. A hold timer that fires a moment early (still held)
 *   retries for the time left (createHoldTimer); dispose clears it.
 * - onFrame fires for each `frame` preview message (PREVIEW_FPS a second, not the lamp's rate).
 * - A failed call goes to options.onError (the app shows it in the lamp status); nothing throws.
 * - nativeStart is null: sequences run on the hub, which judges native starts itself.
 *
 * Pure: no React Native imports.
 */
import { BUILTIN_PROGRAMS } from '../engine/builtins';
import { IDLE_PLAYER_STATE, type Player, type PlayerState } from '../engine/playerCore';
import type { LightProgram } from '../engine/program';
import type { Frame } from '../govee/types';
import type { HubClient } from './client';
import { createHolds, createHoldTimer, DEFAULT_TIMERS } from './hold';
import type { HubMethod, WirePlayerState } from './protocol';

export type RemotePlayer = Player & { dispose(): void };

export interface RemotePlayerOptions {
  /** A stored program by id (the synced store). */
  findProgram?(id: string): LightProgram | undefined;
  onError?(message: string): void;
  /** Clock for the hold after a call (tests). */
  now?(): number;
  /** Timer for the end of a hold (tests). Default setTimeout. */
  setTimer?(fn: () => void, ms: number): unknown;
  /** Clears a timer from setTimer (tests). Default clearTimeout. */
  clearTimer?(handle: unknown): void;
}

const FAILED = 'The lamp hub could not do that.';

export function createRemotePlayer(c: HubClient, o: RemotePlayerOptions = {}): RemotePlayer {
  const holds = createHolds<'program'>(o.now);
  let state: PlayerState = IDLE_PLAYER_STATE;
  let sentWhole: LightProgram | null = null;
  /** The hub's state as last broadcast, applied whole once no hold keeps this client's own on screen. */
  let hubState: PlayerState | null = null;
  /** A broadcast arrived during a hold and has not been applied whole yet. */
  let heldBack = false;
  const stateSubs = new Set<(s: PlayerState) => void>();
  const frameSubs = new Set<(f: Frame) => void>();

  const stored = (id: string) => o.findProgram?.(id) ?? BUILTIN_PROGRAMS.find((p) => p.id === id);
  const resolve = (id: string | null) => (id === null ? null : (stored(id) ?? (sentWhole?.id === id ? sentWhole : null)));

  const setState = (next: PlayerState) => {
    state = next;
    for (const fn of [...stateSubs]) fn(state);
  };
  const mirror = (w: WirePlayerState) => {
    const hub: PlayerState = { programId: w.programId, program: resolve(w.programId), playing: w.playing, params: w.params, startedAt: w.startedAt, fps: w.fps };
    hubState = hub;
    // this client's program start, stop or param change still in flight (or just answered): keep it on screen
    heldBack = holds.held('program');
    setState(heldBack ? { ...hub, programId: state.programId, program: state.program, playing: state.playing, params: state.params } : hub);
  };

  /** After a hold: the broadcast it held back, if no newer call holds again. */
  const afterHold = () => {
    if (!heldBack || holds.held('program') || hubState === null) return;
    heldBack = false;
    setState(hubState);
  };

  const holdTimer = createHoldTimer(() => holds.remaining('program'), afterHold, {
    setTimer: o.setTimer ?? DEFAULT_TIMERS.setTimer,
    clearTimer: o.clearTimer ?? (o.setTimer ? () => {} : DEFAULT_TIMERS.clearTimer),
  });

  const call = (method: HubMethod, ...args: unknown[]) =>
    holds
      .track('program', c.call<void>(method, ...args))
      .then(
        () => undefined,
        (e: unknown) => o.onError?.(e instanceof Error && e.message ? e.message : FAILED),
      )
      .finally(() => {
        holdTimer.schedule();
      });

  const offs = [
    c.on('welcome', (m) => {
      holds.clear();
      heldBack = false;
      mirror(m.player);
    }),
    c.on('player', (m) => mirror(m.state)),
    c.on('frame', (m) => {
      const frame: Frame = { colors: m.colors.map(([r, g, b]) => ({ r, g, b })), brightness: m.brightness };
      for (const fn of [...frameSubs]) fn(frame);
    }),
  ];

  return {
    play(program, params) {
      const known = stored(program.id);
      const byId = known !== undefined && JSON.stringify(known) === JSON.stringify(program);
      if (!byId) sentWhole = program;
      setState({ ...state, programId: program.id, program, params: params ?? {}, playing: program.kind === 'animated' });
      const extra = params === undefined ? [] : [params];
      return byId ? call('player.playById', program.id, ...extra) : call('player.play', program, ...extra);
    },
    stop() {
      setState(IDLE_PLAYER_STATE);
      void call('player.stop');
    },
    setParam(key, value) {
      setState({ ...state, params: { ...state.params, [key]: value } });
      void call('player.setParam', key, value);
    },
    getState: () => state,
    subscribe(fn) {
      stateSubs.add(fn);
      return () => {
        stateSubs.delete(fn);
      };
    },
    onFrame(fn) {
      frameSubs.add(fn);
      return () => {
        frameSubs.delete(fn);
      };
    },
    nativeStart: () => null,
    dispose() {
      holdTimer.dispose();
      offs.forEach((off) => off());
    },
  };
}
