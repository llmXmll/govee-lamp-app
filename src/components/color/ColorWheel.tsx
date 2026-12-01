import { memo, useEffect, useId, useState } from 'react';
import { StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import { GestureDetector, GestureHandlerRootView, GestureStateManager, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';

import { useThrottledDrag } from '@/components/ui/useThrottledDrag';
import { Colors, Motion, Radius } from '@/constants/theme';
import { equalRGB, hsvToRgb, rgbToHsv, toHex, WHITE, type RGB } from '@/lib/color';

import { clampToWheel, colorToPoint, pointToColor } from './geometry';

export type ColorWheelProps = {
  value: RGB;
  /** Fires with new colors while dragging (at most every 50 ms), and once per tap or accessibility action. */
  onChange: (rgb: RGB) => void;
  /** Fires once when the finger lifts, with the exact final color (and after each accessibility action). */
  onChangeEnd?: (rgb: RGB) => void;
  /** Diameter in points (default 260). */
  size?: number;
  testID?: string;
};

/** Hue wedges. Each one has a linear gradient across it, so the ring reads as continuous. */
const WEDGES = 36;
/** Degrees each wedge reaches into the next one, hiding anti-aliasing seams. */
const OVERLAP = 0.6;
const MARKER = 30;
/** The marker grows by this much while a finger holds it. */
const LIFT_SCALE = 0.25;
/** Hue change per VoiceOver swipe. */
const HUE_STEP = 30;
const ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];

/** Point on the rim of a wheel of radius `r` at `deg` degrees (counter-clockwise from the right). */
const rim = (r: number, deg: number) => {
  const a = (deg * Math.PI) / 180;
  return { x: r + r * Math.cos(a), y: r - r * Math.sin(a) };
};
const hueHex = (deg: number) => toHex(hsvToRgb({ h: deg, s: 1, v: 1 }));

/**
 * Static wheel art: hue wedges, then a white radial fade on top. White at opacity (1 - r/R) over
 * the pure hue is exactly HSV(h, r/R, 1), so the drawing matches pointToColor.
 */
const WheelArt = memo(function WheelArt({ size, id }: { size: number; id: string }) {
  const r = size / 2;
  const span = 360 / WEDGES;
  const wedges = Array.from({ length: WEDGES }, (_, k) => {
    const from = k * span;
    const to = from + span;
    const start = rim(r, from);
    const end = rim(r, to);
    const reach = rim(r, to + OVERLAP);
    return {
      k,
      // Sweep flag 0: counter-clockwise on screen, the direction the hue grows.
      d: `M ${r} ${r} L ${start.x} ${start.y} A ${r} ${r} 0 0 0 ${reach.x} ${reach.y} Z`,
      start,
      end,
      from: hueHex(from),
      to: hueHex(to),
    };
  });
  return (
    <Svg width={size} height={size}>
      <Defs>
        {wedges.map((w) => (
          <LinearGradient
            key={w.k}
            id={`${id}-h${w.k}`}
            gradientUnits="userSpaceOnUse"
            x1={w.start.x}
            y1={w.start.y}
            x2={w.end.x}
            y2={w.end.y}>
            <Stop offset="0" stopColor={w.from} />
            <Stop offset="1" stopColor={w.to} />
          </LinearGradient>
        ))}
        <RadialGradient id={`${id}-s`} cx={r} cy={r} r={r} gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor={toHex(WHITE)} stopOpacity={1} />
          <Stop offset="1" stopColor={toHex(WHITE)} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      {wedges.map((w) => (
        <Path key={w.k} d={w.d} fill={`url(#${id}-h${w.k})`} />
      ))}
      <Circle cx={r} cy={r} r={r} fill={`url(#${id}-s)`} />
      <Circle cx={r} cy={r} r={r - 0.5} fill="none" stroke={Colors.borderStrong} strokeWidth={1} />
    </Svg>
  );
});

/**
 * Hue/saturation wheel (react-native-svg): hue by angle, saturation by distance from the center,
 * value 1. Touch down anywhere on the disc to pick, then drag (past the rim keeps the rim color); a
 * touch that starts outside the disc (the corners of the box) fails the gesture, so a scrolling
 * parent keeps it. The marker follows the finger on the UI thread;
 * `onChange` gets at most one color per 50 ms and `onChangeEnd` the exact final one. The drag wins
 * over a scrolling parent from its first point of movement.
 */
export function ColorWheel({ value, onChange, onChangeEnd, size = 260, testID }: ColorWheelProps) {
  // SVG ids are global on web: make them unique per wheel (useId may contain ':' or '«»').
  const id = `wheel${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;
  const [start] = useState(() => ({ point: colorToPoint(value, size), hex: toHex(value) }));

  /** Marker center and color, on the UI thread. */
  const markerX = useSharedValue(start.point.x);
  const markerY = useSharedValue(start.point.y);
  const markerColor = useSharedValue(start.hex);
  /** 0 at rest, 1 while a finger is on the wheel. */
  const lift = useSharedValue(0);
  /** A touch that began on the disc is in progress. */
  const touching = useSharedValue(false);
  /** From a touch's start until its `onChangeEnd` has been delivered: the marker shows the touch, not `value`. */
  const settling = useSharedValue(false);
  /** The `value` prop, for the UI thread. */
  const current = useSharedValue(value);
  /** Last color of the touch in progress, and whether the touch reported any. */
  const last = useSharedValue<RGB>(value);
  const moved = useSharedValue(false);
  /** Counts finished drags, so the marker goes back to `value` if the parent did not take the color. */
  const [ends, setEnds] = useState(0);

  const drag = useThrottledDrag<RGB>(
    onChange,
    (color) => {
      // The touch is over (unless a new one began meanwhile): the marker may follow `value` again.
      scheduleOnUI(() => {
        'worklet';
        if (!touching.get()) settling.set(false);
      });
      onChangeEnd?.(color);
      setEnds((n) => n + 1);
    },
    equalRGB,
  );

  // At rest the marker shows the `value` prop. The check and the springs run in one UI-thread job,
  // so a touch that begins meanwhile always wins.
  useEffect(() => {
    current.set(value);
    const p = colorToPoint(value, size);
    const hex = toHex(value);
    scheduleOnUI(() => {
      'worklet';
      if (touching.get() || settling.get()) return;
      markerX.set(withSpring(p.x, Motion.gentle));
      markerY.set(withSpring(p.y, Motion.gentle));
      markerColor.set(hex);
    });
  }, [value, size, ends, current, touching, settling, markerX, markerY, markerColor]);

  /** Moves the marker under the finger (on the rim when outside) and returns the color there. */
  const follow = (x: number, y: number) => {
    'worklet';
    const p = clampToWheel(x, y, size);
    const color = pointToColor(p.x, p.y, size) ?? last.get();
    markerX.set(p.x);
    markerY.set(p.y);
    markerColor.set(toHex(color));
    return color;
  };
  const pick = (x: number, y: number) => {
    'worklet';
    const color = follow(x, y);
    if (equalRGB(color, last.get())) return;
    last.set(color);
    moved.set(true);
    drag.change(color);
  };

  const pan = usePanGesture({
    testID: testID ? `${testID}-pan` : undefined,
    minDistance: 0,
    onBegin: (e) => {
      'worklet';
      if (!pointToColor(e.x, e.y, size)) {
        // Began outside the disc (a corner of the box): not ours, so a scrolling parent keeps it.
        GestureStateManager.fail(e.handlerTag);
        return;
      }
      touching.set(true);
      settling.set(true);
      moved.set(false);
      last.set(current.get());
      lift.set(withSpring(1, Motion.snappy));
      pick(e.x, e.y);
    },
    onActivate: (e) => {
      'worklet';
      if (touching.get()) pick(e.x, e.y);
    },
    onUpdate: (e) => {
      'worklet';
      if (touching.get()) pick(e.x, e.y);
    },
    onFinalize: (e) => {
      'worklet';
      if (!touching.get()) return;
      touching.set(false);
      lift.set(withSpring(0, Motion.bouncy));
      // Lifted: the color under the finger. Cancelled (or a tap): the last color picked.
      const final = e.canceled ? last.get() : follow(e.x, e.y);
      if (moved.get() || !equalRGB(final, last.get())) drag.end(final);
      else settling.set(false); // nothing to deliver
    },
  });

  const markerStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: markerX.get() - MARKER / 2 },
      { translateY: markerY.get() - MARKER / 2 },
      { scale: 1 + LIFT_SCALE * lift.get() },
    ],
    backgroundColor: markerColor.get(),
  }));

  const onAccessibilityAction = (e: AccessibilityActionEvent) => {
    const { actionName } = e.nativeEvent;
    const turn = actionName === 'increment' ? HUE_STEP : actionName === 'decrement' ? -HUE_STEP : 0;
    if (turn === 0) return;
    const { h, s } = rgbToHsv(value);
    // From white or gray, turning the hue alone would change nothing: go to the full color.
    const next = hsvToRgb({ h: h + turn, s: s > 0 ? s : 1, v: 1 });
    onChange(next);
    onChangeEnd?.(next);
  };

  const box = { width: size, height: size };

  return (
    <GestureHandlerRootView style={box}>
      {/* Web: a drag on the wheel never scrolls the page. */}
      <GestureDetector gesture={pan} touchAction="none">
        <View
          testID={testID}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Color wheel"
          aria-valuetext={toHex(value)}
          accessibilityActions={ACTIONS}
          onAccessibilityAction={onAccessibilityAction}
          // The wheel is the only touch target; the art and the marker inside only draw.
          pointerEvents="box-only"
          style={box}>
          <WheelArt size={size} id={id} />
          <Animated.View testID={testID ? `${testID}-marker` : undefined} style={[styles.marker, markerStyle]} />
        </View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  marker: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: MARKER,
    height: MARKER,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    borderWidth: 3,
    borderColor: Colors.text,
    shadowColor: Colors.background,
    shadowOpacity: 0.6,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
});
