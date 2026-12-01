import { fireEvent, render, screen } from '@testing-library/react-native';
import { Switch, Text } from 'react-native';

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

  it('keeps an interactive right-slot control as its own accessible element', async () => {
    const onPress = jest.fn();
    const onValueChange = jest.fn();
    await render(
      <ListRow
        title="Night light"
        onPress={onPress}
        right={<Switch accessibilityLabel="Night light on" value={false} onValueChange={onValueChange} />}
      />,
    );
    const row = screen.getByRole('button', { name: 'Night light' });
    const toggle = screen.getByRole('switch', { name: 'Night light on' });
    // VoiceOver reaches the switch: no accessible element (like the row's button) wraps it.
    expect(row).not.toContainElement(toggle);
    for (let parent = toggle.parent; parent; parent = parent.parent) {
      expect(parent.props.accessible).not.toBe(true);
    }

    await fireEvent(toggle, 'valueChange', true);
    expect(onValueChange).toHaveBeenCalledWith(true);
    expect(onPress).not.toHaveBeenCalled();

    await fireEvent.press(row);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
