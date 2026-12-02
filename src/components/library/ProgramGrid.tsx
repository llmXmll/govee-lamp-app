import { StyleSheet, View } from 'react-native';

import { SectionHeader } from '@/components/ui';
import { gridItemWidth, Spacing } from '@/constants/theme';
import type { LightProgram } from '@/lib/engine/program';

import { ProgramCard } from './ProgramCard';

export type ProgramGridProps = {
  title: string;
  hint?: string;
  programs: LightProgram[];
  /** Width of the grid (the screen's content width). */
  width: number;
  segments: number;
  playingId: string | null;
  /** False while the screen is not shown: cards freeze on their stills. */
  active?: boolean;
  onOpen: (program: LightProgram) => void;
  onLongPress?: (program: LightProgram) => void;
  onPlay: (program: LightProgram) => void;
  onStop: () => void;
};

const COLUMNS = 2;
const GAP = Spacing.md;

/** A titled 2-column grid of ProgramCards: equal widths and gaps, a short last row on the leading edge. */
export function ProgramGrid({ title, hint, programs, width, segments, playingId, active = true, onOpen, onLongPress, onPlay, onStop }: ProgramGridProps) {
  const cardWidth = gridItemWidth(width, COLUMNS, GAP);
  if (programs.length === 0) return null;
  return (
    <View>
      <SectionHeader title={title} hint={hint} />
      <View style={styles.grid}>
        {programs.map((program) => (
          <ProgramCard
            key={program.id}
            testID={`program-card-${program.id}`}
            program={program}
            width={cardWidth}
            segments={segments}
            playing={playingId === program.id}
            active={active}
            onPress={() => onOpen(program)}
            onLongPress={onLongPress ? () => onLongPress(program) : undefined}
            onPlay={() => onPlay(program)}
            onStop={onStop}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: GAP,
  },
});
