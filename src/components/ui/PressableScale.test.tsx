import { configure, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import { haptic } from '@/lib/haptics';

import { PressableScale } from './PressableScale';

jest.mock('@/lib/haptics', () => ({ haptic: jest.fn() }));
// The real Reanimated, with useReducedMotion switchable per test.
jest.mock('react-native-reanimated', () => {
  const actual = jest.requireActual<typeof import('react-native-reanimated')>('react-native-reanimated');
  return { __esModule: true, ...actual, default: actual.default, useReducedMotion: jest.fn(actual.useReducedMotion) };
});

/**
 * Reanimated's current animated style of an element. Jest runs Reanimated's native test helper;
 * TypeScript resolves the web stub (which takes no argument), hence the cast.
 */
const getAnimatedStyle = Reanimated.getAnimatedStyle as unknown as (element: { props: Record<string, unknown> }) => {
  transform?: Record<string, number>[];
  opacity?: number;
};
const hapticMock = jest.mocked(haptic);

/** The scale the press spring has reached. */
const scaleOf = (element: { props: Record<string, unknown> }) => {
  const transform = getAnimatedStyle(element).transform ?? [];
  return transform.find((t) => 'scale' in t)?.scale;
};

describe('PressableScale', () => {
  beforeEach(() => hapticMock.mockClear());

  it('press calls onPress once and haptic("light")', async () => {
    const onPress = jest.fn();
    await render(
      <PressableScale testID="go" accessibilityLabel="Go" onPress={onPress}>
        <Text>Go</Text>
      </PressableScale>,
    );
    await fireEvent.press(screen.getByTestId('go'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(hapticMock).toHaveBeenCalledTimes(1);
    expect(hapticMock).toHaveBeenCalledWith('light');
  });

  it('haptic={false} -> no haptic', async () => {
    const onPress = jest.fn();
    await render(<PressableScale testID="go" haptic={false} onPress={onPress} />);
    await fireEvent.press(screen.getByTestId('go'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(hapticMock).not.toHaveBeenCalled();
  });

  it('plays the haptic it is given, on long press too', async () => {
    const onLongPress = jest.fn();
    await render(<PressableScale testID="go" haptic="selection" onLongPress={onLongPress} />);
    await fireEvent(screen.getByTestId('go'), 'longPress');
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(hapticMock).toHaveBeenCalledWith('selection');
  });

  it('disabled -> no onPress', async () => {
    const onPress = jest.fn();
    await render(<PressableScale testID="go" accessibilityLabel="Go" disabled onPress={onPress} />);
    const button = screen.getByTestId('go');
    expect(button).toBeDisabled();
    configure({ eventDiagnostics: false }); // pressing a disabled element is the point here
    try {
      await fireEvent.press(button);
    } finally {
      configure({ eventDiagnostics: true });
    }
    expect(onPress).not.toHaveBeenCalled();
    expect(hapticMock).not.toHaveBeenCalled();
  });

  it('accessibilityRole defaults to button', async () => {
    await render(<PressableScale testID="go" accessibilityLabel="Go" onPress={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Go' })).toBe(screen.getByTestId('go'));
    await screen.rerender(<PressableScale testID="go" accessibilityLabel="Go" accessibilityRole="tab" onPress={jest.fn()} />);
    expect(screen.getByRole('tab', { name: 'Go' })).toBe(screen.getByTestId('go'));
  });

  it('small children still get a 44 pt hit area (hitSlop)', async () => {
    await render(<PressableScale testID="dot" accessibilityLabel="Dot" onPress={jest.fn()} style={{ width: 20, height: 24 }} />);
    expect(screen.getByTestId('dot').props.hitSlop).toEqual({ top: 10, bottom: 10, left: 12, right: 12 });

    // Content-sized: measured on layout.
    await fireEvent.layout(screen.getByTestId('dot'), { width: 30, height: 50 });
    expect(screen.getByTestId('dot').props.hitSlop).toEqual({ top: 0, bottom: 0, left: 7, right: 7 });
  });

  it('a hitSlop given by the caller is used as is', async () => {
    const slop = { top: 1, bottom: 1, left: 13, right: 13 };
    await render(<PressableScale testID="seg" onPress={jest.fn()} hitSlop={slop} style={{ width: 18, height: 12 }} />);
    expect(screen.getByTestId('seg').props.hitSlop).toEqual(slop);
  });

  it('springs to scaleTo while pressed and back on release', async () => {
    jest.useFakeTimers();
    try {
      await render(<PressableScale testID="go" scaleTo={0.9} onPress={jest.fn()} />);
      const button = screen.getByTestId('go');
      expect(scaleOf(button)).toBe(1);
      await fireEvent(button, 'pressIn');
      jest.advanceTimersByTime(1000);
      expect(scaleOf(button)).toBeCloseTo(0.9, 3);
      await fireEvent(button, 'pressOut');
      jest.advanceTimersByTime(1000);
      expect(scaleOf(button)).toBeCloseTo(1, 3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('with Reduce Motion on, fades to 0.6 opacity over 150 ms instead of scaling', async () => {
    jest.useFakeTimers();
    jest.mocked(Reanimated.useReducedMotion).mockReturnValue(true);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined); // ReducedMotionConfig says it overrides
    try {
      // The system flag on as well, as on an iPhone with Reduce Motion: Reanimated would then skip
      // animations that follow the system setting.
      await render(
        <>
          <Reanimated.ReducedMotionConfig mode={Reanimated.ReduceMotion.Always} />
          <PressableScale testID="go" onPress={jest.fn()} />
        </>,
      );
      const button = screen.getByTestId('go');
      await fireEvent(button, 'pressIn');
      jest.advanceTimersByTime(75);
      const midway = getAnimatedStyle(button).opacity ?? 1;
      expect(midway).toBeGreaterThan(0.6);
      expect(midway).toBeLessThan(1);
      expect(scaleOf(button)).toBe(1);
      jest.advanceTimersByTime(200);
      expect(getAnimatedStyle(button).opacity).toBeCloseTo(0.6, 3);
    } finally {
      jest
        .mocked(Reanimated.useReducedMotion)
        .mockImplementation(jest.requireActual<typeof import('react-native-reanimated')>('react-native-reanimated').useReducedMotion);
      warn.mockRestore();
      jest.useRealTimers();
    }
  });
});
