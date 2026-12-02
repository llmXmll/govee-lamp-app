import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/AppText';
import { PressableScale } from '@/components/ui/PressableScale';
import { Colors, HitTarget, Radius, Spacing, gridItemWidth } from '@/constants/theme';

import { MAX_PALETTE } from './studioLogic';

export type PaletteRowProps = {
  /** "#rrggbb" colours, bottom first. */
  colors: string[];
  selected: number;
  onSelect: (index: number) => void;
  /** The "+" tile (shown while there is room for another colour). */
  onAdd: () => void;
  testID?: string;
};

const SLOTS = MAX_PALETTE + 1;
const GAP = Spacing.sm;
const RING = 2;
const PLUS = 18;

/**
 * The Effects palette (mockup): rounded square swatches in seven equal cells (six colours and a
 * dashed "+" tile), the selected one ringed. Cells are at least 44 pt tall.
 */
export function PaletteRow({ colors, selected, onSelect, onAdd, testID }: PaletteRowProps) {
  const prefix = testID ?? 'palette';
  const [width, setWidth] = useState(0);
  const cell = width > 0 ? gridItemWidth(width, SLOTS, GAP) : HitTarget;
  const shown = colors.slice(0, MAX_PALETTE);
  return (
    <View testID={prefix} style={styles.row} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {shown.map((hex, i) => (
        <PressableScale
          key={`${i}-${hex}`}
          testID={`${prefix}-${i}`}
          accessibilityLabel={`Colour ${i + 1}, ${hex}`}
          accessibilityState={{ selected: selected === i }}
          haptic="selection"
          onPress={() => onSelect(i)}
          style={[styles.cell, { width: cell }, selected === i && styles.ring]}>
          <View style={[styles.swatch, { backgroundColor: hex }]} />
        </PressableScale>
      ))}
      {shown.length < MAX_PALETTE ? (
        <PressableScale testID={`${prefix}-add`} accessibilityLabel="Add a colour" onPress={onAdd} style={[styles.cell, styles.add, { width: cell }]}>
          <SymbolView
            name="plus"
            size={PLUS}
            weight="medium"
            tintColor={Colors.textDim}
            fallback={
              <AppText variant="h3" color="textDim">
                +
              </AppText>
            }
          />
        </PressableScale>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: GAP,
  },
  cell: {
    height: HitTarget,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    padding: Spacing.xs,
    borderWidth: RING,
    borderColor: Colors.background,
  },
  ring: {
    borderColor: Colors.text,
  },
  swatch: {
    flex: 1,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.borderStrong,
  },
  add: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surface,
    borderStyle: 'dashed',
    borderColor: Colors.borderStrong,
  },
});
