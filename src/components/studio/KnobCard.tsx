import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import { GestureDetector, GestureHandlerRootView, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';

import { fractionOf, valueAt } from '@/components/color/geometry';
import { AppText } from '@/components/ui/AppText';
import { useThrottledDrag } from '@/components/ui/useThrottledDrag';
import { Colors, Motion, Radius, Spacing } from '@/constants/theme';
import { clamp } from '@/lib/color';
import { haptic } from '@/lib/haptics';

export type KnobCardProps = {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  formatValue?: (v: number) => string;
  /** At most once per 50 ms while dragging (useThrottledDrag), and once per tap. */
  onChange: (v: number) => void;
  /** Once when the finger lifts, with the exact final value. */
  onChangeEnd?: (v: number) => void;
  testID?: string;
};

const HEIGHT = 64;
const EDGE = 2;
const DRAG_SLOP = 4;
const SCROLL_SLOP = 8;
const TAP_SLOP = 10;
const ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];

const sameValue = (a: number, b: number) => {
  'worklet';
  return a === b;
};

/**
 * A half-width knob card (mockup): the label small, the value large in tabular numerals, and a red
 * wash filling the card to the value. Drag sideways anywhere on it to scrub (the fill follows the
 * finger on the UI thread; vertical moves stay with the scroll view), tap to jump.
 */
export function KnobCard({ label, value, min = 0, max = 100, step = 1, formatValue, onChange, onChangeEnd, testID }: KnobCardProps) {
  const [dragValue, setDragValue] = useState<number | null>(null);
  const shown = dragValue ?? value;
  const text = formatValue ? formatValue(shown) : String(shown);

  const width = useSharedValue(0);
  /** The fill as a fraction of the card's width. */
  const frac = useSharedValue(fractionOf(value, min, max));
  const dragging = useSharedValue(false);
  const last = useSharedValue(value);
  const tapStart = useSharedValue({ x: 0, y: 0 });
  const placed = useRef(false);

  const drag = useThrottledDrag<number>(
    (v) => {
      setDragValue(v);
      onChange(v);
    },
    (v) => {
      setDragValue(null);
      onChangeEnd?.(v);
    },
    sameValue,
  );

  // At rest the fill shows the `value` prop (at once the first time, then with a spring).
  const idle = dragValue === null;
  useEffect(() => {
    if (!idle) return;
    const target = fractionOf(value, min, max);
    const animate = placed.current;
    placed.current = true;
    scheduleOnUI(() => {
      'worklet';
      if (dragging.get()) return;
      frac.set(animate ? withSpring(target, Motion.snappy) : target);
    });
  }, [value, min, max, idle, dragging, frac]);

  const valueUnder = (x: number) => {
    'worklet';
    const w = width.get();
    return w > 0 ? valueAt(x, w, min, max, step) : min;
  };
  const follow = (x: number) => {
    'worklet';
    const w = width.get();
    frac.set(w > 0 ? clamp(x / w, 0, 1) : 0);
    return valueUnder(x);
  };
  const report = (v: number) => {
    'worklet';
    if (v === last.get()) return;
    last.set(v);
    drag.change(v);
  };

  const pan = usePanGesture({
    testID: testID ? `${testID}-pan` : undefined,
    activeOffsetX: [-DRAG_SLOP, DRAG_SLOP],
    failOffsetY: [-SCROLL_SLOP, SCROLL_SLOP],
    onActivate: (e) => {
      'worklet';
      dragging.set(true);
      last.set(NaN);
      report(follow(e.x));
    },
    onUpdate: (e) => {
      'worklet';
      report(follow(e.x));
    },
    onFinalize: (e) => {
      'worklet';
      if (!dragging.get()) return;
      dragging.set(false);
      const v = e.canceled ? last.get() : valueUnder(e.x);
      frac.set(withSpring(fractionOf(v, min, max), Motion.bouncy));
      drag.end(v);
    },
  });
  const tap = useTapGesture({
    testID: testID ? `${testID}-tap` : undefined,
    maxDistance: TAP_SLOP,
    onBegin: (e) => {
      'worklet';
      tapStart.set({ x: e.x, y: e.y });
    },
    onActivate: (e) => {
      'worklet';
      const start = tapStart.get();
      if (Math.hypot(e.x - start.x, e.y - start.y) > TAP_SLOP) return;
      const v = valueUnder(e.x);
      frac.set(withSpring(fractionOf(v, min, max), Motion.bouncy));
      drag.end(v);
    },
  });
  const gesture = useCompetingGestures(pan, tap);

  const fillStyle = useAnimatedStyle(() => ({ width: `${frac.get() * 100}%` }));

  const onAccessibilityAction = (e: AccessibilityActionEvent) => {
    const { actionName } = e.nativeEvent;
    const delta = actionName === 'increment' ? step : actionName === 'decrement' ? -step : 0;
    const next = clamp(Number((value + delta).toFixed(10)), min, max);
    if (delta === 0 || next === value) return;
    haptic('selection');
    onChange(next);
    onChangeEnd?.(next);
  };

  return (
    <GestureHandlerRootView style={styles.root}>
      <GestureDetector gesture={gesture} touchAction="pan-y">
        <View
          testID={testID}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={label}
          accessibilityActions={ACTIONS}
          onAccessibilityAction={onAccessibilityAction}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={shown}
          aria-valuetext={text}
          pointerEvents="box-only"
          onLayout={(e) => width.set(e.nativeEvent.layout.width)}
          style={styles.card}>
          <Animated.View style={[styles.fill, fillStyle]} />
          <AppText variant="caption" color="textDim" style={styles.label}>
            {label}
          </AppText>
          <AppText variant="h3" style={styles.value}>
            {text}
          </AppText>
        </View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  card: {
    height: HEIGHT,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    overflow: 'hidden',
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    justifyContent: 'space-between',
  },
  fill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: Colors.knobFill,
    borderRightWidth: EDGE,
    borderRightColor: Colors.accent,
  },
  label: {
    fontWeight: '500',
  },
  value: {
    fontVariant: ['tabular-nums'],
  },
});
