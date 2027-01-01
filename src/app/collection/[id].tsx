/**
 * A collection as a player page (the owner's reference, blended with the grid): a player header
 * for the program on the lamp (or the one picked, or the first), then the setlist as a 2-column
 * grid of cards with a compact Play pill, "How it's made" for that program and a footnote. Previous
 * and next move through the setlist and play; the loop toggle is "Play all" (useTour: stop clears).
 */
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { useTour } from '@/components/collection/useTour';
import { togglePlay } from '@/components/home/CollectionRow';
import { favoriteFor, HowItsMade, neighbour, PlayerHeader, SetlistCard } from '@/components/player';
import { AppText, Button, Screen } from '@/components/ui';
import { gridItemWidth, gutter, MaxContentWidth, Spacing } from '@/constants/theme';
import { useLampProfile } from '@/hooks/useLamp';
import { usePlayerState } from '@/hooks/usePlayer';
import { useProgramPreview } from '@/hooks/useProgramPreview';
import { findCollection, TOUR_STEP_MS, type Collection } from '@/lib/collections';
import { player } from '@/lib/engine/player';
import { haptic } from '@/lib/haptics';
import { newId } from '@/lib/ids';
import { lamp } from '@/lib/lamp/service';
import { shareProgram } from '@/lib/share';
import { useAppStore } from '@/lib/store/store';

/** Stands in for an unknown id so the hooks above the early return keep their order. */
const MISSING: Collection = { id: 'red', name: '', title: '', programs: [] };

export default function CollectionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const collection = findCollection(id) ?? MISSING;
  const goHome = () => (router.canGoBack() ? router.back() : router.replace('/'));
  if (collection === MISSING) {
    return (
      <Screen testID="collection-screen" tabBar={false}>
        <View testID="collection-missing" style={styles.missing}>
          <AppText variant="h3">No such collection</AppText>
          <AppText color="textDim">Pick one from Home.</AppText>
          <Button label="Home" variant="secondary" onPress={goHome} />
        </View>
      </Screen>
    );
  }
  return <CollectionPlayer key={collection.id} collection={collection} onClose={goHome} />;
}

function CollectionPlayer({ collection, onClose }: { collection: Collection; onClose: () => void }) {
  const lampProfile = useLampProfile();
  const router = useRouter();
  const focused = useIsFocused();
  const tour = useTour(collection);
  const { programId, startedAt } = usePlayerState();
  const favorites = useAppStore((s) => s.favorites);
  const addFavorite = useAppStore((s) => s.addFavorite);
  const deleteFavorite = useAppStore((s) => s.deleteFavorite);
  const { width } = useWindowDimensions();
  const inner = Math.min(width, MaxContentWidth) - 2 * gutter(width);
  const cardWidth = gridItemWidth(inner, 2, Spacing.md);
  const segments = lampProfile.segments;

  const onLamp = collection.programs.find((p) => p.id === programId);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const shown = onLamp ?? collection.programs.find((p) => p.id === pickedId) ?? collection.programs[0];
  const playing = onLamp !== undefined;
  const preview = useProgramPreview({ program: shown, active: focused, segments });
  const favorite = favoriteFor(favorites, shown.id);

  const play = (program: typeof shown) => {
    setPickedId(program.id);
    togglePlay(program, null);
  };
  const stop = () => {
    lamp.cancelSequence();
    player.stop();
  };
  const step = (dir: 1 | -1) => {
    const next = neighbour(collection.programs, shown.id, dir);
    if (next) play(next);
  };
  const toggleFavorite = () => {
    if (favorite) deleteFavorite(favorite.id);
    else addFavorite({ id: newId('fav'), name: shown.name, action: { kind: 'runProgram', programId: shown.id }, createdAt: Date.now() });
    haptic('success');
  };

  return (
    <Screen testID="collection-screen" tabBar={false}>
      <PlayerHeader
        testID="collection"
        program={shown}
        preview={preview}
        playing={playing}
        startedAt={playing ? startedAt : null}
        loop={tour.running}
        favorite={favorite !== undefined}
        onPlayPause={() => (playing ? stop() : play(shown))}
        onPrevious={() => step(-1)}
        onNext={() => step(1)}
        onToggleLoop={tour.running ? tour.stop : tour.start}
        onClose={onClose}
        onFavorite={toggleFavorite}
        onShare={() => void shareProgram(shown)}
        onMore={() => router.push(`/program/${shown.id}`)}
        eyebrow={`${collection.title} · ${collection.programs.length} programs`}
        closeLabel="Back to Home"
        loopLabel={tour.running ? 'Stop playing all' : 'Play all'}
      />

      <View style={styles.section}>
        <AppText variant="h2">Setlist</AppText>
        <View style={styles.grid}>
          {collection.programs.map((program) => (
            <SetlistCard
              key={program.id}
              program={program}
              width={cardWidth}
              segments={segments}
              playing={programId === program.id}
              active={focused}
              onPress={() => play(program)}
              onPill={() => (programId === program.id ? stop() : play(program))}
              testID={`collection-card-${program.id}`}
              lampTestID={`collection-lamp-${program.id}`}
              pillTestID={`collection-play-${program.id}`}
            />
          ))}
        </View>
      </View>

      <HowItsMade program={shown} testID="collection-how" />

      <AppText variant="caption" color="textFaint" testID={tour.running ? 'collection-tour-hint' : 'collection-footnote'}>
        {tour.running ? `Playing all · ${Math.round(TOUR_STEP_MS / 1000)} s each` : `The loop button plays the whole ${collection.title}, ${Math.round(TOUR_STEP_MS / 1000)} s each.`}
      </AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  missing: {
    alignItems: 'center',
    gap: Spacing.md,
    paddingVertical: Spacing.xxl,
  },
  section: {
    gap: Spacing.md,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.md,
  },
});
