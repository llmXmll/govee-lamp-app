/**
 * The hub's lamp core: the one streamer to the lamp, on the Mac in plain Node. It wires the app's
 * pure pieces the way register.ts and player.ts wire the iPhone's singletons, with Node edges:
 * one LAN client over the given UDP socket, a store over the given storage, a lamp service whose
 * profile follows the store's capabilities, a player on Node timers registered as the service's
 * ProgramRunner. Browsers and the iPhone app become remotes of this; none of them streams.
 *
 * Connecting (`start()`):
 * - probe the lamp's IP. Nothing answers: status error "Lamp not found at <ip>.", try again every
 *   10 s (Review Focus 5).
 * - Before the first razer arm, ask the lamp's `status`. Armed by someone else (the iPhone app
 *   streams): status detail "The iPhone app is driving the lamp." and ask again every 5 s. No LAN
 *   transport exists meanwhile, so nothing can arm (a second arm blanks the real lamp). A lamp that
 *   does not answer `status` (unverified on the H8076, DEVICE-CHECK L7) counts as free.
 *   Armed while the marker file `<dataDir>/hub-armed` exists: that arm is this hub's previous run
 *   (it crashed or was killed mid-stream). One disarm, the arm settle, then on as normal.
 * - Then a LAN transport goes to the lamp service. The transport re-arms only after a 30 s rest
 *   (lan.ts), so switching programs keeps one arm.
 * While connected, a watchdog asks `status` every 30 s:
 * - the hub armed the lamp and the lamp says it is not armed (power cycle, unplugged): the stream is
 *   lost and the lamp ignores colour frames, so the transport is rebuilt and the next frame arms once.
 * - 3 checks in a row without a reply: the lamp is gone. Status "Lamp not found at <ip>." and the
 *   10 s reconnect loop. One check asks up to 3 times, 300 ms apart (a streaming lamp skips about
 *   4 in 10 replies), before it counts as unanswered. When the lamp answers again still armed by
 *   this run, the new transport streams on that arm: no disarm, no second arm, no blank.
 * The marker file exists from the moment the hub hands an arm to the socket until it disarms.
 * `release()` (hub.release: the iPhone app goes direct and drives the lamp itself): stops the player
 * and any sequence, drops the transport, sends one disarm when the hub armed the lamp (marker
 * cleared), then waits as if armed by someone else: status detail "The iPhone app is driving the
 * lamp.", a `status` check every 5 s, and only a lamp that answers "not armed" gets a transport
 * again: while released, an unanswered `status` counts as armed (a streaming lamp skips many
 * replies), unlike at start(), where it counts as free.
 * Meanwhile lamp and player calls answer as they do without a lamp: nothing arms.
 * `stop()` stops the player, disconnects, sends one disarm when the hub armed the lamp, removes the
 * marker and closes the socket. It restores nothing else: the lamp keeps the look it goes back to.
 */
import fs from 'node:fs';
import path from 'node:path';

import type { StoreApi, UseBoundStore } from 'zustand';
import type { StateStorage } from 'zustand/middleware';

import { BUILTIN_PROGRAMS } from '../../src/lib/engine/builtins';
import { monotonicNow } from '../../src/lib/engine/flash';
import { defaultParamValues } from '../../src/lib/engine/normalize';
import { createPlayer, createProgramRunner, findProgram, type Player } from '../../src/lib/engine/playerCore';
import type { ParamValues } from '../../src/lib/engine/program';
import { renderFrame } from '../../src/lib/engine/render';
import { applyCapabilities, RAZER_SMOOTH_MAX_HZ, type LampCapabilities } from '../../src/lib/govee/capabilities';
import { probeLamp } from '../../src/lib/govee/discovery';
import { createLanTransport, LAN_TRANSPORT_TIMING, type LanTransport } from '../../src/lib/govee/lan';
import { createLanClient, LAN_PORTS, type LanClient, type LanPorts } from '../../src/lib/govee/lanClient';
import { fromBase64, lan, parseStatusArmed, razerDisarm, type LanDatagram } from '../../src/lib/govee/packets';
import { H8076_PROFILE } from '../../src/lib/govee/profile';
import type { Frame } from '../../src/lib/govee/types';
import type { UdpSocket } from '../../src/lib/govee/udp';
import { createLampService, registerProgramRunner, type LampService, type RunOutcome } from '../../src/lib/lamp/service';
import { createAppStore, type AppStore } from '../../src/lib/store/storeCore';

export const HUB_LAMP_TIMING = {
  /** Between two connection attempts while nothing answers at the lamp's IP. */
  notFoundRetryMs: 10_000,
  /** Between two `status` checks while someone else has the lamp armed. */
  armedRetryMs: 5_000,
  /** The probe of the lamp's IP. */
  probeMs: 1500,
  /** The wait for the lamp's `status` reply. */
  statusMs: 1000,
  /** Between two watchdog `status` checks while connected. */
  watchdogMs: 30_000,
  /** Watchdog checks in a row without a reply before the lamp counts as gone. */
  watchdogMisses: 3,
  /** `status` requests in one check (or connect) before it counts as unanswered: a streaming lamp skips many replies. */
  statusAttempts: 3,
  /** Between two of those requests. */
  statusRetryMs: 300,
};

/** Where the hub notes that it has the lamp armed, so a restart after a crash knows the arm is its own. */
export interface ArmMarker {
  exists(): boolean;
  set(armed: boolean): void;
}

export const ARM_MARKER_FILE = 'hub-armed';

/** The marker as the file `<dataDir>/hub-armed`. */
export function fileArmMarker(dataDir: string): ArmMarker {
  const file = path.join(dataDir, ARM_MARKER_FILE);
  return {
    exists: () => fs.existsSync(file),
    set(armed) {
      try {
        if (armed) {
          fs.mkdirSync(dataDir, { recursive: true });
          fs.writeFileSync(file, `${new Date().toISOString()}\n`);
        } else fs.rmSync(file, { force: true });
      } catch (e) {
        console.error(`Lamp Studio hub: could not update ${file} (${e instanceof Error ? e.message : String(e)})`);
      }
    },
  };
}

/** The marker in memory only (no data dir): it does not survive a restart. */
export function memoryArmMarker(initial = false): ArmMarker {
  let armed = initial;
  return {
    exists: () => armed,
    set(next) {
      armed = next;
    },
  };
}

export const HUB_LAMP_COPY = {
  notFound: (ip: string) => `Lamp not found at ${ip}.`,
  armedElsewhere: 'The iPhone app is driving the lamp.',
  detail: (ip: string) => `${ip} over Wi-Fi`,
};

export interface HubTimers {
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
  setInterval: typeof setInterval;
  clearInterval: typeof clearInterval;
}

export interface HubLampOptions {
  lampIp: string;
  socket: UdpSocket;
  /** The data dir's storage (fileStorage.ts); null keeps the data in memory. */
  storage: StateStorage | null;
  /** The player's and the transport's clock. Default: monotonic for the player, Date.now for the transport. */
  now?: () => number;
  timers?: HubTimers;
  /** Where the lamp listens. Default LAN_PORTS; the tests point it at a fake lamp. */
  ports?: LanPorts;
  /** Overrides of HUB_LAMP_TIMING (tests). */
  timing?: Partial<typeof HUB_LAMP_TIMING>;
  /** The data dir: the arm marker lives there. */
  dataDir?: string;
  /** Overrides the arm marker (tests). Default: fileArmMarker(dataDir), else one in memory. */
  marker?: ArmMarker;
}

export interface HubLamp {
  lamp: LampService;
  player: Player;
  store: UseBoundStore<StoreApi<AppStore>>;
  /** Resolves after the first connection attempt, connected or not; retries keep running after it. */
  start(): Promise<void>;
  stop(): Promise<void>;
  /** The iPhone app takes the lamp over (see the header). Resolves once the disarm was sent. */
  release(): Promise<void>;
  playById(id: string, params?: ParamValues): Promise<RunOutcome>;
  /** Every frame the player shows (the lamp's look, also with no lamp connected). Returns unsubscribe. */
  onFrame(fn: (frame: Frame) => void): () => void;
}

/**
 * What the owner's real H8076A showed (Lamp Lab and the 60/120 fps videos): DreamView razer paints
 * its 14 ICs, and 40 frames a second on one clock looks best (RAZER_SMOOTH_MAX_HZ). The hub drives
 * that one lamp, so it starts from these rather than refusing to animate until someone runs Lamp Lab
 * or imports data. Razer alone opens the stream (lan.ts streamOpen: razer or ptReal).
 * ptReal over LAN is left unknown on purpose: on the real lamp a ptReal frame lights only 7 of the
 * 14 zones, and with ptReal confirmed solid colours and white go out as ptReal frames instead of
 * colorwc (lan.ts color/white, DEVICE-CHECK L10), lighting half the lamp.
 */
export const H8076A_MEASURED_CAPABILITIES = {
  razer: 'confirmed',
  icCount: 14,
  razerMaxHz: RAZER_SMOOTH_MAX_HZ,
} as const satisfies Partial<LampCapabilities>;

/**
 * Capabilities never measured (no Lamp Lab run, razer still unknown) take the H8076A's measured
 * values. A data dir saved with the earlier default (never measured, razer confirmed, 14 ICs, 40/s
 * and ptReal confirmed) gets ptReal back to unknown. Anything else measured or imported is returned
 * as it is (the same object).
 */
export function withMeasuredDefaults(caps: LampCapabilities): LampCapabilities {
  if (caps.measuredAt !== null) return caps;
  if (caps.razer === 'unknown') return { ...caps, ...H8076A_MEASURED_CAPABILITIES };
  const earlierDefault =
    caps.razer === H8076A_MEASURED_CAPABILITIES.razer &&
    caps.icCount === H8076A_MEASURED_CAPABILITIES.icCount &&
    caps.razerMaxHz === H8076A_MEASURED_CAPABILITIES.razerMaxHz &&
    caps.lanPtReal === 'confirmed';
  return earlierDefault ? { ...caps, lanPtReal: 'unknown' } : caps;
}

const NODE_TIMERS: HubTimers = { setTimeout, clearTimeout, setInterval, clearInterval };

/** 'arm', 'disarm' or null for a datagram that is not a razer arm or disarm. */
function razerSwitch(d: LanDatagram): 'arm' | 'disarm' | null {
  if (d.cmd !== 'razer' || typeof d.data.pt !== 'string') return null;
  const pt = fromBase64(d.data.pt);
  if (pt[0] !== 0xbb || pt[3] !== 0xb1) return null;
  return pt[4] ? 'arm' : 'disarm';
}

export function createHubLamp(o: HubLampOptions): HubLamp {
  const ip = o.lampIp;
  const timers = o.timers ?? NODE_TIMERS;
  const timing = { ...HUB_LAMP_TIMING, ...o.timing };
  const store: UseBoundStore<StoreApi<AppStore>> = o.storage ? createAppStore(o.storage) : createAppStore(null);
  const client = createLanClient(() => o.socket, o.ports ?? LAN_PORTS);
  // The file storage is synchronous, so the saved data is already loaded here.
  const startCaps = store.getState().capabilities;
  const caps = withMeasuredDefaults(startCaps);
  if (caps !== startCaps) store.getState().setCapabilities(caps);

  const marker = o.marker ?? (o.dataDir ? fileArmMarker(o.dataDir) : memoryArmMarker());
  /**
   * True from the moment an arm is handed to the client until a disarm is: stop() then disarms.
   * Only setArmedByHub changes it, and it keeps the marker file in step (the file is compared, not
   * the flag, so a marker left by an earlier run is cleared too).
   */
  let armedByHub = false;
  const setArmedByHub = (armed: boolean) => {
    armedByHub = armed;
    if (marker.exists() !== armed) marker.set(armed);
  };
  /**
   * The lamp is still armed by this hub from before the transport was rebuilt (it went quiet and
   * came back), and the new transport does not know it. While this is set:
   * - the transport's first arm is not sent, so the lamp does not blank (a second arm turns it dark
   *   until the next colour frame); its colour frames go out on the existing arm. From that arm on the
   *   transport's own bookkeeping is right (it believes it armed), so this clears.
   * - a look sent another way (colorwc, turn, ptReal: colour, white, power, scene, music) first sends a
   *   disarm, which the transport would not (it never armed), so the lamp does not stay stuck on the
   *   last frame. Brightness is not such a look: the channel survives it.
   */
  let resumeArm = false;
  /** Set by release(): until the lamp answers "not armed", it counts as armed by the iPhone app. */
  let released = false;
  const LOOKS_THAT_END_STREAM: readonly LanDatagram['cmd'][] = ['colorwc', 'turn', 'ptReal'];
  const watched: LanClient = {
    ...client,
    send(to, d, options) {
      const s = razerSwitch(d);
      if (s === 'arm' && resumeArm) {
        resumeArm = false;
        return Promise.resolve({ queuedMs: 0 });
      }
      if (s) {
        resumeArm = false;
        setArmedByHub(s === 'arm');
      } else if (resumeArm && LOOKS_THAT_END_STREAM.includes(d.cmd)) {
        resumeArm = false;
        setArmedByHub(false);
        void client.send(to, lan.razer(razerDisarm())).catch(() => undefined); // queued ahead of the look
      }
      return client.send(to, d, options);
    },
  };

  const profileFor = (caps: LampCapabilities) => applyCapabilities(H8076_PROFILE, caps);
  const lamp = createLampService(profileFor(store.getState().capabilities));
  store.subscribe((s, prev) => {
    if (s.capabilities !== prev.capabilities) lamp.setProfile(profileFor(s.capabilities));
  });

  const player = createPlayer({
    lamp,
    getMaxFps: () => store.getState().settings.engine.rateHz,
    onMaxFpsChange: (fn) =>
      store.subscribe((s, prev) => {
        if (s.settings.engine.rateHz !== prev.settings.engine.rateHz) fn();
      }),
    getEngine: () => store.getState().settings.engine,
    render: renderFrame,
    defaults: defaultParamValues,
    now: o.now ?? monotonicNow,
    setInterval: (fn, ms) => timers.setInterval(fn, ms),
    clearInterval: (handle) => timers.clearInterval(handle as ReturnType<typeof setInterval>),
    keepAwake: () => {}, // the Mac stays awake on its own terms
    onBackground: () => () => {}, // the hub has no background
  });
  const find = (id: string) => findProgram(id, [...store.getState().programs, ...BUILTIN_PROGRAMS]);
  const runner = createProgramRunner(player, find, lamp);
  registerProgramRunner(runner);

  let running = false;
  /** Bumped by start() and stop(): an attempt from an older run gives up. */
  let generation = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let watchdog: ReturnType<typeof setInterval> | null = null;
  let checking = false;
  let misses = 0;
  let transport: LanTransport | null = null;

  const sleep = (ms: number) => new Promise<void>((resolve) => timers.setTimeout(() => resolve(), ms));

  /** The lamp's `status` reply, asked up to statusAttempts times; null when none came. */
  async function askStatus(stale: () => boolean): Promise<LanDatagram | null> {
    for (let i = 0; i < timing.statusAttempts && !stale(); i++) {
      if (i > 0) await sleep(timing.statusRetryMs);
      const reply = await client.request(ip, lan.status(), timing.statusMs).catch(() => null);
      if (reply) return reply;
    }
    return null;
  }

  function retryIn(ms: number, gen: number) {
    if (retryTimer) timers.clearTimeout(retryTimer);
    retryTimer = timers.setTimeout(() => {
      retryTimer = null;
      void connect(gen);
    }, ms);
  }

  function stopWatchdog() {
    if (watchdog) timers.clearInterval(watchdog);
    watchdog = null;
  }

  function startWatchdog(gen: number) {
    stopWatchdog();
    misses = 0;
    watchdog = timers.setInterval(() => void check(gen), timing.watchdogMs);
  }

  /** A new LAN transport for the lamp service; false when it did not connect (a retry is scheduled). */
  async function attach(gen: number, stale: () => boolean): Promise<boolean> {
    const t = createLanTransport({
      ip,
      client: watched,
      caps: () => store.getState().capabilities,
      ...(o.now && { now: o.now }),
      setTimer: timers.setTimeout,
      clearTimer: timers.clearTimeout,
    });
    transport = t;
    await lamp.setTransport(t, HUB_LAMP_COPY.detail(ip));
    if (stale()) return false;
    if (lamp.getTransport() !== t || !lamp.getStatus().connected) {
      // e.g. another Govee model answered: its error stays in the status, and the hub keeps looking
      transport = null;
      retryIn(timing.notFoundRetryMs, gen);
      return false;
    }
    return true;
  }

  /** One connection attempt; schedules the next one itself when it did not connect. */
  async function connect(gen: number): Promise<void> {
    const stale = () => !running || gen !== generation;
    if (stale()) return;
    const found = await probeLamp(ip, timing.probeMs, { client: watched }).catch(() => null);
    if (stale()) return;
    if (!found) {
      lamp.setStatus({ kind: null, connected: false, connecting: false, error: HUB_LAMP_COPY.notFound(ip), detail: null });
      retryIn(timing.notFoundRetryMs, gen);
      return;
    }
    const status = await askStatus(stale);
    if (stale()) return;
    const armed = status ? parseStatusArmed(status) : null;
    if (released) {
      if (armed !== false) {
        lamp.setStatus({ kind: null, connected: false, connecting: false, error: null, detail: HUB_LAMP_COPY.armedElsewhere });
        retryIn(timing.armedRetryMs, gen);
        return;
      }
      released = false;
    }
    resumeArm = false;
    if (armed === false) setArmedByHub(false); // not armed (a power cycle, or it left the channel by itself)
    if (armed === true && armedByHub) {
      resumeArm = true; // this run's own arm survived the gap: stream on it
    } else if (armed === true) {
      if (!marker.exists()) {
        lamp.setStatus({ kind: null, connected: false, connecting: false, error: null, detail: HUB_LAMP_COPY.armedElsewhere });
        retryIn(timing.armedRetryMs, gen);
        return;
      }
      // this hub's own arm from before a restart: leave the channel once, then stream as normal
      await watched.send(ip, lan.razer(razerDisarm())).catch(() => undefined);
      await sleep(LAN_TRANSPORT_TIMING.armSettleMs);
      if (stale()) return;
    }
    if (await attach(gen, stale)) startWatchdog(gen);
  }

  /** The lamp stopped answering: drop the transport and look for it every 10 s. */
  async function lampGone(gen: number) {
    stopWatchdog();
    transport = null;
    await lamp.setTransport(null);
    if (!running || gen !== generation) return;
    lamp.setStatus({ kind: null, connected: false, connecting: false, error: HUB_LAMP_COPY.notFound(ip), detail: null });
    retryIn(timing.notFoundRetryMs, gen);
  }

  /** One watchdog round (see the header). */
  async function check(gen: number): Promise<void> {
    const stale = () => !running || gen !== generation;
    if (checking || stale()) return;
    checking = true;
    try {
      const reply = await askStatus(stale);
      if (stale()) return;
      if (!reply) {
        misses++;
        if (misses >= timing.watchdogMisses) await lampGone(gen);
        return;
      }
      misses = 0;
      if (armedByHub && parseStatusArmed(reply) === false) {
        // the lamp lost the stream (power cycle): a fresh transport arms again with the next frame
        setArmedByHub(false);
        resumeArm = false;
        await attach(gen, stale);
      }
    } finally {
      checking = false;
    }
  }

  return {
    lamp,
    player,
    store,

    async start() {
      if (running) return;
      running = true;
      released = false;
      generation++;
      await connect(generation);
    },

    async stop() {
      running = false;
      generation++;
      if (retryTimer) timers.clearTimeout(retryTimer);
      retryTimer = null;
      stopWatchdog();
      player.stop();
      const wasArmed = armedByHub;
      transport = null;
      await lamp.setTransport(null);
      if (wasArmed) await watched.send(ip, lan.razer(razerDisarm())).catch(() => undefined);
      setArmedByHub(false);
      resumeArm = false;
      await client.suspend();
    },

    async release() {
      if (!running) return;
      const gen = ++generation; // an attempt in flight gives up
      released = true;
      if (retryTimer) timers.clearTimeout(retryTimer);
      retryTimer = null;
      stopWatchdog();
      player.stop();
      lamp.cancelSequence();
      const wasArmed = armedByHub;
      transport = null;
      await lamp.setTransport(null);
      if (wasArmed) await watched.send(ip, lan.razer(razerDisarm())).catch(() => undefined);
      setArmedByHub(false);
      resumeArm = false;
      if (gen !== generation || !running) return;
      lamp.setStatus({ kind: null, connected: false, connecting: false, error: null, detail: HUB_LAMP_COPY.armedElsewhere });
      retryIn(timing.armedRetryMs, gen);
    },

    async playById(id, params) {
      return (await runner.play(id, params)) ?? { ok: true };
    },

    onFrame: (fn) => player.onFrame(fn),
  };
}
