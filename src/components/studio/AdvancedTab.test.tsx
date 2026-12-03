/** Advanced: the raw packet console needs developer mode, a connection that takes packets, and direct mode. */
import { render, screen } from '@testing-library/react-native';

import { lamp } from '@/lib/lamp/service';
import { useAppStore } from '@/lib/store/store';

import { AdvancedTab } from './AdvancedTab';

jest.mock('@/lib/haptics', () => ({ haptic: jest.fn() }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
const mockHub = { mode: 'direct' as 'hub' | 'direct' };
jest.mock('@/hooks/useHubInfo', () => ({
  useHubInfo: () => ({ mode: mockHub.mode, connected: true, everConnected: true, owner: true, people: 1, names: [], hubName: 'mac' }),
}));

beforeEach(() => {
  mockHub.mode = 'direct';
  useAppStore.getState().setSettings({ developerMode: true });
  jest.spyOn(lamp, 'getTransport').mockReturnValue({ capabilities: { rawPackets: true }, raw: jest.fn() } as unknown as ReturnType<typeof lamp.getTransport>);
});
afterEach(() => jest.restoreAllMocks());

describe('AdvancedTab', () => {
  it('direct mode with developer mode: the raw packet console is there', async () => {
    await render(<AdvancedTab />);
    expect(screen.getByTestId('studio-raw-packet')).toBeOnTheScreen();
  });

  it('hub mode: no raw packet tools, the rest stays', async () => {
    mockHub.mode = 'hub';
    await render(<AdvancedTab />);
    expect(screen.queryByTestId('studio-raw-packet')).toBeNull();
    expect(screen.queryByTestId('studio-raw-send')).toBeNull();
    expect(screen.getByTestId('studio-gradient-switch')).toBeOnTheScreen();
    expect(screen.getByTestId('studio-state-json')).toBeOnTheScreen();
  });
});
