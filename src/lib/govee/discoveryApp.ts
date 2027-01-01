/**
 * The app's lamp discovery: discovery.ts wired to the app's shared LAN client (lanShared.ts), the
 * phone's IP from expo-network and the native UDP module. Not pure (React Native, Expo); the Mac
 * hub calls discovery.ts with its own client instead.
 *
 * On web and in tests (no UDP) the sweep finds nothing and the probe answers null, without
 * touching the shared client.
 */
import { getIpAddressAsync } from 'expo-network';

import {
  discoverLamps as discoverWith,
  probeLamp as probeWith,
  type DiscoverOptions,
  type DiscoveryDeps,
} from './discovery';
import { getLanClient } from './lanShared';
import type { DiscoveredLamp } from './types';
import { isUdpAvailable } from './udp';

/** True when this build can talk UDP (native iOS build). False on web and in tests. */
export function isLanAvailable(): boolean {
  return isUdpAvailable();
}

/** The app's discovery dependencies: the shared LAN client and expo-network's phone IP. */
export function appDiscoveryDeps(): DiscoveryDeps {
  return {
    client: getLanClient(),
    getPhoneIp: () => getIpAddressAsync(),
  };
}

/** discovery.ts `discoverLamps` over the app's client; resolves [] where there is no UDP. */
export function discoverLamps(options: DiscoverOptions = {}): Promise<DiscoveredLamp[]> {
  if (!isLanAvailable()) return Promise.resolve([]);
  return discoverWith({ ...options, deps: appDiscoveryDeps() });
}

/** discovery.ts `probeLamp` over the app's client; resolves null where there is no UDP. */
export async function probeLamp(ip: string, timeoutMs = 1500): Promise<DiscoveredLamp | null> {
  if (!isLanAvailable()) return null;
  return probeWith(ip, timeoutMs, { client: getLanClient() });
}
