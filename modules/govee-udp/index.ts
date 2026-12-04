/**
 * JS entry of the local Expo module `GoveeUdp` (modules/govee-udp: ios/ in Swift, android/ in Kotlin).
 *
 * `GoveeUdp` is `null` wherever the native module is absent: web, jest, Expo Go. Callers go
 * through src/lib/govee/udp.ts, which adds the unicast guard and the error mapping.
 */
import { NativeModule, requireOptionalNativeModule } from 'expo-modules-core';

/** A datagram received on the bound port, from `host:port`. */
export interface GoveeUdpMessageEvent {
  data: Uint8Array;
  host: string;
  port: number;
}

/** A socket error that is not tied to one call (the receive loop died); the socket is closed. */
export interface GoveeUdpErrorEvent {
  code: string;
  message: string;
}

export type GoveeUdpEvents = {
  onMessage: (event: GoveeUdpMessageEvent) => void;
  onError: (event: GoveeUdpErrorEvent) => void;
};

// `declare class`, as expo's own packages type their modules: the type is erased at build time.
export declare class GoveeUdpNativeModule extends NativeModule<GoveeUdpEvents> {
  /** Binds one UDP socket to 0.0.0.0:`port` (SO_REUSEADDR, SO_REUSEPORT). Rejects with code BIND_FAILED. */
  open(port: number): Promise<void>;
  /** Unicast `sendto`. Rejects with code LOCAL_NETWORK_DENIED, SEND_FAILED or CLOSED. */
  send(data: Uint8Array, host: string, port: number): Promise<void>;
  close(): Promise<void>;
}

export const GoveeUdp = requireOptionalNativeModule<GoveeUdpNativeModule>('GoveeUdp');
