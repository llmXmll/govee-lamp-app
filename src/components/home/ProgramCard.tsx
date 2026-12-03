/**
 * A program as the Home row's 112-pt tile with its own live RoomLamp (md): lamp, name strip, a
 * play badge when it is on the lamp. The playing one is outlined in red. (The collection grid and
 * the program screen use components/player/SetlistCard.)
 */
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { RoomLamp } from '@/components/lamp/RoomLamp';
import { AppText, PressableScale, Icon } from '@/components/ui';
import { Colors, Radius, Spacing } from '@/constants/theme';
import { useInViewport } from '@/hooks/useInViewport';
import { useProgramPreview } from '@/hooks/useProgramPreview';
import type { LightProgram } from '@/lib/engine/program';

export type ProgramCardProps = {
  program: LightProgram;
  /** lamp.profile.segments */
  segments: number;
  playing: boolean;
  /** True while the card's screen is on view (`useIsFocused()`): its lamp animates only then. */
  active: boolean;
  onPress: () => void;
  width?: number;
  style?: StyleProp<ViewStyle>;
  testID: string;
  /** The RoomLamp's testID (its segment labels are `${lampTestID}-seg-<i>`). */
  lampTestID?: string;
};

/** The Home row tile's width; its lamp follows at the md aspect. */
export const TILE_WIDTH = 112;
const NAME_STRIP = 36;
const BADGE = 20;
const BADGE_GLYPH = 10;

export function ProgramCard({ program, segments, playing, active, onPress, width, style, testID, lampTestID }: ProgramCardProps) {
  const viewport = useInViewport();
  const { colors, frame } = useProgramPreview({ program, active: active && viewport.inView, segments });
  return (
    <PressableScale
      testID={testID}
      accessibilityLabel={`${program.name}${playing ? ', playing' : ''}`}
      accessibilityState={{ selected: playing }}
      aria-selected={playing}
      onPress={onPress}
      style={[styles.card, { width: width ?? TILE_WIDTH }, playing && styles.playing, style]}>
      <View ref={viewport.ref} onLayout={viewport.onLayout} collapsable={false}>
        <RoomLamp testID={lampTestID} colors={colors} brightness={100} on size="md" animatedFrame={frame} />
      </View>
      {playing ? (
        <View style={styles.badge}>
          <Icon name="play.fill" size={BADGE_GLYPH} color={Colors.accentText} />
        </View>
      ) : null}
      <View style={styles.nameStrip}>
        <AppText variant="caption" style={styles.name} numberOfLines={1}>
          {program.name}
        </AppText>
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    overflow: 'hidden',
    shadowColor: Colors.accentGlow,
    shadowOffset: { width: 0, height: 8 },
    shadowRadius: 12,
    shadowOpacity: 0,
  },
  playing: {
    borderWidth: 1,
    borderColor: Colors.accentEdge,
    shadowOpacity: 1,
  },
  badge: {
    position: 'absolute',
    top: Spacing.sm,
    right: Spacing.sm,
    width: BADGE,
    height: BADGE,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nameStrip: {
    height: NAME_STRIP,
    paddingHorizontal: Spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
  },
  name: {
    fontWeight: '600',
  },
});
