/**
 * The Govee cloud transport: LampTransport over the Platform API (PROTOCOL.md §7, §9.5).
 * Reach rather than speed: it works away from home, at one request per 6 s per lamp. The client
 * (cloudClient.ts) owns the throttle and the HTTP; this file maps the contract onto its bodies.
 * Every call settles or rejects within CLOUD_TIMING.settleMs (the 5 s rule): a value still queued
 * then goes out later, and a failure after that rejects the next call.
 */
import { clamp, fromInt, toInt, type RGB } from '../color';
import { CLOUD_TIMING, createCloudClient, type CloudCapability, type CloudClient, type CloudScene } from './cloudClient';
import { H8076_PROFILE, isSupportedSku } from './profile';
import { findScene } from './scenes';
import { LampError, type LampProfile, type LampState, type LampTransport, type SceneRef, type TransportCapabilities } from './types';

/** `maxFrameHz` is Task 1's field (the frame path's ceiling); declared here until types.ts carries it. */
export const CLOUD_CAPABILITIES: TransportCapabilities & { maxFrameHz: number } = {
  power: true,
  brightness: true,
  color: true,
  white: true,
  segmentColors: true,
  segmentBrightness: true,
  scenes: true,
  music: true,
  gradient: true,
  frameStreaming: false,
  rawPackets: false,
  readState: true,
  maxFps: 0.1,
  maxFrameHz: 0.1,
};

export interface CloudTransportOptions {
  apiKey: string;
  /** The lamp to pick from the account (LampConnection.device); else the first H8076 listed. */
  device?: string | null;
  client?: CloudClient;
  profile?: LampProfile;
}

export type CloudTransport = LampTransport & { readonly device: string | null };

const NO_LAMP = 'No Govee floor lamp in this Govee account.';
const NOT_CONNECTED = 'The Govee cloud lamp is not connected.';
const NO_CLOUD_SCENE = 'This scene is not available over the Govee cloud.';
const OFFLINE = 'The lamp is offline in the Govee cloud.';

const CAP = 'devices.capabilities.';
const cap = (type: string, instance: string, value: unknown): CloudCapability => ({ type: CAP + type, instance, value });

const normalise = (device: string) => device.trim().toUpperCase();

/** Resolves with `p`'s value, or undefined at `deadline` while `p` is still pending. */
function until<T>(p: Promise<T>, deadline: number): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), Math.max(0, deadline - Date.now()));
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

export function createCloudTransport(o: CloudTransportOptions): CloudTransport {
  const client = o.client ?? createCloudClient({ apiKey: o.apiKey });
  const profile = o.profile ?? H8076_PROFILE;
  const wanted = o.device ? normalise(o.device) : null;
  let device: string | null = null;
  let sku = profile.sku;
  let connected = false;
  /** The lamp's own lightScene options, fetched on the first scene() and kept for the transport's life. */
  let scenes: Promise<CloudScene[] | null> | null = null;

  const inRange = (i: number) => Number.isInteger(i) && i >= 0 && i < profile.segments;
  const level = (percent: number) => clamp(Math.round(percent), profile.brightness.min, profile.brightness.max);

  function write(capability: CloudCapability, key?: string): Promise<void> {
    if (!connected || !device) return Promise.reject(new LampError(NOT_CONNECTED, 'not_configured'));
    return client.control(sku, device, capability, key);
  }

  function sceneList(): Promise<CloudScene[] | null> {
    if (!scenes) {
      const d = device!;
      scenes = client.scenes(sku, d).catch(() => {
        scenes = null; // not an answer: the next scene() asks again
        return null;
      });
    }
    return scenes;
  }

  return {
    kind: 'cloud',
    capabilities: CLOUD_CAPABILITIES,
    get device() {
      return device;
    },

    async connect() {
      const devices = await client.listDevices();
      const lamps = devices.filter((d) => isSupportedSku(d.sku));
      const picked = (wanted && lamps.find((d) => normalise(d.device) === wanted)) || lamps[0];
      if (!picked) throw new LampError(NO_LAMP, 'not_configured');
      device = picked.device;
      sku = picked.sku;
      connected = true;
    },
    async disconnect() {
      connected = false;
      client.close();
    },
    isConnected: () => connected,

    power: (on) => write(cap('on_off', 'powerSwitch', on ? 1 : 0)),
    brightness: (percent) => write(cap('range', 'brightness', level(percent))),
    color: (rgb) => write(cap('color_setting', 'colorRgb', toInt(rgb))),
    white: (kelvin) =>
      write(cap('color_setting', 'colorTemperatureK', clamp(Math.round(kelvin), profile.kelvin.min, profile.kelvin.max))),

    async segmentColors(groups) {
      const writes: Promise<void>[] = [];
      for (const group of groups) {
        const segment = group.segments.filter(inRange);
        if (segment.length === 0) continue;
        writes.push(
          write(cap('segment_color_setting', 'segmentedColorRgb', { segment, rgb: toInt(group.rgb) }), `segmentedColorRgb:${segment.join(',')}`),
        );
      }
      await Promise.all(writes);
    },
    async segmentBrightness(segments, percent) {
      const segment = segments.filter(inRange);
      if (segment.length === 0) return;
      await write(
        cap('segment_color_setting', 'segmentedBrightness', { segment, brightness: level(percent) }),
        `segmentedBrightness:${segment.join(',')}`,
      );
    },

    async scene(ref: SceneRef) {
      if (!connected || !device) throw new LampError(NOT_CONNECTED, 'not_configured');
      const deadline = Date.now() + CLOUD_TIMING.settleMs;
      const catalog = findScene(ref.code);
      const name = (ref.name ?? catalog?.name)?.trim().toLowerCase();
      const list = await until(sceneList(), deadline);
      const listed = name ? list?.find((s) => s.name.trim().toLowerCase() === name) : undefined;
      const value = listed?.value ?? ref.cloud ?? catalog?.cloud;
      if (!value) throw new LampError(NO_CLOUD_SCENE, 'unsupported');
      await until(write(cap('dynamic_scene', 'lightScene', { id: value.id, paramId: value.paramId })), deadline);
    },

    music(options) {
      const autoColor = options.autoColor ?? options.rgb === undefined;
      const value: Record<string, number> = {
        musicMode: options.mode,
        sensitivity: clamp(Math.round(options.sensitivity), 0, 100),
        autoColor: autoColor ? 1 : 0,
      };
      if (!autoColor && options.rgb) value.rgb = toInt(options.rgb);
      return write(cap('music_setting', 'musicMode', value));
    },
    gradient: (on) => write(cap('toggle', 'gradientToggle', on ? 1 : 0)),

    async queryState(): Promise<Partial<LampState> | null> {
      if (!connected || !device) throw new LampError(NOT_CONNECTED, 'not_configured');
      const s = await client.state(sku, device);
      if (!s) return null;
      if (s.online === false) throw new LampError(OFFLINE, 'unreachable');
      // Only what the answer carried: a partial answer must not clear a known colour.
      const state: Partial<LampState> = { reachable: true, updatedAt: Date.now(), source: 'cloud' };
      if (typeof s.powerSwitch === 'number') state.on = s.powerSwitch === 1;
      if (typeof s.brightness === 'number') state.brightness = s.brightness;
      if (typeof s.colorTemperatureK === 'number') state.kelvin = s.colorTemperatureK > 0 ? s.colorTemperatureK : null;
      if (typeof s.colorRgb === 'number') {
        const color: RGB | null = state.kelvin ? null : fromInt(s.colorRgb); // 0 K means colour mode (§7.4)
        state.color = color;
      }
      return state;
    },
  };
}
