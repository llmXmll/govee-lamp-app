import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { PressableScale } from '@/components/ui/PressableScale';
import { Colors, gridItemWidth, HitTarget, Motion, Radius, ReducedMotionFadeMs, Spacing } from '@/constants/theme';

export type SwatchesProps = {
  /** "#rrggbb" colors, one round swatch each. */
  colors: string[];
  /** The swatch to ring (compared case-insensitively). */
  selected?: string | null;
  onSelect: (hex: string) => void;
  /** Swatch diameter in points until the grid has measured its width (default 44, the minimum touch target). */
  size?: number;
  /**
   * Swatches per row (default 6); each one fills an equal-width cell of the measured width. Fewer
   * columns are used when that many would make a swatch smaller than 44 pt.
   */
  columns?: number;
  testID?: string;
};

const GAP = Spacing.sm;
const RING = 3;
/** The ring starts this much smaller and springs out to the swatch's edge. */
const RING_FROM = 0.8;

/**
 * Grid of round color swatches in equal-width cells (DESIGN.md §2): w = (W - (columns - 1) * gap) /
 * columns from the measured width, so rows line up edge to edge; a short last row starts at the
 * leading edge. The selected swatch gets a ring inside its cell (Motion.snappy) and a glow; a tap
 * ticks. Screen readers get selected buttons on iOS and a radio group on web.
 */
export function Swatches({ colors, selected, onSelect, size = 44, columns = 6, testID }: SwatchesProps) {
  const prefix = testID ?? 'swatch';
  const web = Platform.OS === 'web';
  const current = selected?.toLowerCase();
  const [width, setWidth] = useState(0);
  // Never below the 44 pt touch target: as many of `columns` as fit at 44 pt or more.
  const fit = Math.max(1, Math.min(columns, Math.floor((width + GAP) / (HitTarget + GAP))));
  const cell = width > 0 ? gridItemWidth(width, fit, GAP) : size;
  return (
    <View
      testID={prefix}
      role={web ? 'radiogroup' : undefined}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={styles.grid}>
      {colors.map((hex, i) => {
        const isSelected = hex.toLowerCase() === current;
        return (
          <PressableScale
            key={`${i}:${hex}`}
            testID={`${prefix}-${hex}`}
            accessibilityRole={web ? 'radio' : 'button'}
            accessibilityLabel={`Color ${hex}`}
            // aria-* (not accessibilityState) so react-native-web gets them too.
            aria-checked={web ? isSelected : undefined}
            aria-selected={web ? undefined : isSelected}
            haptic="selection"
            onPress={() => onSelect(hex)}
            style={[
              styles.swatch,
              { width: cell, height: cell, backgroundColor: hex },
              isSelected ? [styles.glow, { shadowColor: hex }] : null,
            ]}>
            <Ring on={isSelected} testID={`${prefix}-${hex}-ring`} />
          </PressableScale>
        );
      })}
    </View>
  );
}

/** The selection ring, drawn inside the swatch: it springs out, or fades in with Reduce Motion on. */
function Ring({ on, testID }: { on: boolean; testID: string }) {
  const reduceMotion = useReducedMotion();
  const shown = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    shown.set(
      reduceMotion
        ? withTiming(on ? 1 : 0, { duration: ReducedMotionFadeMs, reduceMotion: ReduceMotion.Never })
        : withSpring(on ? 1 : 0, Motion.snappy),
    );
  }, [on, shown, reduceMotion]);
  const style = useAnimatedStyle(() => ({
    opacity: shown.get(),
    transform: [{ scale: reduceMotion ? 1 : RING_FROM + (1 - RING_FROM) * shown.get() }],
  }));
  return <Animated.View testID={testID} style={[styles.ring, style]} />;
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: GAP,
  },
  swatch: {
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.borderStrong,
    shadowOffset: { width: 0, height: 0 },
  },
  glow: {
    shadowOpacity: 0.8,
    shadowRadius: 10,
  },
  ring: {
    ...StyleSheet.absoluteFill,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    borderWidth: RING,
    borderColor: Colors.text,
    pointerEvents: 'none',
  },
});
