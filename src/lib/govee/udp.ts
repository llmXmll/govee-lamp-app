/**
 * The UDP socket the LAN client uses: a thin wrapper over the local Expo module `GoveeUdp`
 * (modules/govee-udp: Swift on iOS, Kotlin on Android).
 *
 * - One socket per app, bound to 0.0.0.0:4002 (`UDP_LISTEN_PORT`); scans go to <ip>:4001 and
 *   commands to <ip>:4003, every reply comes back on 4002.
 * - Unicast only: `send` refuses any target that `isUnicastTarget` rejects before it reaches
 *   native code (the Swift side refuses them again). The app has no multicast entitlement.
 * - Absent on web and in jest: `GoveeUdp` is null there, `isUdpAvailable()` is false and
 *   `createNativeUdpSocket()` returns null, so the demo lamp runs.
 */
import { AppState, type AppStateStatus, Platform } from 'react-native';
import { GoveeUdp, type GoveeUdpNativeModule } from '../../../modules/govee-udp';

/** The port every lamp reply arrives on. */
export const UDP_LISTEN_PORT = 4002;

export type UdpErrorCode = 'LOCAL_NETWORK_DENIED' | 'BIND_FAILED' | 'SEND_FAILED' | 'CLOSED';

const UDP_ERROR_CODES: readonly UdpErrorCode[] = ['LOCAL_NETWORK_DENIED', 'BIND_FAILED', 'SEND_FAILED', 'CLOSED'];

export class UdpError extends Error {
  readonly code: UdpErrorCode;

  constructor(code: UdpErrorCode, message: string = code) {
    super(message);
    this.name = 'UdpError';
    this.code = code;
  }
}

export interface UdpMessage {
  data: Uint8Array;
  host: string;
  port: number;
}

export interface UdpSocket {
  /** Binds 0.0.0.0:4002. Idempotent. Rejects `UdpError` BIND_FAILED. */
  open(): Promise<void>;
  /** Unicast only. Rejects `UdpError` (SEND_FAILED, LOCAL_NETWORK_DENIED, CLOSED). */
  send(data: Uint8Array, host: string, port: number): Promise<void>;
  /** Idempotent. */
  close(): Promise<void>;
  /** Every datagram received on 4002; returns the unsubscribe function. */
  onMessage(fn: (m: UdpMessage) => void): () => void;
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/**
 * True only for a dotted IPv4 host address this app may send to: every part 0-255, first part
 * below 224 (no 224.0.0.0/4 multicast such as 239.255.255.250, no 240.0.0.0/4 reserved space,
 * no 255.255.255.255), last part neither 0 nor 255 (no subnet or broadcast address).
 */
export function isUnicastTarget(host: string): boolean {
  const m = IPV4.exec(host);
  if (!m) return false;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return false;
  const first = parts[0]!;
  const last = parts[3]!;
  return first < 224 && last !== 0 && last !== 255;
}

/** True when this build can talk UDP: iOS or Android with the native module linked. False on web and in jest. */
export function isUdpAvailable(): boolean {
  return (Platform.OS === 'ios' || Platform.OS === 'android') && GoveeUdp !== null;
}

/** The datagram bytes as a Uint8Array, whichever shape the native bridge handed over. */
function toBytes(data: Uint8Array | ArrayLike<number>): Uint8Array {
  return data instanceof Uint8Array ? data : Uint8Array.from(data);
}

function toUdpError(e: unknown, fallback: UdpErrorCode): UdpError {
  const code = (e as { code?: unknown } | null)?.code;
  const message = e instanceof Error ? e.message : String(e);
  if (typeof code === 'string' && (UDP_ERROR_CODES as readonly string[]).includes(code)) {
    return new UdpError(code as UdpErrorCode, message);
  }
  return new UdpError(fallback, message);
}

class NativeUdpSocket implements UdpSocket {
  private opened = false;
  /** The native open in flight: concurrent open() calls share it, close() waits for it. */
  private opening: Promise<void> | null = null;
  private subscriptions: { remove(): void }[] = [];
  private readonly listeners = new Set<(m: UdpMessage) => void>();

  constructor(private readonly native: GoveeUdpNativeModule) {}

  async open(): Promise<void> {
    if (this.opened) return;
    if (this.opening) return this.opening;
    this.opening = this.openNative().finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  private async openNative(): Promise<void> {
    this.unsubscribe();
    this.subscriptions = [
      this.native.addListener('onMessage', (event) => {
        const message: UdpMessage = { data: toBytes(event.data), host: event.host, port: event.port };
        for (const fn of this.listeners) fn(message);
      }),
      // The native receive loop died and native closed its socket: the next open() rebuilds it.
      this.native.addListener('onError', () => {
        this.opened = false;
        this.unsubscribe();
      }),
    ];
    try {
      await this.native.open(UDP_LISTEN_PORT);
    } catch (e) {
      this.unsubscribe();
      throw toUdpError(e, 'BIND_FAILED');
    }
    this.opened = true;
  }

  private unsubscribe(): void {
    for (const subscription of this.subscriptions) subscription.remove();
    this.subscriptions = [];
  }

  async send(data: Uint8Array, host: string, port: number): Promise<void> {
    if (!isUnicastTarget(host)) {
      throw new UdpError('SEND_FAILED', `Refusing a non-unicast target: ${host}`);
    }
    if (!this.opened) {
      throw new UdpError('CLOSED', 'The UDP socket is closed');
    }
    try {
      await this.native.send(data, host, port);
    } catch (e) {
      const error = toUdpError(e, 'SEND_FAILED');
      // Native closed a socket that died underneath it: the next open() builds a new one.
      if (error.code === 'CLOSED') {
        this.opened = false;
        this.unsubscribe();
      }
      throw error;
    }
  }

  async close(): Promise<void> {
    // A close() issued while open() is pending wins: wait for the open, then close.
    if (this.opening) await this.opening.catch(() => undefined);
    if (!this.opened) return;
    this.opened = false;
    this.unsubscribe();
    await this.native.close();
  }

  onMessage(fn: (m: UdpMessage) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
}

/** The real socket, or null where there is no native module (web, jest, Expo Go). */
export function createNativeUdpSocket(): UdpSocket | null {
  if (!isUdpAvailable() || GoveeUdp === null) return null;
  return new NativeUdpSocket(GoveeUdp);
}

/**
 * Calls `fn` when the app goes to the background ('background' only: 'inactive', e.g. Control
 * Center, is not leaving the app). Returns the unsubscribe function.
 */
export function onAppBackground(fn: () => void): () => void {
  const subscription = AppState.addEventListener('change', (state: AppStateStatus) => {
    if (state === 'background') fn();
  });
  return () => subscription.remove();
}

/** True while the app is in the foreground. */
export function isAppActive(): boolean {
  return AppState.currentState === 'active';
}
