import { Pressable, StyleSheet, View } from 'react-native';

import { Colors, Radius, Spacing } from '@/constants/theme';

import { AppText } from './AppText';
import { tapHaptic } from './Button';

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
  /** Also prefixes the option testIDs: `${testID}-${value}`. */
  testID?: string;
};

/** Row of mutually exclusive options (tabs inside a screen, a setting with a few choices). */
export function SegmentedControl<T extends string>({ options, value, onChange, testID }: SegmentedControlProps<T>) {
  return (
    <View testID={testID} style={styles.track}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            testID={testID ? `${testID}-${option.value}` : undefined}
            accessibilityRole="button"
            accessibilityLabel={option.label}
            aria-selected={selected}
            onPress={() => {
              tapHaptic();
              onChange(option.value);
            }}
            style={({ pressed }) => [styles.option, selected ? styles.selected : null, { opacity: pressed ? 0.8 : 1 }]}>
            {option.icon ? <AppText variant="caption">{option.icon}</AppText> : null}
            <AppText variant="caption" color={selected ? 'accentText' : 'textDim'} numberOfLines={1} style={styles.label}>
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    gap: Spacing.xs,
    padding: Spacing.xs,
    borderRadius: Radius.md,
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  option: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.sm,
  },
  selected: {
    backgroundColor: Colors.accent,
    shadowColor: Colors.accent,
    shadowOpacity: 0.45,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
  },
  label: {
    fontWeight: '700',
  },
});
