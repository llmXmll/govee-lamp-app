/**
 * The player page's loop bar: PROGRESS_DASHES dashes, red for the elapsed part of the loop and
 * grey for the rest; every dash lit when `fraction` is null (a native or still program).
 */
import { StyleSheet, View } from 'react-native';

import { Colors, Radius, Spacing } from '@/constants/theme';

import { PROGRESS_DASHES } from './playerLogic';

const DASH_HEIGHT = 4;

export function ProgressBar({ fraction, testID = 'player-progress' }: { fraction: number | null; testID?: string }) {
  const lit = fraction === null ? PROGRESS_DASHES : Math.round(fraction * PROGRESS_DASHES);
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
