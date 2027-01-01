/** Home: the Red row first, then the Fire row with its See all, and the Fire quick chip. */
import { fireEvent, render, screen, within } from '@testing-library/react-native';

import HomeScreen from '@/app/(tabs)/index';
import { player } from '@/lib/engine/player';
import type { HubSnapshot } from '@/lib/hub/session';
import { lamp } from '@/lib/lamp/service';

jest.mock('@/lib/haptics', () => ({ haptic: jest.fn() }));
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false };
jest.mock('expo-router', () => ({
  router: mockRouter,
  useRouter: () => mockRouter,
  useIsFocused: () => true,
}));
jest.mock('@/lib/engine/player', () => {
  const state = { programId: null, program: null, playing: false, params: {}, startedAt: null, fps: 0 };
  return {
    player: { play: jest.fn(async () => undefined), stop: jest.fn(), setParam: jest.fn(), getState: () => state, subscribe: () => () => undefined, onFrame: () => () => undefined },
    findProgram: (id: string) => jest.requireActual<typeof import('@/lib/engine/builtins')>('@/lib/engine/builtins').findBuiltin(id),
  };
});

const mockHub: { info: HubSnapshot } = { info: { mode: 'direct', connected: false, everConnected: false, owner: false, people: 0, names: [], hubName: null } };
jest.mock('@/hooks/useHubInfo', () => ({
  ...jest.requireActual<typeof import('@/hooks/useHubInfo')>('@/hooks/useHubInfo'),
  useHubInfo: () => mockHub.info,
}));
const DIRECT = mockHub.info;
const HUB: HubSnapshot = { mode: 'hub', connected: true, everConnected: true, owner: false, people: 4, names: ['Apurv', 'Rahul', 'Maya', 'Zed'], hubName: 'mac' };

afterEach(() => {
  mockHub.info = DIRECT;
  lamp.setStatus({ connected: false, connecting: false, kind: null, error: null });
});

describe('Home in hub mode', () => {
  it('shows who is here beside the title instead of the status pill', async () => {
    mockHub.info = HUB;
    lamp.setStatus({ connected: true, connecting: false, kind: 'lan', error: null });
    await render(<HomeScreen />);
    expect(within(screen.getByTestId('home-screen-title-row')).getByText('4 here')).toBeOnTheScreen();
    expect(screen.queryByTestId('connection-banner')).toBeNull();
    expect(screen.queryByText('Reconnecting to the lamp hub')).toBeNull();
  });

  it('keeps the status pill when the hub cannot reach the lamp', async () => {
    mockHub.info = HUB;
    lamp.setStatus({ connected: false, connecting: false, kind: null, error: 'Lamp not found at 192.168.1.66.' });
    await render(<HomeScreen />);
    expect(screen.getByTestId('connection-banner')).toBeOnTheScreen();
    expect(screen.queryByTestId('people-chip')).toBeNull();
  });

  it('hub lost: the banner under the title, no chip, the controls dimmed and out of reach', async () => {
    mockHub.info = { ...HUB, connected: false };
    await render(<HomeScreen />);
    expect(screen.getByText('Reconnecting to the lamp hub')).toBeOnTheScreen();
    expect(screen.queryByTestId('people-chip')).toBeNull();
    expect(screen.queryByTestId('connection-banner')).toBeNull();
    expect(screen.getByTestId('home-screen-body').props.pointerEvents).toBe('none');
    expect(screen.getByTestId('home-screen-body')).toHaveStyle({ opacity: 0.36 });
  });

  it('direct mode: the status pill, no chip, no banner', async () => {
    await render(<HomeScreen />);
    expect(screen.getByTestId('connection-banner')).toBeOnTheScreen();
    expect(screen.queryByTestId('people-chip')).toBeNull();
    expect(screen.getByTestId('home-screen-body').props.pointerEvents).toBe('auto');
  });
});

describe('Home screen', () => {
  it('shows the Red row, then the Fire row with See all to /collection/fire', async () => {
    await render(<HomeScreen />);
    expect(screen.getByText('Lamp Studio')).toBeOnTheScreen();
    expect(screen.getByText('Your lamp, your looks')).toBeOnTheScreen();
    expect(screen.getByTestId('home-red-row')).toBeOnTheScreen();
    expect(screen.getByTestId('home-fire-row')).toBeOnTheScreen();
    expect(screen.getByTestId('home-program-builtin-fire-campfire')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('home-see-all-fire'));
    expect(mockRouter.push).toHaveBeenCalledWith('/collection/fire');
  });

  it('the Fire quick chip plays Campfire', async () => {
    await render(<HomeScreen />);
    await fireEvent.press(screen.getByTestId('home-quick-fire'));
    expect(player.play).toHaveBeenCalledWith(expect.objectContaining({ id: 'builtin-fire-campfire' }));
  });
});
