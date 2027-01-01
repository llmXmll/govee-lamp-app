/**
 * What the connect wizard (src/app/connect.tsx) calls; no UI here. Each helper ends in a
 * `SetupOutcome`: either the lamp connected (with the status connectLamp() gave and whether the
 * green check is due) or one plain sentence for the screen (`SETUP_COPY`).
 *
 * - `scanForLamps`: the unicast sweep, with the Local Network refusal explained in one sentence
 *   (Review Focus 2) and the web build told apart from an empty Wi-Fi.
 * - `connectByIp`: a typed address is probed first; another Govee model gets "not supported"
 *   instead of being saved (Review Focus 6). Only an H8076 reaches the store.
 * - `saveCloudKey`: the key is checked against the Govee account before it goes to the Keychain;
 *   it is never logged or put in a message.
 * - The green check (PROTOCOL.md §1.4 rule 3, DEVICE-CHECK L2a): `sendGreenCheck` sends `turn` 1
 *   and one `ptReal` with the `frame.color.green.all7` vector for the lamp's segments through the
 *   shared LAN client, stores nothing, and `answerGreenCheck` records what the owner saw.
 */
import { wholeLampSegments } from '../govee/capabilities';
import { createCloudClient } from '../govee/cloudClient';
import { isValidIpv4 } from '../govee/discovery';
import { discoverLamps, isLanAvailable, probeLamp } from '../govee/discoveryApp';
import type { LanTransport } from '../govee/lan';
import { getLanClient } from '../govee/lanShared';
import { lan, segColor } from '../govee/packets';
import { isSupportedSku } from '../govee/profile';
import { LampError, type DiscoveredLamp } from '../govee/types';
import { setSecret } from '../store/secrets';
import { useAppStore } from '../store/store';
import { connectLamp } from './connection';
import { lamp, type ConnectionStatus } from './service';

export const SETUP_COPY = {
  web: 'Scanning works in the phone app, not in the browser.',
  noWifi: 'Connect your phone to your home Wi-Fi first.',
  permission: 'Allow Local Network for Lamp Studio in the iPhone Settings app, then tap Retry.',
  noneFound: 'No lamp answered. Turn on LAN Control for the lamp in the Govee Home app, and check that your phone is on the same Wi-Fi.',
  badIp: 'That is not an IP address. It looks like 192.168.1.42.',
  noAnswer: (ip: string) => `Nothing answered at ${ip}. Check the address and that LAN Control is on.`,
  otherSku: (sku: string) => `That is a Govee ${sku}. Lamp Studio supports the H8076 floor lamp.`,
  emptyKey: 'Paste your Govee API key first.',
  badKey: 'Govee did not accept that API key.',
  noCloudLamp: 'No Govee floor lamp in this Govee account.',
  busy: 'Govee cloud is busy. Try again in a minute.',
  greenCheck: 'One quick check: is the whole lamp green right now?',
  greenYes: 'Yes, it is green',
  greenNo: 'No',
  greenLater: 'Later',
} as const;

/** When an error carries no sentence of its own. */
const GENERIC_FAILURE = 'Could not connect to the lamp.';

export type SetupOutcome =
  | {
      ok: true;
      status: ConnectionStatus;
      /** The lamp found on the Wi-Fi; null for a cloud connection. */
      lamp: DiscoveredLamp | null;
      /** LAN connected and `capabilities.lanPtReal` still 'unknown': ask the green check. */
      needsGreenCheck: boolean;
    }
  | { ok: false; message: string };

/** The whole lamp green: the `frame.color.green.all7` vector at 7 segments. */
const GREEN = { r: 0, g: 255, b: 0 };
const GREEN_CHECK_SEGMENTS = 7;

/** One sentence for any error the setup paths meet; a LampError's code decides, else its message. */
export function setupMessage(e: unknown): string {
  if (e instanceof LampError) {
    switch (e.code) {
      case 'permission_denied':
        return SETUP_COPY.permission;
      case 'auth':
        return SETUP_COPY.badKey;
      case 'rate_limited':
        return SETUP_COPY.busy;
      case 'native_module_missing':
        return SETUP_COPY.web;
      case 'not_configured':
      case 'unreachable':
      case 'timeout':
      case 'unsupported':
      case 'unknown':
        return e.message || GENERIC_FAILURE;
    }
  }
  if (e instanceof Error) return e.message || GENERIC_FAILURE;
  return typeof e === 'string' && e ? e : GENERIC_FAILURE;
}

/**
 * The unicast sweep for the wizard. Never rejects: the web build, a refused Local Network
 * permission, no Wi-Fi and an empty answer each become one sentence; lamps found give `message` null.
 */
export async function scanForLamps(o: { onFound?: (l: DiscoveredLamp) => void; signal?: AbortSignal } = {}): Promise<{
  lamps: DiscoveredLamp[];
  message: string | null;
}> {
  if (!isLanAvailable()) return { lamps: [], message: SETUP_COPY.web };
  try {
    const lamps = await discoverLamps({ onFound: o.onFound, signal: o.signal });
    return { lamps, message: lamps.length === 0 ? SETUP_COPY.noneFound : null };
  } catch (e) {
    return { lamps: [], message: setupMessage(e) };
  }
}

/** A typed address: validated, probed, and only an H8076 goes on to connectToLamp. */
export async function connectByIp(ip: string): Promise<SetupOutcome> {
  const address = ip.trim();
  if (!isValidIpv4(address)) return { ok: false, message: SETUP_COPY.badIp };
  let found: DiscoveredLamp | null;
  try {
    found = await probeLamp(address);
  } catch (e) {
    return { ok: false, message: setupMessage(e) };
  }
  if (!found) return { ok: false, message: SETUP_COPY.noAnswer(address) };
  if (!isSupportedSku(found.sku)) return { ok: false, message: SETUP_COPY.otherSku(found.sku) };
  return connectToLamp(found);
}

/** Saves the lamp (a scan result or a probed address) and connects. The demo preference gives way to auto. */
export async function connectToLamp(l: DiscoveredLamp): Promise<SetupOutcome> {
  const { setConnection } = useAppStore.getState();
  setConnection({ ip: l.ip, device: l.device, sku: l.sku, lastSeenAt: Date.now() });
  leaveDemoPreference();
  return outcome(await connectLamp(), l);
}

/**
 * Checks the key against the Govee account (listDevices) before storing it in the Keychain. The
 * account's floor lamp becomes the stored device when none is known yet; then connectLamp() runs.
 */
export async function saveCloudKey(key: string): Promise<SetupOutcome> {
  const trimmed = key.trim();
  if (!trimmed) return { ok: false, message: SETUP_COPY.emptyKey };
  const client = createCloudClient({ apiKey: trimmed });
  let lamps;
  try {
    lamps = (await client.listDevices()).filter((d) => isSupportedSku(d.sku));
  } catch (e) {
    return { ok: false, message: setupMessage(e) };
  } finally {
    client.close();
  }
  const first = lamps[0];
  if (!first) return { ok: false, message: SETUP_COPY.noCloudLamp };
  try {
    await setSecret('goveeApiKey', trimmed);
  } catch (e) {
    return { ok: false, message: setupMessage(e) };
  }
  const { connection, setConnection } = useAppStore.getState();
  if (!connection.device) setConnection({ device: first.device, sku: first.sku, lastSeenAt: Date.now() });
  leaveDemoPreference();
  return outcome(await connectLamp(), null);
}

/**
 * Turns the lamp on and paints it green with one `ptReal`, through the connected LAN transport's
 * client (the transport's own gate is closed until the answer). Resolves false, having sent
 * nothing or stored nothing, when no LAN transport is connected or a send fails.
 * // DEVICE-CHECK L2a: the lamp executes ptReal over LAN at all.
 */
export async function sendGreenCheck(): Promise<boolean> {
  const transport = lamp.getTransport();
  if (!transport || transport.kind !== 'lan') return false;
  const ip = (transport as { ip?: string }).ip ?? useAppStore.getState().connection.ip;
  if (!ip) return false;
  // The named probe is the all7 vector alone; a 14-segment profile (Lamp Lab already measured) sends nothing.
  if (lamp.profile.segments !== GREEN_CHECK_SEGMENTS) return false;
  // No keep-fresh frame of an earlier program may land between the turn and the green frame.
  (transport as LanTransport).rest();
  const client = getLanClient();
  try {
    await client.send(ip, lan.turn(true), { pacing: { afterTurnOnMs: useAppStore.getState().capabilities.wakeMs } });
    await client.send(ip, lan.ptReal([segColor(GREEN, wholeLampSegments(lamp.profile))]));
    return true;
  } catch {
    return false;
  }
}

/** What the owner saw after sendGreenCheck: green opens the ptReal gate, anything else closes it. */
export function answerGreenCheck(seen: boolean): void {
  useAppStore.getState().setCapabilities({ lanPtReal: seen ? 'confirmed' : 'unlikely', measuredAt: Date.now() });
}

function leaveDemoPreference(): void {
  const { settings, setSettings } = useAppStore.getState();
  if (settings.transportPreference === 'demo') setSettings({ transportPreference: 'auto' });
}

function outcome(status: ConnectionStatus, found: DiscoveredLamp | null): SetupOutcome {
  if (status.error) return { ok: false, message: status.error };
  const needsGreenCheck =
    status.connected && status.kind === 'lan' && useAppStore.getState().capabilities.lanPtReal === 'unknown';
  return { ok: true, status, lamp: found, needsGreenCheck };
}
