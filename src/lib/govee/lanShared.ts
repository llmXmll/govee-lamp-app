/**
 * The one app-wide LAN client over the one UDP socket (Global Constraints: one socket per app).
 * Not pure: it wires the native socket and AppState in. The LAN transport, discovery and Lamp Lab
 * all go through `getLanClient()` so they share the socket and the per-lamp paced queues.
 *
 * When the app goes to the background the client suspends: the socket closes and queued
 * datagrams reject. The first send after returning reopens the socket and the lamp gets its scan
 * before the command (Review Focus 3).
 *
 * Work that must still reach the lamp on the way out (Lamp Lab putting the lamp's look back,
 * Review Focus 5) registers with `holdSuspend`: the suspension waits for it, at most
 * SUSPEND_HOLD_MS, and is skipped when the app is in front again by then.
 */
import { createLanClient, type LanClient } from './lanClient';
import { createNativeUdpSocket, isAppActive, onAppBackground } from './udp';

/** How long going to the background waits for held work before the socket closes anyway. */
export const SUSPEND_HOLD_MS = 3000;

let client: LanClient | null = null;
const holds = new Set<Promise<void>>();

/** Keeps the socket open on the way to the background until `work` settles (at most SUSPEND_HOLD_MS). */
export function holdSuspend(work: Promise<unknown>): void {
  const hold: Promise<void> = work.then(
    () => undefined,
    () => undefined,
  );
  holds.add(hold);
  void hold.then(() => holds.delete(hold));
}

/** The app went to the background: let held work finish, then close the socket unless the app is back. */
export async function suspendWhenIdle(target: LanClient, isActive: () => boolean = isAppActive): Promise<void> {
  if (holds.size > 0) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, SUSPEND_HOLD_MS);
    });
    await Promise.race([Promise.all([...holds]), limit]);
    clearTimeout(timer);
    if (isActive()) return;
  }
  await target.suspend();
}

export function getLanClient(): LanClient {
  if (!client) {
    const created = createLanClient(createNativeUdpSocket);
    onAppBackground(() => {
      void suspendWhenIdle(created);
    });
    client = created;
  }
  return client;
}
