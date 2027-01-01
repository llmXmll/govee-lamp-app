/**
 * What each hub method does on the hub: `lamp.*` goes to the hub's lamp service, `player.*` to its
 * player, `store.*` to the store action, `hub.pair` makes the caller owner, `hub.release` hands the
 * lamp to the iPhone app (lampCore release()). Every call's arguments
 * are checked first (zod tuples here; the repo's own schemas and store sanitizers where they exist),
 * so a bad call gets an error result and never reaches the lamp. Owner-only methods (OWNER_ONLY)
 * are refused for anyone else. `secrets.*` (the app's SecretName list only) and `ai.ask` go to the
 * handlers main.ts passes in (secrets.ts, ai.ts); without them they answer "Not available yet.".
 *
 * Free for all: no locks, the latest call wins. The table is a Record over HubMethod, so a new
 * method in protocol.ts without a handler here fails the typecheck.
 */
import { z, type ZodType } from 'zod';

import type { AssistantTurn } from '../../src/lib/ai/schema';
import { BUILTIN_PROGRAMS } from '../../src/lib/engine/builtins';
import { findProgram } from '../../src/lib/engine/playerCore';
import { LightProgramSchema } from '../../src/lib/engine/program';
import { describeCall, OWNER_ONLY, type HubMethod } from '../../src/lib/hub/protocol';
import { ActionSchema, FavoriteSchema } from '../../src/lib/lamp/actions';
import { PanelSchema } from '../../src/lib/panels/panel';
import { sanitize } from '../../src/lib/store/storeCore';
import type { SecretName } from '../../src/lib/store/secrets';
import type { ChatMessage } from '../../src/lib/store/types';
import type { HubLamp } from './lampCore';
import { SECRET_NAMES } from './secrets';

export const DISPATCH_COPY = {
  ownerOnly: 'Only the Mac can do that.',
  notYet: 'Not available yet.',
  badArgs: 'The hub cannot use those values.',
  unknown: 'The hub does not know that request.',
  unreadable: 'The hub could not read that message.',
  helloFirst: 'Say hello first.',
  wrongCode: 'That pairing code is not right.',
  tooManyCodes: 'Too many wrong codes. Restart the hub for a new one.',
  failed: 'Something went wrong on the hub.',
  idChanged: 'This connection already has an id. Reload the page.',
  tooLong: 'That message is too long.',
};

/** ai.ask limits for everyone (each call spends Apurv's key): the message, and each of at most AI_MAX_HISTORY earlier ones. */
export const AI_MAX_CHARS = 4000;
export const AI_MAX_HISTORY = 20;

/** Wrong pairing codes allowed per address until the hub restarts (the code is 6 digits). */
export const MAX_PAIR_TRIES = 10;

export type AiHandler = (input: { history: ChatMessage[]; userText: string; owner: boolean; clientId: string; address: string }) => Promise<AssistantTurn>;

/** The hub's secrets file (secrets.ts); owner only. A value never goes back to a client. */
export interface HubSecrets {
  set(name: SecretName, value: string | null): void | Promise<void>;
  has(name: SecretName): boolean | Promise<boolean>;
}

/** Tokens handed out by hub.pair; a hello that presents one is owner. */
export interface PairTokens {
  has(token: string): boolean;
  add(token: string): void;
}

export function memoryPairTokens(): PairTokens {
  const tokens = new Set<string>();
  return { has: (t) => tokens.has(t), add: (t) => void tokens.add(t) };
}

/** The client making a call. `owner` may turn true during hub.pair. */
export interface Caller {
  clientId: string;
  name: string;
  owner: boolean;
  address: string;
}

export interface DispatchResult {
  ok: boolean;
  value?: unknown;
  error?: string;
}

export interface DispatcherOptions {
  hub: HubLamp;
  pairCode: string;
  pairTokens: PairTokens;
  /** A fresh unguessable token for a paired device. */
  newToken(): string;
  ai?: AiHandler;
  secrets?: HubSecrets;
  /**
   * Called with the caller's name right before a call that may start a program and with null right
   * after it: the player's next program start is theirs (WirePlayerState.startedBy).
   */
  starting?(name: string | null): void;
}

export interface Dispatcher {
  dispatch(caller: Caller, method: HubMethod, args: unknown[]): Promise<DispatchResult>;
  /** The activity line other clients see after a successful call, null for calls that change nothing on the lamp. */
  activity(method: HubMethod, args: unknown[]): string | null;
}

type Handler = (caller: Caller, args: unknown[]) => Promise<DispatchResult>;

const byte = z.number().min(0).max(255);
const Rgb = z.object({ r: byte, g: byte, b: byte });
const Params = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]));
const Scene = z.looseObject({ code: z.number(), name: z.string().optional(), param: z.string().optional() });
const Music = z.object({ mode: z.number(), sensitivity: z.number(), autoColor: z.boolean().optional(), color: Rgb.optional() });
const Id = z.tuple([z.string()]);
const None = z.tuple([]);
const HEX = /^#[0-9a-f]{6}$/i;
const Secret = z.enum(SECRET_NAMES);

const OK: DispatchResult = { ok: true };
const fail = (error: string): DispatchResult => ({ ok: false, error });
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A handler that runs only when `args` match `schema`. */
function withArgs<T extends unknown[]>(schema: ZodType<T>, fn: (args: T, caller: Caller) => Promise<DispatchResult> | DispatchResult): Handler {
  return async (caller, args) => {
    const parsed = schema.safeParse(args);
    if (!parsed.success) return fail(DISPATCH_COPY.badArgs);
    return fn(parsed.data, caller);
  };
}

export function createDispatcher(o: DispatcherOptions): Dispatcher {
  const { hub } = o;
  const store = () => hub.store.getState();
  const wrongCodes = new Map<string, number>();

  const lamp = <T extends unknown[]>(schema: ZodType<T>, fn: (args: T) => Promise<unknown>): Handler =>
    withArgs(schema, async (args) => {
      await fn(args);
      return OK;
    });

  /** Runs `fn` with the caller noted as the starter of whatever program it starts. */
  async function asStarter<T>(caller: Caller, fn: () => Promise<T>): Promise<T> {
    o.starting?.(caller.name);
    try {
      const pending = fn(); // the player switches programs synchronously inside this call
      return await pending;
    } finally {
      o.starting?.(null);
    }
  }

  /** updateX(id, patch): the patched item must still pass the item's schema. */
  function update<T extends { id: string }>(list: () => T[], schema: ZodType<T>, apply: (id: string, patch: Partial<T>) => void): Handler {
    return withArgs(z.tuple([z.string(), z.unknown()]), ([id, patch]) => {
      if (!isObject(patch)) return fail(DISPATCH_COPY.badArgs);
      const item = list().find((x) => x.id === id);
      if (!item) return OK; // the action leaves a missing item alone
      const merged = schema.safeParse({ ...item, ...patch, id });
      if (!merged.success) return fail(DISPATCH_COPY.badArgs);
      apply(id, merged.data);
      return OK;
    });
  }

  const add = <T>(schema: ZodType<T>, apply: (item: T) => void): Handler =>
    withArgs(z.tuple([schema]), ([item]) => {
      apply(item);
      return OK;
    });

  const del = (apply: (id: string) => void): Handler =>
    withArgs(Id, ([id]) => {
      apply(id);
      return OK;
    });

  /** An idea through the store's own sanitizer; undefined when it is not one. */
  const cleanIdea = (v: unknown) => sanitize({ ideas: [v] }).ideas?.[0];

  const handlers: Record<HubMethod, Handler> = {
    'lamp.power': lamp(z.tuple([z.boolean()]), ([on]) => hub.lamp.power(on)),
    'lamp.setBrightness': lamp(z.tuple([z.number()]), ([p]) => hub.lamp.setBrightness(p)),
    'lamp.setColor': lamp(z.tuple([Rgb]), ([c]) => hub.lamp.setColor(c)),
    'lamp.setWhite': lamp(z.tuple([z.number()]), ([k]) => hub.lamp.setWhite(k)),
    'lamp.setSegments': lamp(z.tuple([z.array(Rgb.nullable())]), ([colors]) => hub.lamp.setSegments(colors)),
    'lamp.setSegmentBrightness': lamp(z.tuple([z.array(z.number().int()), z.number()]), ([segments, p]) =>
      hub.lamp.setSegmentBrightness(segments, p),
    ),
    'lamp.playScene': lamp(z.tuple([Scene]), ([scene]) => hub.lamp.playScene(scene)),
    'lamp.setMusic': lamp(z.tuple([Music]), ([music]) => hub.lamp.setMusic(music)),
    'lamp.setGradient': lamp(z.tuple([z.boolean()]), ([on]) => hub.lamp.setGradient(on)),
    'lamp.run': withArgs(z.tuple([ActionSchema]), async ([action], caller) => ({
      ok: true,
      value: await asStarter(caller, () => hub.lamp.run(action)),
    })),
    'lamp.refresh': lamp(None, () => hub.lamp.refresh()),
    'lamp.cancelSequence': lamp(None, async () => hub.lamp.cancelSequence()),

    'player.play': withArgs(z.tuple([LightProgramSchema, Params.optional()]), async ([program, params], caller) => {
      await asStarter(caller, () => hub.player.play(program, params));
      return OK;
    }),
    'player.playById': withArgs(z.tuple([z.string(), Params.optional()]), async ([id, params], caller) => {
      const outcome = await asStarter(caller, () => hub.playById(id, params));
      return outcome.ok ? OK : fail(outcome.error ?? DISPATCH_COPY.failed);
    }),
    'player.stop': withArgs(None, () => {
      hub.player.stop();
      return OK;
    }),
    'player.setParam': withArgs(z.tuple([z.string(), z.union([z.string(), z.number(), z.boolean()])]), ([key, value]) => {
      hub.player.setParam(key, value);
      return OK;
    }),

    'store.addProgram': add(LightProgramSchema, (p) => store().addProgram(p)),
    'store.updateProgram': update(() => store().programs, LightProgramSchema, (id, p) => store().updateProgram(id, p)),
    'store.deleteProgram': del((id) => store().deleteProgram(id)),
    'store.addPanel': add(PanelSchema, (p) => store().addPanel(p)),
    'store.updatePanel': update(() => store().panels, PanelSchema, (id, p) => store().updatePanel(id, p)),
    'store.deletePanel': del((id) => store().deletePanel(id)),
    'store.addFavorite': add(FavoriteSchema, (f) => store().addFavorite(f)),
    'store.updateFavorite': update(() => store().favorites, FavoriteSchema, (id, f) => store().updateFavorite(id, f)),
    'store.deleteFavorite': del((id) => store().deleteFavorite(id)),
    'store.addIdea': withArgs(z.tuple([z.unknown()]), ([v]) => {
      const idea = cleanIdea(v);
      if (!idea) return fail(DISPATCH_COPY.badArgs);
      store().addIdea(idea);
      return OK;
    }),
    'store.updateIdea': withArgs(z.tuple([z.string(), z.unknown()]), ([id, patch]) => {
      if (!isObject(patch)) return fail(DISPATCH_COPY.badArgs);
      const item = store().ideas.find((x) => x.id === id);
      if (!item) return OK;
      const idea = cleanIdea({ ...item, ...patch, id });
      if (!idea) return fail(DISPATCH_COPY.badArgs);
      store().updateIdea(id, idea);
      return OK;
    }),
    'store.deleteIdea': del((id) => store().deleteIdea(id)),
    'store.setSettings': withArgs(z.tuple([z.unknown()]), ([patch]) => {
      if (!isObject(patch)) return fail(DISPATCH_COPY.badArgs);
      const s = store();
      // haptics stay on each device: the hub keeps its own value
      const clean = sanitize({ settings: { ...s.settings, ...patch, haptics: s.settings.haptics } }, s).settings;
      if (!clean) return fail(DISPATCH_COPY.badArgs);
      s.setSettings(clean);
      return OK;
    }),
    'store.setCapabilities': withArgs(z.tuple([z.unknown()]), ([patch]) => {
      if (!isObject(patch)) return fail(DISPATCH_COPY.badArgs);
      store().setCapabilities(patch); // the action sanitizes
      return OK;
    }),
    'store.setLampLab': withArgs(z.tuple([z.unknown()]), ([v]) => {
      const result = v === null ? null : sanitize({ lampLab: v }).lampLab;
      if (v !== null && !result) return fail(DISPATCH_COPY.badArgs);
      store().setLampLab(result ?? null);
      return OK;
    }),
    'store.addRecentColor': withArgs(z.tuple([z.string().regex(HEX)]), ([hex]) => {
      store().addRecentColor(hex);
      return OK;
    }),
    'store.importData': withArgs(z.tuple([z.string()]), ([json]) => {
      const r = store().importData(json);
      return r.ok ? OK : fail(r.error ?? DISPATCH_COPY.failed);
    }),

    'secrets.set': withArgs(z.tuple([Secret, z.string().nullable()]), async ([name, value]) => {
      if (!o.secrets) return fail(DISPATCH_COPY.notYet);
      await o.secrets.set(name, value);
      return OK;
    }),
    'secrets.has': withArgs(z.tuple([Secret]), async ([name]) => {
      if (!o.secrets) return fail(DISPATCH_COPY.notYet);
      return { ok: true, value: await o.secrets.has(name) };
    }),
    'ai.ask': withArgs(z.tuple([z.array(z.unknown()), z.string()]), async ([history, userText], caller) => {
      if (!o.ai) return fail(DISPATCH_COPY.notYet);
      if (userText.length > AI_MAX_CHARS || history.length > AI_MAX_HISTORY) return fail(DISPATCH_COPY.tooLong);
      const chat = sanitize({ chat: history }).chat ?? [];
      // the text, and what goes along with it (action labels and errors reach Claude too)
      const tooLong = chat.some(
        ({ text, actions, suggestions, error }) => text.length > AI_MAX_CHARS || JSON.stringify({ actions, suggestions, error }).length > AI_MAX_CHARS,
      );
      if (tooLong) return fail(DISPATCH_COPY.tooLong);
      return { ok: true, value: await o.ai({ history: chat, userText, owner: caller.owner, clientId: caller.clientId, address: caller.address }) };
    }),

    'hub.release': withArgs(None, async () => {
      await hub.release();
      return OK;
    }),
    'hub.pair': withArgs(Id, ([code], caller) => {
      const tries = wrongCodes.get(caller.address) ?? 0;
      if (tries >= MAX_PAIR_TRIES) return fail(DISPATCH_COPY.tooManyCodes);
      if (code.trim() !== o.pairCode) {
        wrongCodes.set(caller.address, tries + 1);
        return fail(DISPATCH_COPY.wrongCode);
      }
      const token = o.newToken();
      o.pairTokens.add(token);
      caller.owner = true;
      return { ok: true, value: { owner: true, token } };
    }),
  };

  function programName(method: HubMethod, args: unknown[]): string | undefined {
    if (method === 'player.play' && isObject(args[0]) && typeof args[0].name === 'string') return args[0].name;
    if (method === 'player.playById' && typeof args[0] === 'string') {
      return findProgram(args[0], [...store().programs, ...BUILTIN_PROGRAMS])?.name;
    }
    return undefined;
  }

  return {
    async dispatch(caller, method, args) {
      const handler = handlers[method];
      if (!handler) return fail(DISPATCH_COPY.unknown);
      if (OWNER_ONLY.has(method) && !caller.owner) return fail(DISPATCH_COPY.ownerOnly);
      try {
        return await handler(caller, args);
      } catch (e) {
        return fail(e instanceof Error && e.message ? e.message : DISPATCH_COPY.failed);
      }
    },

    activity(method, args) {
      if (method === 'lamp.refresh') return null;
      if (!method.startsWith('lamp.') && !method.startsWith('player.')) return null;
      return describeCall(method, args, programName(method, args));
    },
  };
}
