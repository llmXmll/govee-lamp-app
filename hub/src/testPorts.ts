/**
 * TEST ONLY: `LAMP_HUB_TEST_PORTS='{"scan":51001,"listen":0,"command":51003}'` points the hub's LAN
 * client at a fake lamp's ephemeral UDP ports (e2e/hub.e2e.mjs). Unset (always, on the Mac), the hub
 * uses the lamp's real ports, LAN_PORTS. A value that is not three whole port numbers stops the hub
 * with a message rather than talking to the wrong ports. `listen` is also the port the hub binds
 * (0: any free port).
 */
import type { LanPorts } from '../../src/lib/govee/lanClient';

export const TEST_PORTS_ENV = 'LAMP_HUB_TEST_PORTS';

const isPort = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= 65535;

/** null when the variable is unset or empty; the ports when valid; an Error saying what is wrong otherwise. */
export function parseTestPorts(raw: string | undefined): LanPorts | null | Error {
  if (raw === undefined || raw.trim() === '') return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return new Error(`${TEST_PORTS_ENV} must be JSON like {"scan":51001,"listen":0,"command":51003}.`);
  }
  if (typeof v !== 'object' || v === null) return new Error(`${TEST_PORTS_ENV} must be a JSON object.`);
  const { scan, listen, command } = v as Record<string, unknown>;
  if (!isPort(scan, 1) || !isPort(command, 1) || !isPort(listen, 0)) {
    return new Error(`${TEST_PORTS_ENV} needs scan and command from 1 to 65535 and listen from 0 to 65535.`);
  }
  return { scan, listen, command };
}
