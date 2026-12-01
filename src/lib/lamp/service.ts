/**
 * The lamp service: the ONLY thing the UI, the AI executor and the player use to control the lamp.
 *
 * Rules (docs/ARCHITECTURE.md):
 * - Every control updates `LampState` optimistically first (the UI must feel instant), then calls
 *   the active transport. Errors land in `ConnectionStatus.error` and are logged; they never throw
 *   into UI handlers.
 * - Manual controls stop a running animated program first (via the registered ProgramRunner),
 *   except brightness.
 * - If the lamp is off, color / white / segment / scene / music commands turn it on first.
 *
 * The program player registers itself with `registerProgramRunner` so this module does not import
 * the engine (no import cycle).
 *
 * CONTRACT STUB: getters return the initial values; everything else is implemented test-first by
 * the plan task that owns this file. Exported names and types are final.
 */
import type { RGB } from '../color';
import type { ParamValues } from '../engine/program';
import { H8076_PROFILE } from '../govee/profile';
import type {
  Frame,
  LampProfile,
  LampState,
  LampTransport,
  MusicOptions,
  SceneRef,
  SegmentColor,
  TransportKind,
} from '../govee/types';
import { notImplemented } from '../notImplemented';
import type { Action } from './actions';

export type ConnectionStatus = {
  kind: TransportKind | null;
  connected: boolean;
  connecting: boolean;
  error: string | null;
  /** Human detail, e.g. "192.168.1.42 over Wi-Fi". */
  detail: string | null;
};

/** Implemented by the program player; lets `run({kind:'runProgram'})` work without an import cycle. */
export interface ProgramRunner {
  play(programId: string, params?: ParamValues): Promise<void>;
  stop(): void;
  isPlaying(): boolean;
}

export interface LampService {
  readonly profile: LampProfile;
  getState(): LampState;
  subscribe(fn: (s: LampState) => void): () => void;
  getStatus(): ConnectionStatus;
  subscribeStatus(fn: (s: ConnectionStatus) => void): () => void;
  getTransport(): LampTransport | null;
  /** Used by connection.ts. Disconnects the previous transport, then refreshes state. */
  setTransport(t: LampTransport | null, detail?: string): Promise<void>;
  /** Used by connection.ts (connecting / errors) and by the player (errors). */
  setStatus(patch: Partial<ConnectionStatus>): void;
  power(on: boolean): Promise<void>;
  /** Clamped to profile.brightness (1-100). */
  setBrightness(percent: number): Promise<void>;
  setColor(rgb: RGB): Promise<void>;
  /** Clamped to profile.kelvin (2000-9000). */
  setWhite(kelvin: number): Promise<void>;
  /** One entry per segment (index 0 = bottom); null = leave unchanged. Equal colors are grouped. */
  setSegments(colors: (RGB | null)[]): Promise<void>;
  setSegmentBrightness(segments: number[], percent: number): Promise<void>;
  playScene(scene: SceneRef): Promise<void>;
  setMusic(options: MusicOptions): Promise<void>;
  setGradient(on: boolean): Promise<void>;
  /**
   * Used by the player. transport.frame() when capabilities.frameStreaming, else a uniform frame
   * becomes color() (or white() when frame.kelvin), else only the segments that changed since the
   * last frame are sent with segmentColors(). Never stops the player; errors go to status.
   */
  sendFrame(frame: Frame): Promise<void>;
  /** Executes any Action, including sequence (repeat, superseded by a newer sequence), runProgram, stopProgram, wait. */
  run(action: Action): Promise<void>;
  /** transport.queryState() merged into the state (only when capabilities.readState). */
  refresh(): Promise<void>;
}

export const INITIAL_LAMP_STATE: LampState = {
  reachable: false,
  on: true,
  brightness: 80,
  color: { r: 255, g: 181, b: 71 },
  kelvin: null,
  segments: null,
  scene: null,
  music: null,
  gradient: null,
  updatedAt: 0,
  source: 'optimistic',
};

export const INITIAL_STATUS: ConnectionStatus = {
  kind: null,
  connected: false,
  connecting: false,
  error: null,
  detail: null,
};

/** Stub: accepts and ignores the runner (the player registers at import time). */
export function registerProgramRunner(_runner: ProgramRunner | null): void {}

/** Groups equal colors in segment order, skipping nulls: [{segments:[0,1], rgb:red}, ...]. */
export function groupSegmentColors(_colors: (RGB | null)[]): SegmentColor[] {
  return notImplemented('groupSegmentColors');
}

/** Creates an independent service (tests). The app uses the `lamp` singleton. */
export function createLampService(profile: LampProfile = H8076_PROFILE): LampService {
  const todo = (name: string) => async (..._args: unknown[]): Promise<never> => notImplemented(`lamp.${name}`);
  return {
    profile,
    getState: () => INITIAL_LAMP_STATE,
    subscribe: () => () => {},
    getStatus: () => INITIAL_STATUS,
    subscribeStatus: () => () => {},
    getTransport: () => null,
    setTransport: todo('setTransport'),
    setStatus: () => notImplemented('lamp.setStatus'),
    power: todo('power'),
    setBrightness: todo('setBrightness'),
    setColor: todo('setColor'),
    setWhite: todo('setWhite'),
    setSegments: todo('setSegments'),
    setSegmentBrightness: todo('setSegmentBrightness'),
    playScene: todo('playScene'),
    setMusic: todo('setMusic'),
    setGradient: todo('setGradient'),
    sendFrame: todo('sendFrame'),
    run: todo('run'),
    refresh: todo('refresh'),
  };
}

export const lamp: LampService = createLampService();
