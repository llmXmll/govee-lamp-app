/** "Now playing · <name>" with a Stop button; nothing when no program is on the lamp. */
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { AppText, PressableScale, Icon } from '@/components/ui';
import { Colors, HitTarget, Radius, Spacing } from '@/constants/theme';
import { usePlayerState } from '@/hooks/usePlayer';
import { player } from '@/lib/engine/player';
import { lamp } from '@/lib/lamp/service';

const GLYPH = 12;

export function NowPlaying() {
  const { program } = usePlayerState();
  if (!program) return null;
  return (
    <Animated.View entering={FadeIn} exiting={FadeOut} testID="home-now-playing" style={styles.row}>
      <View style={styles.dot} />
      <AppText variant="caption" color="textDim" style={styles.label} numberOfLines={1}>
        Now playing
      </AppText>
      <AppText variant="callout" style={styles.name} numberOfLines={1}>
        {program.name}
      </AppText>
      <PressableScale
        testID="home-stop"
        accessibilityLabel="Stop"
        onPress={() => {
          lamp.cancelSequence();
          player.stop();
        }}
        style={styles.stop}>
        <Icon name="stop.fill" size={GLYPH} color={Colors.text} />
        <AppText variant="caption" style={styles.stopText}>
          Stop
        </AppText>
      </PressableScale>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    minHeight: HitTarget,
    paddingLeft: Spacing.lg,
    paddingRight: Spacing.xs,
    paddingVertical: Spacing.xs,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    backgroundColor: Colors.accentTint,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.accentEdge,
  },
  dot: {
    width: Spacing.sm,
    height: Spacing.sm,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.accent,
  },
  label: {
    fontWeight: '600',
  },
  name: {
    flex: 1,
    fontWeight: '600',
  },
  stop: {
    minHeight: HitTarget - Spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.surfaceRaised,
  },
  stopText: {
    fontWeight: '600',
  },
});
