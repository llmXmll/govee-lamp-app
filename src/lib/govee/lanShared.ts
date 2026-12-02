/**
 * The one app-wide LAN client over the one UDP socket (Global Constraints: one socket per app).
 * Not pure: it wires the native socket and AppState in. The LAN transport, discovery and Lamp Lab
 * all go through `getLanClient()` so they share the socket and the per-lamp paced queues.
 *
 * When the app goes to the background the client suspends: the socket closes and queued
 * datagrams reject. The first send after returning reopens the socket and the lamp gets its scan
 * before the command (Review Focus 3).
 */
import { createLanClient, type LanClient } from './lanClient';
import { createNativeUdpSocket, onAppBackground } from './udp';

let client: LanClient | null = null;

export function getLanClient(): LanClient {
  if (!client) {
    const created = createLanClient(createNativeUdpSocket);
    onAppBackground(() => {
      void created.suspend();
    });
    client = created;
  }
  return client;
}
