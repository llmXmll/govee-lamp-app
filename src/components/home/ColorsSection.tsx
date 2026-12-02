/**
 * Colours: quick swatches (reds first), recent colours, and "More colours" opening a sheet with
 * the colour wheel. A swatch paints the whole lamp and is remembered as recent.
 */
import { useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { ColorWheel } from '@/components/color/ColorWheel';
import { Swatches } from '@/components/color/Swatches';
import { AppText, Button, Sheet } from '@/components/ui';
import { Colors, gutter, LampSwatchColors, MaxContentWidth, Spacing } from '@/constants/theme';
import { useLampState } from '@/hooks/useLamp';
import { usePlayerState } from '@/hooks/usePlayer';
import { parseHex, toHex, type RGB } from '@/lib/color';
import { lamp } from '@/lib/lamp/service';
import { useAppStore } from '@/lib/store/store';

import { SectionTitle } from './SectionTitle';

/** Quick colours, reds leading (the owner's colour), then the warm whites and the rest of the wheel. */
export const QUICK_COLORS: string[] = [
  LampSwatchColors.red,
  LampSwatchColors.pink,
  LampSwatchColors.magenta,
  LampSwatchColors.orange,
  LampSwatchColors.yellow,
  LampSwatchColors.warmWhite,
  LampSwatchColors.white,
  LampSwatchColors.green,
  LampSwatchColors.teal,
  LampSwatchColors.cyan,
  LampSwatchColors.blue,
  LampSwatchColors.purple,
];

const WHEEL_MAX = 300;
const FALLBACK: RGB = parseHex(LampSwatchColors.red)!;

export function ColorsSection() {
  const state = useLampState();
  const { programId } = usePlayerState();
  const recent = useAppStore((s) => s.recentColors);
  const addRecentColor = useAppStore((s) => s.addRecentColor);
  const [open, setOpen] = useState(false);
  const { width } = useWindowDimensions();
  const wheel = Math.min(WHEEL_MAX, Math.min(width, MaxContentWidth) - 2 * gutter(width) - 2 * Spacing.lg);
  const current = state.on && !programId && !state.scene && state.color && !state.kelvin ? toHex(state.color) : null;

  const pick = (hex: string) => {
    const rgb = parseHex(hex);
    if (!rgb) return;
    void lamp.setColor(rgb);
    addRecentColor(hex);
  };
  const others = recent.filter((hex) => !QUICK_COLORS.includes(hex));

  return (
    <View style={styles.section}>
      <SectionTitle title="Colours" link={{ label: 'More colours', testID: 'home-more-colors', onPress: () => setOpen(true) }} />
      <Swatches testID="swatch" colors={QUICK_COLORS} selected={current} onSelect={pick} />
      {others.length ? (
        <View style={styles.recent}>
          <AppText variant="caption" color="textDim">
            Recent
          </AppText>
          <Swatches testID="recent" colors={others} selected={current} onSelect={pick} />
        </View>
      ) : null}
      <Sheet testID="home-color-sheet" visible={open} onClose={() => setOpen(false)} title="More colours">
        <View style={styles.wheel}>
          <ColorWheel
            testID="home-color-wheel"
            size={wheel}
            value={state.color ?? FALLBACK}
            onChange={(rgb) => void lamp.setColor(rgb)}
            onChangeEnd={(rgb) => {
              void lamp.setColor(rgb);
              addRecentColor(toHex(rgb));
            }}
          />
          <Button label="Done" variant="secondary" full onPress={() => setOpen(false)} testID="home-color-done" />
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: Spacing.md,
  },
  recent: {
    gap: Spacing.sm,
  },
  wheel: {
    alignItems: 'center',
    gap: Spacing.xl,
    padding: Spacing.lg,
    backgroundColor: Colors.surface,
  },
});
