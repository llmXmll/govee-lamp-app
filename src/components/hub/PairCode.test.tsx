import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { PairCode } from './PairCode';

jest.mock('@/lib/haptics', () => ({ haptic: jest.fn() }));

describe('PairCode', () => {
  it('sends the code once six digits are in', async () => {
    const onSubmit = jest.fn(async () => undefined);
    await render(<PairCode onSubmit={onSubmit} />);
    expect(screen.getByText('Pair as owner')).toBeOnTheScreen();
    expect(screen.getByText('Enter the 6-digit code shown on your Mac.')).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByTestId('pair-code-input'), '48a2');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByTestId('pair-code-cell-0')).toHaveTextContent('4');
    expect(screen.getByTestId('pair-code-cell-2')).toHaveTextContent('2');

    await fireEvent.changeText(screen.getByTestId('pair-code-input'), '482913');
    expect(onSubmit).toHaveBeenCalledWith('482913');
  });

  it("shows the hub's sentence for a wrong code and starts over", async () => {
    const onSubmit = jest.fn(async () => {
      throw new Error('That pairing code is not right.');
    });
    await render(<PairCode onSubmit={onSubmit} />);
    await act(async () => {
      fireEvent.changeText(screen.getByTestId('pair-code-input'), '000000');
    });
    expect(screen.getByText('That pairing code is not right.')).toBeOnTheScreen();
    expect(screen.getByTestId('pair-code-input').props.value).toBe('');
  });
});
