/** Saved one-tap favourites in a two-column grid; hidden while there are none. */
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { AppText, PressableScale, Icon } from '@/components/ui';
import { Colors, gridItemWidth, gutter, HitTarget, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { lamp } from '@/lib/lamp/service';
import { useAppStore } from '@/lib/store/store';

import { SectionTitle } from './SectionTitle';

const GLYPH = 14;

export function FavoritesGrid() {
  const favorites = useAppStore((s) => s.favorites);
  const { width } = useWindowDimensions();
  if (!favorites.length) return null;
  const inner = Math.min(width, MaxContentWidth) - 2 * gutter(width);
  const itemWidth = gridItemWidth(inner, 2, Spacing.md);
  return (
    <View style={styles.section}>
      <SectionTitle title="Favourites" />
      <View style={styles.grid}>
        {favorites.map((f) => (
          <PressableScale
            key={f.id}
            testID={`home-favorite-${f.id}`}
            accessibilityLabel={f.name}
            onPress={() => void lamp.run(f.action)}
            style={[styles.tile, { width: itemWidth }]}>
            <Icon name="play.fill" size={GLYPH} color={Colors.accent} />
            <AppText variant="callout" style={styles.name} numberOfLines={1}>
              {f.name}
            </AppText>
          </PressableScale>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: Spacing.sm,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.md,
  },
  tile: {
    minHeight: HitTarget + Spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  name: {
    flex: 1,
    fontWeight: '600',
  },
});
