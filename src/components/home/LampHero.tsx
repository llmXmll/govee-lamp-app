/**
 * The Home hero: the lamp in its corner (RoomLamp lg, full width), lit live from the player's
 * frames or the lamp state, with glass pills for what is playing (top-left) and the segment
 * count (top-right). Re-renders on every frame, so it is its own component.
 */
import { StyleSheet, View } from 'react-native';

import { RoomLamp } from '@/components/lamp/RoomLamp';
import { AppText } from '@/components/ui';
import { Colors, Radius, Spacing } from '@/constants/theme';
import { useLampState } from '@/hooks/useLamp';
import { usePlayerState, usePreviewFrame } from '@/hooks/usePlayer';
import { lamp } from '@/lib/lamp/service';

import { describeLampState } from './describeLamp';

const DOT = 8;
const PILL = 32;

export function LampHero({ testID = 'home-hero' }: { testID?: string }) {
  const { colors, brightness, on } = usePreviewFrame();
  const { program } = usePlayerState();
  const state = useLampState();
  const name = program?.name ?? describeLampState(state);
  const segments = lamp.profile.segments;

  return (
    <View testID={testID} style={styles.hero}>
      <RoomLamp colors={colors} brightness={brightness} on={on} size="lg" />
      <View style={[styles.pill, styles.left]}>
        <View style={[styles.dot, { backgroundColor: program ? Colors.accent : on ? Colors.success : Colors.textFaint }]} />
        <AppText testID="home-program-name" variant="caption" style={styles.pillText} numberOfLines={1}>
          {name}
        </AppText>
      </View>
      <View style={[styles.pill, styles.right]}>
        <AppText testID="home-segments" variant="caption" color="textDim" style={[styles.pillText, styles.tabular]}>
          {`${segments} segments`}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: {
    borderRadius: Radius.lg,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: Colors.roomBackdrop,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  pill: {
    position: 'absolute',
    top: Spacing.md,
    height: PILL,
    maxWidth: '55%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.heroGlass,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.glassEdge,
  },
  left: {
    left: Spacing.md,
  },
  right: {
    right: Spacing.md,
  },
  dot: {
    width: DOT,
    height: DOT,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
  },
  pillText: {
    fontWeight: '600',
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
});
