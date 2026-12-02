import { fireEvent, render, screen } from '@testing-library/react-native';

import { Colors } from '@/constants/theme';
import type { ConnectionStatus } from '@/lib/lamp/service';

import { ConnectionBanner } from './ConnectionBanner';

const status = (patch: Partial<ConnectionStatus>): ConnectionStatus => ({
  kind: null,
  connected: false,
  connecting: false,
  error: null,
  detail: null,
  ...patch,
});

describe('ConnectionBanner', () => {
  it('invites to connect a real lamp while on the demo lamp, and is pressable', async () => {
    const onPress = jest.fn();
    await render(<ConnectionBanner status={status({ kind: 'demo', connected: true })} onPress={onPress} />);
    const banner = screen.getByTestId('connection-banner');
    expect(banner).toContainElement(screen.getByText('Demo lamp · tap to connect your lamp'));
    await fireEvent.press(banner);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('shows "Connecting…" while connecting', async () => {
    await render(<ConnectionBanner status={status({ kind: 'lan', connecting: true })} onPress={jest.fn()} />);
    expect(screen.getByTestId('connection-banner')).toContainElement(screen.getByText('Connecting…'));
  });

  it('shows "Connecting…" rather than the error of the previous attempt', async () => {
    await render(<ConnectionBanner status={status({ connecting: true, error: 'Lamp not found' })} onPress={jest.fn()} />);
    expect(screen.getByTestId('connection-banner')).toContainElement(screen.getByText('Connecting…'));
    expect(screen.queryByText('Lamp not found')).not.toBeOnTheScreen();
  });

  it('shows the error, even when a transport is connected', async () => {
    await render(
      <ConnectionBanner status={status({ kind: 'lan', connected: true, error: 'Lamp not responding' })} onPress={jest.fn()} />,
    );
    expect(screen.getByTestId('connection-banner')).toContainElement(screen.getByText('Lamp not responding'));
  });

  it.each(['lan', 'cloud', 'ble'] as const)('is hidden when connected over %s without error', async (kind) => {
    await render(<ConnectionBanner status={status({ kind, connected: true, detail: 'x' })} onPress={jest.fn()} />);
    expect(screen.queryByTestId('connection-banner')).not.toBeOnTheScreen();
  });

  it('asks to connect when no lamp is connected yet', async () => {
    await render(<ConnectionBanner status={status({})} onPress={jest.fn()} />);
    expect(screen.getByTestId('connection-banner')).toContainElement(screen.getByText('No lamp connected · tap to connect'));
    expect(screen.queryByText(/\p{Extended_Pictographic}/u)).toBeNull();
  });

  it('accepts a custom testID', async () => {
    await render(<ConnectionBanner testID="settings-banner" status={status({ kind: 'demo', connected: true })} onPress={jest.fn()} />);
    expect(screen.getByTestId('settings-banner')).toBeOnTheScreen();
  });

  it('shows the demo lamp in a neutral tone and errors in the danger tint, so they never look alike', async () => {
    await render(<ConnectionBanner status={status({ kind: 'demo', connected: true })} onPress={jest.fn()} />);
    expect(screen.getByTestId('connection-banner')).toHaveStyle({ backgroundColor: Colors.neutralTint });
    await screen.rerender(<ConnectionBanner status={status({ kind: 'lan', error: 'Lamp not found' })} onPress={jest.fn()} />);
    expect(screen.getByTestId('connection-banner')).toHaveStyle({ backgroundColor: Colors.dangerTint, borderColor: Colors.dangerEdge });
    expect(Colors.neutralTint).not.toBe(Colors.dangerTint);
  });
});
