/**
 * The demo lamp: an in-memory H8076 that supports everything, with realistic latency.
 * Used on web, in tests, and whenever no real lamp is reachable.
 *
 * CONTRACT STUB: implemented test-first by the plan task that owns this file.
 */
import { notImplemented } from '../notImplemented';
import type { LampTransport, TransportCapabilities } from './types';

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
};

export interface DemoTransportOptions {
  /** Simulated round trip per command in ms (default 40; tests pass 0). */
  latencyMs?: number;
}

export interface DemoTransport extends LampTransport {
  /** Commands received, oldest first, capped at 500 (tests and the raw console). */
  readonly log: { cmd: string; at: number; args?: unknown }[];
}

export function createDemoTransport(_options: DemoTransportOptions = {}): DemoTransport {
  return notImplemented('createDemoTransport');
}
