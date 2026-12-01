import { fireEvent, render, screen } from '@testing-library/react-native';

import { SwitchRow } from './SwitchRow';

describe('SwitchRow', () => {
  it('shows the title and subtitle and reflects the value', async () => {
    await render(<SwitchRow testID="haptics" title="Haptics" subtitle="Tiny taps on every press" value onValueChange={jest.fn()} />);
    expect(screen.getByText('Tiny taps on every press')).toBeOnTheScreen();
    const toggle = screen.getByRole('switch', { name: 'Haptics' });
    expect(toggle).toBe(screen.getByTestId('haptics'));
    expect(toggle).toHaveProp('value', true);
  });

  it('toggles from the switch', async () => {
    const onValueChange = jest.fn();
    await render(<SwitchRow title="Haptics" value={false} onValueChange={onValueChange} />);
    await fireEvent(screen.getByRole('switch', { name: 'Haptics' }), 'valueChange', true);
    expect(onValueChange).toHaveBeenCalledWith(true);
  });

  it('toggles when the text is pressed (big touch target)', async () => {
    const onValueChange = jest.fn();
    await render(<SwitchRow title="Haptics" value onValueChange={onValueChange} />);
    await fireEvent.press(screen.getByText('Haptics'));
    expect(onValueChange).toHaveBeenCalledWith(false);
  });
});
