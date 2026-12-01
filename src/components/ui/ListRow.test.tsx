import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, Switch, Text } from 'react-native';
import type { TestInstance } from 'test-renderer';

import { Colors } from '@/constants/theme';

import { ListRow } from './ListRow';

/** Every element (host or composite) at or below `node`. */
const descendants = (node: TestInstance): TestInstance[] =>
  node.children.flatMap((child) => (typeof child === 'string' ? [] : [child, ...descendants(child)]));
const isButton = (node: TestInstance) => node.props.accessibilityRole === 'button' || node.props.role === 'button';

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

  it('on web, clicking the right-slot switch never presses the row, and no button holds another', async () => {
    const os = jest.replaceProperty(Platform, 'OS', 'web');
    try {
      const onPress = jest.fn();
      const onValueChange = jest.fn();
      const { container } = await render(
        <ListRow
          title="Night light"
          onPress={onPress}
          right={<Switch accessibilityLabel="Night light on" value={false} onValueChange={onValueChange} />}
        />,
      );
      // A web click on the switch's checkbox bubbles up the DOM to the first press handler above it:
      // no element above the switch may handle presses (only the row's own button does).
      const toggle = screen.getByRole('switch', { name: 'Night light on' });
      const pressHandlers = ['onClick', 'onPress', 'onResponderRelease', 'onStartShouldSetResponder'];
      for (let node = toggle.parent; node; node = node.parent) {
        if (typeof node.type !== 'string') continue; // host elements only: they become the DOM
        expect(pressHandlers.filter((name) => node.props[name] !== undefined)).toEqual([]);
      }
      await fireEvent(toggle, 'valueChange', true);
      expect(onValueChange).toHaveBeenCalledWith(true);
      expect(onPress).not.toHaveBeenCalled();

      const buttons = descendants(container).filter(isButton);
      expect(buttons.length).toBeGreaterThan(0);
      for (const button of buttons) {
        expect(descendants(button).filter(isButton)).toEqual([]);
      }
    } finally {
      os.restore();
    }
  });
});
