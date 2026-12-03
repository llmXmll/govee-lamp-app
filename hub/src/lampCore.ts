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
 * - Then a LAN transport goes to the lamp service. The transport re-arms only after a 30 s rest
 *   (lan.ts), so switching programs keeps one arm.
 * `stop()` stops the player, disconnects, sends one disarm when the hub armed the lamp, and closes
 * the socket. It restores nothing else: the lamp keeps the look it goes back to.
 */
import type { StoreApi, UseBoundStore } from 'zustand';
import type { StateStorage } from 'zustand/middleware';

import { BUILTIN_PROGRAMS } from '../../src/lib/engine/builtins';
import { monotonicNow } from '../../src/lib/engine/flash';
import { defaultParamValues } from '../../src/lib/engine/normalize';
import { createPlayer, createProgramRunner, findProgram, type Player } from '../../src/lib/engine/playerCore';
import type { ParamValues } from '../../src/lib/engine/program';
import { renderFrame } from '../../src/lib/engine/render';
import { applyCapabilities, type LampCapabilities } from '../../src/lib/govee/capabilities';
import { probeLamp } from '../../src/lib/govee/discovery';
import { createLanTransport, type LanTransport } from '../../src/lib/govee/lan';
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
};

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
}

export interface HubLamp {
  lamp: LampService;
  player: Player;
  store: UseBoundStore<StoreApi<AppStore>>;
  /** Resolves after the first connection attempt, connected or not; retries keep running after it. */
  start(): Promise<void>;
  stop(): Promise<void>;
  playById(id: string, params?: ParamValues): Promise<RunOutcome>;
  /** Every frame the player shows (the lamp's look, also with no lamp connected). Returns unsubscribe. */
  onFrame(fn: (frame: Frame) => void): () => void;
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

  /** True from the moment an arm is handed to the client until a disarm is: stop() then disarms. */
  let armedByHub = false;
  const watched: LanClient = {
    ...client,
    send(to, d, options) {
      const s = razerSwitch(d);
      if (s) armedByHub = s === 'arm';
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
  let transport: LanTransport | null = null;

  function retryIn(ms: number, gen: number) {
    if (retryTimer) timers.clearTimeout(retryTimer);
    retryTimer = timers.setTimeout(() => {
      retryTimer = null;
      void connect(gen);
    }, ms);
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
    const status = await client.request(ip, lan.status(), timing.statusMs).catch(() => null);
    if (stale()) return;
    if (status && parseStatusArmed(status) === true) {
      lamp.setStatus({ kind: null, connected: false, connecting: false, error: null, detail: HUB_LAMP_COPY.armedElsewhere });
      retryIn(timing.armedRetryMs, gen);
      return;
    }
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
    if (stale()) return;
    if (lamp.getTransport() !== t || !lamp.getStatus().connected) {
      // e.g. another Govee model answered: its error stays in the status, and the hub keeps looking
      transport = null;
      retryIn(timing.notFoundRetryMs, gen);
    }
  }

  return {
    lamp,
    player,
    store,

    async start() {
      if (running) return;
      running = true;
      generation++;
      await connect(generation);
    },

    async stop() {
      running = false;
      generation++;
      if (retryTimer) timers.clearTimeout(retryTimer);
      retryTimer = null;
      player.stop();
      const wasArmed = armedByHub && transport !== null;
      transport = null;
      await lamp.setTransport(null);
      if (wasArmed) {
        armedByHub = false;
        await client.send(ip, lan.razer(razerDisarm())).catch(() => undefined);
      }
      await client.suspend();
    },

    async playById(id, params) {
      return (await runner.play(id, params)) ?? { ok: true };
    },

    onFrame: (fn) => player.onFrame(fn),
  };
}
