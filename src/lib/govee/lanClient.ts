/**
 * The LAN client: one paced FIFO queue per lamp IP over the app's single UDP socket
 * (PROTOCOL.md §2; plan Global Constraints "One UDP socket per app" and "Pacing per lamp").
 *
 * - The socket and the clock are injected (`makeSocket`, `setTimeout`/`Date.now`): this module is
 *   pure, with no react-native, expo or store imports, and runs in jest with fake timers.
 * - Per IP, datagrams leave in call order with at least `gapMs` between hand-offs to the socket;
 *   consecutive `ptReal` wait `pacing.ptRealGapMs` (default 50, never below 16) and consecutive
 *   `razer` frames `pacing.razerGapMs` (default `gapMs`, never below 8); the datagram after
 *   a `turn` on waits `pacing.afterTurnOnMs` (default 1000) of that `turn` call. Different IPs are
 *   not paced against each other.
 * - One scan (`lan.scan()` to <ip>:4001) precedes the first command to an IP after every socket
 *   (re)open.  // DEVICE-CHECK L4
 * - Every call settles within `callTimeoutMs`: a datagram still queued, or handed to a socket whose
 *   send never settles, rejects `timeout`; `request`/`probe` resolve null by then at the latest.
 * - Replies carry no id: `request` and `probe` match by source address and `cmd`. Datagrams that
 *   do not decode are dropped silently (Review Focus 6).
 * - Local Network permission refused (`LOCAL_NETWORK_DENIED`) rejects `permission_denied` with one
 *   sentence on what to allow, closes the socket, and the next send rebuilds it (Review Focus 2).
 * - A socket that says it is `CLOSED` (iOS took it while the app was suspended, or its receive loop
 *   died) is dropped: that datagram rejects `unreachable` and the next send opens a fresh socket.
 * - `suspend()` (app backgrounded) closes the socket and rejects what is queued; the next send
 *   reopens and the lamp gets its scan first (Review Focus 3).
 */
import { decodeLan, encodeLan, lan, parseScanReply, type LanDatagram } from './packets';
import { LampError, type DiscoveredLamp } from './types';
import type { UdpMessage, UdpSocket } from './udp';

export const LAN_PORTS = { scan: 4001, listen: 4002, command: 4003 } as const;

export const LAN_TIMING = {
  /** Between two datagrams to one lamp. */
  gapMs: 20,
  /** Between two consecutive ptReal datagrams to one lamp (20 Hz) unless pacing says otherwise. */
  ptRealGapMs: 50,
  /** Floor of the ptReal gap, whatever pacing asks. */
  minPtRealGapMs: 16,
  /** Floor of the gap between two `razer` datagrams (one frame is one small datagram; §2.5: any gap of 1 ms or more lost nothing). */
  minRazerGapMs: 8,
  /** After `turn` 1 before the next datagram to that lamp (§2.4.1). DEVICE-CHECK L3 */
  afterTurnOnMs: 1000,
  /** Every call settles or rejects by then. */
  callTimeoutMs: 5000,
  /** A probe resends its scan once, here. */
  probeResendMs: 500,
  /** A probe gives up here. */
  probeTimeoutMs: 1500,
};

export interface SendReceipt {
  /** Time from the call to the hand-off to the socket, ms. */
  queuedMs: number;
}

export interface LanPacing {
  /** Gap before this ptReal when the previous datagram to the lamp was a ptReal (capabilities). */
  ptRealGapMs?: number;
  /** Gap before this `razer` datagram when the previous datagram to the lamp was a `razer` too (default gapMs, never below 8). */
  razerGapMs?: number;
  /** On a `turn` on call: how long the lamp needs to wake before the next datagram (capabilities.wakeMs). */
  afterTurnOnMs?: number;
}

export interface SendOptions {
  /** Default LAN_PORTS.command. */
  port?: number;
  /** Lets `cancel(owner)` drop this datagram while it is still queued. */
  owner?: object;
  pacing?: LanPacing;
}

export interface LanClient {
  /** Queues one datagram; resolves when the socket took it, rejects LampError. */
  send(ip: string, d: LanDatagram, o?: SendOptions): Promise<SendReceipt>;
  /** Sends `d` and resolves the first reply from `ip` with the same cmd, or null `timeoutMs` after the datagram left. */
  request(ip: string, d: LanDatagram, timeoutMs: number): Promise<LanDatagram | null>;
  /** Unicast scan to ip:4001, resent once at 500 ms; the parsed reply or null at `timeoutMs` (default 1500). */
  probe(ip: string, timeoutMs?: number): Promise<DiscoveredLamp | null>;
  /** Every decoded datagram that arrives on 4002, with its source address. Returns the unsubscribe function. */
  listen(fn: (d: LanDatagram, from: string) => void): () => void;
  /** Rejects that owner's still-queued datagrams with unreachable "Disconnected.". */
  cancel(owner: object): void;
  /** Datagrams queued for that ip, not yet handed to the socket. */
  pending(ip: string): number;
  /** Closes the socket and rejects every queued datagram; the next send reopens. */
  suspend(): Promise<void>;
}

const MESSAGES = {
  timeout: 'The lamp did not take the command in time.',
  permission_denied:
    'Lamp Studio needs Local Network access. Allow it in Settings > Privacy & Security > Local Network, then try again.',
  native_module_missing: 'Wi-Fi control needs the phone app, not the browser.',
  unreachable: 'The lamp could not be reached over Wi-Fi.',
  disconnected: 'Disconnected.',
  notUnicast: (ip: string) => `Refusing to send to ${ip}: not a lamp address.`,
};

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/**
 * The same rule as udp.ts `isUnicastTarget`, kept here so the client refuses a broadcast,
 * multicast, subnet or malformed target before any socket (udp.ts imports react-native).
 */
function isUnicastIp(ip: string): boolean {
  const m = IPV4.exec(ip);
  if (!m) return false;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return false;
  return parts[0]! < 224 && parts[3] !== 0 && parts[3] !== 255;
}

/** A socket failure to the error the UI explains; LampErrors pass through. */
function toLampError(e: unknown): LampError {
  if (e instanceof LampError) return e;
  const code = (e as { code?: unknown } | null)?.code;
  if (code === 'LOCAL_NETWORK_DENIED') return new LampError(MESSAGES.permission_denied, 'permission_denied');
  return new LampError(MESSAGES.unreachable, 'unreachable');
}


interface Entry {
  bytes: Uint8Array;
  cmd: LanDatagram['cmd'];
  port: number;
  isPtReal: boolean;
  isTurnOn: boolean;
  pacing: LanPacing;
  owner: object | undefined;
  calledAt: number;
  deadline: ReturnType<typeof setTimeout>;
  settled: boolean;
  resolve(r: SendReceipt): void;
  reject(e: LampError): void;
}

interface IpState {
  queue: Entry[];
  pumping: boolean;
  /** When the last datagram to this ip was handed to the socket; null before the first. */
  lastSentAt: number | null;
  lastWasPtReal: boolean;
  lastWasRazer: boolean;
  /** The gap the last datagram demands after itself (a turn on: its afterTurnOnMs), else 0. */
  gapAfterLast: number;
  /** Ends the pump's current gap sleep early (the head entry left the queue). */
  wake: (() => void) | null;
}

/** Sleeps `ms`, or until `wake(s)` is called. */
function sleepOrWake(s: IpState, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      s.wake = null;
      resolve();
    }, ms);
    s.wake = () => {
      clearTimeout(timer);
      s.wake = null;
      resolve();
    };
  });
}

interface Waiter {
  ip: string;
  cmd: LanDatagram['cmd'];
  onReply(d: LanDatagram, from: string): void;
}

export function createLanClient(makeSocket: () => UdpSocket | null): LanClient {
  let socket: UdpSocket | null = null;
  let opening: Promise<UdpSocket> | null = null;
  let unsubscribe: (() => void) | null = null;
  /** IPs that got their scan since this socket opened. */
  const scanned = new Set<string>();
  const ips = new Map<string, IpState>();
  const waiters = new Set<Waiter>();
  const listeners = new Set<(d: LanDatagram, from: string) => void>();
  /** One datagram and one reply per (ip, cmd) while a request is in flight. */
  const inflightRequests = new Map<string, Promise<LanDatagram | null>>();

  const stateFor = (ip: string): IpState => {
    let s = ips.get(ip);
    if (!s) {
      s = { queue: [], pumping: false, lastSentAt: null, lastWasPtReal: false, lastWasRazer: false, gapAfterLast: 0, wake: null };
      ips.set(ip, s);
    }
    return s;
  };

  const onMessage = (m: UdpMessage) => {
    const d = decodeLan(m.data);
    if (!d) return;
    for (const w of [...waiters]) if (w.ip === m.host && w.cmd === d.cmd) w.onReply(d, m.host);
    for (const fn of [...listeners]) fn(d, m.host);
  };

  const dropSocket = (): Promise<void> => {
    const s = socket;
    socket = null;
    scanned.clear();
    unsubscribe?.();
    unsubscribe = null;
    return s ? s.close().catch(() => undefined) : Promise.resolve();
  };

  async function openSocket(): Promise<UdpSocket> {
    const s = makeSocket();
    if (!s) throw new LampError(MESSAGES.native_module_missing, 'native_module_missing');
    try {
      await s.open();
    } catch (e) {
      throw toLampError(e);
    }
    socket = s;
    scanned.clear();
    unsubscribe = s.onMessage(onMessage);
    return s;
  }

  /** The open socket, opening it once for everybody who asks while it opens. */
  const ensureSocket = (): Promise<UdpSocket> => {
    if (socket) return Promise.resolve(socket);
    if (!opening) {
      opening = openSocket().finally(() => {
        opening = null;
      });
    }
    return opening;
  };

  const settle = (e: Entry) => {
    e.settled = true;
    clearTimeout(e.deadline);
  };

  const rejectEntry = (e: Entry, err: LampError) => {
    if (e.settled) return;
    settle(e);
    e.reject(err);
  };

  /** Removes queued entries; the pump wakes when its head left so the next one is not held by the old gap. */
  const dequeue = (s: IpState, drop: (e: Entry) => boolean): Entry[] => {
    const head = s.queue[0];
    const removed = s.queue.filter(drop);
    if (removed.length === 0) return removed;
    s.queue = s.queue.filter((e) => !drop(e));
    if (head && removed.includes(head)) s.wake?.();
    return removed;
  };

  /** Rejects every queued datagram of every ip. */
  const flushAll = (err: LampError) => {
    for (const s of ips.values()) for (const e of dequeue(s, () => true)) rejectEntry(e, err);
  };

  /**
   * A hand-off whose socket promise rejected: permission refused tears the socket down for everyone;
   * a socket that is closed underneath us is dropped, so the next datagram opens a new one.
   */
  const onSendFailure = (err: unknown, entry: Entry | null, sock: UdpSocket) => {
    const mapped = toLampError(err);
    if (entry) rejectEntry(entry, mapped);
    if (mapped.code === 'permission_denied') {
      void dropSocket();
      flushAll(mapped);
    } else if ((err as { code?: unknown } | null)?.code === 'CLOSED' && socket === sock) {
      void dropSocket();
    }
  };

  interface HandOff {
    bytes: Uint8Array;
    port: number;
    /** The caller's entry; null for the scan the client inserts itself. */
    entry: Entry | null;
    isPtReal: boolean;
    isRazer: boolean;
    /** What the next datagram to this ip must wait after this one (a turn on: its afterTurnOnMs). */
    gapAfter: number;
  }

  /** Hands one datagram to the socket without waiting for it; the entry's deadline bounds a send that never settles. */
  const handOff = (s: IpState, sock: UdpSocket, ip: string, h: HandOff) => {
    const now = Date.now();
    s.lastSentAt = now;
    s.lastWasPtReal = h.isPtReal;
    s.lastWasRazer = h.isRazer;
    s.gapAfterLast = h.gapAfter;
    sock.send(h.bytes, ip, h.port).then(
      () => {
        if (!h.entry || h.entry.settled) return;
        settle(h.entry);
        h.entry.resolve({ queuedMs: now - h.entry.calledAt });
      },
      (e) => onSendFailure(e, h.entry, sock),
    );
  };

  const gapBefore = (s: IpState, e: Entry): number => {
    let gap = LAN_TIMING.gapMs;
    if (s.lastWasPtReal && e.isPtReal) {
      gap = Math.max(LAN_TIMING.minPtRealGapMs, e.pacing.ptRealGapMs ?? LAN_TIMING.ptRealGapMs);
    } else if (s.lastWasRazer && e.cmd === 'razer') {
      gap = Math.max(LAN_TIMING.minRazerGapMs, e.pacing.razerGapMs ?? LAN_TIMING.gapMs);
    }
    return Math.max(gap, s.gapAfterLast);
  };

  async function pump(ip: string): Promise<void> {
    const s = stateFor(ip);
    if (s.pumping) return;
    s.pumping = true;
    try {
      while (s.queue.length > 0) {
        const entry = s.queue[0]!;
        let sock: UdpSocket;
        try {
          sock = await ensureSocket();
        } catch (e) {
          flushAll(toLampError(e));
          break;
        }
        if (entry.settled || s.queue[0] !== entry) continue;
        const waitMs = s.lastSentAt === null ? 0 : s.lastSentAt + gapBefore(s, entry) - Date.now();
        if (waitMs > 0) {
          await sleepOrWake(s, waitMs);
          continue; // re-check the head, the socket and the gap after the sleep
        }
        if (socket !== sock) continue;
        const needsScan = entry.port === LAN_PORTS.command && entry.cmd !== 'scan' && !scanned.has(ip);
        if (needsScan) {
          scanned.add(ip);
          handOff(s, sock, ip, { bytes: encodeLan(lan.scan()), port: LAN_PORTS.scan, entry: null, isPtReal: false, isRazer: false, gapAfter: 0 });
          continue; // the entry stays at the head and leaves gapMs later
        }
        s.queue.shift();
        if (entry.cmd === 'scan') scanned.add(ip);
        const gapAfter = entry.isTurnOn ? (entry.pacing.afterTurnOnMs ?? LAN_TIMING.afterTurnOnMs) : 0;
        handOff(s, sock, ip, { bytes: entry.bytes, port: entry.port, entry, isPtReal: entry.isPtReal, isRazer: entry.cmd === 'razer', gapAfter });
      }
    } finally {
      s.pumping = false;
    }
  }

  function send(ip: string, d: LanDatagram, o: SendOptions = {}): Promise<SendReceipt> {
    if (!isUnicastIp(ip)) return Promise.reject(new LampError(MESSAGES.notUnicast(ip), 'unsupported'));
    const s = stateFor(ip);
    return new Promise<SendReceipt>((resolve, reject) => {
      const entry: Entry = {
        bytes: encodeLan(d),
        cmd: d.cmd,
        port: o.port ?? LAN_PORTS.command,
        isPtReal: d.cmd === 'ptReal',
        isTurnOn: d.cmd === 'turn' && d.data.value === 1,
        pacing: o.pacing ?? {},
        owner: o.owner,
        calledAt: Date.now(),
        deadline: setTimeout(() => {
          dequeue(s, (e) => e === entry);
          rejectEntry(entry, new LampError(MESSAGES.timeout, 'timeout'));
        }, LAN_TIMING.callTimeoutMs),
        settled: false,
        resolve,
        reject,
      };
      s.queue.push(entry);
      void pump(ip);
    });
  }

  /** Resolves a waiter's promise by the first matching reply or at a deadline; never twice. */
  function awaitReply<T>(
    ip: string,
    cmd: LanDatagram['cmd'],
    accept: (d: LanDatagram, from: string) => T | null,
    run: (api: { done(v: T | null): void; fail(e: unknown): void; isSettled(): boolean; armTimeout(ms: number): void }) => void,
  ): Promise<T | null> {
    return new Promise<T | null>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = () => {
        settled = true;
        waiters.delete(waiter);
        if (timer) clearTimeout(timer);
      };
      const done = (v: T | null) => {
        if (settled) return;
        finish();
        resolve(v);
      };
      const fail = (e: unknown) => {
        if (settled) return;
        finish();
        reject(toLampError(e));
      };
      const armTimeout = (ms: number) => {
        if (settled) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => done(null), Math.max(0, ms));
      };
      const waiter: Waiter = {
        ip,
        cmd,
        onReply: (d, from) => {
          const v = accept(d, from);
          if (v !== null) done(v);
        },
      };
      waiters.add(waiter);
      run({ done, fail, isSettled: () => settled, armTimeout });
    });
  }

  function request(ip: string, d: LanDatagram, timeoutMs: number): Promise<LanDatagram | null> {
    const key = `${ip}|${d.cmd}`;
    const shared = inflightRequests.get(key);
    if (shared) return shared;
    const calledAt = Date.now();
    const p = awaitReply<LanDatagram>(ip, d.cmd, (reply) => reply, ({ fail, armTimeout }) => {
      armTimeout(LAN_TIMING.callTimeoutMs);
      send(ip, d).then((receipt) => {
        const replyBy = Math.min(receipt.queuedMs + timeoutMs, LAN_TIMING.callTimeoutMs);
        armTimeout(calledAt + replyBy - Date.now());
      }, fail);
    }).finally(() => {
      inflightRequests.delete(key);
    });
    inflightRequests.set(key, p);
    return p;
  }

  function probe(ip: string, timeoutMs: number = LAN_TIMING.probeTimeoutMs): Promise<DiscoveredLamp | null> {
    const budget = Math.min(timeoutMs, LAN_TIMING.callTimeoutMs);
    return awaitReply<DiscoveredLamp>(ip, 'scan', parseScanReply, ({ fail, isSettled, armTimeout }) => {
      armTimeout(budget);
      const scan = () => send(ip, lan.scan(), { port: LAN_PORTS.scan }).catch(fail);
      scan();
      if (LAN_TIMING.probeResendMs < budget) {
        setTimeout(() => {
          if (!isSettled()) scan();
        }, LAN_TIMING.probeResendMs);
      }
    });
  }

  function listen(fn: (d: LanDatagram, from: string) => void): () => void {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }

  function cancel(owner: object): void {
    const err = new LampError(MESSAGES.disconnected, 'unreachable');
    for (const s of ips.values()) for (const e of dequeue(s, (q) => q.owner === owner)) rejectEntry(e, err);
  }

  const pending = (ip: string): number => ips.get(ip)?.queue.length ?? 0;

  async function suspend(): Promise<void> {
    if (opening) await opening.catch(() => undefined);
    flushAll(new LampError(MESSAGES.disconnected, 'unreachable'));
    await dropSocket();
  }

  return { send, request, probe, listen, cancel, pending, suspend };
}
