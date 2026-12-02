/**
 * Connect wizard: every action goes through src/lib/lamp/setup.ts; a demo fall-through is never
 * reported as the real lamp; the green check asks, records the answer and refreshes the lamp.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import ConnectScreen from '@/app/connect';
import { lamp, type ConnectionStatus } from '@/lib/lamp/service';
import { SETUP_COPY, type SetupOutcome } from '@/lib/lamp/setup';

jest.mock('@/lib/haptics', () => ({ haptic: jest.fn() }));
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false };
jest.mock('expo-router', () => ({
  router: mockRouter,
  useRouter: () => mockRouter,
}));
jest.mock('@/lib/lamp/setup', () => {
  const actual = jest.requireActual<typeof import('@/lib/lamp/setup')>('@/lib/lamp/setup');
  return {
    ...actual,
    scanForLamps: jest.fn(),
    connectByIp: jest.fn(),
    connectToLamp: jest.fn(),
    saveCloudKey: jest.fn(),
    sendGreenCheck: jest.fn(),
    answerGreenCheck: jest.fn(),
  };
});

const setup = jest.requireMock<{
  scanForLamps: jest.Mock;
  connectByIp: jest.Mock;
  connectToLamp: jest.Mock;
  saveCloudKey: jest.Mock;
  sendGreenCheck: jest.Mock;
  answerGreenCheck: jest.Mock;
}>('@/lib/lamp/setup');

const status = (patch: Partial<ConnectionStatus>): ConnectionStatus => ({ kind: 'lan', connected: true, connecting: false, error: null, detail: '192.168.1.42 over Wi-Fi', ...patch });
const DEMO_DETAIL = 'Demo lamp (not your real lamp)';

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(lamp, 'refresh').mockResolvedValue(undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

async function typeIpAndGo(ip = '192.168.1.42') {
  await fireEvent.changeText(screen.getByTestId('connect-ip'), ip);
  await fireEvent.press(screen.getByTestId('connect-ip-go'));
}

describe('Connect wizard', () => {
  it('a bad IP shows SETUP_COPY.badIp under the IP field, from connectByIp', async () => {
    const outcome: SetupOutcome = { ok: false, message: SETUP_COPY.badIp };
    setup.connectByIp.mockResolvedValue(outcome);
    await render(<ConnectScreen />);
    await typeIpAndGo('192.168.1.300');
    expect(setup.connectByIp).toHaveBeenCalledWith('192.168.1.300');
    expect(await screen.findByText(SETUP_COPY.badIp)).toBeOnTheScreen();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it('a demo fall-through is not reported as connected: status.detail shows and the controls stay', async () => {
    const outcome: SetupOutcome = { ok: true, status: status({ kind: 'demo', detail: DEMO_DETAIL }), lamp: null, needsGreenCheck: false };
    setup.connectByIp.mockResolvedValue(outcome);
    await render(<ConnectScreen />);
    await typeIpAndGo();
    expect(await screen.findByTestId('connect-ip-note')).toHaveTextContent(DEMO_DETAIL);
    expect(screen.getByTestId('connect-scan')).toBeOnTheScreen();
    expect(screen.getByTestId('connect-cloud-go')).toBeOnTheScreen();
    expect(screen.queryByTestId('connect-green-check')).toBeNull();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('a real connection without the green check goes back', async () => {
    const outcome: SetupOutcome = { ok: true, status: status({}), lamp: null, needsGreenCheck: false };
    setup.connectByIp.mockResolvedValue(outcome);
    await render(<ConnectScreen />);
    await typeIpAndGo();
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/'));
    expect(setup.sendGreenCheck).not.toHaveBeenCalled();
  });

  it('needsGreenCheck: sends the green check, asks, records Yes, refreshes the lamp and goes back', async () => {
    const outcome: SetupOutcome = { ok: true, status: status({}), lamp: null, needsGreenCheck: true };
    setup.connectByIp.mockResolvedValue(outcome);
    setup.sendGreenCheck.mockResolvedValue(true);
    await render(<ConnectScreen />);
    await typeIpAndGo();
    expect(await screen.findByTestId('connect-green-check')).toBeOnTheScreen();
    expect(setup.sendGreenCheck).toHaveBeenCalledTimes(1);
    expect(screen.getByText(SETUP_COPY.greenCheck)).toBeOnTheScreen();
    expect(screen.getByText(SETUP_COPY.greenYes)).toBeOnTheScreen();
    expect(screen.getByText(SETUP_COPY.greenNo)).toBeOnTheScreen();
    expect(screen.getByText(SETUP_COPY.greenLater)).toBeOnTheScreen();
    expect(mockRouter.replace).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('connect-green-yes'));
    expect(setup.answerGreenCheck).toHaveBeenCalledWith(true);
    await waitFor(() => expect(lamp.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/'));
  });

  it('green check No records false and goes back', async () => {
    const outcome: SetupOutcome = { ok: true, status: status({}), lamp: null, needsGreenCheck: true };
    setup.connectByIp.mockResolvedValue(outcome);
    setup.sendGreenCheck.mockResolvedValue(true);
    await render(<ConnectScreen />);
    await typeIpAndGo();
    await screen.findByTestId('connect-green-check');
    await fireEvent.press(screen.getByTestId('connect-green-no'));
    expect(setup.answerGreenCheck).toHaveBeenCalledWith(false);
    await waitFor(() => expect(lamp.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/'));
  });

  it('green check Later stores nothing and goes back', async () => {
    const outcome: SetupOutcome = { ok: true, status: status({}), lamp: null, needsGreenCheck: true };
    setup.connectByIp.mockResolvedValue(outcome);
    setup.sendGreenCheck.mockResolvedValue(true);
    await render(<ConnectScreen />);
    await typeIpAndGo();
    await screen.findByTestId('connect-green-check');
    await fireEvent.press(screen.getByTestId('connect-green-later'));
    expect(setup.answerGreenCheck).not.toHaveBeenCalled();
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/'));
  });

  it('when the green check could not be sent, nothing is asked and the screen goes back', async () => {
    const outcome: SetupOutcome = { ok: true, status: status({}), lamp: null, needsGreenCheck: true };
    setup.connectByIp.mockResolvedValue(outcome);
    setup.sendGreenCheck.mockResolvedValue(false);
    await render(<ConnectScreen />);
    await typeIpAndGo();
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/'));
    expect(screen.queryByTestId('connect-green-check')).toBeNull();
    expect(setup.answerGreenCheck).not.toHaveBeenCalled();
  });

  it('scan: one row per lamp found, tapping it connects through connectToLamp', async () => {
    const found = { ip: '192.168.1.42', device: 'AA:BB:CC:DD:EE:FF:00:11', sku: 'H8076' };
    setup.scanForLamps.mockImplementation(async (o: { onFound?: (l: typeof found) => void }) => {
      o.onFound?.(found);
      return { lamps: [found], message: null };
    });
    const outcome: SetupOutcome = { ok: true, status: status({}), lamp: found, needsGreenCheck: false };
    setup.connectToLamp.mockResolvedValue(outcome);
    await render(<ConnectScreen />);
    await fireEvent.press(screen.getByTestId('connect-scan'));
    const row = await screen.findByTestId(`connect-lamp-${found.device}`);
    expect(screen.getByText('Govee Floor Lamp · 192.168.1.42')).toBeOnTheScreen();
    await fireEvent.press(row);
    expect(setup.connectToLamp).toHaveBeenCalledWith(found);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/'));
  });

  it('scan refused by Local Network: the permission sentence and a Retry button that scans again', async () => {
    setup.scanForLamps.mockResolvedValue({ lamps: [], message: SETUP_COPY.permission });
    await render(<ConnectScreen />);
    await fireEvent.press(screen.getByTestId('connect-scan'));
    expect(await screen.findByTestId('connect-scan-note')).toHaveTextContent(SETUP_COPY.permission);
    await fireEvent.press(screen.getByTestId('connect-scan-retry'));
    await waitFor(() => expect(setup.scanForLamps).toHaveBeenCalledTimes(2));
  });

  it('cloud key: saveCloudKey; its message shows under the key field', async () => {
    const outcome: SetupOutcome = { ok: false, message: SETUP_COPY.emptyKey };
    setup.saveCloudKey.mockResolvedValue(outcome);
    await render(<ConnectScreen />);
    await fireEvent.press(screen.getByTestId('connect-cloud-go'));
    expect(setup.saveCloudKey).toHaveBeenCalledWith('');
    expect(await screen.findByTestId('connect-cloud-note')).toHaveTextContent(SETUP_COPY.emptyKey);
  });

  it('cloud key: the key leaves the field on every submit, also a failed one, and there is no cloud Retry', async () => {
    const outcome: SetupOutcome = { ok: false, message: SETUP_COPY.badKey };
    setup.saveCloudKey.mockResolvedValue(outcome);
    await render(<ConnectScreen />);
    await fireEvent.changeText(screen.getByTestId('connect-cloud-key'), 'govee-key-123');
    await fireEvent.press(screen.getByTestId('connect-cloud-go'));
    expect(setup.saveCloudKey).toHaveBeenCalledWith('govee-key-123');
    expect(await screen.findByTestId('connect-cloud-note')).toHaveTextContent(SETUP_COPY.badKey);
    expect(screen.getByTestId('connect-cloud-key')).toHaveDisplayValue('');
    expect(screen.queryByTestId('connect-cloud-retry')).toBeNull();
  });

  it('two quick taps on green Yes record the answer once', async () => {
    const outcome: SetupOutcome = { ok: true, status: status({}), lamp: null, needsGreenCheck: true };
    setup.connectByIp.mockResolvedValue(outcome);
    setup.sendGreenCheck.mockResolvedValue(true);
    await render(<ConnectScreen />);
    await typeIpAndGo();
    let release: () => void = () => {};
    jest.spyOn(lamp, 'refresh').mockImplementation(() => new Promise((resolve) => (release = resolve)));
    const yes = await screen.findByTestId('connect-green-yes');
    await fireEvent.press(yes);
    await fireEvent.press(yes);
    release();
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledTimes(1));
    expect(setup.answerGreenCheck).toHaveBeenCalledTimes(1);
    expect(lamp.refresh).toHaveBeenCalledTimes(1);
  });

  it('one action at a time: while a scan runs the IP, key and demo buttons are disabled and a second tap does nothing', async () => {
    let release: (r: { lamps: never[]; message: string | null }) => void = () => {};
    setup.scanForLamps.mockImplementation(() => new Promise((resolve) => (release = resolve)));
    setup.connectByIp.mockResolvedValue({ ok: false, message: SETUP_COPY.badIp });
    await render(<ConnectScreen />);
    await fireEvent.press(screen.getByTestId('connect-scan'));
    expect(screen.getByTestId('connect-ip-go')).toBeDisabled();
    expect(screen.getByTestId('connect-cloud-go')).toBeDisabled();
    expect(screen.getByTestId('connect-demo')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('connect-ip-go'));
    expect(setup.connectByIp).not.toHaveBeenCalled();
    release({ lamps: [], message: SETUP_COPY.noneFound });
    expect(await screen.findByTestId('connect-scan-note')).toHaveTextContent(SETUP_COPY.noneFound);
    expect(screen.getByTestId('connect-ip-go')).not.toBeDisabled();
  });
});
