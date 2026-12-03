/**
 * Looks for the Mac hub on the home Wi-Fi (iPhone app). The hub answers GET /hub.json on HUB_PORT
 * with `{"app":"lamp-studio-hub",...}`: a server that answers anything else is not the hub.
 *
 * The saved address (where the hub last answered) is asked first; then every host of the lamp IP's
 * /24 (1-254, the saved one not again), HUB_SWEEP.concurrency at a time, each given timeoutMs.
 * The first host that answers wins and the requests still open are aborted. Never rejects: no
 * answer, a network error or a timeout all count as "not here", and null means no hub was found.
 *
 * Pure: no React Native imports (fetch and AbortController are globals on iOS and in Node).
 */
import { isValidIp } from '../ip';
import { HUB_PORT } from './protocol';

export const HUB_SWEEP = { concurrency: 32, timeoutMs: 400 } as const;

export const HUB_APP = 'lamp-studio-hub';

export interface FindHubOptions {
  /** Where the hub last answered (connection.hubAddress). */
  saved: string | null;
  /** The lamp's IP (connection.ip): its /24 is swept. */
  lampIp: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export const hubJsonUrl = (host: string) => `http://${host}:${HUB_PORT}/hub.json`;

/** True when `host` answers /hub.json as the lamp hub within timeoutMs (or until `stop` aborts). */
async function isHub(host: string, fetchImpl: typeof fetch, timeoutMs: number, stop: AbortSignal): Promise<boolean> {
  if (stop.aborted) return false;
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, timeoutMs);
  stop.addEventListener('abort', abort);
  try {
    const res = await fetchImpl(hubJsonUrl(host), { signal: controller.signal });
    if (!res.ok) return false;
    const body: unknown = await res.json();
    return typeof body === 'object' && body !== null && (body as { app?: unknown }).app === HUB_APP;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    stop.removeEventListener('abort', abort);
  }
}

/** Every host of ip's /24 but `skip`, or none when ip is not a dotted IPv4 address. */
function subnetHosts(ip: string | null, skip: string | null): string[] {
  if (!ip || !isValidIp(ip)) return [];
  const prefix = ip.trim().split('.').slice(0, 3).join('.');
  const hosts: string[] = [];
  for (let n = 1; n <= 254; n++) {
    const host = `${prefix}.${n}`;
    if (host !== skip) hosts.push(host);
  }
  return hosts;
}

export async function findHub(o: FindHubOptions): Promise<string | null> {
  const fetchImpl = o.fetchImpl ?? globalThis.fetch;
  const timeoutMs = o.timeoutMs ?? HUB_SWEEP.timeoutMs;
  const stop = new AbortController();

  if (o.saved && (await isHub(o.saved, fetchImpl, timeoutMs, stop.signal))) return o.saved;

  const queue = subnetHosts(o.lampIp, o.saved);
  let found: string | null = null;
  const worker = async () => {
    while (found === null) {
      const host = queue.shift();
      if (host === undefined) return;
      if ((await isHub(host, fetchImpl, timeoutMs, stop.signal)) && found === null) {
        found = host;
        stop.abort();
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(HUB_SWEEP.concurrency, queue.length) }, worker));
  return found;
}
