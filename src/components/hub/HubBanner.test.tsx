import { act, render, screen } from '@testing-library/react-native';

import { hubLost } from '@/hooks/useHubInfo';

import { BANNER_EXIT_MS, HubBanner } from './HubBanner';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('HubBanner', () => {
  it('shows "Reconnecting to the lamp hub" while the hub is lost and leaves by itself', async () => {
    const view = await render(<HubBanner visible={false} />);
    expect(screen.queryByText('Reconnecting to the lamp hub')).toBeNull();

    await view.rerender(<HubBanner visible />);
    expect(screen.getByText('Reconnecting to the lamp hub')).toBeOnTheScreen();
    expect(screen.getByTestId('hub-banner').props.accessibilityRole).toBe('alert');

    await view.rerender(<HubBanner visible={false} />);
    await act(async () => jest.advanceTimersByTime(BANNER_EXIT_MS));
    expect(screen.queryByText('Reconnecting to the lamp hub')).toBeNull();
  });
});

describe('hubLost', () => {
  it('is true only in hub mode, once connected, while not connected', () => {
    expect(hubLost({ mode: 'hub', everConnected: true, connected: false })).toBe(true);
    expect(hubLost({ mode: 'hub', everConnected: false, connected: false })).toBe(false);
    expect(hubLost({ mode: 'hub', everConnected: true, connected: true })).toBe(false);
    expect(hubLost({ mode: 'direct', everConnected: true, connected: false })).toBe(false);
  });
});
