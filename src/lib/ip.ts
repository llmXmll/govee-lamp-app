/** Pure: "192.168.1.42" with every part 0-255 (surrounding spaces allowed). */
const IP = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function isValidIp(text: string): boolean {
  const m = IP.exec(text.trim());
  return !!m && m.slice(1).every((part) => Number(part) <= 255);
}

/**
 * True only for a dotted IPv4 host address the app or the hub may send to: every part 0-255, first
 * part below 224 (no 224.0.0.0/4 multicast such as 239.255.255.250, no 240.0.0.0/4 reserved space,
 * no 255.255.255.255), last part neither 0 nor 255 (no subnet or broadcast address).
 */
export function isUnicastTarget(host: string): boolean {
  const m = IP.exec(host);
  if (!m) return false;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return false;
  return parts[0]! < 224 && parts[3] !== 0 && parts[3] !== 255;
}
