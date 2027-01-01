/**
 * The hub's UDP socket: the LAN client's `UdpSocket` over Node's dgram, for the Mac.
 *
 * - Binds 0.0.0.0:4002 (`port` overrides it; the tests use 0, an ephemeral port) with `reuseAddr`.
 * - Unicast only: `send` refuses any target `isUnicastTarget` rejects (no broadcast, no multicast),
 *   the same rule as the iPhone's socket.
 * - A socket error closes it; the next `send` rejects `CLOSED`, so the LAN client drops it and opens
 *   a fresh one. `open` after `close` builds a new dgram socket.
 * Errors carry a `code` the LAN client understands ('BIND_FAILED', 'SEND_FAILED', 'CLOSED').
 */
import dgram from 'node:dgram';

import { LAN_PORTS } from '../../src/lib/govee/lanClient';
import type { UdpMessage, UdpSocket } from '../../src/lib/govee/udp';
import { isUnicastTarget } from '../../src/lib/ip';

export type NodeUdpErrorCode = 'BIND_FAILED' | 'SEND_FAILED' | 'CLOSED';

export class NodeUdpError extends Error {
  constructor(
    readonly code: NodeUdpErrorCode,
    message: string = code,
  ) {
    super(message);
    this.name = 'NodeUdpError';
  }
}

export type NodeUdpSocket = UdpSocket & {
  /** The bound port while open, else null. */
  port(): number | null;
};

export function createNodeUdpSocket(o: { port?: number } = {}): NodeUdpSocket {
  const wantedPort = o.port ?? LAN_PORTS.listen;
  const listeners = new Set<(m: UdpMessage) => void>();
  let socket: dgram.Socket | null = null;
  let opening: Promise<void> | null = null;

  const drop = (s: dgram.Socket) => {
    if (socket === s) socket = null;
    try {
      s.close();
    } catch {
      // already closed
    }
  };

  function bind(): Promise<void> {
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    return new Promise<void>((resolve, reject) => {
      const onBindError = (e: Error) => {
        drop(s);
        reject(new NodeUdpError('BIND_FAILED', e.message));
      };
      s.once('error', onBindError);
      s.bind({ port: wantedPort, address: '0.0.0.0' }, () => {
        s.off('error', onBindError);
        s.on('error', () => drop(s)); // a dead socket: the next send says CLOSED and the client opens another
        s.on('message', (msg, rinfo) => {
          const m: UdpMessage = { data: new Uint8Array(msg.buffer, msg.byteOffset, msg.byteLength), host: rinfo.address, port: rinfo.port };
          for (const fn of [...listeners]) fn(m);
        });
        socket = s;
        resolve();
      });
    });
  }

  return {
    open() {
      if (socket) return Promise.resolve();
      if (!opening) {
        opening = bind().finally(() => {
          opening = null;
        });
      }
      return opening;
    },

    send(data, host, port) {
      if (!isUnicastTarget(host)) return Promise.reject(new NodeUdpError('SEND_FAILED', `Refusing a non-unicast target: ${host}`));
      const s = socket;
      if (!s) return Promise.reject(new NodeUdpError('CLOSED', 'The UDP socket is closed'));
      return new Promise<void>((resolve, reject) => {
        try {
          s.send(data, port, host, (e) => (e ? reject(new NodeUdpError('SEND_FAILED', e.message)) : resolve()));
        } catch {
          drop(s); // dgram throws once the socket is closed underneath us
          reject(new NodeUdpError('CLOSED', 'The UDP socket is closed'));
        }
      });
    },

    async close() {
      if (opening) await opening.catch(() => undefined);
      const s = socket;
      if (!s) return;
      socket = null;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    },

    onMessage(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },

    port: () => (socket ? socket.address().port : null),
  };
}
