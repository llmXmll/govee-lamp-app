import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { Sheet } from './Sheet';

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

  it('calls onClose when the dark backdrop is tapped', async () => {
    const onClose = jest.fn();
    await render(
      <Sheet testID="sheet" visible onClose={onClose}>
        <Text>Body</Text>
      </Sheet>,
    );
    await fireEvent.press(screen.getByTestId('sheet-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
