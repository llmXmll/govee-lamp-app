/**
 * Who counts as the owner by address: a browser on the Mac itself. The socket's remote address is
 * loopback or one of the Mac's own interface addresses. (A paired iPhone is the other owner: see
 * hub.pair in dispatch.ts.)
 */
import os from 'node:os';

/** "::ffff:192.168.1.5" -> "192.168.1.5"; lower case; "" for undefined. */
export function normalizeAddress(address: string | undefined): string {
  const a = (address ?? '').trim().toLowerCase();
  return a.startsWith('::ffff:') ? a.slice(7) : a;
}

export function isLoopback(address: string | undefined): boolean {
  const a = normalizeAddress(address);
  return a === '::1' || a.startsWith('127.');
}

/** Every address of this machine's network interfaces (IPv4 and IPv6, loopback included). */
export function interfaceAddresses(): string[] {
  return Object.values(os.networkInterfaces())
    .flatMap((list) => list ?? [])
    .map((i) => normalizeAddress(i.address.split('%')[0]));
}

/** Loopback, or one of `own()` (default: this machine's interface addresses). */
export function isLocalAddress(address: string | undefined, own: () => string[] = interfaceAddresses): boolean {
  if (isLoopback(address)) return true;
  const a = normalizeAddress(address);
  return a !== '' && own().map(normalizeAddress).includes(a);
}

/**
 * The request's Host names this Mac: loopback (localhost, 127.x, ::1), one of `own()`, or a
 * `.local` name. A web page on any other name that resolves to this Mac (DNS rebinding) is not
 * owner even from a loopback address.
 */
export function isLocalHost(host: string | undefined, own: () => string[] = interfaceAddresses): boolean {
  if (!host) return false;
  let hostname: string;
  try {
    hostname = new URL(`http://${host}`).hostname.toLowerCase();
  } catch {
    return false;
  }
  hostname = hostname.replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '');
  if (hostname === 'localhost' || hostname.endsWith('.local')) return true;
  return isLocalAddress(hostname, own);
}
