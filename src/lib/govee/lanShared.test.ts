import type { LanClient } from './lanClient';
import { SUSPEND_HOLD_MS, holdSuspend, suspendWhenIdle } from './lanShared';

const fakeClient = () => ({ suspend: jest.fn(async () => undefined) }) as unknown as LanClient & { suspend: jest.Mock };

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

// Review Focus 5: Lamp Lab is putting the lamp's look back while the app goes to the background.
test('nothing held: the socket closes at once', async () => {
  const client = fakeClient();
  await suspendWhenIdle(client, () => false);
  expect(client.suspend).toHaveBeenCalledTimes(1);
});

test('held work finishes first, then the socket closes', async () => {
  const client = fakeClient();
  let done!: () => void;
  holdSuspend(new Promise<void>((resolve) => (done = resolve)));
  const suspending = suspendWhenIdle(client, () => false);
  await jest.advanceTimersByTimeAsync(1000);
  expect(client.suspend).not.toHaveBeenCalled();
  done();
  await jest.advanceTimersByTimeAsync(0);
  await suspending;
  expect(client.suspend).toHaveBeenCalledTimes(1);
});

test('the app is in front again when the held work ends: the socket stays open', async () => {
  const client = fakeClient();
  let done!: () => void;
  holdSuspend(new Promise<void>((resolve) => (done = resolve)));
  const suspending = suspendWhenIdle(client, () => true);
  done();
  await jest.advanceTimersByTimeAsync(0);
  await suspending;
  expect(client.suspend).not.toHaveBeenCalled();
});

// Last: its never-ending hold stays registered for the rest of this file.
test('held work that rejects or never ends cannot keep the socket open past the limit', async () => {
  const client = fakeClient();
  holdSuspend(Promise.reject(new Error('stopped')));
  holdSuspend(new Promise<void>(() => undefined));
  const suspending = suspendWhenIdle(client, () => false);
  await jest.advanceTimersByTimeAsync(SUSPEND_HOLD_MS - 1);
  expect(client.suspend).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);
  await suspending;
  expect(client.suspend).toHaveBeenCalledTimes(1);
});
