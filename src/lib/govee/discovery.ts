/**
 * Finding the lamp on the home Wi-Fi (PROTOCOL.md §2.3; plan Global Constraints "Discovery is
 * unicast").
 *
 * - Sweep (`discoverLamps`): the phone's IPv4 from expo-network, the /24 assumed, one `scan` to
 *   each of `.1`-`.254` except the phone itself (253 unicast datagrams) on port 4001, 3 ms apart;
 *   the whole sweep ends at `timeoutMs` (default 4000) whatever happened. Never a broadcast,
 *   never `.0`/`.255`, never a multicast group: the app has no multicast entitlement.
 * - Replies arrive on 4002 through `client.listen`; a lamp is routed by the datagram's source
 *   address, not the body's `ip` field. // DEVICE-CHECK L1: the reply's `ip` may be missing.
 * - Only H8076/H8076A replies are offered; other Govee SKUs, duplicate replies and datagrams that
 *   are not a `scan` reply are ignored without an error (Review Focus 6). Lamps are keyed by
 *   `device`, so a caller can find a known lamp again after its IP changed (Review Focus 1).
 * - Manual IP (`probeLamp`): one unicast probe through the client; it returns any Govee SKU so
 *   the caller can say "not supported" for another model.
 *
 * The LAN client and the phone-IP source are injected (`DiscoveryDeps`) so the sweep is tested
 * with a fake client and fake timers; the defaults are the app's shared client and expo-network.
 */
import { getIpAddressAsync } from 'expo-network';

import { LAN_PORTS, type LanClient } from './lanClient';
import { getLanClient } from './lanShared';
import { lan, parseScanReply } from './packets';
import { isSupportedSku } from './profile';
import { LampError, type DiscoveredLamp } from './types';
import { isUdpAvailable } from './udp';

export const SWEEP = {
  /** Between two scan datagrams of the sweep. */
  gapMs: 3,
  /** The sweep resolves here at the latest. */
  budgetMs: 4000,
} as const;

const MESSAGES = {
  noWifi: 'Connect your phone to your home Wi-Fi first.',
};

export interface DiscoveryDeps {
  client: LanClient;
  /** The phone's IPv4 on the Wi-Fi, or null when it has none. */
  getPhoneIp(): Promise<string | null>;
}

export interface DiscoverOptions {
  /** Total time budget for the scan (default 4000 ms). */
  timeoutMs?: number;
  /** Called as soon as each lamp answers. */
  onFound?: (lamp: DiscoveredLamp) => void;
  signal?: AbortSignal;
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** A dotted quad with every octet 0-255. */
export function isValidIpv4(ip: string): boolean {
  const m = IPV4.exec(ip);
  return m !== null && m.slice(1).every((p) => Number(p) <= 255);
}

/** A host address a datagram may go to: valid, not multicast, not a subnet or broadcast address. */
function isUnicastIpv4(ip: string): boolean {
  if (!isValidIpv4(ip)) return false;
  const parts = ip.split('.').map(Number);
  return parts[0]! < 224 && parts[3] !== 0 && parts[3] !== 255;
}

/** The 253 unicast addresses of the phone's /24, `.1`-`.254` without the phone itself. */
export function sweepTargets(phoneIp: string): string[] {
  const parts = phoneIp.split('.');
  const prefix = parts.slice(0, 3).join('.');
  const own = Number(parts[3]);
  const targets: string[] = [];
  for (let host = 1; host <= 254; host += 1) {
    if (host !== own) targets.push(`${prefix}.${host}`);
  }
  return targets;
}

/** True when this build can talk UDP (native iOS or Android build). False on web and in tests. */
export function isLanAvailable(): boolean {
  return isUdpAvailable();
}

function defaultDeps(): DiscoveryDeps {
  return {
    client: getLanClient(),
    getPhoneIp: () => getIpAddressAsync(),
  };
}

/** True for an address the sweep can start from: a routable IPv4 of the phone, not `0.0.0.0`. */
function isUsablePhoneIp(ip: string | null): ip is string {
  return ip !== null && isUnicastIpv4(ip);
}

/**
 * Scans the phone's /24 for Govee lamps with LAN Control enabled. Resolves the H8076/H8076A lamps
 * that answered, at `timeoutMs` or when `signal` aborts. Rejects `unreachable` without a Wi-Fi
 * IPv4 and `permission_denied` when Local Network access is refused.
 */
export function discoverLamps(options: DiscoverOptions & { deps?: DiscoveryDeps } = {}): Promise<DiscoveredLamp[]> {
  if (!options.deps && !isLanAvailable()) return Promise.resolve([]);
  const deps = options.deps ?? defaultDeps();
  const { client } = deps;
  const budgetMs = options.timeoutMs ?? SWEEP.budgetMs;
  const signal = options.signal;

  return new Promise<DiscoveredLamp[]>((resolve, reject) => {
    const found = new Map<string, DiscoveredLamp>();
    const owner = {};
    let done = false;
    let unlisten: (() => void) | null = null;
    let nextSend: ReturnType<typeof setTimeout> | null = null;

    const finish = (error?: LampError) => {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      if (nextSend) clearTimeout(nextSend);
      signal?.removeEventListener('abort', onAbort);
      unlisten?.();
      client.cancel(owner);
      if (error) reject(error);
      else resolve([...found.values()]);
    };
    const onAbort = () => finish();
    const deadline = setTimeout(() => finish(), budgetMs);

    if (signal?.aborted) {
      finish();
      return;
    }
    signal?.addEventListener('abort', onAbort);

    const onReply = (lamp: DiscoveredLamp) => {
      if (!isSupportedSku(lamp.sku) || found.has(lamp.device)) return;
      found.set(lamp.device, lamp);
      options.onFound?.(lamp);
    };

    const onSendFailure = (e: unknown) => {
      if (e instanceof LampError && e.code === 'permission_denied') finish(e);
      // Anything else (one address unreachable, a queued datagram timing out) is one target lost.
    };

    const sendTo = (targets: string[], index: number) => {
      if (done || index >= targets.length) return;
      client.send(targets[index]!, lan.scan(), { port: LAN_PORTS.scan, owner }).catch(onSendFailure);
      nextSend = setTimeout(() => sendTo(targets, index + 1), SWEEP.gapMs);
    };

    deps.getPhoneIp().then(
      (phoneIp) => {
        if (done) return;
        if (!isUsablePhoneIp(phoneIp)) {
          finish(new LampError(MESSAGES.noWifi, 'unreachable'));
          return;
        }
        unlisten = client.listen((d, from) => {
          if (d.cmd !== 'scan') return;
          const lamp = parseScanReply(d, from);
          if (lamp) onReply(lamp);
        });
        sendTo(sweepTargets(phoneIp), 0);
      },
      () => finish(new LampError(MESSAGES.noWifi, 'unreachable')),
    );
  });
}

/**
 * Asks one IP directly whether it is a Govee device (any SKU: the caller decides whether it is a
 * supported lamp). Resolves null when nothing answers within `timeoutMs`, for an address that is
 * not a unicast IPv4, and on web and in tests.
 */
export async function probeLamp(ip: string, timeoutMs = 1500, deps?: DiscoveryDeps): Promise<DiscoveredLamp | null> {
  if (!isUnicastIpv4(ip)) return null;
  if (!deps && !isLanAvailable()) return null;
  const { client } = deps ?? defaultDeps();
  return client.probe(ip, timeoutMs);
}
