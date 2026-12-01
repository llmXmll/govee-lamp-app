/**
 * The lamp service: the ONLY thing the UI, the AI executor and the player use to control the lamp.
 *
 * Rules (docs/ARCHITECTURE.md):
 * - Every control updates `LampState` optimistically first (the UI must feel instant), then calls
 *   the active transport. Errors land in `ConnectionStatus.error` and are logged; they never throw
 *   into UI handlers (every public method resolves, even on bad input).
 * - Manual controls stop a running animated program first (via the registered ProgramRunner) and
 *   cancel a running sequence, except brightness (and gradient).
 * - If the lamp is off, color / white / segment / scene / music commands turn it on first.
 * - Rapid commands are coalesced per lane: one transport call in flight plus the latest pending
 *   one, so slider drags never queue up. Color, white, scene, music and segment paints share the
 *   look lane, in order: a paint never overtakes an older look, and a newer look or a frame
 *   replaces whatever is still waiting (a frame that changes the brightness also replaces a slider
 *   value still waiting). A call that hangs is given up on after a few seconds ("not responding")
 *   so its lane is not blocked for good.
 * - A sequence's output steps start at least SEQUENCE_MIN_STEP_MS apart, and each is judged by the
 *   lamp's flash limiter before it runs (photosensitivity; see flashLimiter). Every control and step
 *   is one LampChange (stepModel.ts): applyChange gives both the optimistic state and what is judged.
 *
 * The program player registers itself with `registerProgramRunner` so this module does not import
 * the engine (no import cycle).
 */
import { clamp, equalRGB, rgb, type RGB } from '../color';
import { createFlashLimiter, FLASH_RULE, monotonicNow, type FlashLimiter } from '../engine/flash';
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
import {
  applyChange,
  CHANGE_STEP_KINDS,
  isSceneCode,
  lookLevels,
  looksOpaque,
  resolveSegmentBrightness,
  resolveStep,
  type LampChange,
  type LampLook,
} from './stepModel';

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
  /**
   * The lamp's one flash limiter (engine/flash.ts, FLASH_RULE), on the monotonicNow clock. The player
   * asks it through admitFrame for every frame it hands to sendFrame; the service asks it for a
   * sequence's output steps (the level the lamp state would show after the step, stepModel.ts;
   * entering a scene or music: an opaque full swing) before they run, delaying a step until it may go
   * (at most windowMs + 50 ms, then it runs recorded). Manual controls (top-level, from the UI) are
   * human-paced and are neither judged nor delayed.
   */
  readonly flashLimiter: FlashLimiter;
  /** What the lamp shows as the app believes it: the state plus the per-segment brightness. */
  getLook(): LampLook;
  /**
   * Used by the player right before sendFrame: the frame exactly as sendFrame would send it now
   * (colors cut to the lamp, the brightness slider's rule applied) if the flash limiter admits the
   * change it makes to the lamp, recorded; null if not (the player drops or delays the frame).
   */
  admitFrame(frame: Frame): Frame | null;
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
  /**
   * Cancels a running sequence: it stops before its next step, and a pending wait ends at once.
   * Ignored when called synchronously from inside the sequence's own step (e.g. the player's
   * play() during a runProgram step); otherwise it counts as a takeover (the player calls it when
   * the user starts a program). Manual controls other than brightness and gradient, a newer
   * sequence, disconnectLamp() and a transport change cancel it too.
   */
  cancelSequence(): void;
  /**
   * Called, synchronously, whenever the user takes the lamp over: a manual control other than
   * brightness and gradient, a top-level run of a sequence or runProgram (a favorite), or
   * cancelSequence() (a program started from the UI); never a sequence's own step. The AI executor
   * listens during a turn and skips the turn's remaining lamp calls.
   */
  subscribeTakeover(fn: () => void): () => void;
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

/**
 * Photosensitivity floor: a sequence's output steps (every step but wait and stopProgram) start at
 * least this far apart. The sequence waits out the rest itself.
 */
export const SEQUENCE_MIN_STEP_MS = 250;

/** How often a sequence step the flash limiter rejected is tried again. */
const STEP_RETRY_MS = 50;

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
/** A look's transport command, given the state it was committed as. */
type LookCommand = (t: LampTransport, s: LampState) => Promise<void>;

/** Rejects with a "not responding" LampError when `promise` takes longer than `ms`. Shared with connection.ts. */
export function withTimeout<T>(promise: Promise<T>, ms: number = TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new LampError(NOT_RESPONDING, 'timeout')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Disconnects a transport the app is giving up on; a failure is only logged. Shared with connection.ts. */
export async function disconnectQuietly(t: LampTransport): Promise<void> {
  try {
    await withTimeout(t.disconnect());
  } catch (e) {
    console.warn(`Lamp disconnect failed: ${errorMessage(e)}`);
  }
}

/** Transport calls that are coalesced independently of each other. */
type LaneKind = 'power' | 'brightness' | 'segmentBrightness' | 'gradient' | 'look';

type Command = (t: LampTransport) => Promise<void>;
type Job = () => Promise<void>;

/** A color / white / scene / music waiting for the look lane, with the whole-lamp color it sets. */
interface PendingLook {
  command: Command;
  color: RGB | null;
}

/** One lane: at most one job running, plus the latest job that arrived meanwhile. */
interface Lane {
  busy: boolean;
  next: Job | null;
  /** Callers whose calls were folded into `next`; they resolve when it settles. */
  waiters: (() => void)[];
}

class LampServiceImpl implements LampService {
  readonly flashLimiter: FlashLimiter = createFlashLimiter();
  private state: LampState = { ...INITIAL_LAMP_STATE };
  private status: ConnectionStatus = { ...INITIAL_STATUS };
  private transport: LampTransport | null = null;
  private readonly stateListeners = new Set<(s: LampState) => void>();
  private readonly statusListeners = new Set<(s: ConnectionStatus) => void>();
  private readonly takeoverListeners = new Set<() => void>();
  private lanes = new Map<LaneKind, Lane>();
  /** The latest color / white / scene / music not sent yet: the look lane sends it before any paint. */
  private pendingLook: PendingLook | null = null;
  /** The whole-lamp color of the last look or frame handed to the transport (what the lamp keeps). */
  private sentColor: RGB | null = INITIAL_LAMP_STATE.color;
  /**
   * Segment colors and per-segment brightness are partial updates: a pending call sends every
   * change made since the last one went out, so coalescing never drops an earlier segment.
   */
  private readonly unsentSegments = new Set<number>();
  private readonly unsentSegmentBrightness = new Map<number, number>();
  /** Bumped whenever the whole lamp is repainted (a look, a frame, a new transport). */
  private lookVersion = 0;
  /** What the last frame painted (sendFrame diffs against it); null: the next frame goes out in full. */
  private lastFrame: Frame | null = null;
  /** The brightness the program asked for last; in between its changes, the brightness slider wins. */
  private programBrightness: number | null = null;
  /** The last frame may not have arrived: the next one re-sends the brightness too. */
  private frameResync = false;
  /** Bumped by every optimistic change, so refresh() can tell that its reading went stale. */
  private edits = 0;
  private sequence: SequenceRun | null = null;
  /** Above 0 while a sequence's own step runs (its synchronous part): it must not cancel the sequence. */
  private ownStep = 0;
  /** Per-segment brightness as sent (0-100), not part of LampState. */
  private segmentBrightness: number[];

  constructor(readonly profile: LampProfile) {
    this.segmentBrightness = Array.from({ length: profile.segments }, () => 100);
  }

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
    notify(this.statusListeners, next);
  };

  cancelSequence = (): void => {
    if (this.ownStep > 0) return; // a sequence's own step: not the user
    this.sequence?.cancel();
    notify(this.takeoverListeners, undefined);
  };

  subscribeTakeover = (fn: () => void): (() => void) => {
    this.takeoverListeners.add(fn);
    return () => {
      this.takeoverListeners.delete(fn);
    };
  };

  setTransport = this.guard(async (t: LampTransport | null, detail?: string) => {
    const previous = this.transport;
    this.transport = t;
    if (previous !== t) {
      // A different lamp: what was meant for the old one is moot, and its calls still in flight
      // no longer hold the lanes (their outcome is ignored).
      this.sequence?.cancel();
      this.releaseLanes();
      this.replaceLook(null);
      this.unsentSegmentBrightness.clear();
      this.lastFrame = null;
      this.programBrightness = null;
      this.frameResync = false;
    }
    if (previous && previous !== t) {
      await disconnectQuietly(previous);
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
        void disconnectQuietly(t); // a half-open link must not leak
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

  getLook = (): LampLook => ({ state: this.state, segmentBrightness: this.segmentBrightness });

  power = this.guard((on: boolean) => this.runChange({ kind: 'power', on }));

  setBrightness = this.guard((percent: number) => this.runChange({ kind: 'brightness', value: percent }));

  setColor = this.guard((input: RGB) => this.runChange({ kind: 'color', rgb: rgb(input.r, input.g, input.b) }));

  setWhite = this.guard((kelvin: number) => this.runChange({ kind: 'white', kelvin }));

  setSegments = this.guard((colors: (RGB | null)[]) =>
    this.runChange({ kind: 'segments', colors: colors.map((c) => (c ? rgb(c.r, c.g, c.b) : null)) }),
  );

  setSegmentBrightness = this.guard((segments: number[], percent: number) =>
    this.runChange({ kind: 'segmentBrightness', segments, value: percent }),
  );

  playScene = this.guard((scene: SceneRef) => this.runChange({ kind: 'scene', scene: { ...scene } }));

  setMusic = this.guard((options: MusicOptions) => this.runChange({ kind: 'music', music: { ...options } }));

  setGradient = this.guard((on: boolean) => this.runChange({ kind: 'gradient', on }));

  /** Every control and step: commits the change's optimistic look (applyChange) and sends it. */
  private async runChange(change: LampChange): Promise<void> {
    switch (change.kind) {
      case 'power':
        this.takeOver();
        this.commitChange(change);
        return this.send('power', (t) => t.power(change.on));
      case 'brightness': {
        const next = this.commitChange(change);
        return this.send('brightness', (t) => t.brightness(next.state.brightness));
      }
      case 'gradient':
        this.commitChange(change);
        return this.send('gradient', (t) => t.gradient(change.on));
      case 'segmentBrightness': {
        const { segments, value } = resolveSegmentBrightness(change, this.profile);
        if (segments.length === 0) return;
        this.takeOver();
        this.commitChange(change);
        for (const i of segments) this.unsentSegmentBrightness.set(i, value);
        return this.send('segmentBrightness', (t) => this.flushSegmentBrightness(t));
      }
      case 'segments': {
        const changes = change.colors.slice(0, this.profile.segments);
        if (!changes.some(Boolean)) return;
        changes.forEach((c, i) => c && this.unsentSegments.add(i));
        return this.show(change, null);
      }
      case 'color':
        return this.show(change, (t, s) => t.color(s.color ?? change.rgb));
      case 'white':
        return this.show(change, (t, s) => t.white(s.kelvin ?? change.kelvin));
      case 'scene':
        if (!isSceneCode(change.scene.code)) {
          this.showError(`Unknown scene ${change.scene.code}.`);
          return;
        }
        return this.show(change, (t, s) => t.scene(s.scene ?? change.scene));
      case 'music':
        if (!this.profile.musicModes.some((m) => m.id === change.music.mode)) {
          this.showError(`Unknown music mode ${change.music.mode}.`);
          return;
        }
        return this.show(change, (t, s) => t.music(s.music ?? change.music));
      case 'frame':
        return; // frames go through sendFrame
    }
  }

  /** The optimistic look after `change`, committed to the state (what the UI shows at once). */
  private commitChange(change: LampChange): LampLook {
    const next = applyChange(this.getLook(), change, this.profile);
    this.segmentBrightness = next.segmentBrightness;
    this.apply(next.state);
    return next;
  }

  admitFrame = (frame: Frame): Frame | null => {
    const { sent, color } = this.planFrame(frame);
    const after = applyChange(this.getLook(), { kind: 'frame', frame: sent, color }, this.profile);
    return this.admitLook(after, false) ? sent : null;
  };

  /** The frame sendFrame would send now: colors cut to the lamp, kelvin clamped, the brightness slider's rule applied. */
  private planFrame(frame: Frame): { sent: Frame; requested: number; color: RGB | null } {
    const { segments: count, brightness: range, kelvin: kelvinRange } = this.profile;
    const colors = frame.colors.slice(0, count);
    const uniform = uniformColor(colors);
    const kelvin =
      uniform && frame.kelvin != null ? clamp(Math.round(frame.kelvin), kelvinRange.min, kelvinRange.max) : null;
    const requested = clamp(Math.round(frame.brightness), range.min, range.max);
    // A program's brightness applies when it starts or changes; in between, the brightness slider wins.
    const brightness = this.programBrightness === requested ? this.state.brightness : requested;
    // A frame of mixed colors leaves the lamp's own whole color as it was (not a dropped look's).
    const color = kelvin !== null ? null : (uniform ?? this.sentColor);
    return { sent: { colors, brightness, kelvin }, requested, color };
  }

  /**
   * Whether the flash limiter admits the look the lamp is about to show (recorded if so): entering
   * a scene or music is an opaque full swing, anything else is judged by its whole-lamp level. With
   * `force` it is recorded regardless (the change goes to the lamp anyway).
   */
  private admitLook(after: LampLook, force: boolean): boolean {
    const t = monotonicNow();
    if (looksOpaque(after) && !looksOpaque(this.getLook())) return this.flashLimiter.admitOpaque(t, force);
    return this.flashLimiter.admitLevels(lookLevels(after, this.profile.segments), t, force);
  }

  sendFrame = this.guard(async (frame: Frame) => {
    const { sent: sentFrame, requested, color } = this.planFrame(frame);
    this.programBrightness = requested;
    const previous = this.lastFrame;
    const brightnessChanged = this.frameResync || sentFrame.brightness !== this.state.brightness;
    this.frameResync = false;
    this.lastFrame = sentFrame;
    this.replaceLook(null); // the frame repaints the whole lamp: looks and paints still waiting are moot
    if (brightnessChanged) this.dropPending('brightness'); // and its brightness is newer than the slider's
    const wasOff = !this.state.on;
    this.commitChange({ kind: 'frame', frame: sentFrame, color });
    const [, sent] = await Promise.all([
      wasOff ? this.send('power', (t) => t.power(true)) : undefined,
      this.exec((t) => {
        this.sentColor = color;
        return this.writeFrame(t, sentFrame, previous, brightnessChanged);
      }),
    ]);
    if (!sent) {
      // It may not have arrived: the next frame goes out in full, with the brightness the user kept.
      this.lastFrame = null;
      this.frameResync = true;
    }
  });

  run = this.guard(async (action: Action) => {
    // A top-level sequence or program (a favorite, the AI) takes over like a manual control does.
    if (action.kind === 'sequence' || action.kind === 'runProgram') this.cancelSequence();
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
    this.sentColor = this.state.color;
  });

  /** Wraps a public async method so it never rejects: anything unexpected is logged and shown. */
  private guard<A extends unknown[]>(fn: (...args: A) => Promise<void>): (...args: A) => Promise<void> {
    return async (...args) => {
      try {
        await fn(...args);
      } catch (e) {
        this.reportUnexpected(e);
      }
    };
  }

  /** A bug or malformed input: logged and shown, never thrown. */
  private reportUnexpected(e: unknown): void {
    const message = errorMessage(e);
    console.warn(`Lamp: ${message}`);
    this.showError(message);
  }

  /**
   * A manual control takes over: it stops a playing program, cancels a running sequence and tells the
   * takeover listeners. A sequence's own step only stops the program (it is not the user).
   */
  private takeOver(): void {
    this.stopProgram();
    this.cancelSequence();
  }

  /**
   * Color / white / scene / music (`look`), or a segment paint (null, its segments already in
   * unsentSegments): take over, show it, turn the lamp on if needed and queue it on the look lane.
   */
  private async show(change: LampChange, look: LookCommand | null): Promise<void> {
    this.takeOver();
    this.lastFrame = null;
    this.programBrightness = null;
    const wasOff = !this.state.on;
    const next = this.commitChange(change);
    if (look) this.replaceLook({ command: (t) => look(t, next.state), color: next.state.color });
    await Promise.all([
      wasOff ? this.send('power', (t) => t.power(true)) : undefined,
      this.enqueue('look', () => this.lookRound()),
    ]);
  }

  /** A new whole look (null: a frame painted the lamp): looks and paints still waiting are moot. */
  private replaceLook(look: PendingLook | null): void {
    this.pendingLook = look;
    this.unsentSegments.clear();
    this.lookVersion++;
  }

  /** One job on the look lane: the latest whole look, then every paint made since, never the other way round. */
  private async lookRound(): Promise<void> {
    const look = this.pendingLook;
    const painted = [...this.unsentSegments];
    if (!look && painted.length === 0) return;
    this.pendingLook = null;
    this.unsentSegments.clear();
    const version = this.lookVersion;
    const sent = await this.exec(async (t) => {
      if (look) {
        this.sentColor = look.color;
        await look.command(t);
      }
      // A frame or a newer look may have repainted the lamp meanwhile: these paints are moot then.
      if (painted.length > 0 && this.lookVersion === version) await this.paint(t, painted);
    });
    // The lamp may have missed the paints: they go out again once it answers (unless repainted).
    if (!sent && this.lookVersion === version) for (const i of painted) this.unsentSegments.add(i);
  }

  /** Sends the `indexes` segments in the colors the state shows now. */
  private async paint(t: LampTransport, indexes: number[]): Promise<void> {
    const current = this.state.segments ?? [];
    const colors = this.fill(null).map((_, i) => (indexes.includes(i) ? (current[i] ?? null) : null));
    const groups = groupSegmentColors(colors);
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

  /**
   * Sends a frame. Without streaming it can take two calls (brightness, colors): both are made at
   * once, so a look or paint made meanwhile can never land between them.
   */
  private async writeFrame(t: LampTransport, frame: Frame, previous: Frame | null, brightnessChanged: boolean) {
    if (t.capabilities.frameStreaming && t.frame) return t.frame(frame);
    const brightness = brightnessChanged ? t.brightness(frame.brightness) : undefined;
    await Promise.all([brightness, frameColors(t, frame, previous)]);
  }

  private async runStep(a: PrimitiveAction): Promise<void> {
    switch (a.kind) {
      case 'runProgram':
        return this.runProgram(a.programId, a.params);
      case 'stopProgram':
        runner?.stop();
        return;
      case 'wait':
        return sleep(clamp(a.ms, 0, MAX_WAIT_MS));
      default: {
        if (!CHANGE_STEP_KINDS.has(a.kind)) {
          this.showError(`Unknown action "${(a as { kind?: unknown }).kind}".`);
          return;
        }
        const change = resolveStep(a, this.profile, (message) => this.showError(message));
        if (change) await this.runChange(change);
      }
    }
  }

  /**
   * A sequence's own step: one that throws is reported on its own and the sequence goes on, and
   * while it runs (its synchronous part) it does not cancel its own sequence.
   */
  private runStepSafely = this.guard((step: PrimitiveAction) => {
    this.ownStep++;
    try {
      return this.runStep(step);
    } finally {
      this.ownStep--;
    }
  });

  private async runSequence(a: SequenceAction): Promise<void> {
    const sequence = new SequenceRun(); // the previous one was cancelled by run()
    this.sequence = sequence;
    const repeat = clamp(Math.round(a.repeat ?? 1), 1, MAX_REPEAT);
    let lastOutputAt: number | null = null;
    try {
      for (let i = 0; i < repeat; i++) {
        for (const step of a.steps) {
          if (sequence.cancelled) return;
          if (step.kind === 'wait') {
            await sequence.sleep(clamp(step.ms, 0, MAX_WAIT_MS));
            continue;
          }
          if (step.kind !== 'stopProgram') {
            // Photosensitivity: output steps start at least SEQUENCE_MIN_STEP_MS apart, and only
            // when the flash limiter lets the change through.
            const gap = lastOutputAt === null ? 0 : SEQUENCE_MIN_STEP_MS - (Date.now() - lastOutputAt);
            if (gap > 0) await sequence.sleep(Math.min(gap, SEQUENCE_MIN_STEP_MS));
            if (sequence.cancelled) return;
            await this.admitStep(step, sequence);
            if (sequence.cancelled) return;
            lastOutputAt = Date.now();
          }
          await this.runStepSafely(step);
        }
      }
    } finally {
      if (this.sequence === sequence) this.sequence = null;
    }
  }

  /**
   * Waits until the flash limiter admits what a sequence step would leave on the lamp (applyChange
   * of the look; nothing for runProgram, which the player judges frame by frame, or wait). A step
   * that stops the program does so before waiting, so the program's frames cannot keep the window
   * full. The wait is capped at windowMs + STEP_RETRY_MS: by then every earlier swing has left the
   * window unless a program's frames keep it full (a brightness or gradient step leaves the program
   * running), and a sequence must not stall behind a program; a step that runs at the deadline is
   * recorded all the same (nothing reaches the lamp unrecorded). Ends at once when cancelled.
   */
  private async admitStep(step: PrimitiveAction, sequence: SequenceRun): Promise<void> {
    let change: LampChange | null;
    try {
      change = resolveStep(step, this.profile);
    } catch {
      return; // a malformed step: nothing to judge, runStepSafely reports it
    }
    if (!change) return;
    const after = () => applyChange(this.getLook(), change, this.profile);
    if (this.admitLook(after(), false)) return;
    if (change.kind !== 'brightness' && change.kind !== 'gradient') this.stopProgram();
    const deadline = monotonicNow() + FLASH_RULE.windowMs + STEP_RETRY_MS;
    while (monotonicNow() < deadline) {
      await sequence.sleep(STEP_RETRY_MS);
      if (sequence.cancelled) return;
      if (this.admitLook(after(), false)) return;
    }
    this.admitLook(after(), true);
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

  private stopProgram(): void {
    if (runner?.isPlaying()) runner.stop();
  }

  /** Queues one transport call on its lane (see Lane). Never rejects. */
  private send(kind: LaneKind, command: Command): Promise<void> {
    return this.enqueue(kind, async () => {
      await this.exec(command);
    });
  }

  /** Runs `job` on its lane now, or keeps it as the lane's next job (replacing an older one). Never rejects. */
  private enqueue(kind: LaneKind, job: Job): Promise<void> {
    let lane = this.lanes.get(kind);
    if (!lane) {
      lane = { busy: false, next: null, waiters: [] };
      this.lanes.set(kind, lane);
    }
    if (lane.busy) {
      lane.next = job; // an older pending job is dropped: the latest wins
      const pending = lane;
      return new Promise((resolve) => pending.waiters.push(resolve));
    }
    lane.busy = true;
    return this.drain(lane, job);
  }

  /** Runs `job`, then hands the lane to the job that arrived meanwhile (without waiting for it). */
  private async drain(lane: Lane, job: Job): Promise<void> {
    try {
      await job();
    } catch (e) {
      this.reportUnexpected(e);
    } finally {
      const { next, waiters } = lane;
      lane.next = null;
      lane.waiters = [];
      if (next) {
        void this.drain(lane, next).then(() => waiters.forEach((resolve) => resolve()));
      } else {
        lane.busy = false;
        waiters.forEach((resolve) => resolve());
      }
    }
  }

  /** Drops the job still waiting on a lane (a newer call made it moot); its callers resolve now. */
  private dropPending(kind: LaneKind): void {
    const lane = this.lanes.get(kind);
    if (!lane) return;
    const { waiters } = lane;
    lane.next = null;
    lane.waiters = [];
    waiters.forEach((resolve) => resolve());
  }

  /** A new transport: jobs waiting for the old one are dropped, and its calls in flight no longer hold the lanes. */
  private releaseLanes(): void {
    for (const kind of this.lanes.keys()) this.dropPending(kind);
    this.lanes = new Map();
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
    // The lamp answers again: paints it missed go out now.
    if (this.unsentSegments.size > 0 && !this.lanes.get('look')?.busy) {
      void this.enqueue('look', () => this.lookRound());
    }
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
    notify(this.stateListeners, next);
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

/** Calls every listener; one that throws is logged and skipped, so it cannot break the others or a lane. */
function notify<T>(listeners: Set<(value: T) => void>, value: T): void {
  for (const fn of [...listeners]) {
    try {
      fn(value);
    } catch (e) {
      console.warn(`Lamp listener failed: ${errorMessage(e)}`);
    }
  }
}

/** The colors part of a frame without streaming: only what changed since `previous`, in one call (or none). */
function frameColors(t: LampTransport, frame: Frame, previous: Frame | null): Promise<void> | undefined {
  if (frame.kelvin != null) return previous?.kelvin !== frame.kelvin ? t.white(frame.kelvin) : undefined;
  // After a white frame the white LEDs are lit: every segment has to be sent again.
  const shown = previous?.kelvin == null ? previous?.colors : null;
  const uniform = uniformColor(frame.colors);
  if (uniform) return shown?.every((c) => equalRGB(c, uniform)) ? undefined : t.color(uniform);
  const groups = groupSegmentColors(frame.colors.map((c, i) => (shown && equalRGB(shown[i], c) ? null : c)));
  return groups.length > 0 ? t.segmentColors(groups) : undefined;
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
