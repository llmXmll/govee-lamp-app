import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { PanResponder, StyleSheet, View, type AccessibilityActionEvent } from 'react-native';

import { AppText } from '@/components/ui/AppText';
import { Colors, Spacing } from '@/constants/theme';
import { clamp } from '@/lib/color';

import { fractionOf, valueAt } from './geometry';

export type SliderProps = {
  value: number;
  min: number;
  max: number;
  /** Granularity of dragged values and the size of one accessibility increment (default 1). */
  step?: number;
  /** Fires on every new value while dragging, and once per tap or accessibility action. */
  onChange: (v: number) => void;
  /** Fires once when the finger lifts (and after each accessibility action). */
  onChangeEnd?: (v: number) => void;
  /** Colors drawn along the track (e.g. KELVIN_TRACK). Without them the filled part is amber. */
  trackColors?: string[];
  label?: string;
  formatValue?: (v: number) => string;
  disabled?: boolean;
  testID?: string;
};

const THUMB = 28;
const TRACK_HEIGHT = 10;
const TOUCH_HEIGHT = 44;
/** Horizontal movement (points) before a touch counts as a drag rather than a tap or a page scroll. */
const DRAG_SLOP = 4;
const ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];

const isGradient = (colors: string[] | undefined): colors is [string, string, ...string[]] => !!colors && colors.length >= 2;

/**
 * Big horizontal slider: tap to jump, drag to scrub (the thumb follows the finger at once),
 * VoiceOver swipes up/down to step. Works with PanResponder on iOS and web.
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
  /** Value shown while a finger is down (null otherwise), so the thumb never waits for the parent. */
  const [dragValue, setDragValue] = useState<number | null>(null);
  const shown = dragValue ?? value;
  const text = formatValue ? formatValue(shown) : String(shown);

  // The PanResponder is created once; its callbacks read the latest props from this ref.
  const latest = useRef({ value, min, max, step, width, onChange, onChangeEnd });
  useEffect(() => {
    latest.current = { value, min, max, step, width, onChange, onChangeEnd };
  });
  const gesture = useRef({ startX: 0, dragging: false, last: value, changed: false });

  const [pan] = useState(() => {
    const emit = (x: number) => {
      const { min: lo, max: hi, step: by, width: w, onChange: report } = latest.current;
      // Touch positions map to the thumb's center, which travels between THUMB/2 and w - THUMB/2.
      const next = valueAt(x - THUMB / 2, w - THUMB, lo, hi, by);
      const g = gesture.current;
      if (next === g.last) return;
      g.last = next;
      g.changed = true;
      setDragValue(next);
      report(next);
    };
    const finish = () => {
      const g = gesture.current;
      if (g.changed) latest.current.onChangeEnd?.(g.last);
      g.dragging = false;
      g.changed = false;
      setDragValue(null);
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      // Until the finger moves sideways, a parent ScrollView may take the touch over (vertical scroll).
      onPanResponderTerminationRequest: () => !gesture.current.dragging,
      onPanResponderGrant: (e) => {
        gesture.current = { startX: e.nativeEvent.locationX, dragging: false, last: latest.current.value, changed: false };
        setDragValue(latest.current.value); // lifts the thumb right away
      },
      onPanResponderMove: (_, g) => {
        const s = gesture.current;
        if (!s.dragging && Math.abs(g.dx) < DRAG_SLOP) return;
        s.dragging = true;
        emit(s.startX + g.dx);
      },
      onPanResponderRelease: () => {
        if (!gesture.current.dragging) emit(gesture.current.startX); // a tap jumps to the touch
        finish();
      },
      onPanResponderTerminate: finish,
    });
  });

  const onAccessibilityAction = (e: AccessibilityActionEvent) => {
    if (disabled) return;
    const { actionName } = e.nativeEvent;
    const delta = actionName === 'increment' ? step : actionName === 'decrement' ? -step : 0;
    const next = clamp(Number((value + delta).toFixed(10)), min, max);
    if (delta === 0 || next === value) return;
    onChange(next);
    onChangeEnd?.(next);
  };

  const thumbLeft = fractionOf(shown, min, max) * Math.max(0, width - THUMB);
  const gradient = isGradient(trackColors) ? trackColors : null;
  const solid = trackColors?.length === 1 ? trackColors[0] : null;

  return (
    <View style={[styles.root, disabled && styles.disabled]}>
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
        // The track is the only touch target, so locationX is measured from its left edge on iOS too.
        pointerEvents="box-only"
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        style={styles.touch}
        {...(disabled ? {} : pan.panHandlers)}>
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
            <View style={[styles.fill, { width: thumbLeft + THUMB / 2 }]} />
          )}
        </View>
        <View style={[styles.thumb, { left: thumbLeft }, dragValue !== null && styles.thumbActive]} />
      </View>
    </View>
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
    height: TOUCH_HEIGHT,
    justifyContent: 'center',
  },
  track: {
    height: TRACK_HEIGHT,
    borderRadius: TRACK_HEIGHT / 2,
    backgroundColor: Colors.surfacePressed,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: TRACK_HEIGHT / 2,
    backgroundColor: Colors.accent,
  },
  thumb: {
    position: 'absolute',
    top: (TOUCH_HEIGHT - THUMB) / 2,
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    backgroundColor: Colors.text,
    shadowColor: Colors.background,
    shadowOpacity: 0.5,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  thumbActive: {
    transform: [{ scale: 1.15 }],
    shadowColor: Colors.accent,
    shadowOpacity: 0.7,
    shadowRadius: 10,
  },
});
