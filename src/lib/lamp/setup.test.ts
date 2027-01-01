import { DEFAULT_CAPABILITIES } from '../govee/capabilities';
import type { CloudDevice } from '../govee/cloudClient';
import type { LanClient } from '../govee/lanClient';
import { fromBase64, toHex } from '../govee/packets';
import { H8076_PROFILE } from '../govee/profile';
import { LampError, type DiscoveredLamp, type LampTransport } from '../govee/types';
import { vecHex } from '../govee/vectors.testutil';
import * as secrets from '../store/secrets';
import { useAppStore } from '../store/store';
import { DEFAULT_CONNECTION, DEFAULT_SETTINGS } from '../store/types';
import * as conn from './connection';
import { lamp, INITIAL_STATUS, type ConnectionStatus } from './service';
import {
  answerGreenCheck,
  connectByIp,
  connectToLamp,
  saveCloudKey,
  scanForLamps,
  sendGreenCheck,
  SETUP_COPY,
  setupMessage,
} from './setup';

jest.mock('../govee/discoveryApp', () => ({
  ...jest.requireActual('../govee/discoveryApp'),
  isLanAvailable: jest.fn(() => true),
  probeLamp: jest.fn(async () => null),
  discoverLamps: jest.fn(async () => []),
}));
jest.mock('../govee/cloudClient', () => ({
  ...jest.requireActual('../govee/cloudClient'),
  createCloudClient: jest.fn(),
}));
jest.mock('../govee/lanShared', () => ({ getLanClient: jest.fn() }));

import { createCloudClient } from '../govee/cloudClient';
import { discoverLamps, isLanAvailable, probeLamp } from '../govee/discoveryApp';
import { getLanClient } from '../govee/lanShared';

const LAMP: DiscoveredLamp = { ip: '192.168.1.42', device: 'AA:BB:CC:DD:EE:FF:00:11', sku: 'H8076' };
const CONNECTED_LAN: ConnectionStatus = { kind: 'lan', connected: true, connecting: false, error: null, detail: '192.168.1.42 over Wi-Fi' };

const mocked = {
  isLanAvailable: isLanAvailable as jest.Mock,
  probeLamp: probeLamp as jest.Mock,
  discoverLamps: discoverLamps as jest.Mock,
  createCloudClient: createCloudClient as jest.Mock,
  getLanClient: getLanClient as jest.Mock,
};

let connectLamp: jest.SpyInstance;
let setSecret: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(1_700_000_000_000);
  useAppStore.setState({ connection: DEFAULT_CONNECTION, settings: DEFAULT_SETTINGS, capabilities: DEFAULT_CAPABILITIES });
  mocked.isLanAvailable.mockReturnValue(true);
  mocked.probeLamp.mockResolvedValue(null);
  mocked.discoverLamps.mockResolvedValue([]);
  connectLamp = jest.spyOn(conn, 'connectLamp').mockResolvedValue(CONNECTED_LAN);
  setSecret = jest.spyOn(secrets, 'setSecret').mockResolvedValue(undefined);
});

afterEach(async () => {
  await lamp.setTransport(null);
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('connectByIp', () => {
  test('"192.168.1.300" -> {ok:false, message: badIp} and nothing sent', async () => {
    await expect(connectByIp('192.168.1.300')).resolves.toEqual({ ok: false, message: SETUP_COPY.badIp });
    await expect(connectByIp('lamp')).resolves.toEqual({ ok: false, message: SETUP_COPY.badIp });
    expect(mocked.probeLamp).not.toHaveBeenCalled();
    expect(connectLamp).not.toHaveBeenCalled();
    expect(useAppStore.getState().connection).toEqual(DEFAULT_CONNECTION);
  });

  test('probe null -> noAnswer(ip); H6199 -> otherSku("H6199")', async () => {
    await expect(connectByIp(' 192.168.1.42 ')).resolves.toEqual({ ok: false, message: SETUP_COPY.noAnswer('192.168.1.42') });
    expect(mocked.probeLamp).toHaveBeenCalledWith('192.168.1.42');

    mocked.probeLamp.mockResolvedValue({ ...LAMP, sku: 'H6199' });
    await expect(connectByIp('192.168.1.42')).resolves.toEqual({ ok: false, message: SETUP_COPY.otherSku('H6199') });
    expect(connectLamp).not.toHaveBeenCalled();
    expect(useAppStore.getState().connection).toEqual(DEFAULT_CONNECTION);
  });

  test('a probe that throws -> its setup message, no crash', async () => {
    mocked.probeLamp.mockRejectedValue(new LampError('denied', 'permission_denied'));
    await expect(connectByIp('192.168.1.42')).resolves.toEqual({ ok: false, message: SETUP_COPY.permission });
  });

  test('H8076 -> setConnection({ip, device, sku, lastSeenAt}); preference "demo" becomes "auto"; returns connectLamp() status with needsGreenCheck true while lanPtReal unknown, false once confirmed', async () => {
    mocked.probeLamp.mockResolvedValue(LAMP);
    useAppStore.getState().setSettings({ transportPreference: 'demo' });

    await expect(connectByIp('192.168.1.42')).resolves.toEqual({ ok: true, status: CONNECTED_LAN, lamp: LAMP, needsGreenCheck: true });
    expect(useAppStore.getState().connection).toEqual({ ip: LAMP.ip, device: LAMP.device, sku: 'H8076', lastSeenAt: 1_700_000_000_000, useHub: true, hubAddress: null, directArmed: false });
    expect(useAppStore.getState().settings.transportPreference).toBe('auto');
    expect(connectLamp).toHaveBeenCalledTimes(1);

    useAppStore.getState().setCapabilities({ lanPtReal: 'confirmed' });
    await expect(connectByIp('192.168.1.42')).resolves.toMatchObject({ ok: true, needsGreenCheck: false });
    useAppStore.getState().setCapabilities({ lanPtReal: 'unlikely' });
    await expect(connectByIp('192.168.1.42')).resolves.toMatchObject({ ok: true, needsGreenCheck: false });
  });

  test('an explicit preference other than demo stays; a failed connect is {ok:false} with the status error', async () => {
    mocked.probeLamp.mockResolvedValue(LAMP);
    useAppStore.getState().setSettings({ transportPreference: 'lan' });
    connectLamp.mockResolvedValue({ ...INITIAL_STATUS, error: 'Nothing answered.' });
    await expect(connectToLamp(LAMP)).resolves.toEqual({ ok: false, message: 'Nothing answered.' });
    expect(useAppStore.getState().settings.transportPreference).toBe('lan');
  });

  test('connected to the demo lamp (auto fell through) -> no green check', async () => {
    connectLamp.mockResolvedValue({ ...CONNECTED_LAN, kind: 'demo', detail: 'Demo lamp (not your real lamp)' });
    await expect(connectToLamp(LAMP)).resolves.toMatchObject({ ok: true, needsGreenCheck: false });
  });
});

describe('scanForLamps', () => {
  test('web -> {lamps: [], message: web}; permission_denied -> permission; none -> noneFound', async () => {
    mocked.isLanAvailable.mockReturnValue(false);
    await expect(scanForLamps()).resolves.toEqual({ lamps: [], message: SETUP_COPY.web });
    expect(mocked.discoverLamps).not.toHaveBeenCalled();

    mocked.isLanAvailable.mockReturnValue(true);
    mocked.discoverLamps.mockRejectedValue(new LampError('denied', 'permission_denied'));
    await expect(scanForLamps()).resolves.toEqual({ lamps: [], message: SETUP_COPY.permission });

    // discovery.ts rejects `unreachable` with the noWifi sentence itself; it passes through.
    mocked.discoverLamps.mockRejectedValue(new LampError(SETUP_COPY.noWifi, 'unreachable'));
    await expect(scanForLamps()).resolves.toEqual({ lamps: [], message: SETUP_COPY.noWifi });

    mocked.discoverLamps.mockResolvedValue([]);
    await expect(scanForLamps()).resolves.toEqual({ lamps: [], message: SETUP_COPY.noneFound });
  });

  test('lamps found -> {lamps, message: null}; onFound and signal are passed through', async () => {
    mocked.discoverLamps.mockResolvedValue([LAMP]);
    const onFound = jest.fn();
    const signal = new AbortController().signal;
    await expect(scanForLamps({ onFound, signal })).resolves.toEqual({ lamps: [LAMP], message: null });
    expect(mocked.discoverLamps).toHaveBeenCalledWith({ onFound, signal });
  });
});

describe('saveCloudKey', () => {
  const devices = (list: CloudDevice[], fail?: LampError) => {
    const client = {
      listDevices: jest.fn(async () => {
        if (fail) throw fail;
        return list;
      }),
      control: jest.fn(),
      state: jest.fn(),
      scenes: jest.fn(),
      close: jest.fn(),
    };
    mocked.createCloudClient.mockReturnValue(client);
    return client;
  };
  const H8076: CloudDevice = { sku: 'H8076', device: LAMP.device, deviceName: 'Floor lamp' } as CloudDevice;

  test('" " -> emptyKey; 401 -> badKey; no H8076 -> noCloudLamp', async () => {
    await expect(saveCloudKey(' ')).resolves.toEqual({ ok: false, message: SETUP_COPY.emptyKey });
    expect(mocked.createCloudClient).not.toHaveBeenCalled();

    const bad = devices([], new LampError('nope', 'auth'));
    await expect(saveCloudKey('bad-key')).resolves.toEqual({ ok: false, message: SETUP_COPY.badKey });
    expect(bad.close).toHaveBeenCalled();

    devices([], new LampError('slow down', 'rate_limited'));
    await expect(saveCloudKey('k')).resolves.toEqual({ ok: false, message: SETUP_COPY.busy });

    devices([{ sku: 'H6199', device: '11:22', deviceName: 'Strip' } as CloudDevice]);
    await expect(saveCloudKey('k')).resolves.toEqual({ ok: false, message: SETUP_COPY.noCloudLamp });
    expect(setSecret).not.toHaveBeenCalled();
    expect(connectLamp).not.toHaveBeenCalled();
  });

  test('ok -> setSecret("goveeApiKey", trimmed), device stored if none, connectLamp()', async () => {
    const client = devices([H8076]);
    const cloud: ConnectionStatus = { kind: 'cloud', connected: true, connecting: false, error: null, detail: 'Govee cloud' };
    connectLamp.mockResolvedValue(cloud);
    useAppStore.getState().setSettings({ transportPreference: 'demo' });

    await expect(saveCloudKey('  key-9  ')).resolves.toEqual({ ok: true, status: cloud, lamp: null, needsGreenCheck: false });
    expect(mocked.createCloudClient).toHaveBeenCalledWith({ apiKey: 'key-9' });
    expect(setSecret).toHaveBeenCalledWith('goveeApiKey', 'key-9');
    expect(client.close).toHaveBeenCalled();
    expect(useAppStore.getState().connection).toMatchObject({ ip: null, device: LAMP.device, sku: 'H8076', lastSeenAt: 1_700_000_000_000 });
    expect(useAppStore.getState().settings.transportPreference).toBe('auto');
    expect(connectLamp).toHaveBeenCalledTimes(1);

    // A known device is kept (the LAN lamp), even when the account lists another lamp first.
    useAppStore.getState().setConnection({ ip: LAMP.ip, device: 'FF:FF', sku: 'H8076', lastSeenAt: 5 });
    await saveCloudKey('key-9');
    expect(useAppStore.getState().connection).toMatchObject({ device: 'FF:FF', lastSeenAt: 5 });
  });

  test('a Keychain failure -> its message; the key is in no message', async () => {
    devices([H8076]);
    setSecret.mockRejectedValue(new Error('Keychain locked.'));
    const out = await saveCloudKey('secret-key-77');
    expect(out).toEqual({ ok: false, message: 'Keychain locked.' });
    expect(JSON.stringify(out)).not.toContain('secret-key-77');
    expect(connectLamp).not.toHaveBeenCalled();
  });
});

describe('the green check', () => {
  function lanTransport(ip: string): LampTransport & { ip: string; rest: jest.Mock } {
    const noop = async () => undefined;
    return {
      kind: 'lan',
      ip,
      rest: jest.fn(),
      capabilities: {
        power: true,
        brightness: true,
        color: true,
        white: true,
        segmentColors: false,
        segmentBrightness: false,
        scenes: false,
        music: false,
        gradient: false,
        frameStreaming: false,
        rawPackets: false,
        readState: false,
        maxFps: 2,
        maxFrameHz: 20,
      },
      connect: noop,
      disconnect: noop,
      isConnected: () => true,
      power: noop,
      brightness: noop,
      color: noop,
      white: noop,
      segmentColors: noop,
      segmentBrightness: noop,
      scene: noop,
      music: noop,
      gradient: noop,
      queryState: async () => null,
    };
  }
  function fakeClient(sendImpl?: () => Promise<void>) {
    const client = {
      send: jest.fn(async () => {
        await sendImpl?.();
        return { queuedMs: 0 };
      }),
      request: jest.fn(),
      probe: jest.fn(),
      listen: jest.fn(),
      cancel: jest.fn(),
      pending: jest.fn(() => 0),
      suspend: jest.fn(),
    } as unknown as LanClient & { send: jest.Mock };
    mocked.getLanClient.mockReturnValue(client);
    return client;
  }

  test('sendGreenCheck sends turn.on then one ptReal whose frame is frame.color.green.all7', async () => {
    const client = fakeClient();
    await lamp.setTransport(lanTransport(LAMP.ip), 'lan');
    useAppStore.getState().setCapabilities({ wakeMs: 700 });

    await expect(sendGreenCheck()).resolves.toBe(true);
    expect(client.send).toHaveBeenCalledTimes(2);
    const [turn, pt] = client.send.mock.calls as [string, { cmd: string; data: Record<string, unknown> }, Record<string, unknown>?][];
    expect(turn![0]).toBe(LAMP.ip);
    expect(turn![1]).toEqual({ cmd: 'turn', data: { value: 1 } });
    expect(turn![2]).toEqual({ pacing: { afterTurnOnMs: 700 } });
    expect(pt![0]).toBe(LAMP.ip);
    expect(pt![1].cmd).toBe('ptReal');
    const items = pt![1].data.command as string[];
    expect(items).toHaveLength(1);
    expect(toHex(fromBase64(items[0]!))).toBe(vecHex('frame.color.green.all7'));
    expect(useAppStore.getState().capabilities.lanPtReal).toBe('unknown'); // the check stores nothing by itself
  });

  test('sendGreenCheck rests the LAN transport (keep-fresh and stream ended) before its two datagrams', async () => {
    const client = fakeClient();
    const transport = lanTransport(LAMP.ip);
    await lamp.setTransport(transport, 'lan');
    await expect(sendGreenCheck()).resolves.toBe(true);
    expect(transport.rest).toHaveBeenCalledTimes(1);
    expect(client.send).toHaveBeenCalledTimes(2);
    expect(transport.rest.mock.invocationCallOrder[0]).toBeLessThan(client.send.mock.invocationCallOrder[0]);
  });

  test('sendGreenCheck is false with no LAN transport, and false (nothing stored) when a send fails', async () => {
    const client = fakeClient();
    await expect(sendGreenCheck()).resolves.toBe(false);
    expect(client.send).not.toHaveBeenCalled();

    await lamp.setTransport({ ...lanTransport(LAMP.ip), kind: 'demo' }, 'demo');
    await expect(sendGreenCheck()).resolves.toBe(false);
    expect(client.send).not.toHaveBeenCalled();

    fakeClient(async () => {
      throw new LampError('gone', 'unreachable');
    });
    await lamp.setTransport(lanTransport(LAMP.ip), 'lan');
    await expect(sendGreenCheck()).resolves.toBe(false);
    expect(useAppStore.getState().capabilities.lanPtReal).toBe('unknown');
  });

  test('a 14-segment profile -> no datagram, false, store untouched (only the all7 vector is the named probe)', async () => {
    const client = fakeClient();
    await lamp.setTransport(lanTransport(LAMP.ip), 'lan');
    lamp.setProfile({ ...H8076_PROFILE, segments: 14 });
    try {
      await expect(sendGreenCheck()).resolves.toBe(false);
      expect(client.send).not.toHaveBeenCalled();
      expect(useAppStore.getState().capabilities).toEqual(DEFAULT_CAPABILITIES);
    } finally {
      lamp.setProfile(H8076_PROFILE);
    }
  });

  test('answerGreenCheck(true) -> capabilities.lanPtReal confirmed; (false) -> unlikely', () => {
    answerGreenCheck(true);
    expect(useAppStore.getState().capabilities).toMatchObject({ lanPtReal: 'confirmed', measuredAt: 1_700_000_000_000 });
    answerGreenCheck(false);
    expect(useAppStore.getState().capabilities).toMatchObject({ lanPtReal: 'unlikely', measuredAt: 1_700_000_000_000 });
  });
});

describe('setupMessage', () => {
  test('maps every LampError code to one sentence (permission_denied -> permission); unknown errors -> their message', () => {
    const codes = ['not_configured', 'unreachable', 'timeout', 'unsupported', 'auth', 'rate_limited', 'native_module_missing', 'permission_denied', 'unknown'] as const;
    for (const code of codes) {
      const m = setupMessage(new LampError('What the transport said.', code));
      expect(typeof m).toBe('string');
      expect(m.length).toBeGreaterThan(0);
      expect(m).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
    }
    expect(setupMessage(new LampError('x', 'permission_denied'))).toBe(SETUP_COPY.permission);
    expect(setupMessage(new LampError('x', 'auth'))).toBe(SETUP_COPY.badKey);
    expect(setupMessage(new LampError('x', 'rate_limited'))).toBe(SETUP_COPY.busy);
    expect(setupMessage(new LampError('x', 'native_module_missing'))).toBe(SETUP_COPY.web);
    expect(setupMessage(new LampError('What the transport said.', 'unreachable'))).toBe('What the transport said.');
    expect(setupMessage(new Error('Boom.'))).toBe('Boom.');
    expect(setupMessage('text')).toBe('text');
    expect(setupMessage(null)).toBe('Could not connect to the lamp.');
    expect(setupMessage(new LampError('', 'unknown'))).toBe('Could not connect to the lamp.');
  });

  test('SETUP_COPY carries the exact wizard strings', () => {
    expect(SETUP_COPY.web).toBe('Scanning works in the phone app, not in the browser.');
    expect(SETUP_COPY.noAnswer('1.2.3.4')).toBe('Nothing answered at 1.2.3.4. Check the address and that LAN Control is on.');
    expect(SETUP_COPY.otherSku('H6199')).toBe('That is a Govee H6199. Lamp Studio supports the H8076 floor lamp.');
    expect(SETUP_COPY.greenCheck).toBe('One quick check: is the whole lamp green right now?');
    expect([SETUP_COPY.greenYes, SETUP_COPY.greenNo, SETUP_COPY.greenLater]).toEqual(['Yes, it is green', 'No', 'Later']);
  });
});
