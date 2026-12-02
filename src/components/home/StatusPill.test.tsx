import { fireEvent, render, screen } from '@testing-library/react-native';

import { Colors } from '@/constants/theme';
import type { ConnectionStatus } from '@/lib/lamp/service';

import { describeStatus, StatusPill } from './StatusPill';

const status = (patch: Partial<ConnectionStatus>): ConnectionStatus => ({
  kind: null,
  connected: false,
  connecting: false,
  error: null,
  detail: null,
  ...patch,
});

describe('describeStatus', () => {
  it('connecting wins over everything, then the error, then demo, then the connected kind', () => {
    expect(describeStatus(status({ connecting: true, error: 'x', kind: 'lan' }))).toMatchObject({ text: 'Connecting…', busy: true });
    expect(describeStatus(status({ error: 'Lamp not responding', kind: 'lan', connected: true }))).toEqual({ text: 'Not connected', color: Colors.danger });
    expect(describeStatus(status({ kind: 'demo', connected: true }))).toEqual({ text: 'Demo lamp', color: Colors.textDim });
    expect(describeStatus(status({ kind: 'lan', connected: true }))).toEqual({ text: 'Connected · LAN', color: Colors.success });
    expect(describeStatus(status({ kind: 'cloud', connected: true })).text).toBe('Connected · Cloud');
    expect(describeStatus(status({ kind: 'ble', connected: true })).text).toBe('Connected · Bluetooth');
    expect(describeStatus(status({}))).toEqual({ text: 'No lamp', color: Colors.textFaint });
  });
});

describe('StatusPill', () => {
  it('shows the words and opens the wizard on press', async () => {
    const onPress = jest.fn();
    await render(<StatusPill status={status({ kind: 'demo', connected: true })} onPress={onPress} />);
    const pill = screen.getByTestId('connection-banner');
    expect(pill).toContainElement(screen.getByText('Demo lamp'));
    await fireEvent.press(pill);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
