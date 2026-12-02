/** Home: the Red row first, then the Fire row with its See all, and the Fire quick chip. */
import { fireEvent, render, screen } from '@testing-library/react-native';

import HomeScreen from '@/app/(tabs)/index';
import { player } from '@/lib/engine/player';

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
