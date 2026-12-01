import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { Colors } from '@/constants/theme';

import { ListRow } from './ListRow';

describe('ListRow', () => {
  it('shows the title, subtitle and icon', async () => {
    await render(<ListRow title="Sunset Drift" subtitle="Animated · 20 min" icon="🌅" />);
    expect(screen.getByText('Sunset Drift')).toBeOnTheScreen();
    expect(screen.getByText('Animated · 20 min')).toBeOnTheScreen();
    expect(screen.getByText('🌅')).toBeOnTheScreen();
  });

  it('calls onPress when pressed', async () => {
    const onPress = jest.fn();
    await render(<ListRow testID="row" title="Sunset Drift" onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Sunset Drift' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('calls onLongPress when long-pressed', async () => {
    const onPress = jest.fn();
    const onLongPress = jest.fn();
    await render(<ListRow testID="row" title="Sunset Drift" onPress={onPress} onLongPress={onLongPress} />);
    await fireEvent(screen.getByTestId('row'), 'longPress');
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('is not a button when it has no handlers', async () => {
    await render(<ListRow testID="row" title="Version" right={<Text>1.0.0</Text>} />);
    expect(screen.queryByRole('button')).not.toBeOnTheScreen();
    expect(screen.getByText('1.0.0')).toBeOnTheScreen();
  });

  it('shows destructive rows in the danger color', async () => {
    await render(<ListRow title="Delete program" destructive onPress={jest.fn()} />);
    expect(screen.getByText('Delete program')).toHaveStyle({ color: Colors.danger });
  });
});
