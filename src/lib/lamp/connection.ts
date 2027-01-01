/**
 * Picks and connects a transport. Transports register a factory here:
 * - 'demo' is always registered (when this module loads); it reuses one demo lamp, so reconnecting
 *   keeps what it shows, like a real lamp.
 * - 'lan' / 'cloud' / 'ble' register from src/lib/govee/register.ts (protocol plan).
 *
 * settings.transportPreference 'auto' tries, in order: lan, cloud, demo (a factory returns null
 * when it can't apply, e.g. no IP known / no Govee key). A specific kind tries only that one.
 * Each kind gets CONNECT_TIMEOUT_MS to build and connect its transport; a transport that fails,
 * times out or arrives after that is disconnected.
 * Only reads the store (connection, settings); never writes it.
 */
import { createDemoTransport, type DemoTransport } from '../govee/demo';
import type { LampTransport, TransportKind } from '../govee/types';
import { getSecret } from '../store/secrets';
import { useAppStore } from '../store/store';
import type { LampConnection, Settings } from '../store/types';
import { disconnectQuietly, lamp, withTimeout, type ConnectionStatus } from './service';

export type TransportFactory = (ctx: {
  connection: LampConnection;
  settings: Settings;
  secrets: { goveeApiKey: string | null };
}) => Promise<LampTransport | null>;

type FactoryContext = Parameters<TransportFactory>[0];

export const AUTO_ORDER: TransportKind[] = ['lan', 'cloud', 'demo'];

/** How long one kind may take to build and connect its transport before the next kind is tried. */
export const CONNECT_TIMEOUT_MS = 8000;

/** Shown when no transport applied (every factory returned null or none is registered). */
const NO_LAMP_FOUND = 'No lamp found.';

const factories = new Map<TransportKind, TransportFactory>();

/** One connect attempt. disconnectLamp() abandons it: it then leaves the lamp and the status alone. */
interface Attempt {
  abandoned: boolean;
}

/** The attempt in flight, shared by concurrent connectLamp() calls. */
let current: { attempt: Attempt; status: Promise<ConnectionStatus> } | null = null;

/** Registers (or replaces) the factory for one kind of transport. */
export function registerTransportFactory(kind: TransportKind, factory: TransportFactory): void {
  factories.set(kind, factory);
}

export function hasTransportFactory(kind: TransportKind): boolean {
  return factories.has(kind);
}

/**
 * Whether this build can reach a real lamp (a LAN or cloud factory is registered). v1 ships with the
 * demo lamp only (Plan 2 brings the transports): the setup screen says so instead of offering a scan.
 */
export function hasRealTransport(): boolean {
  return hasTransportFactory('lan') || hasTransportFactory('cloud');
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

/**
 * Concurrent calls share one attempt. Never rejects: failures are in the returned status.
 * In hub mode (lamp.isRemote()) nothing connects: the hub owns the lamp, and only it streams.
 */
export async function connectLamp(): Promise<ConnectionStatus> {
  if (lamp.isRemote()) return lamp.getStatus();
  if (!current) {
    const attempt: Attempt = { abandoned: false };
    const status = tryTransports(attempt).finally(() => {
      if (current?.attempt === attempt) current = null;
    });
    current = { attempt, status };
  }
  return current.status;
}

/** Cancels a running sequence, abandons an attempt in flight (without waiting for it), then drops the transport. */
export async function disconnectLamp(): Promise<void> {
  lamp.cancelSequence();
  if (current) {
    current.attempt.abandoned = true;
    current = null;
  }
  await lamp.setTransport(null);
}

async function tryTransports(attempt: Attempt): Promise<ConnectionStatus> {
  lamp.setStatus({ connecting: true, error: null });
  let error: string | null = null;
  try {
    const { connection, settings } = useAppStore.getState();
    const kinds = settings.transportPreference === 'auto' ? AUTO_ORDER : [settings.transportPreference];
    const goveeApiKey = await withTimeout(getSecret('goveeApiKey'), CONNECT_TIMEOUT_MS).catch(() => null);
    for (const kind of kinds) {
      const factory = factories.get(kind);
      if (!factory || attempt.abandoned) continue;
      try {
        const transport = await connectKind(factory, { connection, settings, secrets: { goveeApiKey } }, attempt);
        if (!transport) continue;
        if (attempt.abandoned) {
          void disconnectQuietly(transport);
          break;
        }
        // The store is re-read: a LAN factory's sweep may have moved the ip since the snapshot above.
        await lamp.setTransport(transport, describeTransport(kind, useAppStore.getState().connection));
        return lamp.getStatus();
      } catch (e) {
        error = errorMessage(e);
      }
    }
  } catch (e) {
    error = errorMessage(e);
  }
  if (attempt.abandoned) return lamp.getStatus();
  await lamp.setTransport(null);
  lamp.setStatus({ connected: false, connecting: false, error: error ?? NO_LAMP_FOUND });
  return lamp.getStatus();
}

/**
 * One kind's factory() and connect(), within CONNECT_TIMEOUT_MS together. A transport whose connect
 * fails or times out, or that arrives after the kind was given up on, is disconnected.
 */
async function connectKind(
  factory: TransportFactory,
  ctx: FactoryContext,
  attempt: Attempt,
): Promise<LampTransport | null> {
  let made: LampTransport | null = null;
  let gaveUp = false;
  const drop = () => {
    if (made) void disconnectQuietly(made);
  };
  const connecting = (async () => {
    made = await factory(ctx);
    if (gaveUp || attempt.abandoned) {
      drop();
      return null;
    }
    if (made && !made.isConnected()) await made.connect();
    if (gaveUp || attempt.abandoned) {
      drop(); // it finished connecting after all: close it again
      return null;
    }
    return made;
  })();
  try {
    return await withTimeout(connecting, CONNECT_TIMEOUT_MS);
  } catch (e) {
    gaveUp = true;
    drop();
    throw e;
  }
}

function errorMessage(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  return typeof e === 'string' && e ? e : 'Could not connect to the lamp.';
}

let demoLamp: DemoTransport | null = null;
registerTransportFactory('demo', async () => (demoLamp ??= createDemoTransport()));
