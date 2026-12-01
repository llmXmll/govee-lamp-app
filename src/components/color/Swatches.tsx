import { Pressable, StyleSheet, View } from 'react-native';

import { tapHaptic } from '@/components/ui/Button';
import { Colors, Spacing } from '@/constants/theme';

export type SwatchesProps = {
  /** "#rrggbb" colors, one round swatch each. */
  colors: string[];
  /** The swatch to ring (compared case-insensitively). */
  selected?: string | null;
  onSelect: (hex: string) => void;
  /** Swatch diameter in points (default 44, the minimum comfortable touch target). */
  size?: number;
  testID?: string;
};

/** Wrapping grid of round color swatches; the selected one gets a bright ring and a glow. */
export function Swatches({ colors, selected, onSelect, size = 44, testID }: SwatchesProps) {
  const prefix = testID ?? 'swatch';
  const current = selected?.toLowerCase();
  return (
    <View style={styles.grid}>
      {colors.map((hex, i) => {
        const isSelected = hex.toLowerCase() === current;
        return (
          <Pressable
            key={`${i}:${hex}`}
            testID={`${prefix}-${hex}`}
            accessibilityRole="button"
            accessibilityLabel={`Color ${hex}`}
            // aria-selected also reaches react-native-web, which ignores accessibilityState.
            aria-selected={isSelected}
            onPress={() => {
              tapHaptic();
              onSelect(hex);
            }}
            style={({ pressed }) => [
              styles.swatch,
              { width: size, height: size, borderRadius: size / 2, backgroundColor: hex },
              isSelected ? [styles.selected, { shadowColor: hex }] : null,
              pressed ? styles.pressed : null,
            ]}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.md,
  },
  swatch: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.borderStrong,
    shadowOffset: { width: 0, height: 0 },
  },
  selected: {
    borderWidth: 3,
    borderColor: Colors.text,
    shadowOpacity: 0.8,
    shadowRadius: 10,
    transform: [{ scale: 1.08 }],
  },
  pressed: {
    opacity: 0.8,
    transform: [{ scale: 0.92 }],
  },
});
