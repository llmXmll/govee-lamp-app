import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';
import type { TestInstance } from 'test-renderer';

import { Sheet } from './Sheet';

/** The nearest element at or above `element` that has the prop `name` (here: the Modal). */
const withProp = (element: TestInstance, name: string) => {
  let node: TestInstance | null = element;
  while (node && node.props[name] === undefined) node = node.parent;
  return node;
};

describe('Sheet', () => {
  it('renders the title and children when visible', async () => {
    await render(
      <Sheet testID="colors" visible title="More colors" onClose={jest.fn()}>
        <Text>Wheel goes here</Text>
      </Sheet>,
    );
    expect(screen.getByTestId('colors')).toBeOnTheScreen();
    expect(screen.getByText('More colors')).toBeOnTheScreen();
    expect(screen.getByText('Wheel goes here')).toBeOnTheScreen();
  });

  it('renders nothing when hidden', async () => {
    await render(
      <Sheet visible={false} title="More colors" onClose={jest.fn()}>
        <Text>Wheel goes here</Text>
      </Sheet>,
    );
    expect(screen.queryByText('Wheel goes here')).not.toBeOnTheScreen();
  });

  it('calls onClose from the close button', async () => {
    const onClose = jest.fn();
    await render(
      <Sheet visible onClose={onClose}>
        <Text>Body</Text>
      </Sheet>,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('is a native page sheet on iOS that closes when swiped down', async () => {
    const onClose = jest.fn();
    await render(
      <Sheet testID="sheet" visible onClose={onClose}>
        <Text>Body</Text>
      </Sheet>,
    );
    const modal = withProp(screen.getByTestId('sheet'), 'presentationStyle');
    expect(modal?.props.presentationStyle).toBe('pageSheet');
    expect(modal?.props.allowSwipeDismissal).toBe(true); // RN 0.88 keeps page sheets up without it
    expect(modal?.props.transparent).toBeFalsy();
    // No dark backdrop of our own: iOS dims the screen behind the card.
    expect(screen.queryByTestId('sheet-backdrop')).not.toBeOnTheScreen();
    await fireEvent(modal!, 'requestClose'); // swipe down
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('dismissable={false}: no swipe on iOS, an inert backdrop on web; the close button still closes', async () => {
    const onClose = jest.fn();
    await render(
      <Sheet testID="sheet" visible onClose={onClose} dismissable={false}>
        <Text>Body</Text>
      </Sheet>,
    );
    const modal = withProp(screen.getByTestId('sheet'), 'presentationStyle');
    expect(modal?.props.allowSwipeDismissal).toBe(false);
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    const os = jest.replaceProperty(Platform, 'OS', 'web');
    try {
      onClose.mockClear();
      await render(
        <Sheet testID="web" visible onClose={onClose} dismissable={false}>
          <Text>Body</Text>
        </Sheet>,
      );
      await fireEvent.press(screen.getByTestId('web-backdrop'));
      expect(onClose).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByTestId('web-close'));
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      os.restore();
    }
  });

  it('on web, fades in over a dark backdrop that closes it when tapped', async () => {
    const os = jest.replaceProperty(Platform, 'OS', 'web');
    try {
      const onClose = jest.fn();
      await render(
        <Sheet testID="sheet" visible onClose={onClose}>
          <Text>Body</Text>
        </Sheet>,
      );
      const modal = withProp(screen.getByTestId('sheet'), 'animationType');
      expect(modal?.props.animationType).toBe('fade');
      await fireEvent.press(screen.getByTestId('sheet-backdrop'));
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      os.restore();
    }
  });
});
