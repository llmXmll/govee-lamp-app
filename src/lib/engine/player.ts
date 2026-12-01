/**
 * Plays Light Programs on the lamp (docs/ARCHITECTURE.md "Player rules"):
 * - static: render once at t=0 and send.
 * - native: lamp.playScene / lamp.setMusic.
 * - animated: tick at min(program.fps ?? 10, settings.maxFps, transport.capabilities.maxFps),
 *   drop a frame if the previous send has not finished, keep the screen awake while playing,
 *   stop when the app goes to the background.
 * onFrame listeners (the UI preview) get every rendered frame, even with no lamp connected.
 *
 * `createPlayer(deps)` is the testable core; `player` is the app singleton wired to the real lamp
 * service, store, renderer, expo-keep-awake and AppState. Importing this module registers
 * `player` as the lamp service's ProgramRunner.
 *
 * CONTRACT STUB: implemented test-first by the plan task that owns this file.
 */
import type { Frame } from '../govee/types';
import type { LampService } from '../lamp/service';
import { notImplemented } from '../notImplemented';
import type { LightProgram, ParamValues, ProgramSpec } from './program';

export type PlayerState = {
  programId: string | null;
  program: LightProgram | null;
  playing: boolean;
  params: ParamValues;
  startedAt: number | null;
  fps: number;
};

export const IDLE_PLAYER_STATE: PlayerState = {
  programId: null,
  program: null,
  playing: false,
  params: {},
  startedAt: null,
  fps: 0,
};

export interface Player {
  play(program: LightProgram, params?: ParamValues): Promise<void>;
  stop(): void;
  setParam(key: string, value: string | number | boolean): void;
  getState(): PlayerState;
  subscribe(fn: (s: PlayerState) => void): () => void;
  /** Every rendered frame (UI preview), even with no lamp connected. */
  onFrame(fn: (frame: Frame) => void): () => void;
}

export interface PlayerDeps {
  lamp: Pick<LampService, 'profile' | 'sendFrame' | 'playScene' | 'setMusic' | 'getTransport'>;
  getMaxFps(): number;
  render(program: ProgramSpec, tMs: number, params: ParamValues, segmentCount: number): Frame;
  defaults(program: ProgramSpec): ParamValues;
  now(): number;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
  keepAwake(on: boolean): void;
  /** Subscribes to "app went to background"; returns unsubscribe. */
  onBackground(fn: () => void): () => void;
}

export function createPlayer(_deps: PlayerDeps): Player {
  return notImplemented('createPlayer');
}

/** A user program (store) or a built-in, by id. */
export function findProgram(id: string): LightProgram | undefined {
  return notImplemented(`findProgram(${id})`);
}

export const player: Player = {
  play: async () => notImplemented('player.play'),
  stop: () => notImplemented('player.stop'),
  setParam: () => notImplemented('player.setParam'),
  getState: () => IDLE_PLAYER_STATE,
  subscribe: () => () => {},
  onFrame: () => () => {},
};
