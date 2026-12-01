import { fireEvent, render, screen } from '@testing-library/react-native';

import { Slider } from './Slider';

const increment = { nativeEvent: { actionName: 'increment' } };
const decrement = { nativeEvent: { actionName: 'decrement' } };

describe('Slider', () => {
  it('is an adjustable control named by its label that exposes its value', async () => {
    await render(
      <Slider testID="s" label="Brightness" value={40} min={1} max={100} onChange={jest.fn()} formatValue={(v) => `${v}%`} />,
    );
    const slider = screen.getByRole('adjustable', { name: 'Brightness' });
    expect(slider).toBe(screen.getByTestId('s'));
    expect(slider).toHaveAccessibilityValue({ min: 1, max: 100, now: 40, text: '40%' });
  });

  it('shows the label and the formatted value', async () => {
    await render(
      <Slider label="White" value={2700} min={2000} max={9000} step={100} onChange={jest.fn()} formatValue={(v) => `${v} K`} />,
    );
    expect(screen.getByText('White')).toBeOnTheScreen();
    expect(screen.getByText('2700 K')).toBeOnTheScreen();
  });

  it('accessibility increment calls onChange(value + step) and onChangeEnd', async () => {
    const onChange = jest.fn();
    const onChangeEnd = jest.fn();
    await render(<Slider testID="s" value={40} min={0} max={100} step={5} onChange={onChange} onChangeEnd={onChangeEnd} />);
    await fireEvent(screen.getByTestId('s'), 'accessibilityAction', increment);
    expect(onChange).toHaveBeenCalledWith(45);
    expect(onChangeEnd).toHaveBeenCalledWith(45);
  });

  it('accessibility decrement moves down by the default step of 1', async () => {
    const onChange = jest.fn();
    const onChangeEnd = jest.fn();
    await render(<Slider testID="s" value={40} min={0} max={100} onChange={onChange} onChangeEnd={onChangeEnd} />);
    await fireEvent(screen.getByTestId('s'), 'accessibilityAction', decrement);
    expect(onChange).toHaveBeenCalledWith(39);
    expect(onChangeEnd).toHaveBeenCalledWith(39);
  });

  it('clamps to max and min', async () => {
    const onChange = jest.fn();
    await render(<Slider testID="s" value={98} min={0} max={100} step={5} onChange={onChange} />);
    await fireEvent(screen.getByTestId('s'), 'accessibilityAction', increment);
    expect(onChange).toHaveBeenLastCalledWith(100);

    await screen.rerender(<Slider testID="s" value={3} min={1} max={100} step={5} onChange={onChange} />);
    await fireEvent(screen.getByTestId('s'), 'accessibilityAction', decrement);
    expect(onChange).toHaveBeenLastCalledWith(1);
  });

  it('does nothing when already at the end of the range', async () => {
    const onChange = jest.fn();
    const onChangeEnd = jest.fn();
    await render(<Slider testID="s" value={100} min={0} max={100} onChange={onChange} onChangeEnd={onChangeEnd} />);
    await fireEvent(screen.getByTestId('s'), 'accessibilityAction', increment);
    expect(onChange).not.toHaveBeenCalled();
    expect(onChangeEnd).not.toHaveBeenCalled();
  });

  it('is disabled and ignores actions when disabled', async () => {
    const onChange = jest.fn();
    await render(<Slider testID="s" value={40} min={0} max={100} onChange={onChange} disabled />);
    const slider = screen.getByTestId('s');
    expect(slider).toBeDisabled();
    await fireEvent(slider, 'accessibilityAction', increment);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('renders a gradient track when trackColors are given', async () => {
    await render(<Slider testID="s" value={40} min={0} max={100} onChange={jest.fn()} trackColors={['#ff8800', '#ffffff']} />);
    expect(screen.getByTestId('s-gradient')).toBeOnTheScreen();
    await screen.rerender(<Slider testID="s" value={40} min={0} max={100} onChange={jest.fn()} />);
    expect(screen.queryByTestId('s-gradient')).not.toBeOnTheScreen();
  });
});
