/**
 * Shape of the persisted app data (zustand store in src/lib/store/store.ts, saved with
 * AsyncStorage). Secrets (API keys, tokens) are NOT here: they live in expo-secure-store
 * (src/lib/store/secrets.ts).
 */
import type { AssistantAction } from '../ai/schema';
import type { LightProgram } from '../engine/program';
import { DEFAULT_ENGINE, type EngineProfile, type EngineValues } from '../engine/engineProfile';
import type { LampCapabilities } from '../govee/capabilities';
import type { TransportKind } from '../govee/types';
import type { Favorite } from '../lamp/actions';
import type { Panel } from '../panels/panel';

export interface ChatActionResult {
  type: AssistantAction['type'];
  label: string;
  ok: boolean;
  error?: string;
  /** id of the program / panel / favorite / idea that was created or changed */
  refId?: string;
  /** The UI should open this item right away (savePanel with openNow). */
  autoOpen?: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  actions?: ChatActionResult[];
  suggestions?: string[];
  error?: string;
}

export interface Idea {
  id: string;
  title: string;
  details: string;
  createdAt: number;
  status: 'new' | 'shared' | 'done';
  source: 'ai' | 'user';
  githubIssueUrl?: string;
}

export interface LampConnection {
  /** Lamp IP on the home Wi-Fi (LAN control). */
  ip: string | null;
  /** Govee device id (MAC-like), used by the cloud API. */
  device: string | null;
  sku: string | null;
  lastSeenAt: number | null;
  /** iPhone app: look for the Mac hub on the home Wi-Fi and drive the lamp through it when found. */
  useHub: boolean;
  /** Where the hub last answered (host, port HUB_PORT); tried first next time. */
  hubAddress: string | null;
  /**
   * iPhone, direct mode: this phone armed the lamp's DreamView channel and has not disarmed it yet.
   * Survives an app kill, so the phone's own earlier arm is never taken for the hub's. Per device.
   */
  directArmed: boolean;
}

export type TransportPreference = 'auto' | TransportKind;

/** One probe of a Lamp Lab run (src/lib/govee/lampLab.ts). */
export type LampLabProbeId = 'latency' | 'color' | 'white' | 'frameRate' | 'segments' | 'scenes' | 'streaming';
export type LampLabStatus = 'ok' | 'warn' | 'fail' | 'skipped';

export interface LampLabProbeResult {
  id: LampLabProbeId;
  status: LampLabStatus;
  /** One plain sentence for the result row. */
  summary: string;
  /** What was sent and seen, for the detail sheet. */
  detail: string;
  data: Record<string, number | string | boolean | null>;
}

/** What one Lamp Lab run found; `capabilities` are the merged capabilities this run produced. */
export interface LampLabResult {
  startedAt: number;
  finishedAt: number;
  ip: string;
  sku: string | null;
  firmware: { bleVersionHard?: string; bleVersionSoft?: string; wifiVersionHard?: string; wifiVersionSoft?: string } | null;
  probes: LampLabProbeResult[];
  capabilities: LampCapabilities;
}

export interface Settings {
  /** Claude model id used by the in-app assistant. */
  aiModel: string;
  aiEffort: 'low' | 'medium' | 'high' | 'xhigh';
  transportPreference: TransportPreference;
  /** Superseded by engine.rateHz (kept so older backups still import); nothing reads it for playback. */
  maxFps: number;
  /** How animations are sent to the lamp (rate, softness, speed): the active engine, tuned in Engine Lab. */
  engine: EngineValues;
  /** The profiles made in Engine Lab, beside the built-in Sharp and Soft. */
  engineProfiles: EngineProfile[];
  haptics: boolean;
  /** owner/repo used when sending ideas to GitHub issues (optional). */
  githubRepo: string | null;
  /** Show raw packet tools in Studio. */
  developerMode: boolean;
}

export interface AppData {
  connection: LampConnection;
  settings: Settings;
  /** What Lamp Lab measured about the lamp (INITIAL_CAPABILITIES until a run). */
  capabilities: LampCapabilities;
  /** The last Lamp Lab run, null before the first. */
  lampLab: LampLabResult | null;
  favorites: Favorite[];
  programs: LightProgram[];
  panels: Panel[];
  ideas: Idea[];
  chat: ChatMessage[];
  recentColors: string[];
  onboardingDone: boolean;
}

/** Bounds of settings.maxFps: the Settings slider, setSettings and the import clamp share them. */
export const MAX_FPS_RANGE = { min: 1, max: 60 } as const;

export const DEFAULT_SETTINGS: Settings = {
  aiModel: 'claude-opus-5-5',
  aiEffort: 'medium',
  transportPreference: 'auto',
  maxFps: 30,
  engine: DEFAULT_ENGINE,
  engineProfiles: [],
  haptics: true,
  githubRepo: 'llmXmll/govee-lamp-app',
  developerMode: false,
};

export const DEFAULT_CONNECTION: LampConnection = {
  ip: null,
  device: null,
  sku: null,
  lastSeenAt: null,
  useHub: true,
  hubAddress: null,
  directArmed: false,
};
