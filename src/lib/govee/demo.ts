/**
 * The demo lamp: an in-memory H8076 that supports everything, with realistic latency.
 * Used on web, in tests, and whenever no real lamp is reachable.
 */
import { clamp, equalRGB, kelvinToRgb, type RGB } from '../color';
import { H8076_PROFILE } from './profile';
import type { LampState, LampTransport, TransportCapabilities } from './types';

export const DEMO_CAPABILITIES: TransportCapabilities = {
  power: true,
  brightness: true,
  color: true,
  white: true,
  segmentColors: true,
  segmentBrightness: true,
  scenes: true,
  music: true,
  gradient: true,
  frameStreaming: true,
  rawPackets: true,
  readState: true,
  maxFps: 30,
  maxFrameHz: 60,
};

export interface DemoTransportOptions {
  /** Simulated round trip per command in ms (default 40; tests pass 0). */
  latencyMs?: number;
}

export interface DemoTransport extends LampTransport {
  /** Commands received, oldest first, capped at 500 (tests and the raw console). */
  readonly log: { cmd: string; at: number; args?: unknown }[];
}

/** What the demo lamp shows: LampState without the app's bookkeeping fields. */
type DemoLamp = Omit<LampState, 'reachable' | 'updatedAt' | 'source'>;

const MAX_LOG = 500;
const { segments: SEGMENTS, brightness: BRIGHTNESS, kelvin: KELVIN } = H8076_PROFILE;
/** Warm amber: the color the app's lamp state starts with, so connecting changes nothing on screen. */
const START_COLOR: RGB = { r: 255, g: 181, b: 71 };

const fill = (c: RGB | null): (RGB | null)[] => Array.from({ length: SEGMENTS }, () => c);
const inRange = (i: number) => Number.isInteger(i) && i >= 0 && i < SEGMENTS;

export function createDemoTransport(options: DemoTransportOptions = {}): DemoTransport {
  const latencyMs = Math.max(0, options.latencyMs ?? 40);
  const log: DemoTransport['log'] = [];
  let connected = false;
  let lamp: DemoLamp = {
    on: true,
    brightness: 80,
    color: START_COLOR,
    kelvin: null,
    segments: fill(START_COLOR),
    scene: null,
    music: null,
    gradient: false,
  };

  const roundTrip = () =>
    latencyMs > 0 ? new Promise<void>((resolve) => setTimeout(resolve, latencyMs)) : Promise.resolve();

  /** Logs a command, applies it to the in-memory lamp right away, then waits one round trip. */
  async function command(cmd: string, args: unknown, apply?: (current: DemoLamp) => Partial<DemoLamp>) {
    log.push({ cmd, at: Date.now(), args });
    if (log.length > MAX_LOG) log.splice(0, log.length - MAX_LOG);
    if (apply) lamp = { ...lamp, ...apply(lamp) };
    await roundTrip();
  }

  return {
    kind: 'demo',
    capabilities: DEMO_CAPABILITIES,
    log,
    async connect() {
      await roundTrip();
      connected = true;
    },
    async disconnect() {
      connected = false;
    },
    isConnected: () => connected,
    power: (on) => command('power', on, () => ({ on })),
    brightness: (percent) =>
      command('brightness', percent, () => ({
        brightness: clamp(Math.round(percent), BRIGHTNESS.min, BRIGHTNESS.max),
      })),
    color: (rgb) =>
      command('color', rgb, () => ({
        color: { ...rgb },
        kelvin: null,
        segments: fill({ ...rgb }),
        scene: null,
        music: null,
      })),
    white: (kelvin) =>
      command('white', kelvin, () => {
        const k = clamp(Math.round(kelvin), KELVIN.min, KELVIN.max);
        return { kelvin: k, color: null, segments: fill(kelvinToRgb(k)), scene: null, music: null };
      }),
    segmentColors: (groups) =>
      command('segmentColors', groups, (current) => {
        const segments = [...(current.segments ?? fill(current.color))];
        for (const group of groups) {
          for (const i of group.segments) if (inRange(i)) segments[i] = { ...group.rgb };
        }
        return { segments, kelvin: null, scene: null, music: null };
      }),
    segmentBrightness: (segments, percent) => command('segmentBrightness', { segments, percent }),
    scene: (scene) =>
      command('scene', scene, () => ({ scene: { ...scene }, music: null, color: null, kelvin: null, segments: null })),
    music: (music) =>
      command('music', music, () => ({ music: { ...music }, scene: null, color: null, kelvin: null, segments: null })),
    gradient: (on) => command('gradient', on, () => ({ gradient: on })),
    frame: (frame) =>
      command('frame', frame, (current) => {
        const colors = frame.colors.slice(0, SEGMENTS);
        const kelvin = frame.kelvin ?? null;
        const uniform = colors.length > 0 && colors.every((c) => equalRGB(c, colors[0]));
        return {
          segments: colors.map((c) => ({ ...c })),
          brightness: clamp(Math.round(frame.brightness), BRIGHTNESS.min, BRIGHTNESS.max),
          kelvin,
          color: kelvin !== null ? null : uniform ? { ...colors[0] } : current.color,
          scene: null,
          music: null,
        };
      }),
    raw: (packets) => command('raw', packets),
    async queryState() {
      await roundTrip();
      return { ...lamp, segments: lamp.segments && [...lamp.segments], reachable: true, source: 'demo' };
    },
  };
}
