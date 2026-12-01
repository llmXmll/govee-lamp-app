import { memo, useEffect, useId, useRef, useState } from 'react';
import { PanResponder, StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';

import { Colors } from '@/constants/theme';
import { equalRGB, hsvToRgb, rgbToHsv, toHex, WHITE, type RGB } from '@/lib/color';

import { clampToWheel, colorToPoint, pointToColor } from './geometry';

export type ColorWheelProps = {
  value: RGB;
  /** Fires with each new color while dragging (and once per tap or accessibility action). */
  onChange: (rgb: RGB) => void;
  /** Fires once when the finger lifts (and after each accessibility action). */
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
 * value 1. Tap or drag anywhere on it; the marker follows the finger instantly.
 */
export function ColorWheel({ value, onChange, onChangeEnd, size = 260, testID }: ColorWheelProps) {
  // SVG ids are global on web: make them unique per wheel (useId may contain ':' or '«»').
  const id = `wheel${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;
  /** Finger position and color while dragging (null otherwise). */
  const [drag, setDrag] = useState<{ x: number; y: number; color: RGB } | null>(null);

  // The PanResponder is created once; its callbacks read the latest props from this ref.
  const latest = useRef({ size, onChange, onChangeEnd });
  useEffect(() => {
    latest.current = { size, onChange, onChangeEnd };
  });
  const gesture = useRef<{ startX: number; startY: number; last: RGB | null }>({ startX: 0, startY: 0, last: null });

  const [pan] = useState(() => {
    const pick = (x: number, y: number) => {
      const { size: s, onChange: report } = latest.current;
      const p = clampToWheel(x, y, s);
      const color = pointToColor(p.x, p.y, s);
      if (!color) return;
      setDrag({ ...p, color });
      const g = gesture.current;
      if (g.last && equalRGB(g.last, color)) return;
      g.last = color;
      report(color);
    };
    const finish = () => {
      const g = gesture.current;
      if (g.last) latest.current.onChangeEnd?.(g.last);
      g.last = null;
      setDrag(null);
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        const { locationX, locationY } = e.nativeEvent;
        gesture.current = { startX: locationX, startY: locationY, last: null };
        pick(locationX, locationY);
      },
      onPanResponderMove: (_, g) => pick(gesture.current.startX + g.dx, gesture.current.startY + g.dy),
      onPanResponderRelease: finish,
      onPanResponderTerminate: finish,
    });
  });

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

  const shown = drag?.color ?? value;
  const point = drag ?? colorToPoint(value, size);
  const hex = toHex(shown);

  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Color wheel"
      aria-valuetext={hex}
      accessibilityActions={ACTIONS}
      onAccessibilityAction={onAccessibilityAction}
      // The wheel is the only touch target, so locations are measured from its corner on iOS too.
      pointerEvents="box-only"
      style={{ width: size, height: size }}
      {...pan.panHandlers}>
      <WheelArt size={size} id={id} />
      <View
        testID={testID ? `${testID}-marker` : undefined}
        style={[
          styles.marker,
          { left: point.x - MARKER / 2, top: point.y - MARKER / 2, backgroundColor: hex },
          drag ? styles.markerActive : null,
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  marker: {
    position: 'absolute',
    width: MARKER,
    height: MARKER,
    borderRadius: MARKER / 2,
    borderWidth: 3,
    borderColor: Colors.text,
    shadowColor: Colors.background,
    shadowOpacity: 0.6,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  markerActive: {
    transform: [{ scale: 1.25 }],
  },
});
