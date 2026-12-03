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
 *   request per 6 s cannot complete more inside the 15 s drop): the groups with most segments stay
 *   and every other segment takes the nearest kept colour, so the whole paint changes.
 * - AppState 'active' (`onForeground`): the foreground check (hub/mode.ts: look for the Mac hub and
 *   choose hub or direct mode) runs first; in hub mode nothing below runs, the hub owns the lamp.
 *   Then, while the lamp is connected over Wi-Fi, the stored IP is
 *   probed; when the lamp no longer answers there, one sweep looks for its device id and, only when
 *   it is found at another address, the stored IP follows it and the lamp reconnects (a lamp that is
 *   switched off, or Wi-Fi that is still waking, changes nothing). Then the lamp state is refreshed.
 * - A capabilities change re-lays the profile.
 * - Direct mode never arms over another streamer: each LAN transport gets DIRECT_ARM_CHECK (lan.ts
 *   reads the lamp's `status` before its first arm, only when a hub is known). Whether this phone
 *   armed the lamp is persisted in connection.directArmed; a lamp armed elsewhere shows
 *   ARMED_ELSEWHERE in the status detail.
 */
import { AppState, type AppStateStatus } from 'react-native';

import { connectLamp, registerTransportFactory, type TransportFactory } from '../lamp/connection';
import { lamp } from '../lamp/service';
import { SETUP_COPY } from '../lamp/setup';
import { useAppStore } from '../store/store';
import { applyCapabilities, type LampCapabilities } from './capabilities';
import { createCloudTransport, type CloudTransport } from './cloud';
import { discoverLamps, isLanAvailable, probeLamp } from './discoveryApp';
import { ARMED_ELSEWHERE, createLanTransport, type ArmCheck } from './lan';
import { getLanClient } from './lanShared';
import { H8076_PROFILE, isSupportedSku } from './profile';
import { LampError, type DiscoveredLamp, type SegmentColor } from './types';
import type { RGB } from '../color';

export const LAN_FACTORY_TIMING = {
  /** The probe of the stored IP. */
  probeMs: 1500,
  /** The sweep for a known device id after a silent probe. */
  sweepMs: 4000,
} as const;

/**
 * The arm check runs only when a hub is known (a saved hub address: one answered here before); with
 * none, direct mode arms exactly as it did before the hub existed. Whether this phone armed the
 * lamp is the persisted, per-device `connection.directArmed`, so an arm left by this phone's own
 * killed process counts as its own.
 */
const DIRECT_ARM_CHECK: ArmCheck = {
  active: () => useAppStore.getState().connection.hubAddress !== null,
  armedHere: () => useAppStore.getState().connection.directArmed,
  setArmedHere: (armed) => {
    if (useAppStore.getState().connection.directArmed !== armed) useAppStore.getState().setConnection({ directArmed: armed });
  },
  onArmedElsewhere: () => lamp.setStatus({ detail: ARMED_ELSEWHERE }),
};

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

/**
 * A paint of at most `max` groups: the `max` groups with most segments are kept (ties by position),
 * in their original order, and every segment of an omitted group joins the kept group whose colour
 * is nearest (squared RGB distance), so the lamp shows a `max`-colour approximation of the whole
 * paint and no segment is left as it was. Fewer groups pass untouched; the input is not mutated.
 */
export function dominantGroups(groups: SegmentColor[], max: number = MAX_CLOUD_GROUPS): SegmentColor[] {
  if (groups.length <= max) return groups;
  const ranked = groups.map((group, index) => ({ group, index })).sort((a, b) => b.group.segments.length - a.group.segments.length || a.index - b.index);
  const keptIndexes = new Set(ranked.slice(0, max).map((x) => x.index));
  const kept = groups.filter((_, index) => keptIndexes.has(index)).map((g) => ({ segments: [...g.segments], rgb: g.rgb }));
  for (const [index, group] of groups.entries()) {
    if (keptIndexes.has(index)) continue;
    let nearest = kept[0]!;
    for (const candidate of kept) if (colorDistance(candidate.rgb, group.rgb) < colorDistance(nearest.rgb, group.rgb)) nearest = candidate;
    nearest.segments.push(...group.segments);
  }
  return kept;
}

const colorDistance = (a: RGB, b: RGB) => (a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2;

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
    // Ours: the known device id, or (none stored yet) any floor lamp; another SKU never is (Review Focus 6).
    const isOurs = answered !== null && isSupportedSku(answered.sku) && (!device || sameDevice(answered.device, device));
    if (!isOurs) {
      const moved = device ? await findByDevice(d, device) : null;
      if (!moved) {
        if (answered && !isSupportedSku(answered.sku) && !device) throw new LampError(SETUP_COPY.otherSku(answered.sku), 'unsupported');
        throw new LampError(SETUP_COPY.noAnswer(storedIp), 'unreachable');
      }
      ip = moved.ip;
      useAppStore.getState().setConnection({ ip, sku: moved.sku, lastSeenAt: Date.now() });
    }

    const key = ctx.secrets.goveeApiKey;
    return d.createLanTransport({
      ip,
      device,
      client: getLanClient(),
      caps: () => useAppStore.getState().capabilities,
      maxFps: () => useAppStore.getState().settings.maxFps,
      fallback: key ? buildCloud(d, key, device) : null,
      armCheck: DIRECT_ARM_CHECK,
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

export type ForegroundDeps = Pick<LanFactoryDeps, 'isLanAvailable' | 'probeLamp' | 'discoverLamps'>;

/** One foreground check at a time: a second 'active' while it runs joins it. */
let foreground: Promise<void> | null = null;

/** Decides hub or direct mode on each foreground; set by hub/mode.ts. Until then: direct. */
let foregroundCheck: () => Promise<'hub' | 'direct'> = async () => 'direct';

export function setForegroundCheck(check: () => Promise<'hub' | 'direct'>): void {
  foregroundCheck = check;
}

/**
 * The app is in front again (Review Focus 1 and 3). The lamp may have a new address since the app
 * was last used (router restart, DHCP renewal): UDP sends to the old one "succeed" into nothing, so
 * the app would keep saying "Connected". Never rejects.
 */
export function onForeground(deps: Partial<ForegroundDeps> = {}): Promise<void> {
  if (!foreground) {
    foreground = foregroundCheck()
      .catch(() => (lamp.isRemote() ? 'hub' : 'direct'))
      .then((mode) =>
        mode === 'hub'
          ? undefined
          : followMovedLamp({ ...DEFAULT_LAN_DEPS, ...deps })
              .catch(() => false)
              .then((reconnected) => (reconnected ? undefined : lamp.refresh())),
      )
      .finally(() => {
        foreground = null;
      });
  }
  return foreground;
}

/** True when the lamp was found at a new address and reconnected there. */
async function followMovedLamp(d: ForegroundDeps): Promise<boolean> {
  const status = lamp.getStatus();
  if (status.kind !== 'lan' || !status.connected || status.connecting) return false;
  const { ip, device } = useAppStore.getState().connection;
  if (!ip || !device || !d.isLanAvailable()) return false;
  const answered = await d.probeLamp(ip, LAN_FACTORY_TIMING.probeMs);
  if (answered !== null && isSupportedSku(answered.sku) && sameDevice(answered.device, device)) return false;
  const lamps = await d.discoverLamps({ timeoutMs: LAN_FACTORY_TIMING.sweepMs });
  const moved = lamps.find((l) => sameDevice(l.device, device));
  if (!moved || moved.ip === ip) return false;
  // The user may have switched lamps or transports while the sweep ran: then this finding is moot.
  const now = useAppStore.getState().connection;
  if (now.ip !== ip || now.device !== device || lamp.getStatus().kind !== 'lan') return false;
  useAppStore.getState().setConnection({ ip: moved.ip, sku: moved.sku, lastSeenAt: Date.now() });
  await connectLamp();
  return true;
}

let registered = false;

/** Registers both factories and the two watchers once; later calls do nothing. */
export function registerGoveeTransports(): void {
  if (registered) return;
  registered = true;
  registerTransportFactory('lan', lanFactory());
  registerTransportFactory('cloud', cloudFactory());

  AppState.addEventListener('change', (state: AppStateStatus) => {
    if (state === 'active') void onForeground();
  });

  const layProfile = (caps: LampCapabilities) => lamp.setProfile(applyCapabilities(H8076_PROFILE, caps));
  layProfile(useAppStore.getState().capabilities);
  useAppStore.subscribe((s, prev) => {
    if (s.capabilities !== prev.capabilities) layProfile(s.capabilities);
  });
}

registerGoveeTransports();
