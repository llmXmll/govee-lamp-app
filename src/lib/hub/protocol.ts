/**
 * Messages between the Mac hub and the app (browser or iPhone) that controls the lamp through it.
 * Pure: types and zod only, no React Native imports. Everything travels as JSON over one WebSocket.
 */
import { z } from 'zod';
import { NAMED_COLORS, parseHex, type RGB } from '../color';
import type { PlayerState } from '../engine/playerCore';
import type { LampState } from '../govee/types';
import type { ConnectionStatus } from '../lamp/service';
import type { AppActions } from '../store/storeCore';
import type { AppData, Settings } from '../store/types';

export const HUB_PORT = 8080;
export const HUB_WS_PATH = '/ws';
/** Preview frames per second sent to clients (the lamp itself runs at the engine rate). */
export const PREVIEW_FPS = 10;
/** Assistant calls per rolling hour for each non-owner client. */
export const AI_PER_HOUR = 20;
/** Raw messages larger than this are dropped before JSON.parse (2 MB: an iPhone export fits store.importData). */
export const MAX_RAW_BYTES = 2 * 1024 * 1024;

/** Store actions that stay on each device; never valid hub methods. */
type PerDeviceAction = 'appendChat' | 'updateChat' | 'clearChat' | 'setConnection' | 'setOnboardingDone' | 'exportData';
type StoreAction = Exclude<keyof AppActions, PerDeviceAction>;

export type HubMethod =
  | 'lamp.power'
  | 'lamp.setBrightness'
  | 'lamp.setColor'
  | 'lamp.setWhite'
  | 'lamp.setSegments'
  | 'lamp.setSegmentBrightness'
  | 'lamp.playScene'
  | 'lamp.setMusic'
  | 'lamp.setGradient'
  | 'lamp.run'
  | 'lamp.refresh'
  | 'lamp.cancelSequence'
  | 'player.play'
  | 'player.playById'
  | 'player.stop'
  | 'player.setParam'
  | `store.${StoreAction}`
  | 'secrets.set'
  | 'secrets.has'
  | 'ai.ask'
  | 'hub.pair'
  | 'hub.release';

/** Typed so a new store action without an entry here fails the typecheck. */
const STORE_METHODS: Record<StoreAction, true> = {
  addProgram: true,
  updateProgram: true,
  deleteProgram: true,
  addPanel: true,
  updatePanel: true,
  deletePanel: true,
  addFavorite: true,
  updateFavorite: true,
  deleteFavorite: true,
  addIdea: true,
  updateIdea: true,
  deleteIdea: true,
  setSettings: true,
  setCapabilities: true,
  setLampLab: true,
  addRecentColor: true,
  importData: true,
};

export const HUB_METHODS: readonly HubMethod[] = [
  'lamp.power',
  'lamp.setBrightness',
  'lamp.setColor',
  'lamp.setWhite',
  'lamp.setSegments',
  'lamp.setSegmentBrightness',
  'lamp.playScene',
  'lamp.setMusic',
  'lamp.setGradient',
  'lamp.run',
  'lamp.refresh',
  'lamp.cancelSequence',
  'player.play',
  'player.playById',
  'player.stop',
  'player.setParam',
  ...(Object.keys(STORE_METHODS) as StoreAction[]).map((k): HubMethod => `store.${k}`),
  'secrets.set',
  'secrets.has',
  'ai.ask',
  'hub.pair',
  'hub.release',
];

/** Only the owner (Mac itself or a paired device) may call these. */
export const OWNER_ONLY: ReadonlySet<HubMethod> = new Set<HubMethod>(['secrets.set', 'secrets.has', 'store.importData']);

/** What every client shares; haptics stay per device (Settings minus haptics). */
export type SharedData = Pick<AppData, 'capabilities' | 'lampLab' | 'favorites' | 'programs' | 'panels' | 'ideas' | 'recentColors'> & {
  settings: Omit<Settings, 'haptics'>;
};

/** PlayerState on the wire: the program travels by id and name, not whole. */
export type WirePlayerState = Omit<PlayerState, 'program'> & {
  programId: string | null;
  programName: string | null;
  /** Name of the person who started the program. */
  startedBy: string | null;
};

export type ClientMessage =
  | { t: 'hello'; clientId: string; name: string; pairToken?: string }
  | { t: 'call'; id: number; method: HubMethod; args: unknown[] };

export type HubMessage =
  | {
      t: 'welcome';
      you: { clientId: string; owner: boolean };
      people: number;
      /** Names of the people here, in joining order (the receiver included). */
      names?: string[];
      lamp: LampState;
      status: ConnectionStatus;
      player: WirePlayerState;
      data: SharedData;
      hubName: string;
    }
  | { t: 'lamp'; state: LampState }
  | { t: 'status'; status: ConnectionStatus }
  | { t: 'player'; state: WirePlayerState }
  | { t: 'data'; patch: Partial<SharedData> }
  | { t: 'frame'; colors: [number, number, number][]; brightness: number; on: boolean }
  | { t: 'people'; count: number; names?: string[] }
  | { t: 'activity'; who: string; what: string; at: number }
  | { t: 'result'; id: number; ok: boolean; value?: unknown; error?: string };

const methodSet: ReadonlySet<string> = new Set(HUB_METHODS);
const method = z.string().refine((m): m is HubMethod => methodSet.has(m), 'unknown method') as unknown as z.ZodType<HubMethod>;

export const ClientMessageSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('hello'), clientId: z.string().min(1), name: z.string(), pairToken: z.string().optional() }),
  z.object({ t: z.literal('call'), id: z.number(), method, args: z.array(z.unknown()) }),
]) as z.ZodType<ClientMessage>;

const obj = <T>() => z.custom<T>((v) => typeof v === 'object' && v !== null);

/** Shape check only: the big payloads (data, lamp, player) are typed, trusted from the hub. */
export const HubMessageSchema = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('welcome'),
    you: z.object({ clientId: z.string(), owner: z.boolean() }),
    people: z.number(),
    names: z.array(z.string()).optional(),
    lamp: obj<LampState>(),
    status: obj<ConnectionStatus>(),
    player: obj<WirePlayerState>(),
    data: obj<SharedData>(),
    hubName: z.string(),
  }),
  z.object({ t: z.literal('lamp'), state: obj<LampState>() }),
  z.object({ t: z.literal('status'), status: obj<ConnectionStatus>() }),
  z.object({ t: z.literal('player'), state: obj<WirePlayerState>() }),
  z.object({ t: z.literal('data'), patch: obj<Partial<SharedData>>() }),
  z.object({
    t: z.literal('frame'),
    colors: z.array(z.tuple([z.number(), z.number(), z.number()])),
    brightness: z.number(),
    on: z.boolean(),
  }),
  z.object({ t: z.literal('people'), count: z.number(), names: z.array(z.string()).optional() }),
  z.object({ t: z.literal('activity'), who: z.string(), what: z.string(), at: z.number() }),
  z.object({ t: z.literal('result'), id: z.number(), ok: z.boolean(), value: z.unknown().optional(), error: z.string().optional() }),
]) as z.ZodType<HubMessage>;

/** Null for anything that is not a valid client message (too large, not JSON, wrong shape, unknown method). */
export function parseClientMessage(raw: string): ClientMessage | null {
  if (typeof raw !== 'string' || raw.length > MAX_RAW_BYTES) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const r = ClientMessageSchema.safeParse(json);
  return r.success ? r.data : null;
}

const isRgb = (v: unknown): v is RGB =>
  typeof v === 'object' && v !== null && (['r', 'g', 'b'] as const).every((k) => typeof (v as Record<string, unknown>)[k] === 'number');

function colourName(c: RGB): string | null {
  for (const [name, hex] of Object.entries(NAMED_COLORS)) {
    const n = parseHex(hex);
    if (n && n.r === c.r && n.g === c.g && n.b === c.b) return name;
  }
  return null;
}

type Describe = (args: unknown[], programName?: string) => string;

/** Activity text per method; one place for all the copy. */
const DESCRIBE: Partial<Record<HubMethod, Describe>> = {
  'lamp.power': (a) => (a[0] === false ? 'turned the lamp off' : 'turned the lamp on'),
  'lamp.setBrightness': () => 'changed brightness',
  'lamp.setColor': (a) => {
    const name = isRgb(a[0]) ? colourName(a[0]) : null;
    return name ? `set the colour to ${name}` : 'changed the colour';
  },
  'lamp.setWhite': (a) => (typeof a[0] === 'number' ? `set white to ${Math.round(a[0])}K` : 'set warm white'),
  'lamp.setSegments': () => 'painted the lamp',
  'lamp.playScene': () => 'played a scene',
  'lamp.setMusic': () => 'started music mode',
  'player.playById': (_a, name) => (name ? `played ${name}` : 'played a program'),
  'player.play': (_a, name) => (name ? `played ${name}` : 'played a program'),
  'player.stop': () => 'stopped the program',
};

export function describeCall(m: HubMethod, args: unknown[], programName?: string): string {
  return DESCRIBE[m]?.(args, programName) ?? 'changed the lamp';
}

