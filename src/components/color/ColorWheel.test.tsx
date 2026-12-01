import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { createGestureController } from 'react-native-gesture-handler/jest-utils';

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
    // The marker moves on the UI thread: its position is a transform, not left/top.
    const { left, top, width, height, transform } = StyleSheet.flatten(marker.props.style) as {
      left: number;
      top: number;
      width: number;
      height: number;
      transform: Record<string, number>[];
    };
    const translate = Object.assign({}, ...transform) as { translateX: number; translateY: number };
    expect(left + translate.translateX + width / 2).toBeCloseTo(200);
    expect(top + translate.translateY + height / 2).toBeCloseTo(100);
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

describe('ColorWheel gestures (size 200: center 100,100, radius 100)', () => {
  const pink = { r: 255, g: 128, b: 128 }; // hue 0, saturation 0.5: halfway from the center to the right edge

  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const advance = async (ms: number) => {
    await act(async () => {
      jest.advanceTimersByTime(ms);
    });
  };
  const renderWheel = async () => {
    const onChange = jest.fn();
    const onChangeEnd = jest.fn();
    await render(<ColorWheel testID="wheel" size={200} value={red} onChange={onChange} onChangeEnd={onChangeEnd} />);
    return { onChange, onChangeEnd, pan: createGestureController('wheel-pan') };
  };

  it('a 1 s drag calls onChange at most once per 50 ms and onChangeEnd once with the final value', async () => {
    const { onChange, onChangeEnd, pan } = await renderWheel();
    const times: number[] = [];
    onChange.mockImplementation(() => times.push(Date.now()));

    pan.begin({ x: 100, y: 100 });
    pan.activate({ x: 100, y: 101 });
    for (let t = 8; t <= 1000; t += 8) {
      await advance(8);
      const angle = (t / 1000) * 2 * Math.PI; // once round the wheel, 80 pt from the center
      pan.update({ x: 100 + 80 * Math.cos(angle), y: 100 - 80 * Math.sin(angle) });
    }
    pan.end({ x: 150, y: 100 });
    await advance(100);

    const gaps = times.slice(1).map((t, i) => t - times[i]);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(50);
    expect(times.length).toBeGreaterThanOrEqual(15);
    expect(onChangeEnd.mock.calls).toEqual([[pink]]);
    expect(onChange).toHaveBeenLastCalledWith(pink);
  });

  it('a tap picks the color under the finger', async () => {
    const { onChange, onChangeEnd, pan } = await renderWheel();
    pan.begin({ x: 150, y: 100 });
    pan.fail(); // the finger lifted without moving: the pan never activated
    await advance(60);
    expect(onChange.mock.calls).toEqual([[pink]]);
    expect(onChangeEnd.mock.calls).toEqual([[pink]]);
  });

  it('ignores a touch that starts outside the disc', async () => {
    const { onChange, onChangeEnd, pan } = await renderWheel();
    pan.begin({ x: 5, y: 5 });
    pan.activate({ x: 6, y: 6 });
    pan.update({ x: 100, y: 100 });
    pan.end({ x: 150, y: 100 });
    await advance(60);
    expect(onChange).not.toHaveBeenCalled();
    expect(onChangeEnd).not.toHaveBeenCalled();
  });

  it('a drag past the rim keeps the rim color, also on release outside', async () => {
    const { onChangeEnd, pan } = await renderWheel();
    pan.begin({ x: 150, y: 100 });
    pan.activate({ x: 160, y: 100 });
    pan.update({ x: 300, y: 100 });
    pan.end({ x: 320, y: 100 });
    await advance(60);
    expect(onChangeEnd.mock.calls).toEqual([[red]]);
  });

  it('a cancelled drag ends once with the last color', async () => {
    const { onChange, onChangeEnd, pan } = await renderWheel();
    pan.begin({ x: 100, y: 100 });
    pan.activate({ x: 100, y: 100 });
    await advance(10);
    pan.update({ x: 150, y: 100 });
    pan.cancel();
    await advance(60);
    expect(onChange).toHaveBeenLastCalledWith(pink);
    expect(onChangeEnd.mock.calls).toEqual([[pink]]);
  });
});
