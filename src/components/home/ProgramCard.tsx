/**
 * A program as a card with its own live RoomLamp (md). `tile`: the Home row's 112-pt card (lamp,
 * name strip, a play badge when it is on the lamp). `gallery`: the collection grid's card (lamp,
 * name, two-line description, a Play / Playing chip). The playing one is outlined in red.
 */
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { RoomLamp } from '@/components/lamp/RoomLamp';
import { AppText, PressableScale, Icon } from '@/components/ui';
import { Colors, HitTarget, Radius, Spacing } from '@/constants/theme';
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
  variant?: 'tile' | 'gallery';
  width?: number;
  style?: StyleProp<ViewStyle>;
  testID: string;
  /** The RoomLamp's testID (its segment labels are `${lampTestID}-seg-<i>`). */
  lampTestID?: string;
  /** Gallery only: the Play chip's testID. */
  playTestID?: string;
};

/** The Home row tile's width; its lamp follows at the md aspect. */
export const TILE_WIDTH = 112;
const NAME_STRIP = 36;
const BADGE = 20;
const BADGE_GLYPH = 10;
const CHIP_HEIGHT = 36;
const CHIP_GLYPH = 12;

export function ProgramCard({ program, segments, playing, active, onPress, variant = 'tile', width, style, testID, lampTestID, playTestID }: ProgramCardProps) {
  const { colors, frame } = useProgramPreview({ program, active, segments });
  const lamp = <RoomLamp testID={lampTestID} colors={colors} brightness={100} on size="md" animatedFrame={frame} />;
  const label = `${program.name}${playing ? ', playing' : ''}`;

  if (variant === 'tile') {
    return (
      <PressableScale
        testID={testID}
        accessibilityLabel={label}
        accessibilityState={{ selected: playing }}
        aria-selected={playing}
        onPress={onPress}
        style={[styles.card, { width: width ?? TILE_WIDTH }, playing && styles.playing, style]}>
        {lamp}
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

  return (
    <View testID={testID} aria-selected={playing} style={[styles.card, width !== undefined ? { width } : null, playing && styles.playing, style]}>
      {lamp}
      <View style={styles.body}>
        <AppText variant="callout" style={styles.galleryName} numberOfLines={1}>
          {program.name}
        </AppText>
        <AppText variant="caption" color="textDim" numberOfLines={2} style={styles.description}>
          {program.description ?? ' '}
        </AppText>
        <PressableScale
          testID={playTestID}
          accessibilityLabel={playing ? `Stop ${program.name}` : `Play ${program.name}`}
          onPress={onPress}
          style={[styles.chip, playing ? styles.chipPlaying : styles.chipIdle]}>
          <Icon name={playing ? 'stop.fill' : 'play.fill'} size={CHIP_GLYPH} color={playing ? Colors.accentText : Colors.accent} />
          <AppText variant="callout" color={playing ? 'accentText' : 'accent'} style={styles.chipLabel}>
            {playing ? 'Playing' : 'Play'}
          </AppText>
        </PressableScale>
      </View>
    </View>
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
  body: {
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  galleryName: {
    fontWeight: '600',
  },
  description: {
    minHeight: 2 * 18,
  },
  chip: {
    height: CHIP_HEIGHT,
    minWidth: HitTarget,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    borderWidth: 1,
  },
  chipIdle: {
    backgroundColor: Colors.accentTint,
    borderColor: Colors.accentEdge,
  },
  chipPlaying: {
    backgroundColor: Colors.accent,
    borderColor: Colors.accent,
  },
  chipLabel: {
    fontWeight: '600',
  },
});
