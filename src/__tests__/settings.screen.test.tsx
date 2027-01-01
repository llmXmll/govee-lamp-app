/**
 * Settings in hub mode: what a friend in the browser sees (no keys, no Import, no Lamp Lab), what the
 * owner keeps, and the iPhone's "Lamp connection" section (Via Mac hub / Direct, the hub switch, Pair
 * as owner). Direct mode on the iPhone stays as it was.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import SettingsScreen from '@/app/(tabs)/settings';
import type { HubSnapshot } from '@/lib/hub/session';
import { lamp } from '@/lib/lamp/service';
import { useAppStore } from '@/lib/store/store';
import { DEFAULT_CONNECTION } from '@/lib/store/types';

jest.mock('@/lib/haptics', () => ({ haptic: jest.fn() }));
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false };
jest.mock('expo-router', () => ({ router: mockRouter, useRouter: () => mockRouter }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

const DIRECT: HubSnapshot = { mode: 'direct', connected: false, everConnected: false, owner: false, people: 0, names: [], hubName: null };
const FRIEND: HubSnapshot = { mode: 'hub', connected: true, everConnected: true, owner: false, people: 4, names: ['Apurv', 'Rahul', 'Maya', 'Zed'], hubName: 'apurvs-mac' };
const mockHub = { info: DIRECT, name: 'Rahul' as string | null };
jest.mock('@/hooks/useHubInfo', () => ({
  ...jest.requireActual<typeof import('@/hooks/useHubInfo')>('@/hooks/useHubInfo'),
  useHubInfo: () => mockHub.info,
  useHubName: () => mockHub.name,
}));
const mockMode = {
  setUseHub: jest.fn(async (_on: boolean) => 'direct'),
  pairAsOwner: jest.fn(async (_code: string) => undefined),
  setHubName: jest.fn(async (_name: string) => undefined),
  getHubOrigin: jest.fn((): string | null => 'http://192.168.1.40:8080'),
  callHub: jest.fn(async (_method: string, ..._args: unknown[]): Promise<unknown> => false),
};
jest.mock('@/lib/hub/mode', () => ({
  setUseHub: (on: boolean) => mockMode.setUseHub(on),
  pairAsOwner: (code: string) => mockMode.pairAsOwner(code),
  setHubName: (name: string) => mockMode.setHubName(name),
  getHubOrigin: () => mockMode.getHubOrigin(),
  callHub: (method: string, ...args: unknown[]) => mockMode.callHub(method, ...args),
}));

const realOS = Platform.OS;
const setOS = (os: typeof Platform.OS) => Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });

beforeEach(() => {
  jest.clearAllMocks();
  mockHub.info = DIRECT;
  mockHub.name = 'Rahul';
  useAppStore.setState({ connection: { ...DEFAULT_CONNECTION, ip: '192.168.1.66' } });
  lamp.setStatus({ connected: true, connecting: false, kind: 'lan', error: null });
});
afterEach(() => setOS(realOS));

describe('Settings, a friend in the browser', () => {
  beforeEach(() => {
    setOS('web');
    mockHub.info = FRIEND;
    (globalThis as { location?: unknown }).location = { origin: 'http://apurvs-mac.local:8080' };
  });
  afterEach(() => {
    delete (globalThis as { location?: unknown }).location;
  });

  it('hides Import data, the API key rows and Lamp Lab', async () => {
    await render(<SettingsScreen />);
    expect(screen.getByText('Lamp, friends and you')).toBeOnTheScreen();
    expect(screen.queryByTestId('settings-data-row')).toBeNull();
    expect(screen.queryByTestId('settings-advanced-row')).toBeNull();
    expect(screen.queryByTestId('settings-lamp-lab')).toBeNull();
    expect(screen.queryByTestId('settings-connection-row')).toBeNull();
    expect(screen.queryByTestId('settings-use-hub')).toBeNull();
    expect(screen.queryByTestId('pair-code')).toBeNull();
  });

  it('shows how the lamp is connected, the invite link, the name and who is here', async () => {
    await render(<SettingsScreen />);
    expect(screen.getByText('LAMP')).toBeOnTheScreen();
    expect(screen.getByText('Connected via Mac hub')).toBeOnTheScreen();
    expect(screen.getByTestId('settings-lamp-row-value')).toHaveTextContent('Live');
    expect(screen.getByText('FRIENDS')).toBeOnTheScreen();
    expect(screen.getByText('http://apurvs-mac.local:8080')).toBeOnTheScreen();
    expect(screen.getByText('YOU')).toBeOnTheScreen();
    expect(screen.getByTestId('settings-name-row-value')).toHaveTextContent('Rahul');
    expect(screen.getByTestId('settings-people-row-value')).toHaveTextContent('4');
    expect(screen.getByTestId('settings-about')).toBeOnTheScreen();
  });

  it('changes the name from Your name', async () => {
    await render(<SettingsScreen />);
    await fireEvent.press(screen.getByTestId('settings-name-row'));
    await fireEvent.changeText(screen.getByTestId('settings-name'), ' Rahul K ');
    await fireEvent.press(screen.getByTestId('settings-name-save'));
    expect(mockMode.setHubName).toHaveBeenCalledWith('Rahul K');
  });

  it('lists the people here by name', async () => {
    await render(<SettingsScreen />);
    await fireEvent.press(screen.getByTestId('settings-people-row'));
    expect(screen.getByText('Maya')).toBeOnTheScreen();
    expect(screen.getByText('Zed')).toBeOnTheScreen();
  });

  it('says so while the hub is lost', async () => {
    mockHub.info = { ...FRIEND, connected: false };
    await render(<SettingsScreen />);
    expect(screen.getByTestId('settings-lamp-row')).toHaveTextContent(/Reconnecting to the lamp hub/);
    expect(screen.getByTestId('settings-lamp-row-value')).toHaveTextContent('Offline');
  });
});

describe('Settings and the Mac\'s keys', () => {
  beforeEach(() => setOS('web'));

  it('a friend never asks the hub about its keys', async () => {
    mockHub.info = FRIEND;
    await render(<SettingsScreen />);
    expect(mockMode.callHub).not.toHaveBeenCalled();
  });

  it('the owner asks once connected, and again after a reconnect', async () => {
    mockMode.callHub.mockImplementation(async (method: string) => (method === 'secrets.has' ? true : undefined));
    mockHub.info = { ...FRIEND, owner: true, connected: false };
    const view = await render(<SettingsScreen />);
    expect(mockMode.callHub).not.toHaveBeenCalled();

    mockHub.info = { ...FRIEND, owner: true };
    await view.rerender(<SettingsScreen />);
    await fireEvent.press(screen.getByTestId('settings-advanced-row'));
    expect(await screen.findByTestId('settings-govee-key-remove')).toBeOnTheScreen();
    expect(mockMode.callHub).toHaveBeenCalledWith('secrets.has', 'goveeApiKey');
    const once = mockMode.callHub.mock.calls.length;

    mockHub.info = { ...FRIEND, owner: true, connected: false };
    await view.rerender(<SettingsScreen />);
    mockHub.info = { ...FRIEND, owner: true };
    await view.rerender(<SettingsScreen />);
    expect(await screen.findByTestId('settings-govee-key-remove')).toBeOnTheScreen();
    expect(mockMode.callHub).toHaveBeenCalledTimes(once * 2);
  });
});

describe('Settings, the owner in the browser', () => {
  beforeEach(() => {
    setOS('web');
    mockHub.info = { ...FRIEND, owner: true };
    (globalThis as { location?: unknown }).location = { origin: 'http://localhost:8080' };
  });
  afterEach(() => {
    delete (globalThis as { location?: unknown }).location;
  });

  it('keeps the key rows and Import, and the keys go to the Mac', async () => {
    mockMode.callHub.mockImplementation(async (method: string) => (method === 'secrets.has' ? true : undefined));
    await render(<SettingsScreen />);
    expect(screen.getByText('Lamp and the app')).toBeOnTheScreen();
    expect(screen.getByTestId('settings-data-row')).toBeOnTheScreen();
    expect(screen.getByTestId('settings-advanced-row')).toBeOnTheScreen();
    expect(screen.queryByTestId('settings-lamp-lab')).toBeNull();
    expect(screen.queryByText(/Claude/)).toBeNull();

    await fireEvent.press(screen.getByTestId('settings-advanced-row'));
    expect(await screen.findByTestId('settings-govee-key-remove')).toBeOnTheScreen();
    expect(mockMode.callHub).toHaveBeenCalledWith('secrets.has', 'goveeApiKey');
    await fireEvent.changeText(screen.getByTestId('settings-govee-key'), 'gv-new');
    await fireEvent.press(screen.getByTestId('settings-govee-key-save'));
    expect(mockMode.callHub).toHaveBeenCalledWith('secrets.set', 'goveeApiKey', 'gv-new');

    await fireEvent.press(screen.getByTestId('settings-data-row'));
    expect(screen.getByTestId('settings-import')).toBeOnTheScreen();
  });
});

describe('Settings on the iPhone', () => {
  it('direct mode: "Direct", the hub switch, Lamp Lab and every own row', async () => {
    await render(<SettingsScreen />);
    expect(screen.getByText('LAMP CONNECTION')).toBeOnTheScreen();
    expect(screen.getByText('Direct · LAN · 192.168.1.66')).toBeOnTheScreen();
    expect(screen.getByText('Use the Mac hub')).toBeOnTheScreen();
    expect(screen.getByText('Off: Direct, phone to lamp')).toBeOnTheScreen();
    expect(screen.getByTestId('settings-lamp-lab')).toBeOnTheScreen();
    expect(screen.getByTestId('settings-connection-row')).toBeOnTheScreen();
    expect(screen.getByTestId('settings-advanced-row')).toBeOnTheScreen();
    expect(screen.queryByText(/Claude/)).toBeNull();
    expect(screen.queryByTestId('pair-code')).toBeNull();
    expect(screen.queryByTestId('invite-card')).toBeNull();
    expect(screen.queryByTestId('settings-name-row')).toBeNull();

    await fireEvent(screen.getByTestId('settings-use-hub'), 'valueChange', false);
    expect(mockMode.setUseHub).toHaveBeenCalledWith(false);
  });

  it('hub mode, not paired: "Via Mac hub", Pair as owner, own rows stay, Import and Lamp Lab are away', async () => {
    mockHub.info = FRIEND;
    await render(<SettingsScreen />);
    expect(screen.getByText('Via Mac hub')).toBeOnTheScreen();
    expect(screen.getByTestId('settings-lamp-row-value')).toHaveTextContent('Connected');
    expect(screen.getByTestId('settings-use-hub')).toBeOnTheScreen();
    expect(screen.queryByTestId('settings-lamp-lab')).toBeNull();
    expect(screen.queryByTestId('settings-connection-row')).toBeNull();
    expect(screen.getByTestId('settings-advanced-row')).toBeOnTheScreen();
    expect(screen.queryByText(/Claude/)).toBeNull();
    expect(screen.getByTestId('settings-haptics')).toBeOnTheScreen();
    expect(screen.getByText('http://192.168.1.40:8080')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('settings-data-row'));
    expect(screen.getByTestId('settings-export')).toBeOnTheScreen();
    expect(screen.queryByTestId('settings-import')).toBeNull();

    await fireEvent.changeText(screen.getByTestId('pair-code-input'), '482913');
    expect(mockMode.pairAsOwner).toHaveBeenCalledWith('482913');
  });

  it('hub mode, paired: no pairing card, Import is back', async () => {
    mockHub.info = { ...FRIEND, owner: true };
    await render(<SettingsScreen />);
    expect(screen.queryByTestId('pair-code')).toBeNull();
    await fireEvent.press(screen.getByTestId('settings-data-row'));
    expect(screen.getByTestId('settings-import')).toBeOnTheScreen();
  });
});
