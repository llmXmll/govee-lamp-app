/**
 * A collection gallery ("Red collection" and the others by id): nav "‹ Home / <Collection> /
 * Play all", a two-column grid of live cards (RoomLamp md, name, description, Play). The one on
 * the lamp shows "Playing" and a red outline. "Play all" tours the collection in order.
 */
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { ProgramCard } from '@/components/home/ProgramCard';
import { togglePlay } from '@/components/home/CollectionRow';
import { AppText, Button, PressableScale, Screen, Icon } from '@/components/ui';
import { Colors, gridItemWidth, gutter, HitTarget, MaxContentWidth, Spacing } from '@/constants/theme';
import { usePlayerState } from '@/hooks/usePlayer';
import { findCollection, TOUR_STEP_MS, type Collection } from '@/lib/collections';
import { haptic } from '@/lib/haptics';
import { lamp } from '@/lib/lamp/service';

const BACK_GLYPH = 24;

/** Plays every program of the collection in turn, TOUR_STEP_MS each, round and round. */
export function playAll(collection: Collection): void {
  haptic('light');
  void lamp.run({
    kind: 'sequence',
    repeat: 1000,
    steps: collection.programs.flatMap((p) => [
      { kind: 'runProgram' as const, programId: p.id },
      { kind: 'wait' as const, ms: TOUR_STEP_MS },
    ]),
  });
}

export default function CollectionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const collection = findCollection(id);
  const { programId } = usePlayerState();
  const { width } = useWindowDimensions();
  const inner = Math.min(width, MaxContentWidth) - 2 * gutter(width);
  const cardWidth = gridItemWidth(inner, 2, Spacing.md);
  const goHome = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const nav = (
    <View style={styles.nav}>
      <PressableScale testID="collection-back" accessibilityLabel="Back to Home" onPress={goHome} scaleTo={0.98} style={styles.back}>
        <Icon name="chevron.left" size={BACK_GLYPH} color={Colors.accent} weight="semibold" />
        <AppText color="accent">Home</AppText>
      </PressableScale>
      <AppText variant="h3" numberOfLines={1} style={styles.navTitle}>
        {collection?.title ?? 'Collection'}
      </AppText>
      {collection ? (
        <PressableScale testID="collection-play-all" accessibilityLabel="Play all" onPress={() => playAll(collection)} scaleTo={0.98} style={styles.playAll}>
          <AppText color="accent" style={styles.playAllText}>
            Play all
          </AppText>
        </PressableScale>
      ) : (
        <View style={styles.playAll} />
      )}
    </View>
  );

  if (!collection) {
    return (
      <Screen testID="collection-screen" tabBar={false}>
        {nav}
        <View testID="collection-missing" style={styles.missing}>
          <AppText variant="h3">No such collection</AppText>
          <AppText color="textDim">Pick one from Home.</AppText>
          <Button label="Home" variant="secondary" onPress={goHome} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen testID="collection-screen" tabBar={false}>
      {nav}
      <View style={styles.grid}>
        {collection.programs.map((program) => (
          <ProgramCard
            key={program.id}
            variant="gallery"
            width={cardWidth}
            testID={`collection-card-${program.id}`}
            lampTestID={`collection-lamp-${program.id}`}
            playTestID={`collection-play-${program.id}`}
            program={program}
            segments={lamp.profile.segments}
            playing={programId === program.id}
            onPress={() => togglePlay(program, programId)}
          />
        ))}
      </View>
      <Button label="Back to Home" variant="ghost" full onPress={goHome} testID="collection-home" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  nav: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: HitTarget + Spacing.sm,
    paddingTop: Spacing.sm,
    gap: Spacing.sm,
  },
  back: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: HitTarget,
    marginLeft: -Spacing.sm,
  },
  navTitle: {
    flex: 2,
    textAlign: 'center',
  },
  playAll: {
    flex: 1,
    alignItems: 'flex-end',
    justifyContent: 'center',
    minHeight: HitTarget,
  },
  playAllText: {
    fontWeight: '600',
  },
  missing: {
    alignItems: 'center',
    gap: Spacing.md,
    paddingVertical: Spacing.xxl,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.md,
  },
});
