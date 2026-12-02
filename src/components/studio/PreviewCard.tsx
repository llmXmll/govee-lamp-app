import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';

import { RoomLamp } from '@/components/lamp/RoomLamp';
import { AppText } from '@/components/ui/AppText';
import { Colors, Radius, Spacing } from '@/constants/theme';
import type { RGB } from '@/lib/color';

export type PreviewCardProps = {
  colors: RGB[];
  brightness: number;
  on: boolean;
  /** A local or player frame stream applied on the UI thread. */
  animatedFrame?: SharedValue<RGB[]>;
  name: string;
  description?: string;
  /** The glass tag at the top right ("Playing · 20 fps"). */
  tag: string;
  /** A red dot before the tag (something is playing). */
  live?: boolean;
  /** The RoomLamp's testID (its segment labels are `${testID}-seg-<i>`); default "lamp-preview". */
  testID?: string;
};

const SCRIM_HEIGHT = 120;
const DOT = 8;
const TAG_HEIGHT = 28;
const SCRIM: [string, string] = [Colors.scrimTop, Colors.scrimBottom];

/**
 * The Studio preview (mockup): the corner-room lamp filling a card, a scrim over its bottom edge with
 * the program's name and one line about it, and a glass tag at the top right.
 */
export function PreviewCard({ colors, brightness, on, animatedFrame, name, description, tag, live, testID }: PreviewCardProps) {
  return (
    <View style={styles.card} testID={`${testID ?? 'lamp-preview'}-card`}>
      <RoomLamp colors={colors} brightness={brightness} on={on} size="md" exposure="stage" animatedFrame={animatedFrame} testID={testID} />
      <LinearGradient pointerEvents="none" colors={SCRIM} style={styles.scrim} />
      <View pointerEvents="none" style={styles.meta}>
        <AppText variant="h2" numberOfLines={1}>
          {name}
        </AppText>
        {description ? (
          <AppText variant="caption" color="textDim" numberOfLines={2}>
            {description}
          </AppText>
        ) : null}
      </View>
      <View pointerEvents="none" style={styles.tag}>
        {live ? <View style={styles.dot} /> : null}
        <AppText variant="caption" style={styles.tagText}>
          {tag}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Radius.lg,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: Colors.roomBackdrop,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  scrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: SCRIM_HEIGHT,
  },
  meta: {
    position: 'absolute',
    left: Spacing.lg,
    right: Spacing.lg,
    bottom: Spacing.md,
    gap: Spacing.xs,
  },
  tag: {
    position: 'absolute',
    right: Spacing.md,
    top: Spacing.md,
    height: TAG_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.heroGlass,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.glassEdge,
  },
  tagText: {
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  dot: {
    width: DOT,
    height: DOT,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.accent,
  },
});
