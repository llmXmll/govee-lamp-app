/**
 * Finding the lamp on the home Wi-Fi.
 *
 * CONTRACT for the UI (src/app/connect.tsx). The real implementation (unicast scan sweep of the
 * phone's /24 subnet over UDP 4001, replies on 4002, no multicast because the app has no multicast
 * entitlement) is written in the protocol phase. Until then these return nothing, so the UI can be
 * built and tested with the demo lamp.
 */
import type { DiscoveredLamp } from './types';

export interface DiscoverOptions {
  /** Total time budget for the scan (default 4000 ms). */
  timeoutMs?: number;
  /** Called as soon as each lamp answers. */
  onFound?: (lamp: DiscoveredLamp) => void;
  signal?: AbortSignal;
}

/** Scans the local network for Govee lamps with LAN Control enabled. */
export async function discoverLamps(_options: DiscoverOptions = {}): Promise<DiscoveredLamp[]> {
  return [];
}

/** Asks one IP directly whether it is a Govee lamp. Resolves null if nothing answers. */
export async function probeLamp(_ip: string, _timeoutMs = 1500): Promise<DiscoveredLamp | null> {
  return null;
}

/** True when this build can talk UDP (native iOS build). False on web and in tests. */
export function isLanAvailable(): boolean {
  return false;
}
