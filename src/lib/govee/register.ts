/**
 * Plugs the real transports into connection.ts (docs/ARCHITECTURE.md: "LAN / cloud transports
 * register themselves from register.ts"). Importing this module once (the root layout, before the
 * first connectLamp()) is enough: it registers, watches AppState and the store's capabilities.
 *
 * - `lanFactory`: with a stored IP and UDP available, probes the IP (1500 ms). When nothing answers
 *   or another Govee device sits there and the lamp's device id is known, one sweep (4000 ms) looks
 *   for that id and the stored IP follows the lamp (Review Focus 1: a DHCP renewal is not "No lamp
 *   found"). Probe + sweep + the transport's own connect() probe fit inside CONNECT_TIMEOUT_MS.
 *   The transport reads the store's capabilities on every call; its cloud fallback exists when the
 *   ctx carries a Govee key (the key travels getSecret -> ctx -> createCloudTransport, nowhere else).
 * - `cloudFactory`: a cloud transport when the ctx carries a key, else null.
 * - A multi-colour paint routed to the cloud keeps at most MAX_CLOUD_GROUPS groups (the cloud's one
 *   request per 6 s cannot complete more inside the 15 s drop): the groups with most segments win.
 * - AppState 'active' refreshes the lamp state; a capabilities change re-lays the profile.
 */
import { AppState, type AppStateStatus } from 'react-native';

import { registerTransportFactory, type TransportFactory } from '../lamp/connection';
import { lamp } from '../lamp/service';
import { SETUP_COPY } from '../lamp/setup';
import { useAppStore } from '../store/store';
import { applyCapabilities, type LampCapabilities } from './capabilities';
import { createCloudTransport, type CloudTransport } from './cloud';
import { discoverLamps, isLanAvailable, probeLamp } from './discovery';
import { createLanTransport } from './lan';
import { H8076_PROFILE } from './profile';
import { LampError, type DiscoveredLamp, type SegmentColor } from './types';

export const LAN_FACTORY_TIMING = {
  /** The probe of the stored IP. */
  probeMs: 1500,
  /** The sweep for a known device id after a silent probe. */
  sweepMs: 4000,
} as const;

/** Segment-colour groups one cloud paint may carry (Task 5 review: 6 s slot, 15 s drop). */
export const MAX_CLOUD_GROUPS = 3;

export interface LanFactoryDeps {
  isLanAvailable: () => boolean;
  probeLamp: (ip: string, timeoutMs: number) => Promise<DiscoveredLamp | null>;
  discoverLamps: (o: { timeoutMs: number }) => Promise<DiscoveredLamp[]>;
  createLanTransport: typeof createLanTransport;
  createCloudTransport: typeof createCloudTransport;
}

export interface CloudFactoryDeps {
  createCloudTransport: typeof createCloudTransport;
}

const DEFAULT_LAN_DEPS: LanFactoryDeps = {
  isLanAvailable,
  probeLamp: (ip, timeoutMs) => probeLamp(ip, timeoutMs),
  discoverLamps: (o) => discoverLamps(o),
  createLanTransport,
  createCloudTransport,
};

/** Device ids compare as hex only: `aa:bb...` and `AABB...` are the same lamp. */
const deviceKey = (device: string) => device.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
const sameDevice = (a: string, b: string) => deviceKey(a) === deviceKey(b);

/** The `max` groups with most segments, in their original order; fewer pass untouched. */
export function dominantGroups(groups: SegmentColor[], max: number = MAX_CLOUD_GROUPS): SegmentColor[] {
  if (groups.length <= max) return groups;
  return groups
    .map((group, index) => ({ group, index }))
    .sort((a, b) => b.group.segments.length - a.group.segments.length || a.index - b.index)
    .slice(0, max)
    .sort((a, b) => a.index - b.index)
    .map((x) => x.group);
}

function cloudWithGroupCap(t: CloudTransport): CloudTransport {
  return {
    ...t,
    get device() {
      return t.device;
    },
    segmentColors: (groups) => t.segmentColors(dominantGroups(groups)),
  };
}

function buildCloud(deps: CloudFactoryDeps, apiKey: string, device: string | null): CloudTransport {
  return cloudWithGroupCap(deps.createCloudTransport({ apiKey, device }));
}

export function lanFactory(deps: Partial<LanFactoryDeps> = {}): TransportFactory {
  const d: LanFactoryDeps = { ...DEFAULT_LAN_DEPS, ...deps };
  return async (ctx) => {
    const { ip: storedIp, device } = ctx.connection;
    if (!storedIp || !d.isLanAvailable()) return null;

    let ip = storedIp;
    const answered = await d.probeLamp(storedIp, LAN_FACTORY_TIMING.probeMs);
    const isOurs = answered !== null && (!device || sameDevice(answered.device, device));
    if (!isOurs) {
      const moved = device ? await findByDevice(d, device) : null;
      if (!moved) throw new LampError(SETUP_COPY.noAnswer(storedIp), 'unreachable');
      ip = moved.ip;
      useAppStore.getState().setConnection({ ip, sku: moved.sku, lastSeenAt: Date.now() });
    }

    const key = ctx.secrets.goveeApiKey;
    return d.createLanTransport({
      ip,
      device,
      caps: () => useAppStore.getState().capabilities,
      maxFps: () => useAppStore.getState().settings.maxFps,
      fallback: key ? buildCloud(d, key, device) : null,
    });
  };
}

/** One sweep of the /24 for the lamp with this device id (Review Focus 1). */
async function findByDevice(d: LanFactoryDeps, device: string): Promise<DiscoveredLamp | null> {
  const lamps = await d.discoverLamps({ timeoutMs: LAN_FACTORY_TIMING.sweepMs });
  return lamps.find((l) => sameDevice(l.device, device)) ?? null;
}

export function cloudFactory(deps: Partial<CloudFactoryDeps> = {}): TransportFactory {
  const d: CloudFactoryDeps = { createCloudTransport, ...deps };
  return async (ctx) => {
    const key = ctx.secrets.goveeApiKey;
    return key ? buildCloud(d, key, ctx.connection.device) : null;
  };
}

let registered = false;

/** Registers both factories and the two watchers once; later calls do nothing. */
export function registerGoveeTransports(): void {
  if (registered) return;
  registered = true;
  registerTransportFactory('lan', lanFactory());
  registerTransportFactory('cloud', cloudFactory());

  AppState.addEventListener('change', (state: AppStateStatus) => {
    if (state === 'active') void lamp.refresh();
  });

  const layProfile = (caps: LampCapabilities) => lamp.setProfile(applyCapabilities(H8076_PROFILE, caps));
  layProfile(useAppStore.getState().capabilities);
  useAppStore.subscribe((s, prev) => {
    if (s.capabilities !== prev.capabilities) layProfile(s.capabilities);
  });
}

registerGoveeTransports();
