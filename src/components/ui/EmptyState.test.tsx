import { fireEvent, render, screen } from '@testing-library/react-native';

import { EmptyState } from './EmptyState';

describe('EmptyState', () => {
  it('shows the emoji, title and body', async () => {
    await render(<EmptyState testID="empty" emoji="💡" title="No ideas yet" body="Jot down what the lamp should do next." />);
    expect(screen.getByTestId('empty')).toBeOnTheScreen();
    expect(screen.getByText('💡')).toBeOnTheScreen();
    expect(screen.getByText('No ideas yet')).toBeOnTheScreen();
    expect(screen.getByText('Jot down what the lamp should do next.')).toBeOnTheScreen();
  });

  it('fires the action when its button is pressed', async () => {
    const onPress = jest.fn();
    await render(<EmptyState emoji="💡" title="No ideas yet" action={{ label: 'Add idea', onPress }} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Add idea' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('has no button without an action', async () => {
    await render(<EmptyState emoji="💡" title="No ideas yet" />);
    expect(screen.queryByRole('button')).not.toBeOnTheScreen();
  });
});
