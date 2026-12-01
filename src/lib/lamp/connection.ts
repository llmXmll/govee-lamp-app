/**
 * Picks and connects a transport. Transports register a factory here:
 * - 'demo' is always registered (when this module loads).
 * - 'lan' / 'cloud' / 'ble' register from src/lib/govee/register.ts (protocol plan).
 *
 * settings.transportPreference 'auto' tries, in order: lan, cloud, demo (a factory returns null
 * when it can't apply, e.g. no IP known / no Govee key). A specific kind tries only that one.
 * Only reads the store (connection, settings); never writes it.
 *
 * CONTRACT STUB: implemented test-first by the plan task that owns this file.
 */
import type { LampTransport, TransportKind } from '../govee/types';
import { notImplemented } from '../notImplemented';
import type { LampConnection, Settings } from '../store/types';
import type { ConnectionStatus } from './service';

export type TransportFactory = (ctx: {
  connection: LampConnection;
  settings: Settings;
  secrets: { goveeApiKey: string | null };
}) => Promise<LampTransport | null>;

export const AUTO_ORDER: TransportKind[] = ['lan', 'cloud', 'demo'];

export function registerTransportFactory(kind: TransportKind, _factory: TransportFactory): void {
  notImplemented(`registerTransportFactory(${kind})`);
}

export function hasTransportFactory(kind: TransportKind): boolean {
  return notImplemented(`hasTransportFactory(${kind})`);
}

/** "192.168.1.42 over Wi-Fi" | "Govee cloud" | "Bluetooth" | "Demo lamp (not your real lamp)". */
export function describeTransport(kind: TransportKind, _connection: LampConnection): string {
  return notImplemented(`describeTransport(${kind})`);
}

/** Concurrent calls share one attempt. Never rejects: failures are in the returned status. */
export async function connectLamp(): Promise<ConnectionStatus> {
  return notImplemented('connectLamp');
}

export async function disconnectLamp(): Promise<void> {
  notImplemented('disconnectLamp');
}
