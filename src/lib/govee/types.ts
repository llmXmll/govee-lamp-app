/**
 * Contracts between the lamp protocol layer (transports) and the rest of the app.
 *
 * Every way of talking to the lamp (Wi-Fi LAN, Govee cloud, Bluetooth, the in-app demo lamp)
 * implements `LampTransport`. The lamp service (src/lib/lamp/service.ts) picks a transport and
 * is the only thing UI code talks to.
 *
 * Segment indexes are 0-based. Index 0 is the BOTTOM of the lamp unless
 * `LampProfile.segmentOrder` says otherwise (the transport is responsible for mapping).
 */
import type { RGB } from '../color';

export type TransportKind = 'lan' | 'cloud' | 'ble' | 'demo';

export interface MusicModeInfo {
  /** Id used by the Govee cloud API musicMode capability (Energic=1 ... Vibrate=6 on H8076). */
  id: number;
  name: string;
  /** The mode byte of the `33 05 0f` music frame (PROTOCOL.md §3.5.8). Absent: the mode is cloud only. */
  packetCode?: number;
}

export interface LampProfile {
  sku: string;
  aliases: string[];
  displayName: string;
  /** Number of individually addressable segments (H8076: 7; 14 once Lamp Lab confirms it). */
  segments: number;
  /** Physical order of segment index 0. */
  segmentOrder: 'bottom-to-top' | 'top-to-bottom';
  brightness: { min: number; max: number };
  kelvin: { min: number; max: number };
  musicModes: MusicModeInfo[];
}

/** A scene the lamp can play by itself. */
export interface SceneRef {
  /** Scene code as used by the lamp packets (0x33 0x05 0x04 <code LE>). */
  code: number;
  name?: string;
  /** Base64 multi-packet parameter blob for scenes that need one (sent as 0xA3 packets first). */
  param?: string;
  /** Cloud API identifiers ({id, paramId}) when known. */
  cloud?: { id: number; paramId: number };
}

export interface MusicOptions {
  /** Music mode id (see LampProfile.musicModes). */
  mode: number;
  /** 0-100 */
  sensitivity: number;
  autoColor?: boolean;
  /** Used when autoColor is false. */
  rgb?: RGB;
}

/** A group of segments that should all get the same color. */
export interface SegmentColor {
  segments: number[];
  rgb: RGB;
}

/** One rendered animation frame: a color per segment plus global brightness. */
export interface Frame {
  /** Length === profile.segments. Index 0 = bottom. */
  colors: RGB[];
  /** 0-100 */
  brightness: number;
  /** Set when the whole lamp shows one white temperature (lets transports use the white LEDs). */
  kelvin?: number | null;
}

/** What the app believes the lamp is showing right now. */
export interface LampState {
  reachable: boolean;
  on: boolean;
  brightness: number;
  color: RGB | null;
  kelvin: number | null;
  /** Per-segment colors when known (length === profile.segments), else null. */
  segments: (RGB | null)[] | null;
  scene: SceneRef | null;
  music: MusicOptions | null;
  gradient: boolean | null;
  updatedAt: number;
  source: TransportKind | 'optimistic';
}

export interface TransportCapabilities {
  power: boolean;
  brightness: boolean;
  color: boolean;
  white: boolean;
  segmentColors: boolean;
  segmentBrightness: boolean;
  scenes: boolean;
  music: boolean;
  gradient: boolean;
  /** Fast real-time frame streaming (e.g. DreamView "razer" over LAN). */
  frameStreaming: boolean;
  /** Can send raw 20-byte command packets (ptReal over LAN, or BLE writes). */
  rawPackets: boolean;
  /** Can read state back from the lamp. */
  readState: boolean;
  /** The tick the player uses for animations (frames per second); never above maxFrameHz. */
  maxFps: number;
  /** The measured or declared ceiling of the frame path, in Hz (LAN ptReal: capabilities.maxFrameHz). */
  maxFrameHz: number;
}

export interface LampTransport {
  readonly kind: TransportKind;
  readonly capabilities: TransportCapabilities;

  connect(): Promise<void>;
  disconnect(): Promise<void>;
  isConnected(): boolean;

  power(on: boolean): Promise<void>;
  /** 1-100 */
  brightness(percent: number): Promise<void>;
  color(rgb: RGB): Promise<void>;
  white(kelvin: number): Promise<void>;
  segmentColors(groups: SegmentColor[]): Promise<void>;
  segmentBrightness(segments: number[], percent: number): Promise<void>;
  scene(scene: SceneRef): Promise<void>;
  music(options: MusicOptions): Promise<void>;
  gradient(on: boolean): Promise<void>;

  /** Optional fast path for animations. Must not throw on dropped frames. */
  frame?(frame: Frame): Promise<void>;
  /** Optional: start/stop the fast frame stream (e.g. enable DreamView streaming). */
  startStreaming?(): Promise<void>;
  stopStreaming?(): Promise<void>;
  /** Optional: send raw 20-byte packets (advanced / nerd mode). */
  raw?(packets: Uint8Array[]): Promise<void>;

  queryState(): Promise<Partial<LampState> | null>;
}

/** A Govee lamp found on the network. */
export interface DiscoveredLamp {
  ip: string;
  device: string; // MAC-like id, e.g. "AA:BB:CC:DD:EE:FF:00:11"
  sku: string;
  bleVersionHard?: string;
  bleVersionSoft?: string;
  wifiVersionHard?: string;
  wifiVersionSoft?: string;
}

/** Errors that the UI can explain to the user. */
export class LampError extends Error {
  constructor(
    message: string,
    public readonly code:
      | 'not_configured'
      | 'unreachable'
      | 'timeout'
      | 'unsupported'
      | 'auth'
      | 'rate_limited'
      | 'native_module_missing'
      /** iOS Local Network permission refused or not yet answered. */
      | 'permission_denied'
      | 'unknown' = 'unknown',
  ) {
    super(message);
    this.name = 'LampError';
  }
}
