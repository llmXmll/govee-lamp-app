import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { ColorWheel } from './ColorWheel';

const increment = { nativeEvent: { actionName: 'increment' } };
const decrement = { nativeEvent: { actionName: 'decrement' } };
const red = { r: 255, g: 0, b: 0 };

describe('ColorWheel', () => {
  it('is an adjustable "Color wheel" that reads out the current color', async () => {
    await render(<ColorWheel testID="wheel" value={red} onChange={jest.fn()} />);
    const wheel = screen.getByRole('adjustable', { name: 'Color wheel' });
    expect(wheel).toBe(screen.getByTestId('wheel'));
    expect(wheel).toHaveAccessibilityValue({ text: '#ff0000' });
  });

  it('places the marker at the color: full red sits on the right edge', async () => {
    await render(<ColorWheel testID="wheel" size={200} value={red} onChange={jest.fn()} />);
    const marker = screen.getByTestId('wheel-marker');
    const { left, top, width, height } = StyleSheet.flatten(marker.props.style) as {
      left: number;
      top: number;
      width: number;
      height: number;
    };
    expect(left + width / 2).toBeCloseTo(200);
    expect(top + height / 2).toBeCloseTo(100);
    expect(marker).toHaveStyle({ backgroundColor: '#ff0000' });
  });

  it('accessibility increment turns the hue by 30° and fires both callbacks', async () => {
    const onChange = jest.fn();
    const onChangeEnd = jest.fn();
    await render(<ColorWheel testID="wheel" value={red} onChange={onChange} onChangeEnd={onChangeEnd} />);
    await fireEvent(screen.getByTestId('wheel'), 'accessibilityAction', increment);
    expect(onChange).toHaveBeenCalledWith({ r: 255, g: 128, b: 0 });
    expect(onChangeEnd).toHaveBeenCalledWith({ r: 255, g: 128, b: 0 });
  });

  it('accessibility decrement turns the hue back, wrapping past 0°', async () => {
    const onChange = jest.fn();
    await render(<ColorWheel testID="wheel" value={red} onChange={onChange} />);
    await fireEvent(screen.getByTestId('wheel'), 'accessibilityAction', decrement);
    expect(onChange).toHaveBeenCalledWith({ r: 255, g: 0, b: 128 });
  });

  it('starting from white, increment picks a fully saturated color', async () => {
    const onChange = jest.fn();
    await render(<ColorWheel testID="wheel" value={{ r: 255, g: 255, b: 255 }} onChange={onChange} />);
    await fireEvent(screen.getByTestId('wheel'), 'accessibilityAction', increment);
    expect(onChange).toHaveBeenCalledWith({ r: 255, g: 128, b: 0 });
  });
});
