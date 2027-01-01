/**
 * A LampService that drives the lamp through the Mac hub (browser, or the iPhone app in hub mode).
 * The hub runs the real lamp service; this one mirrors it and forwards each control as a call.
 *
 * - Controls update the state optimistically first (stepModel applyChange, as the local service
 *   does) so the UI feels instant, then call `lamp.<method>` on the hub. The hub's `lamp` and
 *   `status` broadcasts (and each `welcome`, also after a reconnect) replace the mirrored state.
 * - A rejected call puts its message in status.error and resolves; nothing throws into the UI. The
 *   next call that succeeds clears an error set this way. `run` resolves the hub's RunOutcome, or
 *   `{ok:false, error}` when the call failed.
 * - While this client's call of a group (power, brightness, the look: colour/white/segments/scene/
 *   music, gradient) is in flight, and HOLD_MS after its result (hold.ts), hub `lamp` broadcasts
 *   leave that group's fields as shown; the other fields still apply. A welcome applies whole.
 *   The hub sends `lamp` only on change, so the last broadcast is kept and, when the hold ends
 *   (createHoldTimer, which retries if it fires early), its held-back fields apply.
 * - Takeover (the AI executor stops its turn): an `activity` from another client (the hub sends
 *   activity to everyone but the caller), and, like the local service, this client's own manual
 *   controls other than brightness and gradient, a top-level run of a sequence or runProgram, and
 *   cancelSequence().
 * - The profile is the hub's capabilities over `profile` (applyCapabilities), from the welcome and
 *   from `data` patches; setProfile replaces it until the next capabilities arrive. subscribeProfile
 *   hears each change (capabilities that change the profile, setProfile).
 * - getTransport() is a stand-in so screens can read capabilities (lanCapabilities of the hub's
 *   capabilities): kind 'lan', `remote: true`, stopStreaming() asks the hub to cancel a sequence (a failure goes to status.error),
 *   isConnected() is the mirrored status; every other method rejects `unsupported`. It has no raw().
 * - Only the hub streams and judges frames: admitFrame returns null, sendFrame, playNative and
 *   cancelNative do nothing (the remote player plays programs on the hub). setTransport does
 *   nothing (the hub owns the lamp's transport). setStatus merges into the mirrored status until
 *   the hub's next status.
 *
 * Pure: no React Native imports.
 */
import { rgb } from '../color';
import { createFlashLimiter } from '../engine/flash';
import { applyCapabilities, DEFAULT_CAPABILITIES, type LampCapabilities } from '../govee/capabilities';
import { lanCapabilities } from '../govee/lan';
import { LampError, type LampProfile, type LampState, type LampTransport } from '../govee/types';
import type { Action } from '../lamp/actions';
import { INITIAL_LAMP_STATE, INITIAL_STATUS, type ConnectionStatus, type LampService, type RunOutcome } from '../lamp/service';
import { applyChange, type LampChange, type LampLook } from '../lamp/stepModel';
import type { HubClient } from './client';
import { createHolds, createHoldTimer, DEFAULT_TIMERS } from './hold';
import type { HubMethod } from './protocol';

export type RemoteLamp = LampService & { dispose(): void };

const UNSUPPORTED = 'The lamp hub does that itself.';
const FAILED = 'The lamp hub could not do that.';

function message(e: unknown): string {
  return e instanceof Error && e.message ? e.message : FAILED;
}

function resized(values: number[], count: number): number[] {
  return Array.from({ length: count }, (_, i) => values[i] ?? 100);
}

export interface RemoteLampOptions {
  /** Clock for the hold after a call (tests). */
  now?(): number;
  /** Timer for the end of a hold (tests). Default setTimeout. */
  setTimer?(fn: () => void, ms: number): unknown;
  /** Clears a timer from setTimer (tests). Default clearTimeout. */
  clearTimer?(handle: unknown): void;
}

type Group = 'power' | 'brightness' | 'look' | 'gradient';
const GROUPS: Group[] = ['power', 'brightness', 'look', 'gradient'];

/** The state fields each group's controls set; held while this client's call of that group is in flight. */
const GROUP_FIELDS: Record<Group, (keyof LampState)[]> = {
  power: ['on'],
  brightness: ['brightness'],
  look: ['color', 'kelvin', 'segments', 'scene', 'music'],
  gradient: ['gradient'],
};

function groupOf(change: LampChange): Group | null {
  switch (change.kind) {
    case 'power':
      return 'power';
    case 'brightness':
      return 'brightness';
    case 'gradient':
      return 'gradient';
    case 'segmentBrightness':
      return null;
    default:
      return 'look';
  }
}

export function createRemoteLamp(c: HubClient, base: LampProfile, o: RemoteLampOptions = {}): RemoteLamp {
  const holds = createHolds<Group>(o.now);
  let caps: LampCapabilities = DEFAULT_CAPABILITIES;
  let profile = applyCapabilities(base, caps);
  let look: LampLook = { state: INITIAL_LAMP_STATE, segmentBrightness: resized([], profile.segments) };
  let status: ConnectionStatus = INITIAL_STATUS;
  /** The error this client put in status (a failed call), cleared by the next call that works. */
  let ownError: string | null = null;
  let transport: LampTransport | null = null;
  /** The hub's state as last broadcast; some of its fields were held back by a hold when heldBack. */
  let hubLamp: LampState | null = null;
  let heldBack = false;
  const stateSubs = new Set<(s: LampState) => void>();
  const statusSubs = new Set<(s: ConnectionStatus) => void>();
  const takeoverSubs = new Set<() => void>();
  const profileSubs = new Set<(p: LampProfile) => void>();
  const flashLimiter = createFlashLimiter();

  const setLook = (next: LampLook) => {
    look = next;
    for (const fn of [...stateSubs]) fn(look.state);
  };
  const setState = (state: LampState) => setLook({ state, segmentBrightness: resized(look.segmentBrightness, profile.segments) });
  const setStatus = (next: ConnectionStatus) => {
    status = next;
    for (const fn of [...statusSubs]) fn(status);
  };
  const takeOver = () => {
    for (const fn of [...takeoverSubs]) fn();
  };
  const setProfile = (next: LampProfile) => {
    const changed = JSON.stringify(next) !== JSON.stringify(profile);
    profile = next;
    if (changed) for (const fn of [...profileSubs]) fn(profile);
  };
  const setCaps = (next: LampCapabilities) => {
    caps = next;
    transport = null;
    setProfile(applyCapabilities(base, caps));
  };

  const fail = (e: unknown) => {
    ownError = message(e);
    setStatus({ ...status, error: ownError });
  };
  const succeeded = () => {
    if (ownError !== null && status.error === ownError) setStatus({ ...status, error: null });
    ownError = null;
  };

  /** Calls the hub; resolves the value, or undefined after putting the error in status. */
  async function call<T>(method: HubMethod, args: unknown[], group: Group | null = null): Promise<T | undefined> {
    try {
      const sent = c.call<T>(method, ...args);
      const value = await (group ? holds.track(group, sent) : sent);
      succeeded();
      return value;
    } catch (e) {
      fail(e);
      return undefined;
    } finally {
      if (group) holdTimer.schedule();
    }
  }

  /** A control: optimistic look, takeover where the local service takes over, then the hub call. */
  async function control(change: LampChange, method: HubMethod, ...args: unknown[]): Promise<void> {
    if (change.kind !== 'brightness' && change.kind !== 'gradient') takeOver();
    const next = applyChange(look, change, profile);
    setLook({ ...next, state: { ...next.state, updatedAt: Date.now(), source: 'optimistic' } });
    await call(method, args, groupOf(change));
  }

  /** A hub state with the fields of every held group kept as this client shows them. */
  function unheld(incoming: LampState): LampState {
    const next = { ...incoming };
    for (const group of GROUPS) {
      if (!holds.held(group)) continue;
      for (const field of GROUP_FIELDS[group]) Object.assign(next, { [field]: look.state[field] });
    }
    return next;
  }

  const anyHeld = () => GROUPS.some((g) => holds.held(g));
  const fromHub = (incoming: LampState) => {
    hubLamp = incoming;
    heldBack = anyHeld();
    setState(unheld(incoming));
  };
  /** After a hold: the last broadcast, with the fields of groups no longer held. */
  const afterHold = () => {
    if (!heldBack || hubLamp === null) return;
    fromHub(hubLamp);
  };
  const holdTimer = createHoldTimer(() => Math.max(0, ...GROUPS.map((g) => holds.remaining(g))), afterHold, {
    setTimer: o.setTimer ?? DEFAULT_TIMERS.setTimer,
    clearTimer: o.clearTimer ?? (o.setTimer ? () => {} : DEFAULT_TIMERS.clearTimer),
  });

  const unsupported = () => Promise.reject(new LampError(UNSUPPORTED, 'unsupported'));

  function makeTransport(): LampTransport {
    const t = {
      kind: 'lan',
      remote: true,
      capabilities: lanCapabilities(caps, null),
      connect: unsupported,
      disconnect: unsupported,
      isConnected: () => status.connected,
      power: unsupported,
      brightness: unsupported,
      color: unsupported,
      white: unsupported,
      segmentColors: unsupported,
      segmentBrightness: unsupported,
      scene: unsupported,
      music: unsupported,
      gradient: unsupported,
      queryState: unsupported,
      stopStreaming: () => call<void>('lamp.cancelSequence', []).then(() => undefined),
    };
    return t as LampTransport;
  }

  const offs = [
    c.on('welcome', (m) => {
      setCaps(m.data.capabilities);
      ownError = null;
      holds.clear();
      hubLamp = m.lamp;
      heldBack = false;
      setState(m.lamp);
      setStatus(m.status);
    }),
    c.on('lamp', (m) => fromHub(m.state)),
    c.on('status', (m) => setStatus(m.status)),
    c.on('data', (m) => {
      if (m.patch.capabilities) setCaps(m.patch.capabilities);
    }),
    c.on('activity', () => takeOver()),
  ];

  return {
    get profile() {
      return profile;
    },
    setProfile(p) {
      setProfile(p);
      setState(look.state);
    },
    subscribeProfile(fn) {
      profileSubs.add(fn);
      return () => {
        profileSubs.delete(fn);
      };
    },
    flashLimiter,
    getLook: () => look,
    admitFrame: () => null,
    getState: () => look.state,
    subscribe(fn) {
      stateSubs.add(fn);
      return () => {
        stateSubs.delete(fn);
      };
    },
    getStatus: () => status,
    subscribeStatus(fn) {
      statusSubs.add(fn);
      return () => {
        statusSubs.delete(fn);
      };
    },
    getTransport: () => (transport ??= makeTransport()),
    setTransport: async () => {},
    setStatus: (patch) => setStatus({ ...status, ...patch }),
    power: (on) => control({ kind: 'power', on }, 'lamp.power', on),
    setBrightness: (percent) => control({ kind: 'brightness', value: percent }, 'lamp.setBrightness', percent),
    setColor(input) {
      const c = rgb(input.r, input.g, input.b);
      return control({ kind: 'color', rgb: c }, 'lamp.setColor', c);
    },
    setWhite: (kelvin) => control({ kind: 'white', kelvin }, 'lamp.setWhite', kelvin),
    setSegments(colors) {
      const clean = colors.map((x) => (x ? rgb(x.r, x.g, x.b) : null));
      return control({ kind: 'segments', colors: clean }, 'lamp.setSegments', clean);
    },
    setSegmentBrightness: (segments, percent) =>
      control({ kind: 'segmentBrightness', segments, value: percent }, 'lamp.setSegmentBrightness', segments, percent),
    playScene: (scene) => control({ kind: 'scene', scene: { ...scene } }, 'lamp.playScene', scene),
    setMusic: (options) => control({ kind: 'music', music: { ...options } }, 'lamp.setMusic', options),
    setGradient: (on) => control({ kind: 'gradient', on }, 'lamp.setGradient', on),
    playNative: async () => {},
    cancelNative: () => {},
    sendFrame: async () => {},
    async run(action: Action): Promise<RunOutcome> {
      if (action.kind === 'sequence' || action.kind === 'runProgram') takeOver();
      try {
        const outcome = await c.call<RunOutcome | undefined>('lamp.run', action);
        succeeded();
        return outcome ?? { ok: true };
      } catch (e) {
        fail(e);
        return { ok: false, error: message(e) };
      }
    },
    refresh: () => call<void>('lamp.refresh', []).then(() => undefined),
    cancelSequence() {
      takeOver();
      void call<void>('lamp.cancelSequence', []);
    },
    subscribeTakeover(fn) {
      takeoverSubs.add(fn);
      return () => {
        takeoverSubs.delete(fn);
      };
    },
    dispose() {
      holdTimer.dispose();
      offs.forEach((off) => off());
    },
  };
}
