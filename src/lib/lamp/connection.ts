/**
 * Picks and connects a transport. Transports register a factory here:
 * - 'demo' is always registered (when this module loads); it reuses one demo lamp, so reconnecting
 *   keeps what it shows, like a real lamp.
 * - 'lan' / 'cloud' / 'ble' register from src/lib/govee/register.ts (protocol plan).
 *
 * settings.transportPreference 'auto' tries, in order: lan, cloud, demo (a factory returns null
 * when it can't apply, e.g. no IP known / no Govee key). A specific kind tries only that one.
 * Only reads the store (connection, settings); never writes it.
 */
import { createDemoTransport, type DemoTransport } from '../govee/demo';
import type { LampTransport, TransportKind } from '../govee/types';
import { getSecret } from '../store/secrets';
import { useAppStore } from '../store/store';
import type { LampConnection, Settings } from '../store/types';
import { lamp, type ConnectionStatus } from './service';

export type TransportFactory = (ctx: {
  connection: LampConnection;
  settings: Settings;
  secrets: { goveeApiKey: string | null };
}) => Promise<LampTransport | null>;

export const AUTO_ORDER: TransportKind[] = ['lan', 'cloud', 'demo'];

/** Shown when no transport applied (every factory returned null or none is registered). */
const NO_LAMP_FOUND = 'No lamp found.';

const factories = new Map<TransportKind, TransportFactory>();
let attempt: Promise<ConnectionStatus> | null = null;

/** Registers (or replaces) the factory for one kind of transport. */
export function registerTransportFactory(kind: TransportKind, factory: TransportFactory): void {
  factories.set(kind, factory);
}

export function hasTransportFactory(kind: TransportKind): boolean {
  return factories.has(kind);
}

/** "192.168.1.42 over Wi-Fi" | "Govee cloud" | "Bluetooth" | "Demo lamp (not your real lamp)". */
export function describeTransport(kind: TransportKind, connection: LampConnection): string {
  switch (kind) {
    case 'lan':
      return `${connection.ip ?? 'Lamp'} over Wi-Fi`;
    case 'cloud':
      return 'Govee cloud';
    case 'ble':
      return 'Bluetooth';
    case 'demo':
      return 'Demo lamp (not your real lamp)';
  }
}

/** Concurrent calls share one attempt. Never rejects: failures are in the returned status. */
export async function connectLamp(): Promise<ConnectionStatus> {
  attempt ??= tryTransports().finally(() => {
    attempt = null;
  });
  return attempt;
}

/** Lets an attempt in flight finish first, so it cannot connect the lamp again right after. */
export async function disconnectLamp(): Promise<void> {
  if (attempt) await attempt;
  await lamp.setTransport(null);
}

async function tryTransports(): Promise<ConnectionStatus> {
  lamp.setStatus({ connecting: true, error: null });
  let error: string | null = null;
  try {
    const { connection, settings } = useAppStore.getState();
    const kinds = settings.transportPreference === 'auto' ? AUTO_ORDER : [settings.transportPreference];
    const goveeApiKey = await getSecret('goveeApiKey').catch(() => null);
    for (const kind of kinds) {
      const factory = factories.get(kind);
      if (!factory) continue;
      try {
        const transport = await factory({ connection, settings, secrets: { goveeApiKey } });
        if (!transport) continue;
        if (!transport.isConnected()) await transport.connect();
        await lamp.setTransport(transport, describeTransport(kind, connection));
        return lamp.getStatus();
      } catch (e) {
        error = errorMessage(e);
      }
    }
  } catch (e) {
    error = errorMessage(e);
  }
  await lamp.setTransport(null);
  lamp.setStatus({ connected: false, connecting: false, error: error ?? NO_LAMP_FOUND });
  return lamp.getStatus();
}

function errorMessage(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  return typeof e === 'string' && e ? e : 'Could not connect to the lamp.';
}

let demoLamp: DemoTransport | null = null;
registerTransportFactory('demo', async () => (demoLamp ??= createDemoTransport()));
