/**
 * Saved one-tap favourites in a two-column grid; hidden while there are none. A favourite whose
 * program no longer exists renders disabled with "Not available".
 */
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { AppText, PressableScale, Icon } from '@/components/ui';
import { Colors, gridItemWidth, gutter, HitTarget, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { findBuiltin } from '@/lib/engine/builtins';
import { missingProgramIds } from '@/lib/lamp/availability';
import { lamp } from '@/lib/lamp/service';
import { useAppStore } from '@/lib/store/store';

import { SectionTitle } from './SectionTitle';

const GLYPH = 14;

export function FavoritesGrid() {
  const favorites = useAppStore((s) => s.favorites);
  const programs = useAppStore((s) => s.programs);
  const { width } = useWindowDimensions();
  if (!favorites.length) return null;
  const inner = Math.min(width, MaxContentWidth) - 2 * gutter(width);
  const itemWidth = gridItemWidth(inner, 2, Spacing.md);
  return (
    <View style={styles.section}>
      <SectionTitle title="Favourites" />
      <View style={styles.grid}>
        {favorites.map((f) => {
          const exists = (id: string) => programs.some((p) => p.id === id) || findBuiltin(id) !== undefined;
          const available = missingProgramIds(f.action, exists).length === 0;
          return (
            <PressableScale
              key={f.id}
              testID={`home-favorite-${f.id}`}
              accessibilityLabel={available ? f.name : `${f.name}, not available`}
              disabled={!available}
              onPress={() => void lamp.run(f.action)}
              style={[styles.tile, { width: itemWidth }, !available && styles.unavailable]}>
              <Icon name="play.fill" size={GLYPH} color={available ? Colors.accent : Colors.textFaint} />
              <View style={styles.text}>
                <AppText variant="callout" color={available ? 'text' : 'textDim'} style={styles.name} numberOfLines={1}>
                  {f.name}
                </AppText>
                {available ? null : (
                  <AppText variant="caption" color="textFaint" numberOfLines={1}>
                    Not available
                  </AppText>
                )}
              </View>
            </PressableScale>
          );
        })}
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
  unavailable: {
    opacity: 0.7,
  },
  text: {
    flex: 1,
  },
  name: {
    fontWeight: '600',
  },
});
