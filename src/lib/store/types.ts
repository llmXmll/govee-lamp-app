/**
 * Shape of the persisted app data (zustand store in src/lib/store/store.ts, saved with
 * AsyncStorage). Secrets (API keys, tokens) are NOT here: they live in expo-secure-store
 * (src/lib/store/secrets.ts).
 */
import type { AssistantAction } from '../ai/schema';
import type { LightProgram } from '../engine/program';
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
}

export type TransportPreference = 'auto' | TransportKind;

export interface Settings {
  /** Claude model id used by the in-app assistant. */
  aiModel: string;
  aiEffort: 'low' | 'medium' | 'high' | 'xhigh';
  transportPreference: TransportPreference;
  /** Upper bound for animation frame rate. */
  maxFps: number;
  haptics: boolean;
  /** owner/repo used when sending ideas to GitHub issues (optional). */
  githubRepo: string | null;
  /** Show raw packet tools in Studio. */
  developerMode: boolean;
}

export interface AppData {
  connection: LampConnection;
  settings: Settings;
  favorites: Favorite[];
  programs: LightProgram[];
  panels: Panel[];
  ideas: Idea[];
  chat: ChatMessage[];
  recentColors: string[];
  onboardingDone: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  aiModel: 'claude-opus-5-5',
  aiEffort: 'medium',
  transportPreference: 'auto',
  maxFps: 30,
  haptics: true,
  githubRepo: 'llmXmll/govee-lamp-app',
  developerMode: false,
};

export const DEFAULT_CONNECTION: LampConnection = {
  ip: null,
  device: null,
  sku: null,
  lastSeenAt: null,
};
