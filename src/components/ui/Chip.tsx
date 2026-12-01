import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Colors, Radius, Spacing } from '@/constants/theme';

import { AppText } from './AppText';
import { tapHaptic } from './Button';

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

/** Small pill for filters, quick actions, scene names and AI suggestions. */
export function Chip({ label, selected, onPress, dot, icon, style, testID }: ChipProps) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      onPress={() => {
        tapHaptic();
        onPress?.();
      }}
      style={({ pressed }) => [
        styles.chip,
        selected ? styles.selected : null,
        { opacity: pressed ? 0.8 : 1 },
        style,
      ]}>
      {dot ? <View style={[styles.dot, { backgroundColor: dot }]} /> : null}
      {icon ? <AppText variant="caption">{icon}</AppText> : null}
      <AppText variant="caption" color={selected ? 'accentText' : 'text'} numberOfLines={1}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm - 2,
    borderRadius: Radius.pill,
    backgroundColor: Colors.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  selected: {
    backgroundColor: Colors.accent,
    borderColor: Colors.accent,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
});
