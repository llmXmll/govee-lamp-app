/** Pure: "192.168.1.42" with every part 0-255 (surrounding spaces allowed). */
const IP = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function isValidIp(text: string): boolean {
  const m = IP.exec(text.trim());
  return !!m && m.slice(1).every((part) => Number(part) <= 255);
}
