/**
 * Temporary dev route (Task 11a): RoomLamp at every size with the Stacked Reds colours, for the web
 * e2e (e2e/roomlamp.e2e.mjs) and the by-eye comparison with docs/design/mockup.html. Task 11 removes
 * it once Home shows the lamp.
 */
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { RoomLamp } from '@/components/lamp/RoomLamp';
import { AppText, Screen } from '@/components/ui';
import { Colors, gridItemWidth, gutter, Radius, Spacing } from '@/constants/theme';
import { defaultParamValues } from '@/lib/engine/normalize';
import { RED_COLLECTION } from '@/lib/engine/redCollection';
import { renderFrame } from '@/lib/engine/render';

const stackedReds = RED_COLLECTION.find((p) => p.id === 'builtin-red-stacked-reds')!;
const colors = renderFrame(stackedReds, 0, defaultParamValues(stackedReds), 15).colors;

export default function DevRoomLamp() {
  const { width } = useWindowDimensions();
  const cardWidth = gridItemWidth(Math.min(width, 393) - 2 * gutter(width), 2, Spacing.md);
  return (
    <Screen title="RoomLamp" tabBar={false} testID="dev-roomlamp">
      <View style={styles.hero}>
        <RoomLamp testID="roomlamp-hero" colors={colors} brightness={100} on size="lg" />
      </View>
      <AppText variant="caption" color="textDim" style={styles.label}>
        Cards (md), thumb exposure
      </AppText>
      <View style={styles.row}>
        <View style={[styles.card, { width: cardWidth }]}>
          <RoomLamp testID="roomlamp-card-a" colors={colors} brightness={100} on size="md" />
        </View>
        <View style={[styles.card, { width: cardWidth }]}>
          <RoomLamp testID="roomlamp-off" colors={colors} brightness={100} on={false} size="md" />
        </View>
      </View>
      <AppText variant="caption" color="textDim" style={styles.label}>
        Chip (sm)
      </AppText>
      <View style={styles.chip}>
        <RoomLamp testID="roomlamp-chip" colors={colors} brightness={100} on size="sm" />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: {
    borderRadius: Radius.lg,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: Colors.roomBackdrop,
  },
  label: {
    marginTop: Spacing.lg,
    marginBottom: Spacing.sm,
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  card: {
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: Colors.surface,
  },
  chip: {
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    overflow: 'hidden',
    alignSelf: 'flex-start',
  },
});
