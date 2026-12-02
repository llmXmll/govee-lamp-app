/**
 * Library and program screens: previews only tick while the screen is focused, deleting the playing
 * program from the Library stops the player, and normalizer warnings survive the jump to a copy.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import LibraryScreen from '@/app/(tabs)/library';
import ProgramScreen from '@/app/program/[id]';
import { stashWarnings } from '@/components/library/pendingWarnings';
import { PREVIEW_FPS } from '@/hooks/useProgramPreview';
import { player } from '@/lib/engine/player';
import type { LightProgram } from '@/lib/engine/program';
import { renderFrame } from '@/lib/engine/render';
import { useAppStore } from '@/lib/store/store';

jest.mock('@/lib/haptics', () => ({ haptic: jest.fn() }));

const mockNav = { focused: true, routeId: 'prog-mine' };
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false },
  useLocalSearchParams: () => ({ id: mockNav.routeId }),
  useIsFocused: () => mockNav.focused,
}));

jest.mock('@/lib/engine/render', () => {
  const actual = jest.requireActual<typeof import('@/lib/engine/render')>('@/lib/engine/render');
  return { ...actual, renderFrame: jest.fn(actual.renderFrame) };
});

// The fake player lives inside the factory (jest hoists the mock above this file's consts).
jest.mock('@/lib/engine/player', () => {
  const state = { programId: null as string | null, program: null, playing: false, params: {}, startedAt: null, fps: 0 };
  return {
    player: {
      play: jest.fn(async () => undefined),
      stop: jest.fn(),
      setParam: jest.fn(),
      getState: jest.fn(() => state),
      subscribe: jest.fn(() => () => undefined),
      onFrame: jest.fn(() => () => undefined),
    },
    findProgram: (id: string) =>
      jest.requireActual<typeof import('@/lib/store/store')>('@/lib/store/store').useAppStore.getState().programs.find((p) => p.id === id),
    mockPlayerState: state,
  };
});
const mockPlayer = player as unknown as { stop: jest.Mock; getState: () => { programId: string | null } };
const mockPlayerState = (jest.requireMock('@/lib/engine/player') as { mockPlayerState: { programId: string | null } }).mockPlayerState;

const mine: LightProgram = { id: 'prog-mine', name: 'Mine', kind: 'animated', layers: [{ effect: 'rainbow', colors: [] }], createdBy: 'user' };
const TICK = 1000 / PREVIEW_FPS;
const renders = () => (renderFrame as jest.Mock).mock.calls.length;

beforeEach(() => {
  jest.useFakeTimers();
  useAppStore.setState({ programs: [mine], panels: [], favorites: [], ideas: [] });
  mockPlayerState.programId = null;
  mockNav.focused = true;
  mockNav.routeId = 'prog-mine';
  (renderFrame as jest.Mock).mockClear();
  mockPlayer.stop.mockClear();
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

describe('Library screen', () => {
  it('previews tick while focused and stop when another tab is shown', async () => {
    const { rerender } = await render(<LibraryScreen />);
    const atMount = renders();
    await act(async () => {
      jest.advanceTimersByTime(TICK * 2 + 1);
    });
    expect(renders()).toBeGreaterThan(atMount);

    // Another tab takes focus (useIsFocused re-renders the screen with false).
    mockNav.focused = false;
    await rerender(<LibraryScreen />);
    await act(async () => {
      jest.advanceTimersByTime(TICK * 4);
    });
    const beforeBlur = renders();
    await act(async () => {
      jest.advanceTimersByTime(TICK * 4);
    });
    expect(renders()).toBe(beforeBlur);
  }, 20_000);

  it('does not tick when it mounts unfocused', async () => {
    mockNav.focused = false;
    await render(<LibraryScreen />);
    const atMount = renders();
    await act(async () => {
      jest.advanceTimersByTime(TICK * 4);
    });
    expect(renders()).toBe(atMount);
  });

  it('the Favorites tab skips a favourite whose program no longer exists', async () => {
    useAppStore.setState({
      favorites: [
        { id: 'fav-ok', name: 'Mine', action: { kind: 'runProgram', programId: 'prog-mine' } },
        { id: 'fav-gone', name: 'Old campfire', action: { kind: 'runProgram', programId: 'builtin-campfire' } },
      ],
    });
    await render(<LibraryScreen />);
    await fireEvent.press(screen.getByTestId('library-tabs-favorites'));
    expect(screen.getByTestId('favorite-row-fav-ok')).toBeOnTheScreen();
    expect(screen.queryByTestId('favorite-row-fav-gone')).not.toBeOnTheScreen();
  });

  it('deleting the playing user program stops the player', async () => {
    mockPlayerState.programId = 'prog-mine';
    await render(<LibraryScreen />);
    await fireEvent(screen.getByTestId('program-card-prog-mine'), 'longPress');
    await fireEvent.press(screen.getByTestId('library-delete-confirm'));
    expect(mockPlayer.stop).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().programs).toEqual([]);
  });
});

describe('Program screen', () => {
  it('the hero only ticks while focused', async () => {
    mockNav.focused = false;
    await render(<ProgramScreen />);
    const atMount = renders();
    await act(async () => {
      jest.advanceTimersByTime(TICK * 4);
    });
    expect(renders()).toBe(atMount);
  });

  it('shows the normalizer warnings stashed for it (Edit JSON on a built-in lands on its copy)', async () => {
    stashWarnings('prog-mine', ['Speed clamped to 10.']);
    await render(<ProgramScreen />);
    expect(screen.getByText('Speed clamped to 10.')).toBeOnTheScreen();
  });
});
