/**
 * A stand-in for the H8076A on 127.0.0.1: two dgram sockets on ephemeral ports play the lamp's
 * scan (4001) and command (4003) ports. It answers `scan`, `devStatus` and `status` (its armed
 * flag: set by a razer arm, cleared by a disarm, and settable by a test) to the sender's address, and records every `razer` datagram with the
 * time it arrived. `online = false` makes it ignore everything, like a lamp that is switched off.
 */
import dgram from 'node:dgram';

import { decodeLan, encodeLan, fromBase64, type LanDatagram } from '../../src/lib/govee/packets';
import type { LanPorts } from '../../src/lib/govee/lanClient';

export type RazerKind = 'arm' | 'disarm' | 'colors' | 'other';

export interface RazerRecord {
  /** performance.now() when the datagram arrived. */
  at: number;
  kind: RazerKind;
  bytes: Uint8Array;
}

export interface FakeLamp {
  readonly ip: string;
  /** Point the hub's LAN client here (`listen` is unused: replies go to the sender's port). */
  readonly ports: LanPorts;
  /** False: the lamp answers nothing and records nothing. */
  online: boolean;
  /** What `status` reports. An arm sets it, a disarm clears it; a test sets it to play another streamer or a power cycle. */
  armed: boolean;
  /** Share of `status` requests left unanswered (0-1), drawn from a seeded generator: the real lamp skips about 4 in 10 while it streams. */
  statusDropRate: number;
  /** `status` requests that arrived / that got a reply. */
  readonly statusAsked: number;
  readonly statusAnswered: number;
  readonly razer: RazerRecord[];
  /** Every command that arrived, in order. */
  readonly commands: LanDatagram['cmd'][];
  /** The same with razer datagrams told apart: 'razer:arm', 'razer:colors', 'colorwc', ... */
  readonly events: string[];
  close(): Promise<void>;
}

export const FAKE_DEVICE = 'AA:BB:CC:DD:EE:FF:00:11';

export function razerKind(bytes: Uint8Array): RazerKind {
  if (bytes[0] !== 0xbb) return 'other';
  if (bytes[3] === 0xb0) return 'colors';
  if (bytes[3] === 0xb1) return bytes[4] ? 'arm' : 'disarm';
  return 'other';
}

function bind(socket: dgram.Socket): Promise<number> {
  return new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.bind({ port: 0, address: '127.0.0.1' }, () => {
      socket.off('error', reject);
      resolve(socket.address().port);
    });
  });
}

/** mulberry32: a small seeded generator, so a lossy run is the same every time. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function startFakeLamp(o: { online?: boolean; armed?: boolean; statusDropRate?: number; seed?: number } = {}): Promise<FakeLamp> {
  const scanSocket = dgram.createSocket('udp4');
  const commandSocket = dgram.createSocket('udp4');
  const [scan, command] = await Promise.all([bind(scanSocket), bind(commandSocket)]);

  const random = seededRandom(o.seed ?? 1);
  let statusAsked = 0;
  let statusAnswered = 0;
  const lamp: FakeLamp = {
    ip: '127.0.0.1',
    ports: { scan, listen: 0, command },
    online: o.online ?? true,
    armed: o.armed ?? false,
    statusDropRate: o.statusDropRate ?? 0,
    get statusAsked() {
      return statusAsked;
    },
    get statusAnswered() {
      return statusAnswered;
    },
    razer: [],
    commands: [],
    events: [],
    close: () =>
      Promise.all([scanSocket, commandSocket].map((s) => new Promise<void>((resolve) => s.close(() => resolve())))).then(() => undefined),
  };

  const reply = (from: dgram.Socket, rinfo: dgram.RemoteInfo, d: LanDatagram) => {
    from.send(Buffer.from(encodeLan(d)), rinfo.port, rinfo.address);
  };

  const onMessage = (socket: dgram.Socket) => (msg: Buffer, rinfo: dgram.RemoteInfo) => {
    if (!lamp.online) return;
    const d = decodeLan(new Uint8Array(msg));
    if (!d) return;
    lamp.commands.push(d.cmd);
    if (d.cmd !== 'razer') lamp.events.push(d.cmd);
    switch (d.cmd) {
      case 'scan':
        reply(socket, rinfo, { cmd: 'scan', data: { ip: lamp.ip, device: FAKE_DEVICE, sku: 'H8076', wifiVersionSoft: '1.00.01' } });
        break;
      case 'devStatus':
        reply(socket, rinfo, { cmd: 'devStatus', data: { onOff: 1, brightness: 80, color: { r: 255, g: 181, b: 71 }, colorTemInKelvin: 0 } });
        break;
      case 'status': {
        statusAsked++;
        if (random() < lamp.statusDropRate) break;
        statusAnswered++;
        const flag = lamp.armed ? 1 : 0;
        const pt = Buffer.from([0xbb, 0x00, 0x01, 0xb2, flag, 0xbb ^ 0x01 ^ 0xb2 ^ flag]).toString('base64');
        reply(socket, rinfo, { cmd: 'status', data: { pt } });
        break;
      }
      case 'razer': {
        const bytes = typeof d.data.pt === 'string' ? fromBase64(d.data.pt) : new Uint8Array();
        const kind = razerKind(bytes);
        if (kind === 'arm') lamp.armed = true;
        if (kind === 'disarm') lamp.armed = false;
        lamp.razer.push({ at: performance.now(), kind, bytes });
        lamp.events.push(`razer:${kind}`);
        break;
      }
      default:
        break;
    }
  };

  scanSocket.on('message', onMessage(scanSocket));
  commandSocket.on('message', onMessage(commandSocket));
  return lamp;
}
