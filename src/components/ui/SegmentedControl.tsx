import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { Colors, HitTarget, Motion, Radius, Spacing } from '@/constants/theme';

import { AppText } from './AppText';
import { PressableScale } from './PressableScale';

export type SegmentedOption<T extends string> = {
  value: T;
  label: string;
  /** Emoji or short glyph shown before the label. */
  icon?: string;
};

export type SegmentedControlProps<T extends string> = {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (v: T) => void;
  /** Also prefixes the option testIDs: `${testID}-${value}` (and the thumb: `${testID}-thumb`). */
  testID?: string;
};

/** Inset of the options inside the track, and the gap between two options. */
const INSET = Spacing.xs;
const GAP = Spacing.xs;
const BORDER = StyleSheet.hairlineWidth;

/**
 * Row of mutually exclusive options (tabs inside a screen, a setting with a few choices). The
 * options share the track equally; one red thumb slides to the selected one (Motion.snappy) and a
 * new choice ticks. Screen readers get selected buttons on iOS and a tablist of tabs on web.
 */
export function SegmentedControl<T extends string>({ options, value, onChange, testID }: SegmentedControlProps<T>) {
  const web = Platform.OS === 'web';
  const [trackWidth, setTrackWidth] = useState(0);
  const count = options.length;
  const optionWidth =
    count > 0 && trackWidth > 0 ? Math.max(0, (trackWidth - 2 * BORDER - 2 * INSET - (count - 1) * GAP) / count) : 0;
  const index = options.findIndex((o) => o.value === value);
  const measured = optionWidth > 0 && index >= 0;
  const target = Math.max(0, index) * (optionWidth + GAP);

  // The thumb jumps into place the first time, then springs from option to option.
  const thumbX = useSharedValue(target);
  const placed = useRef(false);
  useEffect(() => {
    if (!measured) return;
    thumbX.set(placed.current ? withSpring(target, Motion.snappy) : target);
    placed.current = true;
  }, [measured, target, thumbX]);
  const thumbStyle = useAnimatedStyle(() => ({ transform: [{ translateX: thumbX.get() }] }));

  return (
    <View
      testID={testID}
      role={web ? 'tablist' : undefined}
      onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}
      style={styles.track}>
      {measured ? (
        <Animated.View
          testID={testID ? `${testID}-thumb` : undefined}
          style={[styles.thumb, { width: optionWidth }, thumbStyle]}
        />
      ) : null}
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <PressableScale
            key={option.value}
            testID={testID ? `${testID}-${option.value}` : undefined}
            accessibilityRole={web ? 'tab' : 'button'}
            accessibilityLabel={option.label}
            aria-selected={selected}
            haptic={selected ? false : 'selection'}
            onPress={() => onChange(option.value)}
            // Until the track is measured, the selected option carries the thumb's color itself.
            style={[styles.option, selected && !measured ? styles.selected : null]}>
            {option.icon ? <AppText variant="caption">{option.icon}</AppText> : null}
            <AppText variant="caption" color={selected ? 'accentText' : 'textDim'} numberOfLines={1} style={styles.label}>
              {option.label}
            </AppText>
          </PressableScale>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    gap: GAP,
    padding: INSET,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: BORDER,
    borderColor: Colors.border,
  },
  thumb: {
    position: 'absolute',
    top: INSET,
    bottom: INSET,
    left: INSET,
    // Nested corner: the track's radius minus the inset.
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    backgroundColor: Colors.accent,
    shadowColor: Colors.accent,
    shadowOpacity: 0.45,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
  },
  option: {
    flex: 1,
    minHeight: HitTarget,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
  },
  selected: {
    backgroundColor: Colors.accent,
  },
  label: {
    fontWeight: '700',
  },
});
