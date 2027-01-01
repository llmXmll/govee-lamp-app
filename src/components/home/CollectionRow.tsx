/**
 * "Red collection" (or any collection): the headline with "See all n", then the programs as live
 * tiles in one horizontal row, tour order, the playing one outlined. Tapping a tile plays it;
 * tapping the playing one stops.
 */
import { useIsFocused, useRouter } from 'expo-router';
import { View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useLampProfile } from '@/hooks/useLamp';
import { usePlayerState } from '@/hooks/usePlayer';
import type { Collection } from '@/lib/collections';
import { player } from '@/lib/engine/player';
import type { LightProgram } from '@/lib/engine/program';
import { lamp } from '@/lib/lamp/service';

import { ChipRow } from './LookChip';
import { ProgramCard } from './ProgramCard';
import { SectionTitle } from './SectionTitle';

/** Plays `program`, or stops it when it is the one playing. Cancels a running tour first. */
export function togglePlay(program: LightProgram, playingId: string | null): void {
  lamp.cancelSequence();
  if (playingId === program.id) player.stop();
  else void player.play(program);
}

export function CollectionRow({ collection }: { collection: Collection }) {
  const lampProfile = useLampProfile();
  const router = useRouter();
  const focused = useIsFocused();
  const { programId } = usePlayerState();
  const segments = lampProfile.segments;
  return (
    <View style={{ gap: Spacing.sm }}>
      <SectionTitle
        title={collection.title}
        link={{
          label: `See all ${collection.programs.length}`,
          testID: `home-see-all-${collection.id}`,
          onPress: () => router.push(`/collection/${collection.id}`),
        }}
      />
      <ChipRow testID={`home-${collection.id}-row`}>
        {collection.programs.map((program) => (
          <ProgramCard
            key={program.id}
            testID={`home-program-${program.id}`}
            lampTestID={`home-lamp-${program.id}`}
            program={program}
            segments={segments}
            playing={programId === program.id}
            active={focused}
            onPress={() => togglePlay(program, programId)}
          />
        ))}
      </ChipRow>
    </View>
  );
}
