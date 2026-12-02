import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { segmentsBetween } from '@/components/color/geometry';
import { PressableScale } from '@/components/ui/PressableScale';
import { useThrottledDrag } from '@/components/ui/useThrottledDrag';
import { Colors, Radius, Spacing } from '@/constants/theme';
import { clamp, toHex, type RGB } from '@/lib/color';
import { haptic } from '@/lib/haptics';

import { paintMask } from './studioLogic';

export type PainterStripProps = {
  /** One colour per segment, index 0 = bottom of the lamp (the left of the strip). */
  value: RGB[];
  brush: RGB;
  /** The outlined cell (per-segment brightness), or null. */
  selected: number | null;
  /** While dragging, at most every 50 ms, and once per tap. */
  onChange: (next: RGB[]) => void;
  /** Once per stroke, with the exact final colours. */
  onChangeEnd?: (next: RGB[]) => void;
  /** A tap also selects its cell. */
  onSelect: (index: number) => void;
  testID?: string;
};

const CELL_HEIGHT = 52;
const RING = 2;
const DRAG_SLOP = 4;
const SCROLL_SLOP = 8;
const NO_SLOP = { top: 0, bottom: 0, left: 0, right: 0 };

const sameMask = (a: number, b: number) => {
  'worklet';
  return a === b;
};
const tick = () => haptic('selection');

/**
 * The mockup's segment strip: one rounded cell per segment (the lamp profile's count, bottom at the
 * left), the selected one outlined. Tap a cell to paint it with the brush (and select it); drag
 * sideways across cells to paint a run (the cells take the brush under the finger on the UI thread;
 * vertical moves stay with the scroll view). The cells are the lamp's segments (DESIGN.md checklist 7):
 * the strip is one 52 pt tall target.
 */
export function PainterStrip({ value, brush, selected, onChange, onChangeEnd, onSelect, testID }: PainterStripProps) {
  const prefix = testID ?? 'painter';
  const count = value.length;
  const brushHex = toHex(brush);

  const painted = useSharedValue(0);
  const lastIndex = useSharedValue(-1);
  const stroking = useSharedValue(false);
  const width = useSharedValue(0);
  const [ends, setEnds] = useState(0);

  const latest = useRef({ value, brush });
  useEffect(() => {
    latest.current = { value, brush };
  });
  const colorsFor = (mask: number) => paintMask(latest.current.value, mask, latest.current.brush);

  const drag = useThrottledDrag<number>(
    (mask) => onChange(colorsFor(mask)),
    (mask) => {
      onChangeEnd?.(colorsFor(mask));
      setEnds((n) => n + 1);
    },
    sameMask,
  );

  useEffect(() => {
    scheduleOnUI(() => {
      'worklet';
      if (!stroking.get()) painted.set(0);
    });
  }, [ends, brushHex, value, stroking, painted]);

  const indexAt = (x: number) => {
    'worklet';
    const w = width.get();
    if (w <= 0 || count === 0) return 0;
    return clamp(Math.floor((x / w) * count), 0, count - 1);
  };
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
    activeOffsetX: [-DRAG_SLOP, DRAG_SLOP],
    failOffsetY: [-SCROLL_SLOP, SCROLL_SLOP],
    onActivate: (e) => {
      'worklet';
      stroking.set(true);
      painted.set(0);
      lastIndex.set(-1);
      paintTo(indexAt(e.x));
    },
    onUpdate: (e) => {
      'worklet';
      if (stroking.get()) paintTo(indexAt(e.x));
    },
    onFinalize: (e) => {
      'worklet';
      if (!stroking.get()) return;
      if (!e.canceled) paintTo(indexAt(e.x));
      stroking.set(false);
      drag.end(painted.get());
    },
  });

  const paintOne = (index: number) => {
    const next = colorsFor(1 << index);
    onSelect(index);
    onChange(next);
    onChangeEnd?.(next);
  };

  return (
    <GestureHandlerRootView testID={prefix} style={styles.root}>
      <GestureDetector gesture={pan} touchAction="pan-y">
        <View style={styles.strip} onLayout={(e) => width.set(e.nativeEvent.layout.width)}>
          {value.map((color, i) => (
            <Cell
              key={i}
              index={i}
              color={color}
              brushHex={brushHex}
              painted={painted}
              selected={selected === i}
              testID={`${prefix}-seg-${i}`}
              onPress={paintOne}
            />
          ))}
        </View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}

type CellProps = {
  index: number;
  color: RGB;
  brushHex: string;
  painted: SharedValue<number>;
  selected: boolean;
  testID: string;
  onPress: (index: number) => void;
};

function Cell({ index, color, brushHex, painted, selected, testID, onPress }: CellProps) {
  const hex = toHex(color);
  const bit = 1 << index;
  const paint = useAnimatedStyle(() => ({ opacity: painted.get() & bit ? 1 : 0 }));
  return (
    <PressableScale
      testID={testID}
      accessibilityLabel={`Segment ${index + 1}, ${hex}`}
      accessibilityState={{ selected }}
      haptic="selection"
      hitSlop={NO_SLOP}
      scaleTo={0.92}
      onPress={() => onPress(index)}
      style={[styles.cell, { backgroundColor: hex }, selected && styles.selected]}>
      <Animated.View style={[styles.paint, { backgroundColor: brushHex }, paint]} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  root: {
    width: '100%',
  },
  strip: {
    flexDirection: 'row',
    gap: Spacing.xs,
    height: CELL_HEIGHT,
  },
  cell: {
    flex: 1,
    height: CELL_HEIGHT,
    borderRadius: Radius.xs,
    borderCurve: 'continuous',
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.borderStrong,
  },
  selected: {
    borderWidth: RING,
    borderColor: Colors.text,
  },
  paint: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  },
});
