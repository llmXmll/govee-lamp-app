/**
 * A 44-pt pill for a look (program, scene, collection): callout text, the selected one filled red.
 * ChipRow lays chips out in a horizontal scroll that bleeds to the screen's right edge.
 */
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions } from 'react-native';

import { AppText, PressableScale, Icon, type IconName } from '@/components/ui';
import { Colors, gutter, HitTarget, Radius, Spacing } from '@/constants/theme';
import { scrollPulse } from '@/lib/viewport';

export type LookChipProps = {
  label: string;
  selected?: boolean;
  icon?: IconName;
  onPress: () => void;
  testID?: string;
};

const GLYPH = 14;

export function LookChip({ label, selected, icon, onPress, testID }: LookChipProps) {
  return (
    <PressableScale
      testID={testID}
      accessibilityLabel={label}
      accessibilityState={{ selected: !!selected }}
      aria-selected={!!selected}
      haptic={selected === undefined ? 'light' : 'selection'}
      onPress={onPress}
      style={[styles.chip, selected && styles.selected]}>
      {icon ? <Icon name={icon} size={GLYPH} color={selected ? Colors.accentText : Colors.textDim} /> : null}
      <AppText variant="callout" color={selected ? 'accentText' : 'text'} numberOfLines={1} style={styles.label}>
        {label}
      </AppText>
    </PressableScale>
  );
}

/** Chips (or tiles) in one horizontal row that scrolls under the screen's right gutter. */
export function ChipRow({ children, testID }: { children: ReactNode; testID?: string }) {
  const g = gutter(useWindowDimensions().width);
  return (
    <ScrollView
      testID={testID}
      horizontal
      onScroll={scrollPulse.emit}
      onMomentumScrollEnd={scrollPulse.emit}
      scrollEventThrottle={100}
      showsHorizontalScrollIndicator={false}
      style={{ marginRight: -g }}
      contentContainerStyle={[styles.row, { paddingRight: g }]}>
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  chip: {
    height: HitTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  selected: {
    backgroundColor: Colors.accent,
    borderColor: Colors.accent,
  },
  label: {
    fontWeight: '500',
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
});
