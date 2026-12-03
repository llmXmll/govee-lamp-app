/**
 * The lamp service: the ONLY thing the UI, the AI executor and the player use to control the lamp.
 *
 * Rules (docs/ARCHITECTURE.md):
 * - Every control updates `LampState` optimistically first (the UI must feel instant), then calls
 *   the active transport. Errors land in `ConnectionStatus.error` and are logged; they never throw
 *   into UI handlers (every public method resolves, even on bad input).
 * - Manual controls stop a running animated program first (via the registered ProgramRunner) and
 *   cancel a running sequence, except brightness (and gradient).
 * - If the lamp is off, color / white / segment / scene / music commands turn it on first. A look or
 *   paint still waiting when the lamp is turned off is held, not sent (whether a write wakes an off
 *   lamp is unverified, DEVICE-CHECK L3), and goes out after the next power on; a new whole look, a
 *   frame or a new transport drops it.
 * - Rapid commands are coalesced per lane: one transport call in flight plus the latest pending
 *   one, so slider drags never queue up. Color, white, scene, music and segment paints share the
 *   look lane, in order: a paint never overtakes an older look, and a newer look or a frame
 *   replaces whatever is still waiting (a frame that changes the brightness also replaces a slider
 *   value still waiting). A call that hangs is given up on after a few seconds ("not responding")
 *   so its lane is not blocked for good.
 * - A sequence's output steps start at least SEQUENCE_MIN_STEP_MS apart, and each is judged by the
 *   lamp's flash limiter before it runs (photosensitivity; see flashLimiter). Every control and step
 *   is one LampChange (stepModel.ts): applyChange gives both the optimistic state and what is judged.
 *   A native program (scene/music at its brightness) is judged like any other change (playNative);
 *   manual controls are never delayed but are recorded, so the limiter's history stays true.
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
import { createSwitchableLamp, type SwitchableLamp } from '../hub/switchable';
import type { Action, ParamValue, PrimitiveAction, SequenceAction } from './actions';
import {
  applyChange,
  CHANGE_STEP_KINDS,
  isSceneCode,
  lookLevels,
  looksOpaque,
  nativeChanges,
  resolveSegmentBrightness,
  resolveStep,
  sameOpaqueLook,
  type LampChange,
  type LampLook,
  type NativeStart,
} from './stepModel';

export type ConnectionStatus = {
  kind: TransportKind | null;
  connected: boolean;
  connecting: boolean;
  error: string | null;
  /** Human detail, e.g. "192.168.1.42 over Wi-Fi". */
  detail: string | null;
};

/**
 * What `run` (and a ProgramRunner's play) resolves to: whether the action did what it asked. A failure
 * is bad input (an unknown colour, scene or program id, nothing left to change after clamping): the
 * reason is also shown in status.error, but the next successful call clears that, so a caller that
 * reports per action (the AI executor's chips) reads the outcome. Transport failures are not an
 * outcome: the lamp service retries and reports them in status.error on its own.
 */
export interface RunOutcome {
  ok: boolean;
  error?: string;
}

/** Implemented by the program player; lets `run({kind:'runProgram'})` work without an import cycle. */
export interface ProgramRunner {
  /** Resolves the outcome (an unknown id is ok:false "Program not found."); void counts as ok. */
  play(programId: string, params?: ParamValues): Promise<RunOutcome | void>;
  stop(): void;
  isPlaying(): boolean;
  /**
   * What a native program does to the lamp when it starts (its scene or music and its own
   * brightness), so a sequence can judge a runProgram step before it runs; null for any other
   * program or an unknown id.
   */
  nativeStart(programId: string, params?: ParamValues): NativeStart | null;
}

export interface LampService {
  readonly profile: LampProfile;
  /**
   * Replaces the profile (Lamp Lab measured the lamp: `applyCapabilities`). state.segments is cut or
   * padded with null to the new count and state subscribers are notified; from then on sendFrame and
   * setSegments cut to the new count.
   */
  setProfile(p: LampProfile): void;
  /**
   * Called with the new profile whenever it changes (setProfile; a remote backend's hub capabilities;
   * a switch of backend). Screens read the profile through useLampProfile, which subscribes here.
   */
  subscribeProfile(fn: (p: LampProfile) => void): () => void;
  /**
   * The lamp's one flash limiter (engine/flash.ts, FLASH_RULE), on the monotonicNow clock. The player
   * asks it through admitFrame for every frame it hands to sendFrame; the service asks it for a
   * sequence's output steps (the level the lamp state would show after the step, stepModel.ts;
   * entering a scene or music: an opaque full swing) before they run, delaying a step until it may go
   * (at most windowMs + 50 ms, then it runs recorded); while a step waits, the player's frames
   * that would add a swing are held so the window drains. Manual controls (top-level, from the UI)
   * are human-paced: never delayed, but recorded, so the next program or step is judged against the
   * lamp as it really is.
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
  /** Clamped to profile.kelvin. */
  setWhite(kelvin: number): Promise<void>;
  /** One entry per segment (index 0 = bottom); null = leave unchanged. Equal colors are grouped. */
  setSegments(colors: (RGB | null)[]): Promise<void>;
  setSegmentBrightness(segments: number[], percent: number): Promise<void>;
  playScene(scene: SceneRef): Promise<void>;
  setMusic(options: MusicOptions): Promise<void>;
  setGradient(on: boolean): Promise<void>;
  /**
   * Used by the player for a native program: its scene or music and/or its own brightness
   * (stepModel.ts nativeChanges: the brightness goes first). Judged by the flash limiter as the look
   * they leave and delayed while the window is full, like a frame (from a sequence's own runProgram
   * step the step was judged already); a newer look makes a waiting start moot. Does not take over:
   * the player stopped the previous program itself.
   */
  playNative(start: Partial<NativeStart>): Promise<void>;
  /**
   * Used by the player when it stops or starts a program: a native start still waiting for the flash
   * limiter (or not yet handed to the lamp) is moot from now on: nothing of it is sent or recorded.
   */
  cancelNative(): void;
  /**
   * Used by the player. transport.frame() when capabilities.frameStreaming, else a uniform frame
   * becomes color() (or white() when frame.kelvin), else only the segments that changed since the
   * last frame are sent with segmentColors(). Never stops the player; errors go to status.
   */
  sendFrame(frame: Frame): Promise<void>;
  /**
   * Executes any Action, including sequence (repeat, superseded by a newer sequence), runProgram,
   * stopProgram, wait. Never rejects; resolves the outcome (a sequence: its first failing step).
   */
  run(action: Action): Promise<RunOutcome>;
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

/** A step that resolves to no change (e.g. every segment index out of range): nothing was sent. */
const NOTHING_TO_CHANGE = 'Nothing to change.';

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
  /** What was still waiting when the lamp was turned off: sent after the next power on, unless repainted. */
  private heldLook: { look: PendingLook | null; painted: number[] } | null = null;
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
  /** Above 0 while a step or native start waits for the flash limiter: frames that would add a swing are held. */
  private waitingSteps = 0;
  /** Bumped by every whole look (a look, a frame, power, a native start): an older native start still waiting is moot. */
  private lookEpoch = 0;
  /** Per-segment brightness as sent (0-100), not part of LampState. */
  private segmentBrightness: number[];

  profile: LampProfile;

  constructor(profile: LampProfile) {
    this.profile = profile;
    this.segmentBrightness = Array.from({ length: profile.segments }, () => 100);
  }

  private profileListeners = new Set<(p: LampProfile) => void>();

  subscribeProfile = (fn: (p: LampProfile) => void): (() => void) => {
    this.profileListeners.add(fn);
    return () => {
      this.profileListeners.delete(fn);
    };
  };

  setProfile = (p: LampProfile): void => {
    const count = p.segments;
    this.profile = p;
    for (const fn of [...this.profileListeners]) fn(p);
    this.segmentBrightness = Array.from({ length: count }, (_, i) => this.segmentBrightness[i] ?? 100);
    this.lastFrame = null; // the next frame goes out in full
    const segments = this.state.segments;
    this.commit({
      ...this.state,
      segments: segments ? Array.from({ length: count }, (_, i) => segments[i] ?? null) : null,
    });
  };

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

  /**
   * Every control and step: commits the change's optimistic look (applyChange) and sends it. A
   * manual control (`record`) is never delayed but recorded in the flash limiter; a sequence's own
   * step was judged and recorded by admitStep before it ran.
   */
  private async runChange(change: LampChange, record = true): Promise<void> {
    switch (change.kind) {
      case 'power': {
        this.takeOver();
        this.lookEpoch++;
        if (!change.on) this.holdLook();
        // Restored now (not after the send), so an off tap meanwhile holds it again and a new look replaces it.
        const restored = change.on && this.restoreHeldLook();
        this.commitChange(change, record);
        await this.send('power', (t) => t.power(change.on));
        // The held look leaves only once the power command has: the power lane may still be busy with
        // an earlier off, and the look lane would otherwise hand the colour to an off lamp.
        if (restored) await this.enqueue('look', () => this.lookRound());
        return;
      }
      case 'brightness': {
        const next = this.commitChange(change, record);
        return this.send('brightness', (t) => t.brightness(next.state.brightness));
      }
      case 'gradient':
        this.commitChange(change, record);
        return this.send('gradient', (t) => t.gradient(change.on));
      case 'segmentBrightness': {
        const { segments, value } = resolveSegmentBrightness(change, this.profile);
        if (segments.length === 0) return;
        this.takeOver();
        this.commitChange(change, record);
        for (const i of segments) this.unsentSegmentBrightness.set(i, value);
        return this.send('segmentBrightness', (t) => this.flushSegmentBrightness(t));
      }
      case 'segments': {
        const changes = change.colors.slice(0, this.profile.segments);
        if (!changes.some(Boolean)) return;
        changes.forEach((c, i) => c && this.unsentSegments.add(i));
        return this.show(change, null, record);
      }
      case 'color':
        return this.show(change, (t, s) => t.color(s.color ?? change.rgb), record);
      case 'white':
        return this.show(change, (t, s) => t.white(s.kelvin ?? change.kelvin), record);
      case 'scene':
      case 'music':
        if (!this.canShow(change)) return;
        return this.show(change, lookCommandFor(change), record);
      case 'frame':
        return; // frames go through sendFrame
    }
  }

  /** Whether the lamp can take the scene or music (an unknown one is reported). */
  private canShow(change: Extract<LampChange, { kind: 'scene' } | { kind: 'music' }>): boolean {
    if (change.kind === 'scene' && !isSceneCode(change.scene.code)) {
      this.showError(`Unknown scene ${change.scene.code}.`);
      return false;
    }
    if (change.kind === 'music' && !this.profile.musicModes.some((m) => m.id === change.music.mode)) {
      this.showError(`Unknown music mode ${change.music.mode}.`);
      return false;
    }
    return true;
  }

  playNative = this.guard(async (start: Partial<NativeStart>) => {
    const changes = nativeChanges(start);
    if (start.native && !this.canShow(start.native)) return;
    if (changes.length === 0) return;
    // A whole new look makes an older native start still waiting moot; a brightness alone does not.
    const epoch = start.native ? ++this.lookEpoch : this.lookEpoch;
    const after = () => changes.reduce((look, c) => applyChange(look, c, this.profile), this.getLook());
    // From a sequence's own runProgram step (ownStep) admitStep judged and recorded the start already.
    if (this.ownStep === 0 && !this.admitLook(after(), false)) {
      if (!(await this.awaitLook(after, sleep, () => this.lookEpoch !== epoch))) return;
    }
    // Admitted (recorded) now: both parts are handed to their lanes at once, the brightness first, with
    // no await in between, so nothing of the start can land after a tap or a stop that comes later.
    const sends = changes.map((change) => {
      if (change.kind === 'brightness') {
        const next = this.commitChange(change, false);
        return this.send('brightness', (t) => t.brightness(next.state.brightness));
      }
      return change.kind === 'scene' || change.kind === 'music' ? this.show(change, lookCommandFor(change), false, false) : undefined;
    });
    await Promise.all(sends);
  });

  cancelNative = (): void => {
    this.lookEpoch++;
  };

  /**
   * The optimistic look after `change`, committed to the state (what the UI shows at once). With
   * `record` (a manual control: never delayed) the limiter records the change first, so its history
   * stays true; a judged change (a step, a frame, a native start) was recorded when it was admitted.
   */
  private commitChange(change: LampChange, record: boolean): LampLook {
    const next = applyChange(this.getLook(), change, this.profile);
    if (record) this.admitLook(next, true);
    this.segmentBrightness = next.segmentBrightness;
    this.apply(next.state);
    return next;
  }

  admitFrame = (frame: Frame): Frame | null => {
    const { sent, color } = this.planFrame(frame);
    const after = applyChange(this.getLook(), { kind: 'frame', frame: sent, color }, this.profile);
    // A step waiting for the limiter goes first: frames that would add a swing are held so the window drains.
    if (this.waitingSteps > 0 && this.flashLimiter.wouldSwing(lookLevels(after, this.profile.segments))) return null;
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
   * a scene or music (or another one) is an opaque full swing, the same scene or music at another
   * brightness is judged by that brightness and stays inside the look (the exit swing stays pending
   * for the change that leaves it), anything else by its whole-lamp level. With `force` it is
   * recorded regardless (the change goes to the lamp anyway).
   */
  private admitLook(after: LampLook, force: boolean): boolean {
    const t = monotonicNow();
    const current = this.getLook();
    if (looksOpaque(after)) {
      if (!sameOpaqueLook(current, after)) return this.flashLimiter.admitOpaque(after.state.brightness / 100, t, force);
      if (after.state.brightness === current.state.brightness) return true; // the look the lamp shows already
      return this.flashLimiter.admitLevels(lookLevels(after, this.profile.segments), t, force, { stillOpaque: true });
    }
    return this.flashLimiter.admitLevels(lookLevels(after, this.profile.segments), t, force);
  }

  sendFrame = this.guard(async (frame: Frame) => {
    const { sent: sentFrame, requested, color } = this.planFrame(frame);
    this.programBrightness = requested;
    const previous = this.lastFrame;
    const brightnessChanged = this.frameResync || sentFrame.brightness !== this.state.brightness;
    this.frameResync = false;
    this.lastFrame = sentFrame;
    this.lookEpoch++;
    this.replaceLook(null); // the frame repaints the whole lamp: looks and paints still waiting are moot
    if (brightnessChanged) this.dropPending('brightness'); // and its brightness is newer than the slider's
    const wasOff = !this.state.on;
    this.commitChange({ kind: 'frame', frame: sentFrame, color }, false); // judged by admitFrame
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

  run = async (action: Action): Promise<RunOutcome> => {
    try {
      // A top-level sequence or program (a favorite, the AI) takes over like a manual control does.
      if (action.kind === 'sequence' || action.kind === 'runProgram') this.cancelSequence();
      const error = action.kind === 'sequence' ? await this.runSequence(action) : await this.runStep(action);
      return error === null ? { ok: true } : { ok: false, error };
    } catch (e) {
      this.reportUnexpected(e);
      return { ok: false, error: errorMessage(e) };
    }
  };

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
   * unsentSegments): take over (unless it is the player's own native start), show it, turn the lamp
   * on if needed and queue it on the look lane.
   */
  private async show(change: LampChange, look: LookCommand | null, record: boolean, takeOver = true): Promise<void> {
    if (takeOver) this.takeOver();
    this.lookEpoch++;
    this.lastFrame = null;
    this.programBrightness = null;
    const wasOff = !this.state.on;
    const next = this.commitChange(change, record);
    if (look) this.replaceLook({ command: (t) => look(t, next.state), color: next.state.color });
    else this.restoreHeldLook(); // a paint on an off lamp: the held look goes out first, then the paint
    await Promise.all([
      wasOff ? this.send('power', (t) => t.power(true)) : undefined,
      this.enqueue('look', () => this.lookRound()),
    ]);
  }

  /** A new whole look (null: a frame painted the lamp): looks and paints still waiting (or held) are moot. */
  private replaceLook(look: PendingLook | null): void {
    this.pendingLook = look;
    this.heldLook = null;
    this.unsentSegments.clear();
    this.lookVersion++;
  }

  /**
   * The lamp is turned off: what the look lane has not sent yet is held, not sent (it would wake the
   * lamp, or be lost). lookVersion stays: a lookRound in flight was not repainted over.
   */
  private holdLook(): void {
    if (!this.pendingLook && this.unsentSegments.size === 0) return;
    this.heldLook = { look: this.pendingLook, painted: [...this.unsentSegments] };
    this.pendingLook = null;
    this.unsentSegments.clear();
  }

  /** Puts a held look back on the look lane (the lamp is turning on); true when there was one. */
  private restoreHeldLook(): boolean {
    const held = this.heldLook;
    if (!held) return false;
    this.heldLook = null;
    this.pendingLook = held.look;
    for (const i of held.painted) this.unsentSegments.add(i);
    return true;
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

  /**
   * Runs one step; `judged`: a sequence's own step, judged and recorded by admitStep (a top-level run
   * is a manual control). Resolves the error the step reported (also shown in status.error), or null.
   */
  private async runStep(a: PrimitiveAction, judged = false): Promise<string | null> {
    switch (a.kind) {
      case 'runProgram':
        return this.runProgram(a.programId, paramValues(a.params));
      case 'stopProgram':
        runner?.stop();
        return null;
      case 'wait':
        await sleep(clamp(a.ms, 0, MAX_WAIT_MS));
        return null;
      default: {
        if (!CHANGE_STEP_KINDS.has(a.kind)) {
          return this.stepError(`Unknown action "${(a as { kind?: unknown }).kind}".`);
        }
        let error: string | null = null;
        const change = resolveStep(a, this.profile, (message) => {
          error ??= message;
          this.showError(message);
        });
        if (!change) return error ?? this.stepError(NOTHING_TO_CHANGE);
        await this.runChange(change, !judged);
        return error;
      }
    }
  }

  /** Shows a step's error and gives it back, so the step resolves it. */
  private stepError(message: string): string {
    this.showError(message);
    return message;
  }

  /**
   * A sequence's own step: one that throws is reported on its own and the sequence goes on, and
   * while it runs (its synchronous part) it does not cancel its own sequence.
   */
  private async runStepSafely(step: PrimitiveAction): Promise<string | null> {
    this.ownStep++;
    try {
      return await this.runStep(step, true);
    } catch (e) {
      this.reportUnexpected(e);
      return errorMessage(e);
    } finally {
      this.ownStep--;
    }
  }

  /** Resolves the first step error (the sequence goes on after it), or null. */
  private async runSequence(a: SequenceAction): Promise<string | null> {
    const sequence = new SequenceRun(); // the previous one was cancelled by run()
    this.sequence = sequence;
    const repeat = clamp(Math.round(a.repeat ?? 1), 1, MAX_REPEAT);
    let lastOutputAt: number | null = null;
    let firstError: string | null = null;
    try {
      for (let i = 0; i < repeat; i++) {
        for (const step of a.steps) {
          if (sequence.cancelled) return firstError;
          if (step.kind === 'wait') {
            await sequence.sleep(clamp(step.ms, 0, MAX_WAIT_MS));
            continue;
          }
          if (step.kind !== 'stopProgram') {
            // Photosensitivity: output steps start at least SEQUENCE_MIN_STEP_MS apart, and only
            // when the flash limiter lets the change through.
            const gap = lastOutputAt === null ? 0 : SEQUENCE_MIN_STEP_MS - (Date.now() - lastOutputAt);
            if (gap > 0) await sequence.sleep(Math.min(gap, SEQUENCE_MIN_STEP_MS));
            if (sequence.cancelled) return firstError;
            await this.admitStep(step, sequence);
            if (sequence.cancelled) return firstError;
            lastOutputAt = Date.now();
          }
          const error = await this.runStepSafely(step);
          firstError ??= error;
        }
      }
      return firstError;
    } finally {
      if (this.sequence === sequence) this.sequence = null;
    }
  }

  /**
   * Waits until the flash limiter admits what a sequence step would leave on the lamp (applyChange
   * of the look; a runProgram of a native program: the scene or music at its brightness; nothing
   * for other programs, which the player judges frame by frame, or wait). A step that stops the
   * program does so before waiting. Ends at once when cancelled.
   */
  private async admitStep(step: PrimitiveAction, sequence: SequenceRun): Promise<void> {
    const changes = this.stepChanges(step);
    if (changes.length === 0) return;
    const after = () => changes.reduce((look, c) => applyChange(look, c, this.profile), this.getLook());
    if (this.admitLook(after(), false)) return;
    if (!changes.every((c) => c.kind === 'brightness' || c.kind === 'gradient')) this.stopProgram();
    await this.awaitLook(after, (ms) => sequence.sleep(ms), () => sequence.cancelled);
  }

  /** The changes a sequence step makes to the lamp (none for a malformed step: runStepSafely reports it). */
  private stepChanges(step: PrimitiveAction): LampChange[] {
    try {
      if (step.kind === 'runProgram') return nativeChanges(runner?.nativeStart(step.programId, paramValues(step.params)) ?? {});
      const change = resolveStep(step, this.profile);
      return change ? [change] : [];
    } catch {
      return [];
    }
  }

  /**
   * Retries every STEP_RETRY_MS until the limiter admits (and records) the look `after()` would
   * leave. The waiting look goes first: meanwhile the player's frames that would add a swing are
   * held (admitFrame), so the window drains and the look goes out within windowMs. The wait is
   * capped at windowMs + STEP_RETRY_MS (manual taps, never delayed, could keep the window full, and
   * a sequence must not stall behind the user): at the deadline the look is recorded regardless and
   * goes out, as the last resort (nothing reaches the lamp unrecorded). False when `cancelled()`
   * ended the wait.
   */
  private async awaitLook(
    after: () => LampLook,
    sleep: (ms: number) => Promise<void>,
    cancelled: () => boolean,
  ): Promise<boolean> {
    this.waitingSteps++;
    try {
      const deadline = monotonicNow() + FLASH_RULE.windowMs + STEP_RETRY_MS;
      while (monotonicNow() < deadline) {
        await sleep(STEP_RETRY_MS);
        if (cancelled()) return false;
        if (this.admitLook(after(), false)) return true;
      }
      this.admitLook(after(), true);
      return true;
    } finally {
      this.waitingSteps--;
    }
  }

  private async runProgram(programId: string, params: ParamValues): Promise<string | null> {
    if (!runner) return this.stepError('Programs are not available right now.');
    const outcome = await runner.play(programId, params);
    return outcome && !outcome.ok ? (outcome.error ?? 'The program did not start.') : null;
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
    // The lamp answers again: paints it missed go out now (once it is on: a write must not wake it).
    if (this.state.on && this.unsentSegments.size > 0 && !this.lanes.get('look')?.busy) {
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

/** The transport command for a scene or music look, given the state it was committed as. */
function lookCommandFor(change: Extract<LampChange, { kind: 'scene' } | { kind: 'music' }>): LookCommand {
  return change.kind === 'scene' ? (t, s) => t.scene(s.scene ?? change.scene) : (t, s) => t.music(s.music ?? change.music);
}

/** A runProgram step's params as the player takes them. */
function paramValues(params: ParamValue[] = []): ParamValues {
  const values: ParamValues = {};
  for (const { key, value } of params) values[key] = value;
  return values;
}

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

/** The direct-mode service: the iPhone's own transport. The local player drives this one. */
export const localLamp: LampService = createLampService();

/**
 * The lamp every screen, hook and the AI use: the local service, or the hub's (hub/switchable.ts,
 * swapped at runtime by hub mode) behind the same object.
 */
export const lamp: SwitchableLamp = createSwitchableLamp(localLamp);
