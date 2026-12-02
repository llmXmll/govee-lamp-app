import { LAN_PORTS, type LanClient, type SendOptions } from './lanClient';
import type { LanDatagram } from './packets';
import { LampError, type DiscoveredLamp } from './types';
import { discoverLamps, isLanAvailable, isValidIpv4, probeLamp, sweepTargets, type DiscoveryDeps } from './discovery';

jest.mock('expo-network', () => ({ getIpAddressAsync: jest.fn(async () => '0.0.0.0') }));
jest.mock('./lanShared', () => ({ getLanClient: jest.fn() }));

import { getLanClient } from './lanShared';

const PHONE = '192.168.1.42';

interface Sent {
  ip: string;
  cmd: string;
  port: number | undefined;
  at: number;
}

function fakeClient(sendImpl?: (s: Sent) => Promise<unknown>) {
  const sent: Sent[] = [];
  const listeners = new Set<(d: LanDatagram, from: string) => void>();
  const client: LanClient = {
    send: jest.fn(async (ip: string, d: LanDatagram, o: SendOptions = {}) => {
      const s: Sent = { ip, cmd: d.cmd, port: o.port, at: Date.now() };
      sent.push(s);
      await sendImpl?.(s);
      return { queuedMs: 0 };
    }),
    request: jest.fn(async () => null),
    probe: jest.fn(async () => null),
    listen: jest.fn((fn: (d: LanDatagram, from: string) => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    }),
    cancel: jest.fn(),
    pending: jest.fn(() => 0),
    suspend: jest.fn(async () => undefined),
  };
  /** A decoded datagram arriving on 4002 from `from`. */
  const receive = (from: string, d: LanDatagram) => {
    for (const fn of [...listeners]) fn(d, from);
  };
  return { client, sent, receive, listeners };
}

const scanReply = (device: string, sku: string): LanDatagram => ({
  cmd: 'scan',
  data: { ip: '10.0.0.1', device, sku, bleVersionHard: '3.01.01', wifiVersionSoft: '1.02.11' },
});

const deps = (client: LanClient, phoneIp: string | null = PHONE): DiscoveryDeps => ({
  client,
  getPhoneIp: jest.fn(async () => phoneIp),
});

/** Resolves to the promise's outcome so a pending promise can be told apart from a settled one. */
function track<T>(p: Promise<T>) {
  const state = { settled: false, value: undefined as T | undefined, error: undefined as unknown };
  p.then(
    (v) => {
      state.settled = true;
      state.value = v;
    },
    (e) => {
      state.settled = true;
      state.error = e;
    },
  );
  return state;
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('sweepTargets', () => {
  it('"192.168.1.42" -> 253 addresses .1-.254 without .42', () => {
    const targets = sweepTargets('192.168.1.42');
    expect(targets).toHaveLength(253);
    expect(targets[0]).toBe('192.168.1.1');
    expect(targets[targets.length - 1]).toBe('192.168.1.254');
    expect(targets).not.toContain('192.168.1.42');
    expect(targets).not.toContain('192.168.1.0');
    expect(targets).not.toContain('192.168.1.255');
    expect(new Set(targets).size).toBe(253);
    for (const t of targets) expect(t.startsWith('192.168.1.')).toBe(true);
  });

  it('never yields a broadcast, subnet or multicast target for any phone address', () => {
    for (const phone of ['10.0.0.1', '172.16.5.254', '192.168.0.100']) {
      const targets = sweepTargets(phone);
      expect(targets).toHaveLength(253);
      for (const t of targets) {
        const last = Number(t.split('.')[3]);
        expect(last).toBeGreaterThanOrEqual(1);
        expect(last).toBeLessThanOrEqual(254);
        expect(t).not.toBe(phone);
      }
    }
  });
});

describe('isValidIpv4', () => {
  it('accepts dotted quads 0-255 and rejects the rest', () => {
    expect(isValidIpv4('192.168.1.42')).toBe(true);
    expect(isValidIpv4('192.168.1.300')).toBe(false);
    expect(isValidIpv4('1.2.3')).toBe(false);
    expect(isValidIpv4('')).toBe(false);
    expect(isValidIpv4(' 192.168.1.42')).toBe(false);
    expect(isValidIpv4('192.168.1.a')).toBe(false);
  });
});

describe('discoverLamps', () => {
  it('sends lan.scan() to each target on port 4001, 3 ms apart, and resolves at 4000 ms', async () => {
    const f = fakeClient();
    const result = track(discoverLamps({ deps: deps(f.client) }));
    await jest.advanceTimersByTimeAsync(0);
    expect(f.sent).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(3 * 252);
    expect(f.sent).toHaveLength(253);
    expect(f.sent.map((s) => s.ip)).toEqual(sweepTargets(PHONE));
    for (const s of f.sent) {
      expect(s.cmd).toBe('scan');
      expect(s.port).toBe(LAN_PORTS.scan);
    }
    const t0 = f.sent[0]!.at;
    f.sent.forEach((s, i) => expect(s.at - t0).toBe(3 * i));
    await jest.advanceTimersByTimeAsync(3999 - 3 * 252);
    expect(result.settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(result.settled).toBe(true);
    expect(result.value).toEqual([]);
    expect(f.sent).toHaveLength(253);
    expect(f.listeners.size).toBe(0);
  });

  it('onFound fires once per device as replies arrive; duplicates ignored; an H6199 reply is not returned', async () => {
    const f = fakeClient();
    const onFound = jest.fn();
    const result = track(discoverLamps({ deps: deps(f.client), onFound }));
    await jest.advanceTimersByTimeAsync(100);
    f.receive('192.168.1.77', scanReply('AA:BB:CC:DD:EE:FF:00:11', 'H8076'));
    expect(onFound).toHaveBeenCalledTimes(1);
    expect(onFound).toHaveBeenCalledWith(
      expect.objectContaining({ ip: '192.168.1.77', device: 'AA:BB:CC:DD:EE:FF:00:11', sku: 'H8076', bleVersionHard: '3.01.01' }),
    );
    f.receive('192.168.1.77', scanReply('AA:BB:CC:DD:EE:FF:00:11', 'H8076'));
    f.receive('192.168.1.90', scanReply('11:22:33:44:55:66:77:88', 'H6199'));
    f.receive('192.168.1.91', { cmd: 'devStatus', data: { onOff: 1 } });
    f.receive('192.168.1.92', { cmd: 'scan', data: { sku: 'H8076' } });
    f.receive('192.168.1.93', scanReply('99:88:77:66:55:44:33:22', 'h8076a'));
    expect(onFound).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(4000);
    expect(result.settled).toBe(true);
    const lamps = result.value as DiscoveredLamp[];
    expect(lamps.map((l) => l.ip)).toEqual(['192.168.1.77', '192.168.1.93']);
    expect(lamps.map((l) => l.sku)).toEqual(['H8076', 'h8076a']);
  });

  it('abort signal: stops sending and resolves with what was found so far', async () => {
    const f = fakeClient();
    const controller = new AbortController();
    const result = track(discoverLamps({ deps: deps(f.client), signal: controller.signal }));
    await jest.advanceTimersByTimeAsync(30);
    f.receive('192.168.1.5', scanReply('AA:BB:CC:DD:EE:FF:00:11', 'H8076A'));
    const sentBefore = f.sent.length;
    expect(sentBefore).toBe(11);
    controller.abort();
    await jest.advanceTimersByTimeAsync(0);
    expect(result.settled).toBe(true);
    expect((result.value as DiscoveredLamp[]).map((l) => l.ip)).toEqual(['192.168.1.5']);
    await jest.advanceTimersByTimeAsync(4000);
    expect(f.sent).toHaveLength(sentBefore);
    expect(f.listeners.size).toBe(0);
    expect(f.client.cancel).toHaveBeenCalled();
  });

  it('an already aborted signal sends nothing and resolves []', async () => {
    const f = fakeClient();
    const controller = new AbortController();
    controller.abort();
    await expect(discoverLamps({ deps: deps(f.client), signal: controller.signal })).resolves.toEqual([]);
    expect(f.sent).toHaveLength(0);
  });

  it.each([null, '0.0.0.0', 'fe80::1'])('no phone IPv4 (%s) -> rejects unreachable with the Wi-Fi sentence', async (ip) => {
    const f = fakeClient();
    const result = track(discoverLamps({ deps: deps(f.client, ip) }));
    await jest.advanceTimersByTimeAsync(0);
    expect(result.settled).toBe(true);
    expect(result.error).toBeInstanceOf(LampError);
    expect((result.error as LampError).code).toBe('unreachable');
    expect((result.error as LampError).message).toBe('Connect your phone to your home Wi-Fi first.');
    expect(f.sent).toHaveLength(0);
  });

  it('first send rejects permission_denied -> stops and rejects permission_denied', async () => {
    const denied = new LampError('Lamp Studio needs Local Network access.', 'permission_denied');
    const f = fakeClient(async () => {
      throw denied;
    });
    const result = track(discoverLamps({ deps: deps(f.client) }));
    await jest.advanceTimersByTimeAsync(0);
    expect(result.settled).toBe(true);
    expect(result.error).toBe(denied);
    await jest.advanceTimersByTimeAsync(4000);
    expect(f.sent).toHaveLength(1);
    expect(f.listeners.size).toBe(0);
  });

  it('a send that rejects unreachable is ignored and the sweep goes on', async () => {
    const f = fakeClient(async (s) => {
      if (s.ip === '192.168.1.1') throw new LampError('The lamp could not be reached over Wi-Fi.', 'unreachable');
    });
    const result = track(discoverLamps({ deps: deps(f.client) }));
    await jest.advanceTimersByTimeAsync(4000);
    expect(result.settled).toBe(true);
    expect(result.value).toEqual([]);
    expect(f.sent).toHaveLength(253);
  });

  it('a shorter timeoutMs ends the sweep early with what was found', async () => {
    const f = fakeClient();
    const result = track(discoverLamps({ deps: deps(f.client), timeoutMs: 100 }));
    await jest.advanceTimersByTimeAsync(100);
    expect(result.settled).toBe(true);
    expect(f.sent).toHaveLength(34);
  });

  it('isLanAvailable false -> discoverLamps resolves [] and sends nothing', async () => {
    expect(isLanAvailable()).toBe(false);
    await expect(discoverLamps()).resolves.toEqual([]);
    expect(getLanClient).not.toHaveBeenCalled();
  });
});

describe('probeLamp', () => {
  it('delegates to client.probe with the timeout and returns any Govee SKU', async () => {
    const f = fakeClient();
    const strip: DiscoveredLamp = { ip: '192.168.1.90', device: '11:22:33:44:55:66:77:88', sku: 'H6199' };
    (f.client.probe as jest.Mock).mockResolvedValueOnce(strip);
    await expect(probeLamp('192.168.1.90', 1500, deps(f.client))).resolves.toEqual(strip);
    expect(f.client.probe).toHaveBeenCalledWith('192.168.1.90', 1500);
  });

  it('invalid IP -> null without sending', async () => {
    const f = fakeClient();
    for (const ip of ['192.168.1.300', '1.2.3', '', 'lamp.local']) {
      await expect(probeLamp(ip, 1500, deps(f.client))).resolves.toBeNull();
    }
    expect(f.client.probe).not.toHaveBeenCalled();
    expect(f.client.send).not.toHaveBeenCalled();
  });

  it('a broadcast, subnet or multicast address -> null without sending', async () => {
    const f = fakeClient();
    for (const ip of ['192.168.1.255', '192.168.1.0', '255.255.255.255', '239.255.255.250']) {
      await expect(probeLamp(ip, 1500, deps(f.client))).resolves.toBeNull();
    }
    expect(f.client.probe).not.toHaveBeenCalled();
  });

  it('isLanAvailable false -> null without a client', async () => {
    await expect(probeLamp('192.168.1.42')).resolves.toBeNull();
    expect(getLanClient).not.toHaveBeenCalled();
  });
});
