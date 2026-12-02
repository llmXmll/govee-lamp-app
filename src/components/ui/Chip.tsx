import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Colors, Radius, Spacing } from '@/constants/theme';

import { AppText } from './AppText';
import { PressableScale } from './PressableScale';

export type ChipProps = {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  /** Small color dot shown before the label. */
  dot?: string;
  icon?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

const DOT = 10;

/**
 * Small pill for filters, quick actions, scene names and AI suggestions. A filter chip (one with
 * `selected` set) ticks like any discrete choice; an action chip gives a light tap.
 */
export function Chip({ label, selected, onPress, dot, icon, style, testID }: ChipProps) {
  return (
    <PressableScale
      testID={testID}
      accessibilityState={{ selected: !!selected }}
      // aria-selected too: react-native-web drops accessibilityState, and e2e reads the attribute.
      aria-selected={!!selected}
      haptic={selected === undefined ? 'light' : 'selection'}
      onPress={onPress}
      style={[styles.chip, selected ? styles.selected : null, style]}>
      {dot ? <View style={[styles.dot, { backgroundColor: dot }]} /> : null}
      {icon ? <AppText variant="caption">{icon}</AppText> : null}
      <AppText variant="caption" color={selected ? 'accentText' : 'text'} numberOfLines={1}>
        {label}
      </AppText>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  selected: {
    backgroundColor: Colors.accent,
    borderColor: Colors.accent,
  },
  dot: {
    width: DOT,
    height: DOT,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
  },
});
