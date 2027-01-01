import { lan, segColor, toHex, utf8Decode, utf8Encode, type LanDatagram } from './packets';
import { LampError } from './types';
import type { UdpMessage, UdpSocket } from './udp';
import { vecHex } from './vectors.testutil';
import { LAN_PORTS, LAN_TIMING, createLanClient, type LanClient } from './lanClient';

const LAMP = '192.0.2.10';
const OTHER = '192.0.2.11';

interface Sent {
  bytes: Uint8Array;
  host: string;
  port: number;
  at: number;
}

/** What the native side would throw: an Error carrying a `code`. */
class FakeUdpError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

interface Behaviour {
  /** Called for every socket.send; its promise is the socket's send promise. */
  onSend?: (s: Sent, index: number) => Promise<void> | void;
  open?: () => Promise<void>;
}

function fakeSocket(behaviour: Behaviour = {}) {
  const sent: Sent[] = [];
  const listeners = new Set<(m: UdpMessage) => void>();
  const socket: UdpSocket = {
    open: jest.fn(behaviour.open ?? (async () => undefined)),
    send: jest.fn(async (data: Uint8Array, host: string, port: number) => {
      const s: Sent = { bytes: data, host, port, at: Date.now() };
      sent.push(s);
      await behaviour.onSend?.(s, sent.length - 1);
    }),
    close: jest.fn(async () => undefined),
    onMessage: (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
  /** A datagram arriving on 4002 from `host`: an object is JSON-encoded, a string is sent as-is. */
  const receive = (host: string, body: unknown) => {
    const data = utf8Encode(typeof body === 'string' ? body : JSON.stringify(body));
    for (const fn of listeners) fn({ data, host, port: LAN_PORTS.listen });
  };
  return { socket, sent, receive, listeners };
}

const cmdOf = (s: Sent): string => (JSON.parse(utf8Decode(s.bytes)) as { msg: { cmd: string } }).msg.cmd;
const cmds = (sent: Sent[]) => sent.map(cmdOf);
const times = (sent: Sent[]) => sent.map((s) => s.at);
const forIp = (sent: Sent[], ip: string) => sent.filter((s) => s.host === ip);

/** Attaches handlers right away so a rejection is never unhandled, and exposes the outcome. */
function track<T>(p: Promise<T>) {
  const t = { settled: false, value: undefined as T | undefined, error: undefined as unknown };
  p.then(
    (v) => {
      t.settled = true;
      t.value = v;
    },
    (e) => {
      t.settled = true;
      t.error = e;
    },
  );
  return t;
}

const expectLampError = (e: unknown, code: LampError['code']) => {
  expect(e).toBeInstanceOf(LampError);
  expect((e as LampError).code).toBe(code);
};

const red = segColor({ r: 255, g: 0, b: 0 }, [0, 1, 2, 3, 4, 5, 6]);
const ptReal = (): LanDatagram => lan.ptReal([red]);

const scanReply = (device = 'AA:BB:CC:DD:EE:FF:00:11') => ({
  msg: { cmd: 'scan', data: { ip: LAMP, device, sku: 'H8076', wifiVersionSoft: '1.00.01' } },
});

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(0);
});

afterEach(() => {
  jest.useRealTimers();
});

test('constants match the Global Constraints', () => {
  expect(LAN_PORTS).toEqual({ scan: 4001, listen: 4002, command: 4003 });
  expect(LAN_TIMING).toEqual({
    gapMs: 20,
    ptRealGapMs: 50,
    minPtRealGapMs: 16,
    minRazerGapMs: 8,
    afterTurnOnMs: 1000,
    callTimeoutMs: 5000,
    probeResendMs: 500,
    probeTimeoutMs: 1500,
  });
});

test('opens the socket on first send; send resolves {queuedMs} when the datagram is handed to the socket', async () => {
  const { socket, sent } = fakeSocket();
  const c = createLanClient(() => socket);
  expect(socket.open).not.toHaveBeenCalled();

  const p = track(c.send(LAMP, lan.brightness(50)));
  await jest.advanceTimersByTimeAsync(0);
  expect(socket.open).toHaveBeenCalledTimes(1);
  expect(p.settled).toBe(false);

  await jest.advanceTimersByTimeAsync(LAN_TIMING.gapMs);
  expect(p.settled).toBe(true);
  // The scan that precedes the first command took the first slot: the brightness left 20 ms in.
  expect(p.value).toEqual({ queuedMs: 20 });
  expect(sent).toHaveLength(2);
  expect(sent[1]).toMatchObject({ host: LAMP, port: LAN_PORTS.command });
  expect(toHex(sent[1].bytes)).toBe(vecHex('lan.datagram.brightness.50'));

  // A second send reuses the open socket.
  const q = track(c.send(LAMP, lan.turn(false)));
  await jest.advanceTimersByTimeAsync(LAN_TIMING.gapMs);
  expect(q.value).toEqual({ queuedMs: 20 });
  expect(socket.open).toHaveBeenCalledTimes(1);
  expect(toHex(sent[2].bytes)).toBe(vecHex('lan.datagram.turn.off'));
});

test('datagrams to one ip leave in call order, >= 20 ms apart; ptReal after ptReal >= 50 ms by default; pacing {ptRealGapMs: 16} -> 16 ms; {ptRealGapMs: 5} is raised to 16', async () => {
  const { socket, sent } = fakeSocket();
  const c = createLanClient(() => socket);
  const calls = [
    c.send(LAMP, lan.brightness(50)),
    c.send(LAMP, lan.color({ r: 255, g: 0, b: 0 })),
    c.send(LAMP, ptReal()),
    c.send(LAMP, ptReal()),
    c.send(LAMP, ptReal(), { pacing: { ptRealGapMs: 16 } }),
    c.send(LAMP, ptReal(), { pacing: { ptRealGapMs: 5 } }),
    c.send(LAMP, lan.brightness(60)),
  ].map(track);
  await jest.advanceTimersByTimeAsync(1000);

  expect(cmds(sent)).toEqual(['scan', 'brightness', 'colorwc', 'ptReal', 'ptReal', 'ptReal', 'ptReal', 'brightness']);
  expect(times(sent)).toEqual([0, 20, 40, 60, 110, 126, 142, 162]);
  expect(calls.map((t) => t.value)).toEqual([
    { queuedMs: 20 },
    { queuedMs: 40 },
    { queuedMs: 60 },
    { queuedMs: 110 },
    { queuedMs: 126 },
    { queuedMs: 142 },
    { queuedMs: 162 },
  ]);
  expect(toHex(sent[2].bytes)).toBe(vecHex('lan.datagram.colorwc.red'));
});

test('after turn on the next datagram to that ip waits 1000 ms; pacing {afterTurnOnMs: 300} on the turn call -> 300 ms', async () => {
  const { socket, sent } = fakeSocket();
  const c = createLanClient(() => socket);
  void track(c.send(LAMP, lan.turn(true)));
  void track(c.send(LAMP, lan.brightness(50)));
  void track(c.send(LAMP, lan.turn(false)));
  void track(c.send(LAMP, lan.brightness(50)));
  void track(c.send(LAMP, lan.turn(true), { pacing: { afterTurnOnMs: 300 } }));
  void track(c.send(LAMP, lan.brightness(50)));
  await jest.advanceTimersByTimeAsync(3000);

  expect(cmds(sent)).toEqual(['scan', 'turn', 'brightness', 'turn', 'brightness', 'turn', 'brightness']);
  expect(times(sent)).toEqual([0, 20, 1020, 1040, 1060, 1080, 1380]);
  expect(toHex(sent[1].bytes)).toBe(vecHex('lan.datagram.turn.on'));
});

test('calls to two ips are not paced against each other', async () => {
  const { socket, sent } = fakeSocket();
  const c = createLanClient(() => socket);
  void track(c.send(LAMP, lan.turn(true)));
  void track(c.send(LAMP, lan.brightness(50)));
  void track(c.send(OTHER, lan.brightness(50)));
  void track(c.send(OTHER, lan.brightness(60)));
  await jest.advanceTimersByTimeAsync(2000);

  expect(times(forIp(sent, LAMP))).toEqual([0, 20, 1020]);
  expect(cmds(forIp(sent, OTHER))).toEqual(['scan', 'brightness', 'brightness']);
  expect(times(forIp(sent, OTHER))).toEqual([0, 20, 40]);
});

// DEVICE-CHECK L4, Review Focus 3
test('after (re)open, the first datagram to an ip on 4003 is preceded by lan.scan() to ip:4001', async () => {
  const { socket, sent } = fakeSocket();
  const c = createLanClient(() => socket);
  void track(c.send(LAMP, lan.brightness(50)));
  await jest.advanceTimersByTimeAsync(100);
  expect(sent[0]).toMatchObject({ host: LAMP, port: LAN_PORTS.scan });
  expect(toHex(sent[0].bytes)).toBe(vecHex('lan.datagram.scan'));
  expect(sent[1]).toMatchObject({ host: LAMP, port: LAN_PORTS.command });

  // While the socket stays open, no further scan is inserted for that ip.
  void track(c.send(LAMP, lan.brightness(51)));
  await jest.advanceTimersByTimeAsync(100);
  expect(cmds(sent)).toEqual(['scan', 'brightness', 'brightness']);

  // The app goes to the background: the socket closes. The first command after reopening gets a scan.
  await c.suspend();
  expect(socket.close).toHaveBeenCalledTimes(1);
  const p = track(c.send(LAMP, lan.brightness(52)));
  await jest.advanceTimersByTimeAsync(100);
  expect(socket.open).toHaveBeenCalledTimes(2);
  expect(cmds(sent)).toEqual(['scan', 'brightness', 'brightness', 'scan', 'brightness']);
  expect(sent[3]).toMatchObject({ host: LAMP, port: LAN_PORTS.scan });
  expect(p.value).toEqual({ queuedMs: 20 });

  // A probe's scan counts: the next command to that ip needs no extra scan.
  const { socket: s2, sent: sent2 } = fakeSocket();
  const e = createLanClient(() => s2);
  void track(e.probe(LAMP));
  await jest.advanceTimersByTimeAsync(0);
  void track(e.send(LAMP, lan.brightness(50)));
  await jest.advanceTimersByTimeAsync(100);
  expect(cmds(sent2)).toEqual(['scan', 'brightness']);
});

test('a socket send that never settles rejects LampError timeout at 5000 ms and the queue moves on', async () => {
  const { socket, sent } = fakeSocket({
    onSend: (_s, index) => (index === 1 ? new Promise<void>(() => undefined) : undefined),
  });
  const c = createLanClient(() => socket);
  const stuck = track(c.send(LAMP, lan.brightness(50)));
  const next = track(c.send(LAMP, lan.brightness(60)));
  await jest.advanceTimersByTimeAsync(4999);
  expect(stuck.settled).toBe(false);
  expect(next.value).toEqual({ queuedMs: 40 });
  await jest.advanceTimersByTimeAsync(1);
  expect(stuck.settled).toBe(true);
  expectLampError(stuck.error, 'timeout');
  expect(times(sent)).toEqual([0, 20, 40]);
});

test('a queued datagram not sent within 5000 ms of its call rejects timeout and is never sent', async () => {
  const { socket, sent } = fakeSocket();
  const c = createLanClient(() => socket);
  void track(c.send(LAMP, lan.turn(true), { pacing: { afterTurnOnMs: 6000 } }));
  const late = track(c.send(LAMP, lan.brightness(50)));
  await jest.advanceTimersByTimeAsync(4999);
  expect(late.settled).toBe(false);
  expect(c.pending(LAMP)).toBe(1);
  await jest.advanceTimersByTimeAsync(1);
  expectLampError(late.error, 'timeout');
  expect(c.pending(LAMP)).toBe(0);
  await jest.advanceTimersByTimeAsync(3000);
  expect(cmds(sent)).toEqual(['scan', 'turn']);
});

// Review Focus 2
test('LOCAL_NETWORK_DENIED -> rejects LampError permission_denied; the socket is closed and the next send reopens it', async () => {
  const { socket, sent } = fakeSocket({
    onSend: (_s, index) => (index === 0 ? Promise.reject(new FakeUdpError('LOCAL_NETWORK_DENIED')) : undefined),
  });
  const c = createLanClient(() => socket);
  const denied = track(c.send(LAMP, lan.brightness(50)));
  const alsoDenied = track(c.send(LAMP, lan.brightness(60)));
  await jest.advanceTimersByTimeAsync(100);
  expectLampError(denied.error, 'permission_denied');
  expect((denied.error as LampError).message).toMatch(/Local Network/);
  expectLampError(alsoDenied.error, 'permission_denied');
  expect(socket.close).toHaveBeenCalledTimes(1);
  expect(c.pending(LAMP)).toBe(0);
  expect(cmds(sent)).toEqual(['scan']);

  // The user allowed it: the next send rebuilds the socket and works.
  const ok = track(c.send(LAMP, lan.brightness(70)));
  await jest.advanceTimersByTimeAsync(100);
  expect(socket.open).toHaveBeenCalledTimes(2);
  expect(ok.value).toEqual({ queuedMs: 20 });
  expect(cmds(sent)).toEqual(['scan', 'scan', 'brightness']);
});

test('an open that fails rejects every queued call with unreachable; the next send tries to open again', async () => {
  let opens = 0;
  const { socket, sent } = fakeSocket({
    open: async () => {
      if (++opens === 1) throw new FakeUdpError('BIND_FAILED');
    },
  });
  const c = createLanClient(() => socket);
  const a = track(c.send(LAMP, lan.brightness(50)));
  const b = track(c.send(OTHER, lan.brightness(50)));
  await jest.advanceTimersByTimeAsync(100);
  expectLampError(a.error, 'unreachable');
  expectLampError(b.error, 'unreachable');
  expect(sent).toHaveLength(0);

  const ok = track(c.send(LAMP, lan.brightness(50)));
  await jest.advanceTimersByTimeAsync(100);
  expect(ok.value).toEqual({ queuedMs: 20 });
  expect(socket.open).toHaveBeenCalledTimes(2);
});

test('makeSocket() returning null -> rejects native_module_missing "Wi-Fi control needs the phone app, not the browser."', async () => {
  const c = createLanClient(() => null);
  const p = track(c.send(LAMP, lan.brightness(50)));
  await jest.advanceTimersByTimeAsync(0);
  expectLampError(p.error, 'native_module_missing');
  expect((p.error as LampError).message).toBe('Wi-Fi control needs the phone app, not the browser.');
  expect(c.pending(LAMP)).toBe(0);
  const q = track(c.probe(LAMP));
  await jest.advanceTimersByTimeAsync(0);
  expectLampError(q.error, 'native_module_missing');
});

test('a non-unicast target is refused before anything reaches the socket', async () => {
  const { socket, sent } = fakeSocket();
  const c = createLanClient(() => socket);
  for (const ip of ['239.255.255.250', '255.255.255.255', '192.168.1.255', '192.168.1.0', 'lamp.local']) {
    const p = track(c.send(ip, lan.brightness(50)));
    await jest.advanceTimersByTimeAsync(0);
    expectLampError(p.error, 'unsupported');
  }
  expect(socket.open).not.toHaveBeenCalled();
  expect(sent).toHaveLength(0);
});

test('request resolves the first reply from that ip with the same cmd; null after timeoutMs; replies from other ips ignored', async () => {
  const { socket, sent, receive } = fakeSocket();
  const c = createLanClient(() => socket);
  const r = track(c.request(LAMP, lan.devStatus(), 500));
  await jest.advanceTimersByTimeAsync(20);
  expect(cmds(sent)).toEqual(['scan', 'devStatus']);
  expect(toHex(sent[1].bytes)).toBe(vecHex('lan.datagram.devStatus'));

  const status = { onOff: 1, brightness: 50, color: { r: 255, g: 0, b: 0 }, colorTemInKelvin: 0 };
  receive(OTHER, { msg: { cmd: 'devStatus', data: status } });
  receive(LAMP, scanReply());
  expect(r.settled).toBe(false);
  receive(LAMP, { msg: { cmd: 'devStatus', data: status } });
  await jest.advanceTimersByTimeAsync(0);
  expect(r.value).toEqual({ cmd: 'devStatus', data: status });

  // No reply: null 500 ms after the datagram left (it left 20 ms after the call).
  const none = track(c.request(LAMP, lan.devStatus(), 500));
  await jest.advanceTimersByTimeAsync(20 + 499);
  expect(none.settled).toBe(false);
  await jest.advanceTimersByTimeAsync(1);
  expect(none.settled).toBe(true);
  expect(none.value).toBeNull();

  // A late reply is not delivered to anyone.
  receive(LAMP, { msg: { cmd: 'devStatus', data: status } });
  await jest.advanceTimersByTimeAsync(0);
  expect(none.value).toBeNull();
});

test('request never waits longer than 5000 ms even with a longer timeoutMs', async () => {
  const { socket } = fakeSocket();
  const c = createLanClient(() => socket);
  const r = track(c.request(LAMP, lan.devStatus(), 60_000));
  await jest.advanceTimersByTimeAsync(4999);
  expect(r.settled).toBe(false);
  await jest.advanceTimersByTimeAsync(1);
  expect(r.value).toBeNull();
});

test('two concurrent requests for (ip, devStatus) share one datagram and one reply', async () => {
  const { socket, sent, receive } = fakeSocket();
  const c = createLanClient(() => socket);
  const a = track(c.request(LAMP, lan.devStatus(), 500));
  const b = track(c.request(LAMP, lan.devStatus(), 500));
  const other = track(c.request(LAMP, lan.status(), 500));
  await jest.advanceTimersByTimeAsync(100);
  expect(cmds(sent)).toEqual(['scan', 'devStatus', 'status']);

  const status = { onOff: 0, brightness: 1, color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 4000 };
  receive(LAMP, { msg: { cmd: 'devStatus', data: status } });
  await jest.advanceTimersByTimeAsync(0);
  expect(a.value).toEqual({ cmd: 'devStatus', data: status });
  expect(b.value).toEqual({ cmd: 'devStatus', data: status });
  expect(other.settled).toBe(false);

  // Once answered, a new request sends a new datagram.
  void track(c.request(LAMP, lan.devStatus(), 500));
  await jest.advanceTimersByTimeAsync(100);
  expect(cmds(sent)).toEqual(['scan', 'devStatus', 'status', 'devStatus']);
});

test('probe sends the scan, resends at 500 ms, resolves the parsed reply, null at 1500 ms', async () => {
  const { socket, sent, receive } = fakeSocket();
  const c = createLanClient(() => socket);
  const p = track(c.probe(LAMP));
  await jest.advanceTimersByTimeAsync(0);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ host: LAMP, port: LAN_PORTS.scan, at: 0 });
  expect(toHex(sent[0].bytes)).toBe(vecHex('lan.datagram.scan'));
  await jest.advanceTimersByTimeAsync(499);
  expect(sent).toHaveLength(1);
  await jest.advanceTimersByTimeAsync(1);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toMatchObject({ host: LAMP, port: LAN_PORTS.scan, at: 500 });

  // A reply without device/sku is not a lamp; the real one resolves with the source address as ip.
  receive(LAMP, { msg: { cmd: 'scan', data: { sku: 'H8076' } } });
  receive(OTHER, scanReply('11:22:33:44:55:66:77:88'));
  await jest.advanceTimersByTimeAsync(0);
  expect(p.settled).toBe(false);
  receive(LAMP, { msg: { cmd: 'scan', data: { ip: '10.0.0.1', device: 'AA:BB:CC:DD:EE:FF:00:11', sku: 'H8076' } } });
  await jest.advanceTimersByTimeAsync(0);
  expect(p.value).toEqual({ ip: LAMP, device: 'AA:BB:CC:DD:EE:FF:00:11', sku: 'H8076' });

  // Nothing answers: null at 1500 ms, exactly two scans.
  const none = track(c.probe(OTHER));
  await jest.advanceTimersByTimeAsync(1499);
  expect(none.settled).toBe(false);
  await jest.advanceTimersByTimeAsync(1);
  expect(none.value).toBeNull();
  expect(forIp(sent, OTHER)).toHaveLength(2);

  // A custom timeout shorter than the resend: one scan only.
  const quick = track(c.probe(OTHER, 300));
  await jest.advanceTimersByTimeAsync(300);
  expect(quick.value).toBeNull();
  expect(forIp(sent, OTHER)).toHaveLength(3);
});

// Review Focus 6
test('non-JSON and unknown datagrams on 4002 are dropped without errors', async () => {
  const { socket, receive } = fakeSocket();
  const c = createLanClient(() => socket);
  const seen: [LanDatagram, string][] = [];
  const stop = c.listen((d, from) => seen.push([d, from]));
  void track(c.send(LAMP, lan.turn(true)));
  await jest.advanceTimersByTimeAsync(0);

  expect(() => receive(LAMP, 'junk')).not.toThrow();
  expect(() => receive(LAMP, '{"msg":')).not.toThrow();
  expect(() => receive(LAMP, { msg: { cmd: 'bogus', data: {} } })).not.toThrow();
  expect(() => receive(LAMP, { foo: 1 })).not.toThrow();
  expect(() => receive(LAMP, { msg: { cmd: 'scan', data: 'nope' } })).not.toThrow();
  expect(seen).toEqual([]);

  receive(OTHER, scanReply());
  expect(seen).toEqual([[{ cmd: 'scan', data: scanReply().msg.data }, OTHER]]);

  stop();
  receive(OTHER, scanReply());
  expect(seen).toHaveLength(1);
});

test("cancel(owner) rejects only that owner's queued datagrams with unreachable \"Disconnected.\"", async () => {
  const { socket, sent } = fakeSocket();
  const c = createLanClient(() => socket);
  const a = {};
  const b = {};
  const a1 = track(c.send(LAMP, ptReal(), { owner: a }));
  const a2 = track(c.send(LAMP, ptReal(), { owner: a }));
  const b1 = track(c.send(LAMP, lan.brightness(50), { owner: b }));
  const a3 = track(c.send(LAMP, ptReal(), { owner: a }));
  const none = track(c.send(LAMP, lan.brightness(60)));
  await jest.advanceTimersByTimeAsync(25);
  expect(a1.value).toEqual({ queuedMs: 20 });
  expect(c.pending(LAMP)).toBe(4);

  c.cancel(a);
  await jest.advanceTimersByTimeAsync(0);
  expectLampError(a2.error, 'unreachable');
  expect((a2.error as LampError).message).toBe('Disconnected.');
  expectLampError(a3.error, 'unreachable');
  expect(b1.settled).toBe(false);
  expect(c.pending(LAMP)).toBe(2);

  await jest.advanceTimersByTimeAsync(100);
  expect(b1.value).toEqual({ queuedMs: 40 });
  expect(none.value).toEqual({ queuedMs: 60 });
  expect(cmds(sent)).toEqual(['scan', 'ptReal', 'brightness', 'brightness']);

  // Cancelling an owner with nothing queued does nothing.
  expect(() => c.cancel(a)).not.toThrow();
});

test('pending(ip) counts queued datagrams for that ip', async () => {
  const { socket } = fakeSocket();
  const c = createLanClient(() => socket);
  expect(c.pending(LAMP)).toBe(0);
  void track(c.send(LAMP, lan.brightness(1)));
  void track(c.send(LAMP, lan.brightness(2)));
  void track(c.send(LAMP, lan.brightness(3)));
  void track(c.send(OTHER, lan.brightness(1)));
  expect(c.pending(LAMP)).toBe(3);
  expect(c.pending(OTHER)).toBe(1);
  await jest.advanceTimersByTimeAsync(20);
  expect(c.pending(LAMP)).toBe(2);
  expect(c.pending(OTHER)).toBe(0);
  await jest.advanceTimersByTimeAsync(1000);
  expect(c.pending(LAMP)).toBe(0);
});

test('suspend() closes the socket and rejects queued datagrams; the next send reopens', async () => {
  const { socket, sent } = fakeSocket();
  const c = createLanClient(() => socket);
  const first = track(c.send(LAMP, lan.brightness(1)));
  const second = track(c.send(LAMP, lan.brightness(2)));
  const third = track(c.send(OTHER, ptReal()));
  await jest.advanceTimersByTimeAsync(0);
  expect(cmds(sent)).toEqual(['scan', 'scan']);

  await c.suspend();
  expect(socket.close).toHaveBeenCalledTimes(1);
  expectLampError(first.error, 'unreachable');
  expect((first.error as LampError).message).toBe('Disconnected.');
  expectLampError(second.error, 'unreachable');
  expectLampError(third.error, 'unreachable');
  expect(c.pending(LAMP)).toBe(0);
  expect(c.pending(OTHER)).toBe(0);

  // Idempotent while closed.
  await c.suspend();
  expect(socket.close).toHaveBeenCalledTimes(1);

  await jest.advanceTimersByTimeAsync(1000);
  expect(sent).toHaveLength(2);

  const again = track(c.send(LAMP, lan.brightness(3)));
  await jest.advanceTimersByTimeAsync(100);
  expect(socket.open).toHaveBeenCalledTimes(2);
  expect(again.value).toEqual({ queuedMs: 20 });
  expect(cmds(sent)).toEqual(['scan', 'scan', 'scan', 'brightness']);
});

// Review Focus 3: iOS took the socket while the app was suspended, or its receive loop died.
test('a socket that reports CLOSED is dropped: that send rejects unreachable, the next send opens a new socket and scans first', async () => {
  const { socket, sent } = fakeSocket({
    onSend: (_s, index) => (index === 1 ? Promise.reject(new FakeUdpError('CLOSED')) : undefined),
  });
  const c = createLanClient(() => socket);
  const lost = track(c.send(LAMP, lan.brightness(50)));
  const queued = track(c.send(LAMP, lan.brightness(60)));
  await jest.advanceTimersByTimeAsync(200);
  expectLampError(lost.error, 'unreachable');
  // The datagram behind it was not thrown away: it went out on the rebuilt socket, after a scan.
  expect(queued.value).toBeDefined();
  expect(socket.close).toHaveBeenCalledTimes(1);
  expect(socket.open).toHaveBeenCalledTimes(2);
  expect(cmds(sent)).toEqual(['scan', 'brightness', 'scan', 'brightness']);
});

test('an ordinary send failure (one address down) keeps the socket', async () => {
  const { socket } = fakeSocket({
    onSend: (_s, index) => (index === 1 ? Promise.reject(new FakeUdpError('SEND_FAILED')) : undefined),
  });
  const c = createLanClient(() => socket);
  const lost = track(c.send(LAMP, lan.brightness(50)));
  await jest.advanceTimersByTimeAsync(100);
  expectLampError(lost.error, 'unreachable');
  const ok = track(c.send(LAMP, lan.brightness(60)));
  await jest.advanceTimersByTimeAsync(100);
  expect(ok.value).toBeDefined();
  expect(socket.close).not.toHaveBeenCalled();
  expect(socket.open).toHaveBeenCalledTimes(1);
});

test('ports override: scans, probes and commands go to the given ports (the hub tests point them at a fake lamp)', async () => {
  const { socket, sent, receive } = fakeSocket();
  const c = createLanClient(() => socket, { scan: 5001, listen: 5002, command: 5003 });
  void track(c.send(LAMP, lan.brightness(50)));
  void track(c.send(LAMP, lan.brightness(51), { port: 5009 }));
  await jest.advanceTimersByTimeAsync(100);
  expect(sent.map((s) => s.port)).toEqual([5001, 5003, 5009]);

  const p = track(c.probe(OTHER));
  await jest.advanceTimersByTimeAsync(0);
  expect(sent[3]).toMatchObject({ host: OTHER, port: 5001 });
  receive(OTHER, scanReply());
  await jest.advanceTimersByTimeAsync(0);
  expect(p.value).toMatchObject({ ip: OTHER, sku: 'H8076' });
});
