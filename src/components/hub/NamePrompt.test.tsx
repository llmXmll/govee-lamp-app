import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { NamePrompt } from './NamePrompt';

jest.mock('@/lib/haptics', () => ({ haptic: jest.fn() }));
const mockHub = { mode: 'hub' as 'hub' | 'direct', name: '' as string | null };
jest.mock('@/hooks/useHubInfo', () => ({
  useHubInfo: () => ({ mode: mockHub.mode, connected: true, everConnected: true, owner: false, people: 1, names: [], hubName: 'mac' }),
  useHubName: () => mockHub.name,
}));
const mockSetHubName = jest.fn(async (_name: string) => undefined);
jest.mock('@/lib/hub/mode', () => ({ setHubName: (name: string) => mockSetHubName(name) }));

const METRICS = { frame: { x: 0, y: 0, width: 393, height: 852 }, insets: { top: 59, left: 0, right: 0, bottom: 34 } };
const inApp = (node: ReactElement) => <SafeAreaProvider initialMetrics={METRICS}>{node}</SafeAreaProvider>;

beforeEach(() => {
  mockHub.mode = 'hub';
  mockHub.name = '';
  mockSetHubName.mockClear();
});

describe('NamePrompt', () => {
  it('asks when no name is stored and saves the trimmed name on Join', async () => {
    await render(inApp(<NamePrompt />));
    expect(screen.getByText('What should we call you?')).toBeOnTheScreen();
    expect(screen.getByText('Everyone sees your name when you change the lamp.')).toBeOnTheScreen();
    expect(screen.getByText('No account. Asked once on this device.')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('name-prompt-join'));
    expect(mockSetHubName).not.toHaveBeenCalled(); // nothing typed yet

    await fireEvent.changeText(screen.getByTestId('name-prompt-field'), '  Rahul ');
    await fireEvent.press(screen.getByTestId('name-prompt-join'));
    expect(mockSetHubName).toHaveBeenCalledWith('Rahul');
  });

  it('stays away when a name is stored, while the name loads, and in direct mode', async () => {
    mockHub.name = 'Apurv';
    const view = await render(inApp(<NamePrompt />));
    expect(screen.queryByTestId('name-prompt')).toBeNull();

    mockHub.name = null;
    await view.rerender(inApp(<NamePrompt />));
    expect(screen.queryByTestId('name-prompt')).toBeNull();

    mockHub.name = '';
    mockHub.mode = 'direct';
    await view.rerender(inApp(<NamePrompt />));
    expect(screen.queryByTestId('name-prompt')).toBeNull();
  });
});
