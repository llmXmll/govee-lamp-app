/**
 * The player page's loop bar: PROGRESS_DASHES dashes, red for the elapsed part of the loop and
 * grey for the rest; every dash lit when the program has no loop to show (a native or still
 * program, nothing started). It keeps its own 4 Hz clock (useLoopProgress), so a running loop
 * re-renders this bar alone, not the screen around it. The first dash lights the moment a loop
 * starts (ceil), so a just-pressed play never shows an all-grey bar.
 */
import { StyleSheet, View } from 'react-native';

import { Colors, Radius, Spacing } from '@/constants/theme';
import type { ParamValues, ProgramSpec } from '@/lib/engine/program';

import { PROGRESS_DASHES } from './playerLogic';
import { useLoopProgress } from './useLoopProgress';

const DASH_HEIGHT = 4;

export type ProgressBarProps = {
  program: ProgramSpec;
  /** The player's `startedAt` while this program runs on the lamp, else null. */
  startedAt: number | null;
  /** The param values the player runs with (default: the program's own). */
  params?: ParamValues;
  testID?: string;
};

/** Dashes lit for a loop position: at least one once the loop runs, all of them when there is no loop. */
export function litDashes(fraction: number | null): number {
  if (fraction === null) return PROGRESS_DASHES;
  return Math.min(PROGRESS_DASHES, Math.max(1, Math.ceil(fraction * PROGRESS_DASHES)));
}

export function ProgressBar({ program, startedAt, params, testID = 'player-progress' }: ProgressBarProps) {
  const fraction = useLoopProgress(program, startedAt, params);
  const lit = litDashes(fraction);
  return (
    <View
      testID={testID}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: PROGRESS_DASHES, now: lit }}
      aria-valuenow={lit}
      style={styles.row}>
      {Array.from({ length: PROGRESS_DASHES }, (_, i) => (
        <View key={i} style={[styles.dash, i < lit ? styles.lit : styles.rest]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  dash: {
    flex: 1,
    height: DASH_HEIGHT,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
  },
  lit: {
    backgroundColor: Colors.accent,
  },
  rest: {
    backgroundColor: Colors.borderStrong,
  },
});
