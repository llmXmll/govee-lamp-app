import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { createGestureController } from 'react-native-gesture-handler/jest-utils';
import * as Reanimated from 'react-native-reanimated';

import { Motion } from '@/constants/theme';

import { haptic } from '@/lib/haptics';

import { Slider } from './Slider';

jest.mock('@/lib/haptics', () => ({ haptic: jest.fn() }));
// The real withSpring, recorded: which spring config drives the thumb.
jest.mock('react-native-reanimated', () => {
  const actual = jest.requireActual<typeof import('react-native-reanimated')>('react-native-reanimated');
  return { __esModule: true, ...actual, default: actual.default, withSpring: jest.fn(actual.withSpring) };
});

/** Reanimated's current animated style of an element (TypeScript sees the web stub, hence the cast). */
const getAnimatedStyle = Reanimated.getAnimatedStyle as unknown as (element: { props: Record<string, unknown> }) => {
  transform?: Record<string, number>[];
};
/** How far the thumb is drawn from the start of its travel (points). */
const thumbX = () => {
  const transform = getAnimatedStyle(screen.getByTestId('s-thumb')).transform ?? [];
  return transform.find((t) => 'translateX' in t)?.translateX ?? NaN;
};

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

describe('Slider gestures (track 228 pt: the 28 pt thumb travels 200 pt, value = (x - 14) / 2)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.mocked(haptic).mockClear();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  /** Lets `ms` pass: throttled reports and their React updates land. */
  const advance = async (ms: number) => {
    await act(async () => {
      jest.advanceTimersByTime(ms);
    });
  };
  const renderSlider = async (props: { disabled?: boolean; value?: number } = {}) => {
    const onChange = jest.fn();
    const onChangeEnd = jest.fn();
    await render(
      <Slider testID="s" value={props.value ?? 0} min={0} max={100} onChange={onChange} onChangeEnd={onChangeEnd} disabled={props.disabled} />,
    );
    await fireEvent.layout(screen.getByTestId('s'), { width: 228, height: 44 });
    return { onChange, onChangeEnd, pan: createGestureController('s-pan') };
  };

  it('a 1 s drag calls onChange at most once per 50 ms and onChangeEnd once with the final value', async () => {
    const { onChange, onChangeEnd, pan } = await renderSlider();
    const times: number[] = [];
    onChange.mockImplementation(() => times.push(Date.now()));

    pan.begin({ x: 14, y: 22 });
    pan.activate({ x: 18, y: 22 });
    for (let t = 8; t <= 1000; t += 8) {
      await advance(8);
      pan.update({ x: 14 + t / 5, y: 22 }); // 0 -> 100 over the second
    }
    pan.end({ x: 188.4, y: 22 }); // the finger lifts at 87.2: not a value any update reported
    await advance(100);

    const gaps = times.slice(1).map((t, i) => t - times[i]);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(50);
    expect(times.length).toBeGreaterThanOrEqual(15);
    expect(onChangeEnd).toHaveBeenCalledTimes(1);
    expect(onChangeEnd).toHaveBeenCalledWith(87);
    expect(onChange).toHaveBeenLastCalledWith(87);
  });

  it('ends with the exact final finger value, not the last reported one', async () => {
    const { onChange, onChangeEnd, pan } = await renderSlider();
    pan.begin({ x: 64 });
    pan.activate({ x: 64 });
    pan.update({ x: 64 }); // 25, reported at once
    await advance(10);
    pan.update({ x: 74 }); // 30, inside the 50 ms window
    pan.end({ x: 78 }); // 32
    expect(onChange.mock.calls).toEqual([[25]]);
    await advance(60);
    expect(onChange).toHaveBeenLastCalledWith(32);
    expect(onChangeEnd.mock.calls).toEqual([[32]]);
  });

  it('a release outside the track ends at the nearest end of the range', async () => {
    const { onChangeEnd, pan } = await renderSlider({ value: 50 });
    pan.begin({ x: 114 });
    pan.activate({ x: 120 });
    pan.update({ x: 300 });
    pan.end({ x: 400 });
    await advance(60);
    expect(onChangeEnd.mock.calls).toEqual([[100]]);

    pan.begin({ x: 114 });
    pan.activate({ x: 100 });
    pan.end({ x: -40 });
    await advance(60);
    expect(onChangeEnd.mock.calls).toEqual([[100], [0]]);
  });

  it('a cancelled drag ends once with the last finger value', async () => {
    const { onChange, onChangeEnd, pan } = await renderSlider();
    pan.begin({ x: 114 });
    pan.activate({ x: 114 });
    pan.update({ x: 114 }); // 50
    await advance(10);
    pan.update({ x: 134 }); // 60
    pan.cancel();
    await advance(60);
    expect(onChange).toHaveBeenLastCalledWith(60);
    expect(onChangeEnd.mock.calls).toEqual([[60]]);
  });

  it('a tap jumps to the touched value: onChange and onChangeEnd once each', async () => {
    const { onChange, onChangeEnd } = await renderSlider();
    const tap = createGestureController('s-tap');
    tap.begin({ x: 114 });
    tap.activate({ x: 114 });
    tap.end({ x: 114 });
    await advance(60);
    expect(onChange.mock.calls).toEqual([[50]]);
    expect(onChangeEnd.mock.calls).toEqual([[50]]);
  });

  it('ticks once when a drag reaches an end of the range', async () => {
    const { pan } = await renderSlider({ value: 50 });
    pan.begin({ x: 114 });
    pan.activate({ x: 120 });
    pan.update({ x: 200 });
    await advance(16);
    pan.update({ x: 220 }); // 100: the end
    await advance(16);
    pan.update({ x: 240 }); // still 100
    pan.end({ x: 240 });
    await advance(60);
    expect(jest.mocked(haptic).mock.calls).toEqual([['selection']]);
  });

  it('ignores gestures while disabled', async () => {
    const { onChange, onChangeEnd, pan } = await renderSlider({ disabled: true });
    pan.begin({ x: 114 });
    pan.activate({ x: 114 });
    pan.end({ x: 150 });
    await advance(60);
    expect(onChange).not.toHaveBeenCalled();
    expect(onChangeEnd).not.toHaveBeenCalled();
  });

  it('the thumb follows the finger on the UI thread', async () => {
    const { pan } = await renderSlider();
    pan.begin({ x: 14, y: 22 });
    pan.activate({ x: 18, y: 22 });
    pan.update({ x: 114, y: 22 });
    await advance(16);
    expect(thumbX()).toBeCloseTo(100);
    pan.update({ x: 64, y: 22 }); // inside the 50 ms window: no report yet, the thumb moves anyway
    await advance(16);
    expect(thumbX()).toBeCloseTo(50);
    pan.end({ x: 64, y: 22 });
    await advance(60);
  });

  it('a tap settles the thumb with the bouncy release spring (it overshoots), even after the parent takes the value', async () => {
    function Controlled() {
      const [value, setValue] = useState(0);
      return <Slider testID="s" value={value} min={0} max={100} onChange={setValue} />;
    }
    await render(<Controlled />);
    await fireEvent.layout(screen.getByTestId('s'), { width: 228, height: 44 });
    await advance(16);
    expect(thumbX()).toBe(0);
    const tap = createGestureController('s-tap');
    const withSpring = jest.mocked(Reanimated.withSpring);
    withSpring.mockClear();
    await act(async () => {
      tap.begin({ x: 114, y: 22 });
      tap.activate({ x: 114, y: 22 });
      tap.end({ x: 114, y: 22 });
    });
    const xs: number[] = [];
    for (let t = 0; t < 1000; t += 16) {
      await advance(16);
      xs.push(thumbX());
    }
    // Motion.bouncy (damping 0.6) overshoots the 100 pt target by about 9 pt; Motion.snappy would not.
    expect(Math.max(...xs)).toBeGreaterThan(105);
    expect(xs.at(-1)).toBeCloseTo(100, 0);
    // Every spring that drove the thumb to 100 was the bouncy one: the parent taking the value did not
    // restart it with Motion.snappy.
    const toThumb = withSpring.mock.calls.filter(([to]) => to === 100);
    expect(toThumb.length).toBeGreaterThan(0);
    expect(toThumb.map(([, config]) => config)).toEqual(toThumb.map(() => Motion.bouncy));
  });

  it('a touch that moves like a scroll is never a tap: the value stays', async () => {
    const { onChange, onChangeEnd, pan } = await renderSlider({ value: 20 });
    const tap = createGestureController('s-tap');
    tap.begin({ x: 114, y: 22 });
    pan.begin({ x: 114, y: 22 });
    pan.fail(); // moved 40 pt down: more than the 8 pt that leave the touch to a scroll view
    tap.activate({ x: 170, y: 62 }); // the finger lifts down and to the right
    tap.end({ x: 170, y: 62 });
    await advance(60);
    expect(onChange).not.toHaveBeenCalled();
    expect(onChangeEnd).not.toHaveBeenCalled();
  });
});
