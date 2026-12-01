import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { createGestureController } from 'react-native-gesture-handler/jest-utils';
import * as Reanimated from 'react-native-reanimated';

import { toHex, type RGB } from '@/lib/color';

import { ColorWheel } from './ColorWheel';
import { pointToColor } from './geometry';

/** Reanimated's current animated style of an element (TypeScript sees the web stub, hence the cast). */
const getAnimatedStyle = Reanimated.getAnimatedStyle as unknown as (element: { props: Record<string, unknown> }) => {
  transform?: Record<string, number>[];
  backgroundColor?: string;
};
/** Where the marker's center is drawn now (it is 30 pt wide, placed at 0,0 and moved by its transform). */
const markerCenter = () => {
  const style = getAnimatedStyle(screen.getByTestId('wheel-marker'));
  const t = Object.assign({}, ...(style.transform ?? [])) as { translateX: number; translateY: number };
  return { x: t.translateX + 15, y: t.translateY + 15, color: style.backgroundColor };
};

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

  /** gesture-handler's native hook for GestureStateManager (absent in Jest). */
  const setGestureState = jest.fn();
  beforeEach(() => {
    jest.useFakeTimers();
    setGestureState.mockClear();
    (globalThis as { _setGestureStateSync?: unknown })._setGestureStateSync = setGestureState;
  });
  afterEach(() => {
    jest.useRealTimers();
    delete (globalThis as { _setGestureStateSync?: unknown })._setGestureStateSync;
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

  it('fails the gesture for a touch that starts outside the disc, so a scrolling parent keeps it', async () => {
    const { onChange, onChangeEnd, pan } = await renderWheel();
    pan.begin({ x: 5, y: 5 }); // a corner of the 200 pt box, outside the disc
    expect(setGestureState).toHaveBeenCalledWith(expect.any(Number), State.FAILED);
    pan.fail(); // what the native recognizer then does
    await advance(60);
    expect(onChange).not.toHaveBeenCalled();
    expect(onChangeEnd).not.toHaveBeenCalled();
    expect(markerCenter()).toEqual({ x: 200, y: 100, color: '#ff0000' });
  });

  it('the marker follows the finger on the UI thread: position and color, clamped to the rim', async () => {
    const { pan } = await renderWheel();
    pan.begin({ x: 150, y: 100 });
    pan.activate({ x: 150, y: 101 });
    await advance(60);
    pan.update({ x: 100, y: 40 }); // 60 pt above the center
    await advance(16);
    const up = markerCenter();
    expect(up.x).toBeCloseTo(100);
    expect(up.y).toBeCloseTo(40);
    expect(up.color).toBe(toHex(pointToColor(100, 40, 200) as RGB)); // before any report reached JS

    pan.update({ x: 100, y: -300 }); // far above: on the rim
    await advance(16);
    expect(markerCenter().x).toBeCloseTo(100);
    expect(markerCenter().y).toBeCloseTo(0);
    pan.end({ x: 100, y: -300 });
    await advance(60);
  });

  it('after a fast release the marker stays where the finger lifted until the final color arrives', async () => {
    const onChangeEnd = jest.fn();
    function Controlled() {
      const [color, setColor] = useState<RGB>(red);
      return <ColorWheel testID="wheel" size={200} value={color} onChange={setColor} onChangeEnd={onChangeEnd} />;
    }
    await render(<Controlled />);
    const pan = createGestureController('wheel-pan');
    await act(async () => {
      // A flick: pink is reported at once, the lift inside the same 50 ms window. The parent renders
      // the pink report only after the finger is up.
      pan.begin({ x: 150, y: 100 });
      pan.activate({ x: 150, y: 101 });
      pan.update({ x: 100, y: 170 });
      pan.end({ x: 100, y: 170 });
    });
    for (let t = 0; t < 40; t += 8) {
      await advance(8);
      expect(markerCenter().x).toBeCloseTo(100);
      expect(markerCenter().y).toBeCloseTo(170);
    }
    await advance(60);
    expect(onChangeEnd).toHaveBeenCalledTimes(1);
    await advance(1000);
    // Now on the final color's own point (within RGB rounding).
    expect(markerCenter().x).toBeCloseTo(100, 0);
    expect(markerCenter().y).toBeCloseTo(170, 0);
    expect(markerCenter().color).toBe(toHex(onChangeEnd.mock.calls[0][0] as RGB));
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
