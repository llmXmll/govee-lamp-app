/**
 * Govee Platform API v2 client (PROTOCOL.md §7): request bodies, error mapping and the per-device
 * throttle. Pure: `fetch` is injected, nothing here imports react-native, expo or the store.
 *
 * Throttle (§7.5): one request per 6 s per device (state reads count), one request in flight per
 * device, entries leave in call order. A new value for a key that is still waiting replaces that
 * entry's value in place (a slider drag sends its last value, not every tick). A caller's promise
 * resolves on success, rejects on the mapped error, or resolves at `settleMs` while its value stays
 * queued; a failure after that is reported by rejecting the device's next call once (that call is
 * still sent). A value still
 * unsent after `maxWaitMs` is dropped (`rate_limited`). HTTP 429 pauses the device for `Retry-After`
 * (at most 3600 s) or 60 s. The queues live at module level, keyed by device, so two clients for the
 * same lamp share one budget.
 *
 * The API key lives only in the client's closure: it is never logged and never put in an error.
 */
import { newId } from '../ids';
import { LampError } from './types';

export const CLOUD_BASE_URL = 'https://openapi.api.govee.com/router/api/v1';

export const CLOUD_TIMING = {
  /** Between two request starts to one device (10 a minute). */
  minIntervalMs: 6000,
  /** A value waiting longer than this is dropped. */
  maxWaitMs: 15000,
  /** A caller's promise settles by then even if its value is still queued. */
  settleMs: 4500,
  /** One HTTP round trip. */
  requestTimeoutMs: 4500,
  retryAfterMaxS: 3600,
  retryAfterDefaultS: 60,
};

export interface CloudDevice {
  sku: string;
  device: string;
  deviceName: string;
}

export interface CloudCapability {
  type: string;
  instance: string;
  value: unknown;
}

export interface CloudScene {
  name: string;
  value: { id: number; paramId: number };
}

export interface CloudClient {
  listDevices(): Promise<CloudDevice[]>;
  /** One write. `key` groups coalescing (default: the instance). */
  control(sku: string, device: string, cap: CloudCapability, key?: string): Promise<void>;
  /** `{ instance: state.value }`, or null when no slot opened within `settleMs`. */
  state(sku: string, device: string): Promise<Record<string, unknown> | null>;
  scenes(sku: string, device: string): Promise<CloudScene[]>;
  /** Drops this client's queued writes; requests in flight finish. */
  close(): void;
}

export interface CloudClientOptions {
  apiKey: string;
  fetch?: typeof fetch;
  newRequestId?: () => string;
}

const MESSAGES = {
  auth: 'The Govee API key was not accepted.',
  rate_limited: 'The Govee cloud is limiting requests for this lamp. Wait a minute and try again.',
  unsupported: 'The Govee cloud does not accept this command for this lamp.',
  not_configured: 'This lamp is not in your Govee account.',
  unreachable: 'The lamp is offline in the Govee cloud.',
  timeout: 'The Govee cloud did not answer.',
  network: 'Could not reach the Govee cloud.',
  unknown: (status: number) => `The Govee cloud answered ${status}.`,
};

/** Maps an answer to a LampError as PROTOCOL.md §7.2 (reads `msg` and `message`). */
export function cloudError(httpStatus: number, body: unknown): LampError {
  const o = isRecord(body) ? body : {};
  const code = typeof o.code === 'number' ? o.code : null;
  const msg = String(o.msg ?? o.message ?? '').toLowerCase();
  if (httpStatus === 401 || code === 401) return new LampError(MESSAGES.auth, 'auth');
  if (httpStatus === 429) return new LampError(MESSAGES.rate_limited, 'rate_limited');
  if (msg.includes('offline')) return new LampError(MESSAGES.unreachable, 'unreachable');
  if (httpStatus === 400) {
    if (msg.includes('not support')) return new LampError(MESSAGES.unsupported, 'unsupported');
    if (msg.includes('not exist')) return new LampError(MESSAGES.not_configured, 'not_configured');
  }
  if (httpStatus === 200 && code !== null && code !== 200) return new LampError(MESSAGES.unsupported, 'unsupported');
  return new LampError(MESSAGES.unknown(httpStatus), 'unknown');
}

/* ---------- the per-device queue ---------- */

interface Waiter {
  settled: boolean;
  resolve(value: unknown): void;
  reject(error: unknown): void;
  timer: ReturnType<typeof setTimeout> | undefined;
}

interface Entry {
  key: string;
  owner: object;
  run: () => Promise<unknown>;
  /** false: a read nobody waits for any more is dropped instead of spending a slot. */
  keep: boolean;
  waiters: Waiter[];
  dropTimer: ReturnType<typeof setTimeout> | undefined;
}

interface DeviceQueue {
  entries: Entry[];
  inFlight: boolean;
  lastStartedAt: number;
  pausedUntil: number;
  timer: ReturnType<typeof setTimeout> | null;
  /** A failure of a value whose callers had already settled; the device's next call (within maxWaitMs) rejects with it. */
  deferredError: { error: LampError; at: number } | null;
}

const STATE_KEY = '\u0000state';
const SCENES_KEY = '\u0000scenes';

const queues = new Map<string, DeviceQueue>();

function queueFor(device: string): DeviceQueue {
  let q = queues.get(device);
  if (!q) {
    q = { entries: [], inFlight: false, lastStartedAt: -Infinity, pausedUntil: 0, timer: null, deferredError: null };
    queues.set(device, q);
  }
  return q;
}

/** A 429: carries how long the device queue pauses. */
class RateLimited extends LampError {
  constructor(public readonly pauseMs: number) {
    super(MESSAGES.rate_limited, 'rate_limited');
  }
}

function settleWaiter(w: Waiter, error: unknown, value?: unknown) {
  if (w.settled) return;
  w.settled = true;
  clearTimeout(w.timer);
  if (error) w.reject(error);
  else w.resolve(value);
}

/** Ends an entry: pending callers hear the outcome; a failure nobody can hear waits for the next call. */
function finish(q: DeviceQueue, entry: Entry, error: LampError | null, value?: unknown) {
  const pending = entry.waiters.filter((w) => !w.settled);
  if (error && pending.length === 0) q.deferredError = { error, at: Date.now() };
  for (const w of pending) settleWaiter(w, error, value);
}

/** Drops the entry if it is still waiting after maxWaitMs (`rate_limited`). */
function dropLater(q: DeviceQueue, entry: Entry): ReturnType<typeof setTimeout> {
  return setTimeout(() => {
    removeEntry(q, entry);
    finish(q, entry, new LampError(MESSAGES.rate_limited, 'rate_limited'));
  }, CLOUD_TIMING.maxWaitMs);
}

function removeEntry(q: DeviceQueue, entry: Entry) {
  const i = q.entries.indexOf(entry);
  if (i >= 0) q.entries.splice(i, 1);
  clearTimeout(entry.dropTimer);
}

function pump(q: DeviceQueue) {
  if (q.timer) {
    clearTimeout(q.timer);
    q.timer = null;
  }
  if (q.inFlight || q.entries.length === 0) return;
  const now = Date.now();
  const slotAt = Math.max(q.lastStartedAt + CLOUD_TIMING.minIntervalMs, q.pausedUntil);
  if (slotAt > now) {
    q.timer = setTimeout(() => pump(q), slotAt - now);
    return;
  }
  const entry = q.entries.shift()!;
  clearTimeout(entry.dropTimer);
  q.inFlight = true;
  q.lastStartedAt = now;
  entry
    .run()
    .then(
      (value) => finish(q, entry, null, value),
      (e: unknown) => {
        if (e instanceof RateLimited) q.pausedUntil = Date.now() + e.pauseMs;
        finish(q, entry, e instanceof LampError ? e : new LampError(MESSAGES.network, 'unreachable'));
      },
    )
    .then(() => {
      q.inFlight = false;
      pump(q);
    });
}

interface EnqueueOptions {
  key: string;
  owner: object;
  run: () => Promise<unknown>;
  keep: boolean;
  /** What the caller hears at `settleMs` while the value is still queued. */
  onSettle: (resolve: (v: unknown) => void, reject: (e: unknown) => void) => void;
}

function enqueue<T>(q: DeviceQueue, o: EnqueueOptions): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let entry = q.entries.find((e) => e.key === o.key);
    if (entry) {
      entry.run = o.run;
      entry.owner = o.owner;
      clearTimeout(entry.dropTimer); // the new value starts its own 15 s wait
      entry.dropTimer = dropLater(q, entry);
    } else {
      const fresh: Entry = {
        key: o.key,
        owner: o.owner,
        run: o.run,
        keep: o.keep,
        waiters: [],
        dropTimer: undefined,
      };
      fresh.dropTimer = dropLater(q, fresh);
      entry = fresh;
      q.entries.push(entry);
    }
    const target = entry;
    const waiter: Waiter = { settled: false, resolve: resolve as (v: unknown) => void, reject, timer: undefined };
    entry.waiters.push(waiter);
    pump(q);
    // Armed after pump(): when the value went out right away, the request's own timeout (the same
    // 4500 ms) is older and fires first, so the caller hears `timeout` rather than a quiet settle.
    waiter.timer = setTimeout(() => {
      if (waiter.settled) return;
      waiter.settled = true;
      o.onSettle(resolve as (v: unknown) => void, reject);
      if (!target.keep && target.waiters.every((w) => w.settled)) removeEntry(q, target);
    }, CLOUD_TIMING.settleMs);
  });
}

/* ---------- the client ---------- */

interface Answer {
  status: number;
  retryAfterMs: number;
  json: unknown;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function retryAfterMs(header: string | null): number {
  let seconds = NaN;
  if (header) {
    const n = Number(header);
    if (Number.isFinite(n)) seconds = n;
    else {
      const date = Date.parse(header);
      if (!Number.isNaN(date)) seconds = (date - Date.now()) / 1000;
    }
  }
  if (!Number.isFinite(seconds) || seconds <= 0) seconds = CLOUD_TIMING.retryAfterDefaultS;
  return Math.min(seconds, CLOUD_TIMING.retryAfterMaxS) * 1000;
}

export function createCloudClient(o: CloudClientOptions): CloudClient {
  const apiKey = o.apiKey;
  const fetchFn = o.fetch ?? globalThis.fetch;
  const requestId = o.newRequestId ?? (() => newId('req'));
  const owner = {};

  /** One HTTP round trip within requestTimeoutMs. Network failures become unreachable, no answer timeout. */
  async function send(path: string, body?: unknown): Promise<Answer> {
    const controller = typeof AbortController === 'undefined' ? null : new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller?.abort();
        reject(new LampError(MESSAGES.timeout, 'timeout'));
      }, CLOUD_TIMING.requestTimeoutMs);
    });
    timeout.catch(() => undefined);
    try {
      const res = await Promise.race([
        fetchFn(`${CLOUD_BASE_URL}${path}`, {
          method: body === undefined ? 'GET' : 'POST',
          headers: { 'Govee-API-Key': apiKey, 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller?.signal,
        }),
        timeout,
      ]);
      const json = await Promise.race([res.json().catch(() => null), timeout]);
      return { status: res.status, retryAfterMs: retryAfterMs(res.headers?.get('retry-after') ?? null), json };
    } catch (e) {
      if (e instanceof LampError) throw e;
      throw new LampError(MESSAGES.network, 'unreachable');
    } finally {
      clearTimeout(timer);
    }
  }

  /** Sends and checks the envelope (§7.2): HTTP status first, then the JSON `code`. */
  async function call(path: string, body?: unknown): Promise<Record<string, unknown>> {
    const a = await send(path, body);
    if (a.status === 429) throw new RateLimited(a.retryAfterMs);
    const json = isRecord(a.json) ? a.json : {};
    if (a.status !== 200 || json.code !== 200) throw cloudError(a.status, a.json);
    return json;
  }

  const payload = (sku: string, device: string, capability?: CloudCapability) => ({
    requestId: requestId(),
    payload: capability ? { sku, device, capability } : { sku, device },
  });

  /**
   * Takes the error that struck after its callers had settled, once; one older than maxWaitMs is
   * forgotten. The call that reports it is still enqueued and sent: only its promise rejects.
   */
  function reporting<T>(q: DeviceQueue, queued: Promise<T>): Promise<T> {
    const d = q.deferredError;
    q.deferredError = null;
    if (!d || Date.now() - d.at > CLOUD_TIMING.maxWaitMs) return queued;
    queued.catch(() => undefined); // its outcome is heard through the next call, as any settled value's
    return Promise.reject(d.error);
  }

  return {
    async listDevices() {
      const json = await call('/user/devices');
      const data = Array.isArray(json.data) ? json.data : [];
      const out: CloudDevice[] = [];
      for (const d of data) {
        if (!isRecord(d) || typeof d.sku !== 'string' || typeof d.device !== 'string') continue;
        out.push({ sku: d.sku, device: d.device, deviceName: typeof d.deviceName === 'string' ? d.deviceName : '' });
      }
      return out;
    },

    control(sku, device, cap, key = cap.instance) {
      const q = queueFor(device);
      // §7.5 rule 4: a pending state read gives way to a write.
      for (const read of q.entries.filter((en) => en.key === STATE_KEY)) {
        removeEntry(q, read);
        finish(q, read, null, null);
      }
      return reporting(q, enqueue<void>(q, {
        key,
        owner,
        keep: true,
        run: async () => {
          const json = await call('/device/control', payload(sku, device, cap));
          const status = isRecord(json.capability) && isRecord(json.capability.state) ? json.capability.state.status : undefined;
          if (status !== undefined && status !== 'success') throw new LampError(MESSAGES.unsupported, 'unsupported');
        },
        onSettle: (resolve) => resolve(undefined),
      }));
    },

    state(sku, device) {
      const q = queueFor(device);
      return reporting(q, enqueue<Record<string, unknown> | null>(q, {
        key: STATE_KEY,
        owner,
        keep: false,
        run: async () => {
          const json = await call('/device/state', payload(sku, device));
          const caps = isRecord(json.payload) && Array.isArray(json.payload.capabilities) ? json.payload.capabilities : [];
          const out: Record<string, unknown> = {};
          for (const c of caps) {
            if (isRecord(c) && typeof c.instance === 'string' && isRecord(c.state)) out[c.instance] = c.state.value;
          }
          return out;
        },
        onSettle: (resolve) => resolve(null),
      }));
    },

    scenes(sku, device) {
      const q = queueFor(device);
      return reporting(q, enqueue<CloudScene[]>(q, {
        key: SCENES_KEY,
        owner,
        keep: false,
        run: async () => {
          const json = await call('/device/scenes', payload(sku, device));
          const caps = isRecord(json.payload) && Array.isArray(json.payload.capabilities) ? json.payload.capabilities : [];
          const out: CloudScene[] = [];
          for (const c of caps) {
            if (!isRecord(c) || c.instance !== 'lightScene' || !isRecord(c.parameters)) continue;
            const options = Array.isArray(c.parameters.options) ? c.parameters.options : [];
            for (const opt of options) {
              if (!isRecord(opt) || typeof opt.name !== 'string' || !isRecord(opt.value)) continue;
              const { id, paramId } = opt.value;
              if (typeof id === 'number' && typeof paramId === 'number') out.push({ name: opt.name, value: { id, paramId } });
            }
          }
          return out;
        },
        onSettle: (_resolve, reject) => reject(new LampError(MESSAGES.timeout, 'timeout')),
      }));
    },

    close() {
      for (const q of queues.values()) {
        for (const entry of q.entries.filter((en) => en.owner === owner)) {
          removeEntry(q, entry);
          finish(q, entry, null, undefined);
        }
      }
    },
  };
}
