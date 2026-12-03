/** Pure helpers for Settings: masking, model and effort labels, the lamp row's summary. */
import type { ConnectionStatus } from '@/lib/lamp/service';
import { matchingProfile } from '@/lib/engine/engineProfile';
import type { LampConnection, Settings } from '@/lib/store/types';

const MASK_TAIL = 3;

/** Known vendor prefixes that may stay visible in a mask; anything else shows only its tail. */
const VENDOR_PREFIX = /^(sk-ant-|github_pat_|ghp_|gho_)/;

/** "sk-ant-api03-…" -> "sk-ant-…9f2": an allowlisted vendor prefix and the last three characters. */
export function maskSecret(value: string | null): string | null {
  if (!value) return null;
  if (value.length <= MASK_TAIL * 2) return '•••';
  const prefix = VENDOR_PREFIX.exec(value)?.[1] ?? '';
  return `${prefix}…${value.slice(-MASK_TAIL)}`;
}

export const MODEL_OPTIONS: { value: string; label: string }[] = [
  { value: 'claude-opus-5-5', label: 'Opus' },
  { value: 'claude-sonnet-5-5', label: 'Sonnet' },
  { value: 'claude-haiku-5-5', label: 'Haiku' },
];

export const EFFORT_OPTIONS: { value: Settings['aiEffort']; label: string }[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
];

/** The Light engine row: the profile the engine matches, or "Custom" when it was tuned by hand. */
export const engineSummary = (settings: Pick<Settings, 'engine' | 'engineProfiles'>): string =>
  matchingProfile(settings.engine, settings.engineProfiles)?.name ?? 'Custom';

/** "Opus · Medium" (an unknown model id is shown as is). */
export function modelSummary(model: string, effort: Settings['aiEffort']): string {
  const m = MODEL_OPTIONS.find((o) => o.value === model)?.label ?? model;
  const e = EFFORT_OPTIONS.find((o) => o.value === effort)?.label ?? effort;
  return `${m} · ${e}`;
}

/** `live`: the lamp answers through the Mac hub (a green dot). */
export type LampTone = 'ok' | 'busy' | 'error' | 'off' | 'live';

const TRANSPORT_NAME = { lan: 'LAN', cloud: 'Cloud', ble: 'Bluetooth', demo: 'Demo lamp' } as const;

/** The Lamp row: "LAN · 192.168.1.42" / "Connected" and a tone for the status dot. */
export function lampSummary(status: ConnectionStatus, connection: LampConnection): { subtitle: string; value: string; tone: LampTone } {
  if (status.connecting) return { subtitle: 'Looking for your lamp', value: 'Connecting…', tone: 'busy' };
  if (status.error) return { subtitle: status.error, value: 'Error', tone: 'error' };
  if (status.connected && status.kind) {
    const name = TRANSPORT_NAME[status.kind];
    const subtitle = status.kind === 'lan' && connection.ip ? `${name} · ${connection.ip}` : name;
    return { subtitle, value: status.kind === 'demo' ? 'Demo' : 'Connected', tone: 'ok' };
  }
  return { subtitle: connection.ip ? `LAN · ${connection.ip}` : 'Tap to set up', value: 'Not connected', tone: 'off' };
}

/** The direct Lamp row on the iPhone, where a hub is the other way: "Direct · LAN · 192.168.1.42" once connected. */
export function directLampSummary(status: ConnectionStatus, connection: LampConnection): ReturnType<typeof lampSummary> {
  const summary = lampSummary(status, connection);
  return summary.tone === 'ok' ? { ...summary, subtitle: `Direct · ${summary.subtitle}` } : summary;
}

export const HUB_LAMP_COPY = {
  viaWeb: 'Connected via Mac hub',
  viaApp: 'Via Mac hub',
  lost: 'Reconnecting to the lamp hub',
  finding: 'Looking for the Mac hub',
} as const;

/**
 * The Lamp row in hub mode. `status` is the hub's lamp as it reports it; `web` picks the browser's
 * words ("Connected via Mac hub", "Live") or the iPhone app's ("Via Mac hub", "Connected").
 */
export function hubLampSummary(status: ConnectionStatus, hub: { connected: boolean; everConnected: boolean }, web: boolean): { subtitle: string; value: string; tone: LampTone } {
  const via = web ? HUB_LAMP_COPY.viaWeb : HUB_LAMP_COPY.viaApp;
  if (!hub.connected) return { subtitle: hub.everConnected ? HUB_LAMP_COPY.lost : HUB_LAMP_COPY.finding, value: 'Offline', tone: 'busy' };
  if (status.error) return { subtitle: status.error, value: 'Error', tone: 'error' };
  if (status.connecting) return { subtitle: HUB_LAMP_COPY.viaApp, value: 'Connecting…', tone: 'busy' };
  if (status.connected) return { subtitle: via, value: web ? 'Live' : 'Connected', tone: 'live' };
  return { subtitle: HUB_LAMP_COPY.viaApp, value: 'Not connected', tone: 'off' };
}

export type SecretSaveResult = { ok: true } | { ok: false; error: string };

/**
 * A Settings Save / Remove of a secret: runs `save` (setSecret, which rejects when the Keychain write
 * fails and caches nothing then) and gives the row its outcome instead of throwing, so the row shows
 * the reason and clears its busy state.
 */
export async function runSecretSave(save: () => Promise<void>): Promise<SecretSaveResult> {
  try {
    await save();
    return { ok: true };
  } catch (e) {
    const reason = e instanceof Error && e.message ? e.message : null;
    return { ok: false, error: reason ? `The key was not saved: ${reason}` : 'The key was not saved.' };
  }
}
