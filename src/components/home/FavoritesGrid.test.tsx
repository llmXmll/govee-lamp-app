import { fireEvent, render, screen } from '@testing-library/react-native';

import { lamp } from '@/lib/lamp/service';
import { useAppStore } from '@/lib/store/store';

import { FavoritesGrid } from './FavoritesGrid';

jest.mock('@/lib/haptics', () => ({ haptic: jest.fn() }));

const good = { id: 'fav-1', name: 'Rainbow', action: { kind: 'runProgram' as const, programId: 'builtin-rainbow-flow' } };
const gone = { id: 'fav-2', name: 'Old campfire', action: { kind: 'runProgram' as const, programId: 'builtin-campfire' } };

describe('FavoritesGrid', () => {
  beforeEach(() => {
    useAppStore.setState({ favorites: [good, gone], programs: [] });
    jest.spyOn(lamp, 'run').mockResolvedValue({ ok: true });
  });
  afterEach(() => jest.restoreAllMocks());

  it('a favourite naming a program that no longer exists is disabled and says Not available', async () => {
    await render(<FavoritesGrid />);
    expect(screen.getByText('Not available')).toBeOnTheScreen();
    expect(screen.getByTestId('home-favorite-fav-2')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('home-favorite-fav-2'));
    expect(lamp.run).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('home-favorite-fav-1'));
    expect(lamp.run).toHaveBeenCalledWith(good.action);
  });
});
