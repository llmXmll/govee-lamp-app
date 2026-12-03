/**
 * A stand-in for the H8076A on 127.0.0.1: two dgram sockets on ephemeral ports play the lamp's
 * scan (4001) and command (4003) ports. It answers `scan`, `devStatus` and `status` (with a
 * configurable armed flag) to the sender's address, and records every `razer` datagram with the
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
  /** What `status` reports when this fake was not armed by the hub itself (someone else streams). */
  armedElsewhere: boolean;
  readonly razer: RazerRecord[];
  /** Every command that arrived, in order. */
  readonly commands: LanDatagram['cmd'][];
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

export async function startFakeLamp(o: { online?: boolean; armedElsewhere?: boolean } = {}): Promise<FakeLamp> {
  const scanSocket = dgram.createSocket('udp4');
  const commandSocket = dgram.createSocket('udp4');
  const [scan, command] = await Promise.all([bind(scanSocket), bind(commandSocket)]);
  let selfArmed = false;

  const lamp: FakeLamp = {
    ip: '127.0.0.1',
    ports: { scan, listen: 0, command },
    online: o.online ?? true,
    armedElsewhere: o.armedElsewhere ?? false,
    razer: [],
    commands: [],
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
    switch (d.cmd) {
      case 'scan':
        reply(socket, rinfo, { cmd: 'scan', data: { ip: lamp.ip, device: FAKE_DEVICE, sku: 'H8076', wifiVersionSoft: '1.00.01' } });
        break;
      case 'devStatus':
        reply(socket, rinfo, { cmd: 'devStatus', data: { onOff: 1, brightness: 80, color: { r: 255, g: 181, b: 71 }, colorTemInKelvin: 0 } });
        break;
      case 'status': {
        const flag = lamp.armedElsewhere || selfArmed ? 1 : 0;
        const pt = Buffer.from([0xbb, 0x00, 0x01, 0xb2, flag, 0xbb ^ 0x01 ^ 0xb2 ^ flag]).toString('base64');
        reply(socket, rinfo, { cmd: 'status', data: { pt } });
        break;
      }
      case 'razer': {
        const bytes = typeof d.data.pt === 'string' ? fromBase64(d.data.pt) : new Uint8Array();
        const kind = razerKind(bytes);
        if (kind === 'arm') selfArmed = true;
        if (kind === 'disarm') selfArmed = false;
        lamp.razer.push({ at: performance.now(), kind, bytes });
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
