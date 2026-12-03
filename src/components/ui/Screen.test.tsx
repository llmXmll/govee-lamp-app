import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';

import { Colors, Type } from '@/constants/theme';

import { Screen } from './Screen';

const mockHub = { mode: 'direct' as 'hub' | 'direct', connected: false };
jest.mock('@/hooks/useHubInfo', () => ({
  ...jest.requireActual<typeof import('@/hooks/useHubInfo')>('@/hooks/useHubInfo'),
  useHubInfo: () => ({ mode: mockHub.mode, connected: mockHub.connected, everConnected: mockHub.mode === 'hub', owner: false, people: 1, names: [], hubName: null }),
}));
afterEach(() => {
  mockHub.mode = 'direct';
  mockHub.connected = false;
});

describe('Screen while the hub is lost', () => {
  beforeEach(() => {
    mockHub.mode = 'hub';
  });

  it('a tab screen shows the banner, dims what is below and takes no touches there; the header still does', async () => {
    const onHeader = jest.fn();
    await render(
      <Screen testID="tab" title="Library" headerRight={<Pressable testID="header-button" onPress={onHeader} />}>
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByText('Reconnecting to the lamp hub')).toBeOnTheScreen();
    expect(screen.getByTestId('tab-body').props.pointerEvents).toBe('none');
    expect(screen.getByTestId('tab-body')).toHaveStyle({ opacity: 0.36 });
    expect(within(screen.getByTestId('tab-body')).queryByTestId('header-button')).toBeNull();
    await fireEvent.press(screen.getByTestId('header-button'));
    expect(onHeader).toHaveBeenCalled();
  });

  it('a pushed page (its close control is in the body) shows the banner too and stays in reach, undimmed', async () => {
    const onClose = jest.fn();
    await render(
      <Screen testID="page" tabBar={false}>
        <Pressable testID="page-close" onPress={onClose} />
      </Screen>,
    );
    expect(screen.getByText('Reconnecting to the lamp hub')).toBeOnTheScreen();
    expect(screen.getByTestId('page-body').props.pointerEvents).toBe('auto');
    expect(screen.getByTestId('page-body')).toHaveStyle({ opacity: 1 });
    await fireEvent.press(screen.getByTestId('page-close'));
    expect(onClose).toHaveBeenCalled();
  });

  it('nothing of it once the hub is back', async () => {
    mockHub.connected = true;
    await render(
      <Screen testID="tab" title="Library">
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.queryByText('Reconnecting to the lamp hub')).toBeNull();
    expect(screen.getByTestId('tab-body').props.pointerEvents).toBe('auto');
  });
});

describe('Screen', () => {
  it('shows the large title with its one-line description in body size, dimmed', async () => {
    await render(
      <Screen title="Library" subtitle="Your programs, panels and favourites">
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByText('Library')).toHaveStyle({ fontSize: Type.title.fontSize, fontWeight: '700' });
    expect(screen.getByText('Your programs, panels and favourites')).toHaveStyle({ fontSize: Type.body.fontSize, color: Colors.textDim });
    expect(screen.getByText('Your programs, panels and favourites').props.numberOfLines).toBe(1);
  });

  it('puts headerRight on the title row only, so the description keeps the full width', async () => {
    await render(
      <Screen testID="ideas" title="Ideas" subtitle="Describe a look and Claude builds it" headerRight={<Text testID="pill">Claude</Text>}>
        <Text>body</Text>
      </Screen>,
    );
    const row = within(screen.getByTestId('ideas-title-row'));
    expect(row.getByText('Ideas')).toBeOnTheScreen();
    expect(row.getByTestId('pill')).toBeOnTheScreen();
    expect(row.queryByText('Describe a look and Claude builds it')).toBeNull();
    expect(screen.getByText('Describe a look and Claude builds it')).toBeOnTheScreen();
  });
});
