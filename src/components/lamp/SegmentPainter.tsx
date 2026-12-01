import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { segmentAt, segmentsBetween } from '@/components/color/geometry';
import { AppText } from '@/components/ui/AppText';
import { useThrottledDrag } from '@/components/ui/useThrottledDrag';
import { Colors, Radius, Spacing } from '@/constants/theme';
import { toHex, type RGB } from '@/lib/color';
import { haptic } from '@/lib/haptics';

export type SegmentPainterProps = {
  /** Current colors, index 0 = bottom. */
  value: RGB[];
  /** Color painted onto every touched segment. */
  brush: RGB;
  /** Fires with the whole new array as segments get painted (at most every 50 ms while dragging). */
  onChange: (next: RGB[]) => void;
  /** Fires once per tap or drag, when the finger lifts, with the exact final colors. */
  onChangeEnd?: (next: RGB[]) => void;
  /** Height of the paintable column in points (default 420). */
  height?: number;
  testID?: string;
};

const GAP = Spacing.xs;
const CANVAS_WIDTH = 96;
const NUMBERS_WIDTH = 20;
const ACTIVATE = [{ name: 'activate' }];

const segmentHeightFor = (height: number, count: number) => (count > 0 ? (height - GAP * (count - 1)) / count : 0);
/**
 * A stroke's painted segments travel as a bit mask (bit i = segment i). The count is the length of
 * `value` (the lamp profile's segment count; the H8076 shows 7 pairs); a mask holds 32.
 */
const sameMask = (a: number, b: number) => {
  'worklet';
  return a === b;
};
const tick = () => haptic('selection');

/**
 * Tall column of the lamp's segments (0 at the bottom). Tap a segment, or drag across several, to
 * paint them with the brush. One segment per color in `value`. The whole column is one touch target
 * (the stacked segments are exempt from the 44 pt height rule; the column is wider than 44 pt):
 * painted segments change color under the finger on the UI thread, `onChange` gets at most one update per 50 ms and `onChangeEnd` the exact
 * final colors. The stroke wins over a scrolling parent from its first point of movement.
 */
export function SegmentPainter({ value, brush, onChange, onChangeEnd, height = 420, testID }: SegmentPainterProps) {
  const prefix = testID ?? 'painter';
  const count = value.length;
  const segmentHeight = segmentHeightFor(height, count);
  const brushHex = toHex(brush);

  /** Segments painted by the current (or last) stroke, shown over the `value` colors. */
  const painted = useSharedValue(0);
  /** Segment under the finger, -1 before the stroke's first paint. */
  const lastIndex = useSharedValue(-1);
  const stroking = useSharedValue(false);
  /** Counts delivered strokes: once the parent has the new colors, the overlay goes. */
  const [ends, setEnds] = useState(0);

  // The callbacks run after the stroke: they turn a mask into colors from the latest props.
  const latest = useRef({ value, brush });
  useEffect(() => {
    latest.current = { value, brush };
  });
  const colorsFor = (mask: number) => {
    const { value: base, brush: color } = latest.current;
    return base.map((c, i) => (mask & (1 << i) ? color : c));
  };

  const drag = useThrottledDrag<number>(
    (mask) => onChange(colorsFor(mask)),
    (mask) => {
      onChangeEnd?.(colorsFor(mask));
      setEnds((n) => n + 1);
    },
    sameMask,
  );

  // A finished stroke's overlay goes once its colors are in `value` (or the brush changes). The check
  // and the clear run in one UI-thread job, so a stroke that begins meanwhile keeps its paint.
  useEffect(() => {
    scheduleOnUI(() => {
      'worklet';
      if (!stroking.get()) painted.set(0);
    });
  }, [ends, brushHex, stroking, painted]);

  /** Paints every segment from the last one painted (or `index` itself, first) to `index`. */
  const paintTo = (index: number) => {
    'worklet';
    const from = lastIndex.get();
    if (index === from) return;
    lastIndex.set(index);
    let mask = painted.get();
    for (const i of segmentsBetween(from < 0 ? index : from, index)) mask |= 1 << i;
    if (mask === painted.get()) return;
    painted.set(mask);
    scheduleOnRN(tick);
    drag.change(mask);
  };

  const pan = usePanGesture({
    testID: `${prefix}-pan`,
    minDistance: 0,
    onBegin: (e) => {
      'worklet';
      stroking.set(true);
      painted.set(0);
      lastIndex.set(-1);
      paintTo(segmentAt(e.y, height, count));
    },
    onActivate: (e) => {
      'worklet';
      if (stroking.get()) paintTo(segmentAt(e.y, height, count));
    },
    onUpdate: (e) => {
      'worklet';
      if (stroking.get()) paintTo(segmentAt(e.y, height, count));
    },
    onFinalize: (e) => {
      'worklet';
      if (!stroking.get()) return;
      // Lifted: paint down to where the finger left. Cancelled (or a tap): keep what is painted.
      if (!e.canceled) paintTo(segmentAt(e.y, height, count));
      stroking.set(false);
      drag.end(painted.get());
    },
  });

  /** VoiceOver's double tap on a segment paints just that one. */
  const paintOne = (index: number) => {
    const next = colorsFor(1 << index);
    haptic('selection');
    onChange(next);
    onChangeEnd?.(next);
  };

  // Top segment first, so segment 0 ends up at the bottom.
  const order = value.map((_, k) => count - 1 - k);

  return (
    <GestureHandlerRootView testID={prefix} style={styles.root}>
      <View aria-hidden style={[styles.numbers, { height, gap: GAP }]}>
        {order.map((i) => (
          <View key={i} style={[styles.number, { height: segmentHeight }]}>
            <AppText variant="tiny" color="textFaint">
              {i + 1}
            </AppText>
          </View>
        ))}
      </View>
      {/* Web: a stroke never scrolls the page. */}
      <GestureDetector gesture={pan} touchAction="none">
        <View testID={`${prefix}-canvas`} style={[styles.canvas, { height, gap: GAP }]}>
          {order.map((i) => (
            <Segment
              key={i}
              index={i}
              color={value[i]}
              brushHex={brushHex}
              painted={painted}
              height={segmentHeight}
              testID={`${prefix}-seg-${i}`}
              onActivate={paintOne}
            />
          ))}
        </View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}

type SegmentProps = {
  index: number;
  color: RGB;
  brushHex: string;
  painted: SharedValue<number>;
  height: number;
  testID: string;
  onActivate: (index: number) => void;
};

/** One segment: its color, with the brush on top while the current stroke has painted it. */
function Segment({ index, color, brushHex, painted, height, testID, onActivate }: SegmentProps) {
  const hex = toHex(color);
  const bit = 1 << index;
  const paint = useAnimatedStyle(() => ({ opacity: painted.get() & bit ? 1 : 0 }));
  const onAccessibilityAction = (e: AccessibilityActionEvent) => {
    if (e.nativeEvent.actionName === 'activate') onActivate(index);
  };
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="button"
      accessibilityLabel={`Segment ${index + 1}, ${hex}`}
      accessibilityActions={ACTIVATE}
      onAccessibilityAction={onAccessibilityAction}
      style={[styles.segment, { height, backgroundColor: hex }]}>
      <Animated.View testID={`${testID}-paint`} style={[styles.paint, { backgroundColor: brushHex }, paint]} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    alignSelf: 'center',
    gap: Spacing.sm,
  },
  numbers: {
    width: NUMBERS_WIDTH,
  },
  number: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  canvas: {
    width: CANVAS_WIDTH,
  },
  segment: {
    width: '100%',
    borderRadius: Radius.xs,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.borderStrong,
    overflow: 'hidden',
  },
  paint: {
    ...StyleSheet.absoluteFill,
    pointerEvents: 'none',
  },
});
