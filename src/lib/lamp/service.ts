/**
 * The lamp service: the ONLY thing the UI, the AI executor and the player use to control the lamp.
 *
 * Rules (docs/ARCHITECTURE.md):
 * - Every control updates `LampState` optimistically first (the UI must feel instant), then calls
 *   the active transport. Errors land in `ConnectionStatus.error` and are logged; they never throw
 *   into UI handlers (every public method resolves, even on bad input).
 * - Manual controls stop a running animated program first (via the registered ProgramRunner),
 *   except brightness (and gradient).
 * - If the lamp is off, color / white / segment / scene / music commands turn it on first.
 * - Rapid commands are coalesced per command kind: one transport call in flight plus the latest
 *   pending one, so slider drags never queue up. A new color / white / scene / music also drops
 *   what other kinds still had pending, so the lamp ends on the last look. A call that hangs is
 *   given up on after a few seconds ("not responding") so its kind is not blocked for good.
 *
 * The program player registers itself with `registerProgramRunner` so this module does not import
 * the engine (no import cycle).
 */
import { clamp, equalRGB, kelvinToRgb, parseColorValue, rgb, type ParsedColor, type RGB } from '../color';
import type { ParamValues } from '../engine/program';
import { H8076_PROFILE } from '../govee/profile';
import {
  LampError,
  type Frame,
  type LampProfile,
  type LampState,
  type LampTransport,
  type MusicOptions,
  type SceneRef,
  type SegmentColor,
  type TransportKind,
} from '../govee/types';
import type { Action, ParamValue, PrimitiveAction, SequenceAction } from './actions';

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

let runner: ProgramRunner | null = null;

/** The player registers itself here at import time (null unregisters). Shared by every service. */
export function registerProgramRunner(next: ProgramRunner | null): void {
  runner = next;
}

/** Groups equal colors in segment order, skipping nulls: [{segments:[0,1], rgb:red}, ...]. */
export function groupSegmentColors(colors: (RGB | null)[]): SegmentColor[] {
  const groups: SegmentColor[] = [];
  colors.forEach((c, i) => {
    if (!c) return;
    const group = groups.find((g) => equalRGB(g.rgb, c));
    if (group) group.segments.push(i);
    else groups.push({ segments: [i], rgb: { ...c } });
  });
  return groups;
}

/** Creates an independent service (tests). The app uses the `lamp` singleton. */
export function createLampService(profile: LampProfile = H8076_PROFILE): LampService {
  return new LampServiceImpl(profile);
}

const NO_LAMP = 'No lamp connected.';
const NOT_RESPONDING = 'The lamp is not responding.';
/** A transport call still pending after this long counts as failed, and its lane moves on. */
const TIMEOUT_MS = 5000;
const MAX_REPEAT = 100;
const MAX_WAIT_MS = 60_000;
/** Scene codes travel as two little-endian bytes. */
const MAX_SCENE_CODE = 0xffff;

/** Transport calls that are coalesced independently of each other. */
type CommandKind =
  | 'power'
  | 'brightness'
  | 'color'
  | 'white'
  | 'segments'
  | 'segmentBrightness'
  | 'scene'
  | 'music'
  | 'gradient';

/** Commands that set what the lamp shows; a new color / white / scene / music replaces them all. */
const LOOK_KINDS: CommandKind[] = ['color', 'white', 'segments', 'scene', 'music'];

type Command = (t: LampTransport) => Promise<void>;

/** One command kind: at most one call in flight, plus the latest call that arrived meanwhile. */
interface Lane {
  busy: boolean;
  next: Command | null;
  /** Callers whose calls were folded into `next`; they resolve when it settles. */
  waiters: (() => void)[];
}

class LampServiceImpl implements LampService {
  private state: LampState = { ...INITIAL_LAMP_STATE };
  private status: ConnectionStatus = { ...INITIAL_STATUS };
  private transport: LampTransport | null = null;
  private readonly stateListeners = new Set<(s: LampState) => void>();
  private readonly statusListeners = new Set<(s: ConnectionStatus) => void>();
  private readonly lanes = new Map<CommandKind, Lane>();
  /**
   * Segment colors and per-segment brightness are partial updates: a pending call sends every
   * change made since the last one went out, so coalescing never drops an earlier segment.
   */
  private readonly unsentSegments = new Set<number>();
  private readonly unsentSegmentBrightness = new Map<number, number>();
  /** The last frame sent (with the brightness the program asked for); sendFrame diffs against it. */
  private lastFrame: Frame | null = null;
  /** Bumped by every optimistic change, so refresh() can tell that its reading went stale. */
  private edits = 0;
  private sequence: SequenceRun | null = null;

  constructor(readonly profile: LampProfile) {}

  // Public methods are arrow properties so they also work unbound (e.g. passed straight to
  // useSyncExternalStore or an onPress). The async ones are guarded: they never reject.

  getState = (): LampState => this.state;

  subscribe = (fn: (s: LampState) => void): (() => void) => {
    this.stateListeners.add(fn);
    return () => {
      this.stateListeners.delete(fn);
    };
  };

  getStatus = (): ConnectionStatus => this.status;

  subscribeStatus = (fn: (s: ConnectionStatus) => void): (() => void) => {
    this.statusListeners.add(fn);
    return () => {
      this.statusListeners.delete(fn);
    };
  };

  getTransport = (): LampTransport | null => this.transport;

  setStatus = (patch: Partial<ConnectionStatus>): void => {
    const next = { ...this.status, ...patch };
    const keys = Object.keys(next) as (keyof ConnectionStatus)[];
    if (keys.every((k) => next[k] === this.status[k])) return;
    this.status = next;
    for (const fn of [...this.statusListeners]) fn(next);
  };

  setTransport = this.guard(async (t: LampTransport | null, detail?: string) => {
    const previous = this.transport;
    this.transport = t;
    this.lastFrame = null;
    this.unsentSegments.clear();
    this.unsentSegmentBrightness.clear();
    if (previous && previous !== t) {
      try {
        await withTimeout(previous.disconnect());
      } catch (e) {
        console.warn(`Lamp disconnect failed: ${errorMessage(e)}`);
      }
      if (this.transport !== t) return; // a newer setTransport took over meanwhile
    }
    if (!t) {
      this.setStatus({ kind: null, connected: false, connecting: false, error: null, detail: null });
      this.setReachable(false);
      return;
    }
    if (!t.isConnected()) {
      try {
        await withTimeout(t.connect());
      } catch (e) {
        if (this.transport !== t) return;
        this.transport = null;
        this.setStatus({ kind: null, connected: false, connecting: false, error: errorMessage(e), detail: null });
        this.setReachable(false);
        return;
      }
      if (this.transport !== t) return;
    }
    this.setStatus({ kind: t.kind, connected: true, connecting: false, error: null, detail: detail ?? null });
    this.setReachable(true);
    await this.refresh();
  });

  power = this.guard(async (on: boolean) => {
    this.stopProgram();
    this.apply({ on });
    await this.send('power', (t) => t.power(on));
  });

  setBrightness = this.guard(async (percent: number) => {
    const { min, max } = this.profile.brightness;
    const brightness = clamp(Math.round(percent), min, max);
    this.apply({ brightness });
    await this.send('brightness', (t) => t.brightness(brightness));
  });

  setColor = this.guard(async (input: RGB) => {
    const color = rgb(input.r, input.g, input.b);
    await this.show('color', { color, kelvin: null, segments: this.fill(color) }, (t) => t.color(color));
  });

  setWhite = this.guard(async (kelvin: number) => {
    const { min, max } = this.profile.kelvin;
    const k = clamp(Math.round(kelvin), min, max);
    await this.show('white', { kelvin: k, color: null, segments: this.fill(kelvinToRgb(k)) }, (t) => t.white(k));
  });

  setSegments = this.guard(async (colors: (RGB | null)[]) => {
    const changes = colors.slice(0, this.profile.segments).map((c) => (c ? rgb(c.r, c.g, c.b) : null));
    if (!changes.some(Boolean)) return;
    const current = this.state.segments ?? this.fill(this.state.color);
    const segments = this.fill(null).map((_, i) => changes[i] ?? current[i] ?? null);
    changes.forEach((c, i) => c && this.unsentSegments.add(i));
    await this.show('segments', { segments, kelvin: null }, (t) => this.flushSegments(t));
  });

  setSegmentBrightness = this.guard(async (segments: number[], percent: number) => {
    const valid = segments.filter((i) => Number.isInteger(i) && i >= 0 && i < this.profile.segments);
    if (valid.length === 0) return;
    const value = clamp(Math.round(percent), 0, 100);
    this.stopProgram();
    for (const i of valid) this.unsentSegmentBrightness.set(i, value);
    await this.send('segmentBrightness', (t) => this.flushSegmentBrightness(t));
  });

  playScene = this.guard(async (scene: SceneRef) => {
    if (!Number.isInteger(scene.code) || scene.code < 0 || scene.code > MAX_SCENE_CODE) {
      this.showError(`Unknown scene ${scene.code}.`);
      return;
    }
    const ref = { ...scene };
    await this.show('scene', { scene: ref, color: null, kelvin: null, segments: null }, (t) => t.scene(ref));
  });

  setMusic = this.guard(async (options: MusicOptions) => {
    if (!this.profile.musicModes.some((m) => m.id === options.mode)) {
      this.showError(`Unknown music mode ${options.mode}.`);
      return;
    }
    const music: MusicOptions = { ...options, sensitivity: clamp(Math.round(options.sensitivity), 0, 100) };
    await this.show('music', { music, color: null, kelvin: null, segments: null }, (t) => t.music(music));
  });

  setGradient = this.guard(async (on: boolean) => {
    this.apply({ gradient: on });
    await this.send('gradient', (t) => t.gradient(on));
  });

  sendFrame = this.guard(async (frame: Frame) => {
    const { segments: count, brightness: range, kelvin: kelvinRange } = this.profile;
    const colors = frame.colors.slice(0, count);
    const uniform = uniformColor(colors);
    const kelvin =
      uniform && frame.kelvin != null ? clamp(Math.round(frame.kelvin), kelvinRange.min, kelvinRange.max) : null;
    const requested = clamp(Math.round(frame.brightness), range.min, range.max);
    const previous = this.lastFrame;
    // A program's brightness applies when it starts or changes; in between, the brightness slider wins.
    const brightness = previous?.brightness === requested ? this.state.brightness : requested;
    const brightnessChanged = brightness !== this.state.brightness;
    const sentFrame: Frame = { colors, brightness: requested, kelvin };
    this.lastFrame = sentFrame;
    const wasOff = !this.state.on;
    this.apply({
      on: true,
      brightness,
      segments: colors,
      kelvin,
      color: kelvin !== null ? null : (uniform ?? this.state.color),
      scene: null,
      music: null,
    });
    const [, sent] = await Promise.all([
      wasOff ? this.send('power', (t) => t.power(true)) : undefined,
      this.exec((t) => this.writeFrame(t, { colors, brightness, kelvin }, previous, brightnessChanged)),
    ]);
    if (!sent && this.lastFrame === sentFrame) this.lastFrame = null; // it may not have arrived: resend in full
  });

  run = this.guard(async (action: Action) => {
    if (action.kind === 'sequence') await this.runSequence(action);
    else await this.runStep(action);
  });

  refresh = this.guard(async () => {
    const t = this.transport;
    if (!t?.capabilities.readState) return;
    const edits = this.edits;
    let reported: Partial<LampState> | null;
    try {
      reported = await withTimeout(t.queryState());
    } catch (e) {
      if (this.transport === t) this.failed(e);
      return;
    }
    if (this.transport !== t) return;
    this.succeeded();
    if (!reported || this.edits !== edits) return; // a control changed the state meanwhile: stale reading
    this.commit({ ...this.state, ...definedOnly(reported), updatedAt: Date.now(), source: reported.source ?? t.kind });
  });

  /** Wraps a public async method so it never rejects: anything unexpected is logged and shown. */
  private guard<A extends unknown[]>(fn: (...args: A) => Promise<void>): (...args: A) => Promise<void> {
    return async (...args) => {
      try {
        await fn(...args);
      } catch (e) {
        const message = errorMessage(e);
        console.warn(`Lamp: ${message}`);
        this.showError(message);
      }
    };
  }

  /** Color / white / segments / scene / music: replace the program, show it, turn the lamp on if needed. */
  private async show(kind: CommandKind, patch: Partial<LampState>, command: Command): Promise<void> {
    this.stopProgram();
    this.lastFrame = null;
    if (kind !== 'segments') {
      // The whole lamp changes: older paints and looks that were not sent yet are moot.
      this.unsentSegments.clear();
      for (const other of LOOK_KINDS) if (other !== kind) this.dropPending(other);
    }
    const wasOff = !this.state.on;
    this.apply({ scene: null, music: null, ...patch, on: true });
    await Promise.all([wasOff ? this.send('power', (t) => t.power(true)) : undefined, this.send(kind, command)]);
  }

  /** Sends every segment painted since the last flush, in the colors the state shows now. */
  private async flushSegments(t: LampTransport): Promise<void> {
    const current = this.state.segments ?? [];
    const unsent = this.fill(null).map((_, i) => (this.unsentSegments.has(i) ? (current[i] ?? null) : null));
    this.unsentSegments.clear();
    const groups = groupSegmentColors(unsent);
    if (groups.length > 0) await t.segmentColors(groups);
  }

  /** Sends the latest brightness of every segment changed since the last flush, one call per value. */
  private async flushSegmentBrightness(t: LampTransport): Promise<void> {
    const byPercent = new Map<number, number[]>();
    for (const [i, percent] of this.unsentSegmentBrightness) {
      byPercent.set(percent, [...(byPercent.get(percent) ?? []), i]);
    }
    this.unsentSegmentBrightness.clear();
    for (const [percent, indexes] of byPercent) await t.segmentBrightness(indexes.sort((a, b) => a - b), percent);
  }

  private async writeFrame(t: LampTransport, frame: Frame, previous: Frame | null, brightnessChanged: boolean) {
    if (t.capabilities.frameStreaming && t.frame) return t.frame(frame);
    if (brightnessChanged) await t.brightness(frame.brightness);
    if (frame.kelvin != null) {
      if (previous?.kelvin !== frame.kelvin) await t.white(frame.kelvin);
      return;
    }
    // After a white frame the white LEDs are lit: every segment has to be sent again.
    const shown = previous?.kelvin == null ? previous?.colors : null;
    const uniform = uniformColor(frame.colors);
    if (uniform) {
      if (!shown?.every((c) => equalRGB(c, uniform))) await t.color(uniform);
      return;
    }
    const changed = frame.colors.map((c, i) => (shown && equalRGB(shown[i], c) ? null : c));
    const groups = groupSegmentColors(changed);
    if (groups.length > 0) await t.segmentColors(groups);
  }

  private async runStep(a: PrimitiveAction): Promise<void> {
    switch (a.kind) {
      case 'power':
        return this.power(a.on);
      case 'brightness':
        return this.setBrightness(a.value);
      case 'color': {
        const parsed = this.parseColor(a.color);
        if (!parsed) return;
        return parsed.kelvin !== null ? this.setWhite(parsed.kelvin) : this.setColor(parsed.rgb);
      }
      case 'white':
        return this.setWhite(a.kelvin);
      case 'segments':
        return this.setSegments(
          a.colors
            .slice(0, this.profile.segments)
            .map((c) => (c.trim() === '' ? null : (this.parseColor(c)?.rgb ?? null))),
        );
      case 'segmentBrightness':
        return this.setSegmentBrightness(a.segments, a.value);
      case 'scene':
        return this.playScene({ code: a.code, name: a.name });
      case 'music': {
        const parsed = a.color === undefined ? null : this.parseColor(a.color);
        if (a.color !== undefined && !parsed) return;
        return this.setMusic({
          mode: a.mode,
          sensitivity: a.sensitivity,
          autoColor: a.autoColor,
          ...(parsed && { rgb: parsed.rgb }),
        });
      }
      case 'gradient':
        return this.setGradient(a.on);
      case 'runProgram':
        return this.runProgram(a.programId, a.params);
      case 'stopProgram':
        runner?.stop();
        return;
      case 'wait':
        return sleep(clamp(a.ms, 0, MAX_WAIT_MS));
      default:
        this.showError(`Unknown action "${(a as { kind?: unknown }).kind}".`);
    }
  }

  /** A step that throws is reported on its own; the sequence goes on with the next one. */
  private runStepSafely = this.guard((step: PrimitiveAction) => this.runStep(step));

  private async runSequence(a: SequenceAction): Promise<void> {
    this.sequence?.cancel();
    const sequence = new SequenceRun();
    this.sequence = sequence;
    const repeat = clamp(Math.round(a.repeat ?? 1), 1, MAX_REPEAT);
    try {
      for (let i = 0; i < repeat; i++) {
        for (const step of a.steps) {
          if (sequence.cancelled) return;
          if (step.kind === 'wait') await sequence.sleep(clamp(step.ms, 0, MAX_WAIT_MS));
          else await this.runStepSafely(step);
        }
      }
    } finally {
      if (this.sequence === sequence) this.sequence = null;
    }
  }

  private async runProgram(programId: string, params: ParamValue[] = []): Promise<void> {
    if (!runner) {
      this.showError('Programs are not available right now.');
      return;
    }
    const values: ParamValues = {};
    for (const { key, value } of params) values[key] = value;
    await runner.play(programId, values);
  }

  /** parseColorValue that reports values it cannot read. */
  private parseColor(value: string): ParsedColor | null {
    const parsed = parseColorValue(value);
    if (!parsed) this.showError(`Unknown color "${value}".`);
    return parsed;
  }

  private stopProgram(): void {
    if (runner?.isPlaying()) runner.stop();
  }

  /** Queues a transport call on its kind's lane (see Lane). Never rejects. */
  private send(kind: CommandKind, command: Command): Promise<void> {
    let lane = this.lanes.get(kind);
    if (!lane) {
      lane = { busy: false, next: null, waiters: [] };
      this.lanes.set(kind, lane);
    }
    if (lane.busy) {
      lane.next = command; // an older pending call is dropped: the latest value wins
      const pending = lane;
      return new Promise((resolve) => pending.waiters.push(resolve));
    }
    lane.busy = true;
    return this.drain(lane, command);
  }

  /** Forgets the call waiting on `kind`'s lane (a newer command made it moot); its callers resolve now. */
  private dropPending(kind: CommandKind): void {
    const lane = this.lanes.get(kind);
    if (!lane?.next) return;
    const { waiters } = lane;
    lane.next = null;
    lane.waiters = [];
    waiters.forEach((resolve) => resolve());
  }

  /** Runs `command`, then hands the lane to the call that arrived meanwhile (without waiting for it). */
  private async drain(lane: Lane, command: Command): Promise<void> {
    await this.exec(command);
    const { next, waiters } = lane;
    if (!next) {
      lane.busy = false;
      return;
    }
    lane.next = null;
    lane.waiters = [];
    void this.drain(lane, next).then(() => waiters.forEach((resolve) => resolve()));
  }

  /**
   * One transport call. Never rejects: failures go to status.error. Resolves true on success.
   * The outcome of a call made on a transport that has since been replaced is ignored.
   */
  private async exec(command: Command): Promise<boolean> {
    const t = this.transport;
    if (!t) {
      this.showError(NO_LAMP);
      return false;
    }
    try {
      await withTimeout(command(t));
    } catch (e) {
      if (this.transport === t) this.failed(e);
      return false;
    }
    if (this.transport === t) this.succeeded();
    return true;
  }

  private succeeded(): void {
    if (this.status.error !== null) this.setStatus({ error: null });
    this.setReachable(true);
  }

  private failed(e: unknown): void {
    const message = errorMessage(e);
    console.warn(`Lamp command failed: ${message}`);
    this.showError(message);
    this.setReachable(false);
  }

  /** Bad input or no lamp: shown to the user, not logged (nothing went wrong in the app). */
  private showError(message: string): void {
    this.setStatus({ error: message });
  }

  /** An optimistic change: what the app now believes the lamp shows. */
  private apply(patch: Partial<LampState>): void {
    this.edits++;
    this.commit({ ...this.state, ...patch, updatedAt: Date.now(), source: 'optimistic' });
  }

  private commit(next: LampState): void {
    this.state = next;
    for (const fn of [...this.stateListeners]) fn(next);
  }

  private setReachable(reachable: boolean): void {
    if (this.state.reachable !== reachable) this.commit({ ...this.state, reachable, updatedAt: Date.now() });
  }

  private fill(c: RGB | null): (RGB | null)[] {
    return Array.from({ length: this.profile.segments }, () => c);
  }
}

/** One running sequence: cancel() stops it before its next step and ends a pending wait at once. */
class SequenceRun {
  cancelled = false;
  private wake: (() => void) | null = null;

  cancel(): void {
    this.cancelled = true;
    this.wake?.();
  }

  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.wake = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.wake = done;
    });
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Rejects with a "not responding" LampError when `promise` takes longer than TIMEOUT_MS. */
function withTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new LampError(NOT_RESPONDING, 'timeout')), TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** The single color of `colors`, or null when they differ (or one is unknown). */
function uniformColor(colors: (RGB | null)[]): RGB | null {
  const [first] = colors;
  return first && colors.every((c) => equalRGB(c, first)) ? first : null;
}

/** The fields a transport actually reported (it may leave some undefined). */
function definedOnly(report: Partial<LampState>): Partial<LampState> {
  return Object.fromEntries(Object.entries(report).filter(([, value]) => value !== undefined));
}

function errorMessage(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  if (typeof e === 'string' && e) return e;
  return 'The lamp command failed.';
}

export const lamp: LampService = createLampService();
