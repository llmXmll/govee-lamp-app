/**
 * The hub's web server: the built web app over HTTP, `/hub.json` for discovery, and one WebSocket
 * per client on `/ws`. A client says `hello` and gets `welcome` (the whole snapshot); from then on
 * its `call`s go through dispatch.ts and are always answered with a `result`. A later hello with the
 * same client id (after pairing) welcomes again; one with a different id is refused (a result with
 * id 0), so a connection cannot shed its id to get a fresh AI allowance.
 *
 * Live broadcast to every welcomed client:
 * - `player` and `status` on every change; `lamp` at most PREVIEW_FPS times a second (frames change
 *   the lamp state at the engine rate), always ending on the latest state.
 * - `data`: the changed top-level shared keys, coalesced per 50 ms. Per-device keys (chat,
 *   connection, onboarding, haptics) never leave the hub.
 * - `frame`: the latest frame the player showed, PREVIEW_FPS times a second, skipped for a socket
 *   with more than 256 KB still buffered (a slow link must not slow the lamp or anyone else). Such
 *   a socket skips `lamp` too and gets the latest lamp state once it drains; one past 4 MB is closed.
 * - `people` counts live sockets: each is pinged every 15 s and closed when it missed the last pong.
 * Owner by address (loopback or the Mac's own address) only with no Origin or the hub's own Origin,
 * so another web page open on the Mac is a normal client, and only when the Host names this Mac
 * (loopback, an own address or a .local name: no DNS rebinding); the pairing code makes owner too.
 * - `lamp` is not sent for changes only a program's frames make (segments, colour) while it plays:
 *   `frame` carries those; the last look goes out when the program stops.
 * - `people` when someone joins or leaves; `activity` (who did what) to everyone but the caller
 *   after a lamp or player call.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

import { WebSocket, WebSocketServer } from 'ws';

import type { PlayerState } from '../../src/lib/engine/playerCore';
import type { LampState } from '../../src/lib/govee/types';
import {
  HUB_METHODS,
  HUB_WS_PATH,
  MAX_RAW_BYTES,
  parseClientMessage,
  PREVIEW_FPS,
  type HubMessage,
  type SharedData,
  type WirePlayerState,
} from '../../src/lib/hub/protocol';
import type { AppStore } from '../../src/lib/store/storeCore';
import { createDispatcher, DISPATCH_COPY, memoryPairTokens, type AiHandler, type Caller, type HubSecrets, type PairTokens } from './dispatch';
import type { HubLamp } from './lampCore';
import { isLocalAddress, isLocalHost } from './owner';

export type { AiHandler } from './dispatch';

/** A socket with more than this still buffered gets no preview frames. */
export const SLOW_SOCKET_BYTES = 256 * 1024;
/** A socket with more than this still buffered is closed: it is not reading at all. */
export const MAX_SOCKET_BYTES = 4 * 1024 * 1024;
/** Between two pings; a socket that has not answered the previous ping by the next one is closed. */
export const PING_EVERY_MS = 15_000;
/** Data patches are coalesced over this window. */
export const DATA_COALESCE_MS = 50;
/**
 * True when `b` differs from `a` only in what a playing program's frames move (segments, colour,
 * updatedAt, source), nothing a control shows (power, brightness, white, scene, music, gradient).
 */
export function lampFrameOnly(a: LampState, b: LampState): boolean {
  return (
    a.on === b.on &&
    a.brightness === b.brightness &&
    a.reachable === b.reachable &&
    a.kelvin === b.kelvin &&
    a.gradient === b.gradient &&
    JSON.stringify(a.scene) === JSON.stringify(b.scene) &&
    JSON.stringify(a.music) === JSON.stringify(b.music)
  );
}

/** Longest name shown in activity lines. */
export const MAX_NAME = 24;
/** The socket's own limit; messages over MAX_RAW_BYTES but under this get an error result instead of a close. */
const MAX_PAYLOAD = 2 * MAX_RAW_BYTES;

export const SERVER_COPY = {
  defaultName: 'Someone',
  noWebApp: 'The Lamp Studio web app is not built yet. Run npm run hub:package.',
  notFound: 'Not found.',
};

export interface HubServerOptions {
  hub: HubLamp;
  /** 0 picks a free port (tests). */
  port: number;
  /** The built web app (expo export); null serves only /hub.json and the WebSocket. */
  webDir: string | null;
  hubName: string;
  /** The 6-digit code printed in the hub's Terminal. */
  pairCode: string;
  /** The Mac's own addresses: a client from one of them (or loopback) is owner. */
  ownerAddresses: () => string[];
  ai?: AiHandler;
  secrets?: HubSecrets;
  /** Where hub.pair keeps the tokens it hands out. Default: in memory. */
  pairTokens?: PairTokens;
  /** Overrides the owner-by-address rule (tests). Default: loopback or one of ownerAddresses(). */
  isLocal?: (remoteAddress: string | undefined) => boolean;
  /** Called with the server side of a socket when its hello arrives (tests stub a slow socket here). */
  onClient?: (ws: WebSocket, hello: { clientId: string; name: string }) => void;
  /** Overrides PING_EVERY_MS (tests). */
  pingEveryMs?: number;
}

export interface HubServer {
  port: number;
  close(): Promise<void>;
  /** Clients that said hello and are still connected. */
  clients(): number;
}

interface Client {
  ws: WebSocket;
  address: string;
  /** Null until hello. */
  caller: Caller | null;
  /**
   * The address may make it owner: loopback or the Mac's own address, no Origin header (the native
   * app) or one whose host is the request's Host (the hub's own web app), and a Host that names this
   * Mac (isLocalHost). Any other web page open on the Mac connects as a normal client.
   */
  trustedAddress: boolean;
  /** Answered the last ping. */
  alive: boolean;
  /** A lamp state was skipped while the socket was slow: the latest goes out once it drains. */
  lampSkipped: boolean;
}

const SHARED_KEYS = ['settings', 'capabilities', 'lampLab', 'favorites', 'programs', 'panels', 'ideas', 'recentColors'] as const;
type SharedKey = (typeof SHARED_KEYS)[number];

function sharedValue(s: AppStore, k: SharedKey): SharedData[SharedKey] {
  if (k === 'settings') {
    const { haptics: _perDevice, ...settings } = s.settings;
    return settings;
  }
  return s[k];
}

function sharedData(s: AppStore): SharedData {
  return Object.fromEntries(SHARED_KEYS.map((k) => [k, sharedValue(s, k)])) as SharedData;
}

export function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME).trim() || SERVER_COPY.defaultName;
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

const isFile = (p: string) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

/** The file to serve for a URL path: the file itself, `<path>.html`, `<dir>/index.html`, else the app's index.html for a route (SPA). */
function resolveStatic(webDir: string, pathname: string): string | null {
  const root = path.resolve(webDir);
  const target = path.resolve(root, `.${pathname}`);
  if (target !== root && !target.startsWith(root + path.sep)) return null;
  for (const candidate of [target, `${target}.html`, path.join(target, 'index.html')]) {
    if (isFile(candidate)) return candidate;
  }
  if (path.extname(target) !== '') return null; // a missing asset, not a route
  const index = path.join(root, 'index.html');
  return isFile(index) ? index : null;
}

function text(res: http.ServerResponse, status: number, body: string) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(body);
}

/** The id of a call we could not parse, so its result still finds the caller's promise (0 when there is none). */
function looseCall(raw: string): { id: number; unknownMethod: boolean } {
  if (raw.length > MAX_RAW_BYTES) return { id: 0, unknownMethod: false };
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null) return { id: 0, unknownMethod: false };
    const o = v as Record<string, unknown>;
    const id = typeof o.id === 'number' && Number.isFinite(o.id) ? o.id : 0;
    const unknownMethod = o.t === 'call' && typeof o.method === 'string' && !(HUB_METHODS as readonly string[]).includes(o.method);
    return { id, unknownMethod };
  } catch {
    return { id: 0, unknownMethod: false };
  }
}

/** No Origin (the native app, curl) or an Origin whose host is the request's Host (the hub's own pages). */
export function sameOrigin(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  try {
    return new URL(origin).host.toLowerCase() === (req.headers.host ?? '').toLowerCase();
  } catch {
    return false;
  }
}

export async function startHubServer(o: HubServerOptions): Promise<HubServer> {
  const { hub } = o;
  const isLocal = o.isLocal ?? ((address) => isLocalAddress(address, o.ownerAddresses));
  const pairTokens = o.pairTokens ?? memoryPairTokens();
  const clients = new Map<WebSocket, Client>();
  const welcomed = () => [...clients.values()].filter((c) => c.caller !== null);

  const send = (ws: WebSocket, msg: HubMessage | string) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > MAX_SOCKET_BYTES) {
      ws.terminate(); // not reading at all: drop it rather than queue without end
      return;
    }
    ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  };
  const isSlow = (c: Client) => c.ws.bufferedAmount > SLOW_SOCKET_BYTES;
  const broadcast = (msg: HubMessage, except?: WebSocket) => {
    const raw = JSON.stringify(msg);
    for (const c of welcomed()) if (c.ws !== except) send(c.ws, raw);
  };

  // --- player: who started the current program ---
  /** Set by dispatch while a client's call may start a program; consumed by the next program start. */
  let starter: string | null = null;
  let startedBy: string | null = null;
  let last: PlayerState = hub.player.getState();
  const wire = (s: PlayerState): WirePlayerState => {
    const { program, ...rest } = s;
    return { ...rest, programId: s.programId, programName: program?.name ?? null, startedBy };
  };

  const dispatcher = createDispatcher({
    hub,
    pairCode: o.pairCode,
    pairTokens,
    newToken: () => randomBytes(16).toString('hex'),
    ai: o.ai,
    secrets: o.secrets,
    starting: (name) => {
      starter = name;
    },
  });

  const unsubscribers: (() => void)[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();

  unsubscribers.push(
    hub.player.subscribe((s) => {
      if (s.programId !== last.programId || s.startedAt !== last.startedAt) {
        startedBy = s.programId ? starter : null;
        starter = null;
      }
      last = s;
      broadcast({ t: 'player', state: wire(s) });
    }),
  );

  unsubscribers.push(hub.lamp.subscribeStatus((status) => broadcast({ t: 'status', status })));

  // --- lamp state: at most PREVIEW_FPS a second, the latest one last ---
  const lampEveryMs = Math.round(1000 / PREVIEW_FPS);
  let lampTimer: ReturnType<typeof setTimeout> | null = null;
  let lampDirty = false;
  /** The lamp state last broadcast. */
  let lampSent: LampState | null = null;
  /** Frame-only changes were kept back while a program played: sent when it stops. */
  let framesKept = false;
  /** Slow sockets skip lamp states like frames; they get the latest one when they drain. */
  const flushLamp = () => {
    lampSent = hub.lamp.getState();
    framesKept = false;
    const raw = JSON.stringify({ t: 'lamp', state: lampSent } satisfies HubMessage);
    for (const c of welcomed()) {
      if (isSlow(c)) c.lampSkipped = true;
      else {
        c.lampSkipped = false;
        send(c.ws, raw);
      }
    }
  };
  const lampChanged = () => {
    if (lampTimer) {
      lampDirty = true;
      return;
    }
    flushLamp();
    const tick = () => {
      if (lampTimer) timers.delete(lampTimer);
      lampTimer = null;
      if (!lampDirty) return;
      lampDirty = false;
      flushLamp();
      lampTimer = setTimeout(tick, lampEveryMs);
      timers.add(lampTimer);
    };
    lampTimer = setTimeout(tick, lampEveryMs);
    timers.add(lampTimer);
  };
  unsubscribers.push(
    hub.lamp.subscribe((state) => {
      // While a program plays, its frames move only segments and colour about 10 times a second;
      // `frame` already carries them, and a `lamp` for each re-renders every remote's controls.
      if (hub.player.getState().playing && lampSent !== null && lampFrameOnly(lampSent, state)) {
        framesKept = true;
        return;
      }
      lampChanged();
    }),
    hub.player.subscribe((p) => {
      // the program stopped: remotes get its last look
      if (!p.playing && framesKept && lampSent !== null && JSON.stringify(lampSent) !== JSON.stringify(hub.lamp.getState())) lampChanged();
    }),
  );

  // --- shared data: patches of the changed keys, per 50 ms ---
  const changed = new Set<SharedKey>();
  let dataTimer: ReturnType<typeof setTimeout> | null = null;
  unsubscribers.push(
    hub.store.subscribe((s, prev) => {
      for (const k of SHARED_KEYS) if (s[k] !== prev[k]) changed.add(k);
      if (changed.size === 0 || dataTimer) return;
      dataTimer = setTimeout(() => {
        if (dataTimer) timers.delete(dataTimer);
        dataTimer = null;
        const state = hub.store.getState();
        const patch = Object.fromEntries([...changed].map((k) => [k, sharedValue(state, k)])) as Partial<SharedData>;
        changed.clear();
        broadcast({ t: 'data', patch });
      }, DATA_COALESCE_MS);
      timers.add(dataTimer);
    }),
  );

  // --- preview frames ---
  let latestFrame: { colors: [number, number, number][]; brightness: number } | null = null;
  unsubscribers.push(
    hub.onFrame((f) => {
      latestFrame = { colors: f.colors.map((c): [number, number, number] => [c.r, c.g, c.b]), brightness: f.brightness };
    }),
  );
  const frameTimer = setInterval(() => {
    for (const c of welcomed()) {
      if (c.ws.bufferedAmount > MAX_SOCKET_BYTES) c.ws.terminate();
      else if (c.lampSkipped && !isSlow(c)) {
        c.lampSkipped = false;
        send(c.ws, { t: 'lamp', state: hub.lamp.getState() });
      }
    }
    if (!latestFrame) return;
    const raw = JSON.stringify({ t: 'frame', ...latestFrame, on: hub.lamp.getState().on } satisfies HubMessage);
    latestFrame = null;
    for (const c of welcomed()) if (!isSlow(c)) send(c.ws, raw);
  }, Math.round(1000 / PREVIEW_FPS));

  // --- dead sockets (a sleeping phone leaves a half-open one): ping, close if the last ping went unanswered ---
  const pingTimer = setInterval(() => {
    for (const c of clients.values()) {
      if (!c.alive) {
        c.ws.terminate(); // 'close' follows: people count drops
        continue;
      }
      c.alive = false;
      try {
        c.ws.ping();
      } catch {
        c.ws.terminate();
      }
    }
  }, o.pingEveryMs ?? PING_EVERY_MS);

  // --- messages ---
  /** How many are here and their names, in joining order. */
  const here = () => {
    const names = welcomed().map((c) => c.caller!.name);
    return { people: names.length, names };
  };
  const people = (): HubMessage => {
    const { people: count, names } = here();
    return { t: 'people', count, names };
  };

  function welcome(c: Client & { caller: Caller }): HubMessage {
    return {
      t: 'welcome',
      you: { clientId: c.caller.clientId, owner: c.caller.owner },
      ...here(),
      lamp: hub.lamp.getState(),
      status: hub.lamp.getStatus(),
      player: wire(hub.player.getState()),
      data: sharedData(hub.store.getState()),
      hubName: o.hubName,
    };
  }

  async function onMessage(c: Client, raw: string) {
    const msg = parseClientMessage(raw);
    if (!msg) {
      const { id, unknownMethod } = looseCall(raw);
      send(c.ws, { t: 'result', id, ok: false, error: unknownMethod ? DISPATCH_COPY.unknown : DISPATCH_COPY.unreadable });
      return;
    }
    if (msg.t === 'hello') {
      // a connection keeps the client id of its first hello (the AI limit counts by it)
      if (c.caller !== null && msg.clientId !== c.caller.clientId) {
        send(c.ws, { t: 'result', id: 0, ok: false, error: DISPATCH_COPY.idChanged });
        return;
      }
      const first = c.caller === null;
      const name = cleanName(msg.name);
      const paired = msg.pairToken !== undefined && pairTokens.has(msg.pairToken);
      const caller: Caller = { clientId: msg.clientId, name, address: c.address, owner: (c.caller?.owner ?? false) || c.trustedAddress || paired };
      c.caller = caller;
      o.onClient?.(c.ws, { clientId: caller.clientId, name });
      send(c.ws, welcome({ ...c, caller }));
      if (first) broadcast(people(), c.ws);
      return;
    }
    const caller = c.caller;
    if (!caller) {
      send(c.ws, { t: 'result', id: msg.id, ok: false, error: DISPATCH_COPY.helloFirst });
      return;
    }
    const r = await dispatcher.dispatch(caller, msg.method, msg.args);
    send(c.ws, { t: 'result', id: msg.id, ok: r.ok, ...(r.value !== undefined && { value: r.value }), ...(r.error !== undefined && { error: r.error }) });
    if (!r.ok) return;
    const what = dispatcher.activity(msg.method, msg.args);
    if (what) broadcast({ t: 'activity', who: caller.name, what, at: Date.now() }, c.ws);
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });
  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    const address = req.socket.remoteAddress ?? '';
    const c: Client = {
      ws,
      address,
      caller: null,
      trustedAddress: sameOrigin(req) && isLocalHost(req.headers.host, o.ownerAddresses) && isLocal(address),
      alive: true,
      lampSkipped: false,
    };
    ws.on('pong', () => {
      c.alive = true;
    });
    clients.set(ws, c);
    ws.on('message', (data, isBinary) => {
      const raw = isBinary ? '' : Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.concat(data as Buffer[]).toString('utf8');
      onMessage(c, raw).catch(() => send(ws, { t: 'result', id: 0, ok: false, error: DISPATCH_COPY.failed }));
    });
    ws.on('error', () => undefined); // a broken socket closes; the hub keeps running
    ws.on('close', () => {
      clients.delete(ws);
      if (c.caller) broadcast(people());
    });
  });

  // --- HTTP ---
  const server = http.createServer((req, res) => {
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://hub').pathname);
    } catch {
      text(res, 400, SERVER_COPY.notFound);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      text(res, 405, SERVER_COPY.notFound);
      return;
    }
    if (pathname === '/hub.json') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ app: 'lamp-studio-hub', version: 1, name: o.hubName }));
      return;
    }
    if (o.webDir === null) {
      text(res, 404, SERVER_COPY.noWebApp);
      return;
    }
    const file = pathname.includes('\0') ? null : resolveStatic(o.webDir, pathname);
    if (!file) {
      text(res, 404, SERVER_COPY.notFound);
      return;
    }
    const type = CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, ...(type.startsWith('text/html') && { 'Cache-Control': 'no-cache' }) });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res);
  });

  server.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try {
      pathname = new URL(req.url ?? '/', 'http://hub').pathname;
    } catch {
      // not a URL: refused below
    }
    if (pathname !== HUB_WS_PATH) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(o.port, () => {
      server.off('error', reject);
      resolve();
    });
  });

  return {
    port: (server.address() as AddressInfo).port,
    clients: () => welcomed().length,
    async close() {
      clearInterval(frameTimer);
      clearInterval(pingTimer);
      for (const t of timers) clearTimeout(t);
      timers.clear();
      for (const u of unsubscribers.splice(0)) u();
      for (const c of clients.values()) c.ws.terminate();
      clients.clear();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
