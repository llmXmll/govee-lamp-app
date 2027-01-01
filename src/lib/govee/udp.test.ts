/**
 * The JS side of the UDP socket: optional-module resolution, the unicast guard, the error
 * mapping and the idempotent open/close. The native module is a fake here (jest has no UDP).
 */
import { AppState } from 'react-native';
import { createNativeUdpSocket, isUdpAvailable, isUnicastTarget, onAppBackground, UdpError, type UdpMessage } from './udp';

type Listener = (event: { data: Uint8Array; host: string; port: number }) => void;
type ErrorListener = (event: { code: string; message: string }) => void;

interface FakeNative {
  open: jest.Mock<Promise<void>, [number]>;
  send: jest.Mock<Promise<void>, [Uint8Array, string, number]>;
  close: jest.Mock<Promise<void>, []>;
  addListener: jest.Mock<{ remove: jest.Mock }, [string, Listener | ErrorListener]>;
  emit: (event: { data: Uint8Array; host: string; port: number }) => void;
  emitError: (event: { code: string; message: string }) => void;
}

let mockNative: FakeNative | null = null;

jest.mock('../../../modules/govee-udp', () => ({
  get GoveeUdp() {
    return mockNative;
  },
}));

function fakeNative(): FakeNative {
  const listeners = new Map<string, Set<Listener | ErrorListener>>();
  const native: FakeNative = {
    open: jest.fn<Promise<void>, [number]>(async () => undefined),
    send: jest.fn<Promise<void>, [Uint8Array, string, number]>(async () => undefined),
    close: jest.fn<Promise<void>, []>(async () => undefined),
    addListener: jest.fn((name: string, fn: Listener | ErrorListener) => {
      const set = listeners.get(name) ?? new Set();
      listeners.set(name, set.add(fn));
      return { remove: jest.fn(() => set.delete(fn)) };
    }),
    emit: (event) => listeners.get('onMessage')?.forEach((fn) => (fn as Listener)(event)),
    emitError: (event) => listeners.get('onError')?.forEach((fn) => (fn as ErrorListener)(event)),
  };
  return native;
}

function nativeError(code: string, message = code): Error {
  return Object.assign(new Error(message), { code });
}

beforeEach(() => {
  mockNative = fakeNative();
});

afterEach(() => {
  mockNative = null;
});

test('isUdpAvailable is false when the native module is null', () => {
  mockNative = null;
  expect(isUdpAvailable()).toBe(false);
  expect(createNativeUdpSocket()).toBeNull();
});

test('isUdpAvailable is true on iOS with the native module present', () => {
  expect(isUdpAvailable()).toBe(true);
  expect(createNativeUdpSocket()).not.toBeNull();
});

test('isUdpAvailable is true on Android with the native module present, false on web', () => {
  const platform = jest.requireActual<typeof import('react-native')>('react-native').Platform;
  const original = platform.OS;
  try {
    platform.OS = 'android';
    expect(isUdpAvailable()).toBe(true);
    platform.OS = 'web';
    expect(isUdpAvailable()).toBe(false);
  } finally {
    platform.OS = original;
  }
});

test('a datagram the native side hands over as a plain array still reaches listeners as a Uint8Array', async () => {
  const socket = createNativeUdpSocket()!;
  await socket.open();
  const seen: UdpMessage[] = [];
  socket.onMessage((m) => seen.push(m));
  mockNative!.emit({ data: [1, 2, 3] as unknown as Uint8Array, host: '192.168.1.66', port: 4002 });
  expect(seen).toHaveLength(1);
  expect(seen[0]!.data).toBeInstanceOf(Uint8Array);
  expect(Array.from(seen[0]!.data)).toEqual([1, 2, 3]);
});

test('isUnicastTarget: 192.168.1.42 true; 192.168.1.255, 192.168.1.0, 255.255.255.255, 239.255.255.250, 224.0.0.1, "lamp", "" false', () => {
  expect(isUnicastTarget('192.168.1.42')).toBe(true);
  expect(isUnicastTarget('10.0.0.1')).toBe(true);
  for (const bad of ['192.168.1.255', '192.168.1.0', '255.255.255.255', '239.255.255.250', '224.0.0.1', 'lamp', '', ' 192.168.1.42', '192.168.1', '192.168.1.256']) {
    expect(isUnicastTarget(bad)).toBe(false);
  }
});

test('send to a non-unicast target rejects UdpError SEND_FAILED without calling native send', async () => {
  const socket = createNativeUdpSocket()!;
  await socket.open();
  const bytes = new Uint8Array([1, 2, 3]);
  for (const target of ['192.168.1.255', '239.255.255.250', '255.255.255.255', '192.168.1.0']) {
    const err = await socket.send(bytes, target, 4001).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UdpError);
    expect((err as UdpError).code).toBe('SEND_FAILED');
  }
  expect(mockNative!.send).not.toHaveBeenCalled();
  await socket.send(bytes, '192.168.1.42', 4003);
  expect(mockNative!.send).toHaveBeenCalledWith(bytes, '192.168.1.42', 4003);
});

test('native rejection with code LOCAL_NETWORK_DENIED becomes UdpError with that code', async () => {
  mockNative!.send.mockRejectedValueOnce(nativeError('LOCAL_NETWORK_DENIED', 'sendto failed: errno 65'));
  const socket = createNativeUdpSocket()!;
  await socket.open();
  const err = await socket.send(new Uint8Array([1]), '192.168.1.42', 4003).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(UdpError);
  expect((err as UdpError).code).toBe('LOCAL_NETWORK_DENIED');
  expect((err as UdpError).message).toBe('sendto failed: errno 65');

  mockNative!.send.mockRejectedValueOnce(new Error('something else'));
  const other = await socket.send(new Uint8Array([1]), '192.168.1.42', 4003).catch((e: unknown) => e);
  expect(other).toBeInstanceOf(UdpError);
  expect((other as UdpError).code).toBe('SEND_FAILED');

  mockNative!.open.mockRejectedValueOnce(nativeError('BIND_FAILED'));
  const fresh = createNativeUdpSocket()!;
  const bindErr = await fresh.open().catch((e: unknown) => e);
  expect(bindErr).toBeInstanceOf(UdpError);
  expect((bindErr as UdpError).code).toBe('BIND_FAILED');
});

test('send before open or after close rejects UdpError CLOSED without calling native send', async () => {
  const socket = createNativeUdpSocket()!;
  const err = await socket.send(new Uint8Array([1]), '192.168.1.42', 4003).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(UdpError);
  expect((err as UdpError).code).toBe('CLOSED');
  await socket.open();
  await socket.close();
  const again = await socket.send(new Uint8Array([1]), '192.168.1.42', 4003).catch((e: unknown) => e);
  expect((again as UdpError).code).toBe('CLOSED');
  expect(mockNative!.send).not.toHaveBeenCalled();
});

test('open() twice calls native open(4002) once; close() twice calls native close once', async () => {
  const socket = createNativeUdpSocket()!;
  await socket.open();
  await socket.open();
  expect(mockNative!.open).toHaveBeenCalledTimes(1);
  expect(mockNative!.open).toHaveBeenCalledWith(4002);
  await socket.close();
  await socket.close();
  expect(mockNative!.close).toHaveBeenCalledTimes(1);
  // close before open does nothing
  const never = createNativeUdpSocket()!;
  await never.close();
  expect(mockNative!.close).toHaveBeenCalledTimes(1);
  // reopen after close works
  await socket.open();
  expect(mockNative!.open).toHaveBeenCalledTimes(2);
});

test('close() issued while open() is pending leaves the socket closed with the native listeners removed', async () => {
  let finishOpen!: () => void;
  mockNative!.open.mockImplementationOnce(() => new Promise<void>((resolve) => (finishOpen = resolve)));
  const socket = createNativeUdpSocket()!;
  const opening = socket.open();
  const closing = socket.close();
  finishOpen();
  await Promise.all([opening, closing]);
  expect(mockNative!.close).toHaveBeenCalledTimes(1);
  for (const result of mockNative!.addListener.mock.results) expect(result.value.remove).toHaveBeenCalled();
  const err = await socket.send(new Uint8Array([1]), '192.168.1.42', 4003).catch((e: unknown) => e);
  expect((err as UdpError).code).toBe('CLOSED');
  expect(mockNative!.send).not.toHaveBeenCalled();
});

test('two concurrent open() calls share one native open', async () => {
  let finishOpen!: () => void;
  mockNative!.open.mockImplementationOnce(() => new Promise<void>((resolve) => (finishOpen = resolve)));
  const socket = createNativeUdpSocket()!;
  const first = socket.open();
  const second = socket.open();
  finishOpen();
  await Promise.all([first, second]);
  expect(mockNative!.open).toHaveBeenCalledTimes(1);
  expect(mockNative!.addListener).toHaveBeenCalledTimes(2); // onMessage + onError, attached once
  await socket.send(new Uint8Array([1]), '192.168.1.42', 4003);
  expect(mockNative!.send).toHaveBeenCalledTimes(1);
});

test('onMessage delivers {data, host, port} and the returned function unsubscribes', async () => {
  const socket = createNativeUdpSocket()!;
  const received: UdpMessage[] = [];
  const off = socket.onMessage((m) => received.push(m));
  await socket.open();
  const data = new Uint8Array([0x7b, 0x7d]);
  mockNative!.emit({ data, host: '192.168.1.42', port: 4002 });
  expect(received).toEqual([{ data, host: '192.168.1.42', port: 4002 }]);
  off();
  mockNative!.emit({ data, host: '192.168.1.42', port: 4002 });
  expect(received).toHaveLength(1);
  // close removes the native listener; reopen attaches it again
  await socket.close();
  for (const result of mockNative!.addListener.mock.results) expect(result.value.remove).toHaveBeenCalled();
  const late: UdpMessage[] = [];
  socket.onMessage((m) => late.push(m));
  await socket.open();
  mockNative!.emit({ data, host: '192.168.1.7', port: 4002 });
  expect(late).toEqual([{ data, host: '192.168.1.7', port: 4002 }]);
});

test('a native onError means the socket is closed: send rejects CLOSED and the next open() rebuilds it', async () => {
  const socket = createNativeUdpSocket()!;
  await socket.open();
  mockNative!.emitError({ code: 'CLOSED', message: 'recvfrom failed: errno 9' });
  const err = await socket.send(new Uint8Array([1]), '192.168.1.42', 4003).catch((e: unknown) => e);
  expect((err as UdpError).code).toBe('CLOSED');
  expect(mockNative!.send).not.toHaveBeenCalled();
  expect(mockNative!.close).not.toHaveBeenCalled(); // native already closed it
  await socket.open();
  expect(mockNative!.open).toHaveBeenCalledTimes(2);
  await socket.send(new Uint8Array([1]), '192.168.1.42', 4003);
  expect(mockNative!.send).toHaveBeenCalledTimes(1);
});

test('onAppBackground fires on "background" only and the returned function unsubscribes', () => {
  const fn = jest.fn();
  const spy = jest.spyOn(AppState, 'addEventListener');
  const off = onAppBackground(fn);
  const handler = spy.mock.calls[0]![1] as (state: string) => void;
  handler('inactive');
  expect(fn).not.toHaveBeenCalled();
  handler('background');
  expect(fn).toHaveBeenCalledTimes(1);
  const sub = spy.mock.results[0]!.value as { remove: () => void };
  const remove = jest.spyOn(sub, 'remove');
  off();
  expect(remove).toHaveBeenCalled();
  spy.mockRestore();
});

test('a native send that rejects CLOSED (iOS reclaimed the socket) marks it closed: the next open() rebuilds it', async () => {
  const socket = createNativeUdpSocket()!;
  await socket.open();
  mockNative!.send.mockRejectedValueOnce(nativeError('CLOSED', 'sendto failed on a dead socket: errno 32'));
  const err = await socket.send(new Uint8Array([1]), '192.168.1.42', 4003).catch((e: unknown) => e);
  expect((err as UdpError).code).toBe('CLOSED');
  const again = await socket.send(new Uint8Array([1]), '192.168.1.42', 4003).catch((e: unknown) => e);
  expect((again as UdpError).code).toBe('CLOSED');
  expect(mockNative!.send).toHaveBeenCalledTimes(1);
  await socket.open();
  expect(mockNative!.open).toHaveBeenCalledTimes(2);
  await socket.send(new Uint8Array([1]), '192.168.1.42', 4003);
  expect(mockNative!.send).toHaveBeenCalledTimes(2);
});
