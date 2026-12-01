import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
  useCompetingGestures,
  usePanGesture,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { AppText } from '@/components/ui/AppText';
import { useThrottledDrag } from '@/components/ui/useThrottledDrag';
import { Colors, HitTarget, Motion, Radius, Spacing } from '@/constants/theme';
import { clamp } from '@/lib/color';
import { haptic } from '@/lib/haptics';

import { fractionOf, valueAt } from './geometry';

export type SliderProps = {
  value: number;
  min: number;
  max: number;
  /** Granularity of dragged values and the size of one accessibility increment (default 1). */
  step?: number;
  /** Fires with new values while dragging (at most every 50 ms), and once per tap or accessibility action. */
  onChange: (v: number) => void;
  /** Fires once when the finger lifts, with the exact final value (and after each accessibility action). */
  onChangeEnd?: (v: number) => void;
  /** Colors drawn along the track (e.g. KELVIN_TRACK). Without them the filled part is the accent. */
  trackColors?: string[];
  label?: string;
  formatValue?: (v: number) => string;
  disabled?: boolean;
  testID?: string;
};

const THUMB = 28;
const TRACK_HEIGHT = 10;
/** Sideways movement (points) before a touch counts as a drag rather than a tap. */
const DRAG_SLOP = 4;
/** Vertical movement (points) that leaves the touch to a scrolling parent instead. */
const SCROLL_SLOP = 8;
/** A touch that moved further than this (points) is a drag or a scroll, never a tap. */
const TAP_SLOP = 10;
/** The thumb grows by this much (and glows red) while a finger holds it. */
const LIFT_SCALE = 0.15;
const SHADOW = { rest: { opacity: 0.5, radius: 4 }, lifted: { opacity: 0.7, radius: 10 } };
const ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];

const isGradient = (colors: string[] | undefined): colors is [string, string, ...string[]] => !!colors && colors.length >= 2;
const sameValue = (a: number, b: number) => {
  'worklet';
  return a === b;
};
const tick = () => haptic('selection');

/**
 * Big horizontal slider: tap to jump, drag to scrub, VoiceOver swipes up/down to step. The thumb
 * follows the finger on the UI thread (gesture-handler + Reanimated); `onChange` gets at most one
 * value per 50 ms and `onChangeEnd` the exact final one. Sideways drags win inside a vertical
 * ScrollView; vertical ones are left to it.
 */
export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  onChangeEnd,
  trackColors,
  label,
  formatValue,
  disabled,
  testID,
}: SliderProps) {
  const [width, setWidth] = useState(0);
  const travel = Math.max(0, width - THUMB);
  /** Latest value reported during a drag (null otherwise), so the label never waits for the parent. */
  const [dragValue, setDragValue] = useState<number | null>(null);
  const shown = dragValue ?? value;
  const text = formatValue ? formatValue(shown) : String(shown);

  /** Track width, for the UI thread. */
  const trackWidth = useSharedValue(0);
  /** Thumb offset from the start of its travel (points). */
  const thumbX = useSharedValue(0);
  /** 0 at rest, 1 while a finger drags the thumb. */
  const lift = useSharedValue(0);
  const dragging = useSharedValue(false);
  /** The `value` prop, for the UI thread. */
  const current = useSharedValue(value);
  /** Last value of the drag in progress, and whether the drag reported any. */
  const last = useSharedValue(value);
  const moved = useSharedValue(false);
  /** Where the thumb rests or is springing to (-1 before its first placement). */
  const resting = useSharedValue(-1);
  /** Where the current tap went down. */
  const tapStart = useSharedValue({ x: 0, y: 0 });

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

  // At rest the thumb shows the `value` prop: placed at once the first time, then with a spring. A
  // thumb already resting on (or settling onto) that spot is left alone, so the release bounce plays
  // out; only a value the parent changed (clamped, rejected, set elsewhere) starts a new spring. The
  // checks and the set run in one UI-thread job, so a drag that begins meanwhile wins.
  const placed = useRef(false);
  const idle = dragValue === null;
  useEffect(() => {
    current.set(value);
    if (!idle || travel === 0) return;
    const target = fractionOf(value, min, max) * travel;
    const animate = placed.current;
    placed.current = true;
    scheduleOnUI(() => {
      'worklet';
      if (dragging.get() || Math.abs(resting.get() - target) < 0.01) return;
      resting.set(target);
      thumbX.set(animate ? withSpring(target, Motion.snappy) : target);
    });
  }, [value, min, max, travel, idle, current, dragging, resting, thumbX]);

  /** Puts the thumb under the finger and returns the value there. */
  const follow = (x: number) => {
    'worklet';
    const room = Math.max(0, trackWidth.get() - THUMB);
    const left = clamp(x - THUMB / 2, 0, room);
    thumbX.set(left);
    return valueAt(left, room, min, max, step);
  };
  const valueUnder = (x: number) => {
    'worklet';
    return valueAt(x - THUMB / 2, Math.max(0, trackWidth.get() - THUMB), min, max, step);
  };
  /** Records `v` if it is new (ticking when it reaches an end of the range); true if it was. */
  const reach = (v: number) => {
    'worklet';
    if (v === last.get()) return false;
    if (v === min || v === max) scheduleOnRN(tick);
    last.set(v);
    return true;
  };
  /** The thumb settles on `v` with the release bounce. */
  const settle = (v: number) => {
    'worklet';
    const room = Math.max(0, trackWidth.get() - THUMB);
    const target = fractionOf(v, min, max) * room;
    resting.set(target);
    thumbX.set(withSpring(target, Motion.bouncy));
    lift.set(withSpring(0, Motion.bouncy));
  };
  const report = (v: number) => {
    'worklet';
    if (!reach(v)) return;
    moved.set(true);
    drag.change(v);
  };

  const pan = usePanGesture({
    testID: testID ? `${testID}-pan` : undefined,
    enabled: !disabled,
    activeOffsetX: [-DRAG_SLOP, DRAG_SLOP],
    failOffsetY: [-SCROLL_SLOP, SCROLL_SLOP],
    onActivate: (e) => {
      'worklet';
      dragging.set(true);
      moved.set(false);
      last.set(current.get());
      lift.set(withSpring(1, Motion.snappy));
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
      // Released: where the finger lifted. Cancelled: where the drag got to.
      const v = e.canceled ? last.get() : valueUnder(e.x);
      const changed = reach(v) || moved.get();
      settle(v);
      if (changed) drag.end(v);
    },
  });
  const tap = useTapGesture({
    testID: testID ? `${testID}-tap` : undefined,
    enabled: !disabled,
    // A touch that moved (a scroll over the slider, a drag the pan gave up) never jumps the value.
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
      settle(v);
      if (v !== current.get()) drag.end(v);
    },
  });
  const gesture = useCompetingGestures(pan, tap);

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: thumbX.get() }, { scale: 1 + LIFT_SCALE * lift.get() }],
    shadowColor: interpolateColor(lift.get(), [0, 1], [Colors.background, Colors.accent]),
    shadowOpacity: SHADOW.rest.opacity + (SHADOW.lifted.opacity - SHADOW.rest.opacity) * lift.get(),
    shadowRadius: SHADOW.rest.radius + (SHADOW.lifted.radius - SHADOW.rest.radius) * lift.get(),
  }));
  const fillStyle = useAnimatedStyle(() => ({ width: thumbX.get() + THUMB / 2 }));

  const onAccessibilityAction = (e: AccessibilityActionEvent) => {
    if (disabled) return;
    const { actionName } = e.nativeEvent;
    const delta = actionName === 'increment' ? step : actionName === 'decrement' ? -step : 0;
    const next = clamp(Number((value + delta).toFixed(10)), min, max);
    if (delta === 0 || next === value) return;
    onChange(next);
    onChangeEnd?.(next);
  };

  const gradient = isGradient(trackColors) ? trackColors : null;
  const solid = trackColors?.length === 1 ? trackColors[0] : null;

  return (
    <GestureHandlerRootView style={[styles.root, disabled && styles.disabled]}>
      {label != null || formatValue ? (
        <View style={styles.header}>
          {label != null ? (
            <AppText variant="caption" color="textDim" numberOfLines={1} style={styles.label}>
              {label}
            </AppText>
          ) : null}
          <AppText variant="caption" style={styles.value}>
            {text}
          </AppText>
        </View>
      ) : null}
      {/* Web: the page may still scroll vertically from the slider; sideways moves are the slider's. */}
      <GestureDetector gesture={gesture} touchAction="pan-y">
        <View
          testID={testID}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={label}
          accessibilityActions={ACTIONS}
          onAccessibilityAction={onAccessibilityAction}
          // aria-* (not accessibilityValue/State) so react-native-web gets them too.
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={shown}
          aria-valuetext={text}
          aria-disabled={disabled}
          // The whole 44 pt row is the touch target; the track and thumb inside only draw.
          pointerEvents="box-only"
          onLayout={(e) => {
            const w = e.nativeEvent.layout.width;
            trackWidth.set(w);
            setWidth(w);
          }}
          style={styles.touch}>
          <View style={[styles.track, solid ? { backgroundColor: solid } : null]}>
            {gradient ? (
              <LinearGradient
                testID={testID ? `${testID}-gradient` : undefined}
                colors={gradient}
                start={{ x: 0, y: 0.5 }}
                end={{ x: 1, y: 0.5 }}
                style={StyleSheet.absoluteFill}
              />
            ) : solid ? null : (
              <Animated.View style={[styles.fill, fillStyle]} />
            )}
          </View>
          <Animated.View testID={testID ? `${testID}-thumb` : undefined} style={[styles.thumb, thumbStyle]} />
        </View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: Spacing.xs,
  },
  disabled: {
    opacity: 0.4,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'flex-end',
    gap: Spacing.sm,
  },
  label: {
    flex: 1,
  },
  value: {
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  touch: {
    height: HitTarget,
    justifyContent: 'center',
  },
  track: {
    height: TRACK_HEIGHT,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.surfacePressed,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.accent,
  },
  thumb: {
    position: 'absolute',
    left: 0,
    top: (HitTarget - THUMB) / 2,
    width: THUMB,
    height: THUMB,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.text,
    shadowColor: Colors.background,
    shadowOpacity: SHADOW.rest.opacity,
    shadowRadius: SHADOW.rest.radius,
    shadowOffset: { width: 0, height: 2 },
  },
});
