import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import { RoomLamp } from '@/components/lamp/RoomLamp';
import { AppText, PressableScale } from '@/components/ui';
import { Colors, Radius, Spacing, Type } from '@/constants/theme';
import { useInViewport } from '@/hooks/useInViewport';
import { useProgramPreview } from '@/hooks/useProgramPreview';
import type { LightProgram } from '@/lib/engine/program';

import { Icon } from './Icon';

export type ProgramCardProps = {
  program: LightProgram;
  /** Column width from gridItemWidth. */
  width: number;
  segments: number;
  /** This program is the one on the lamp: red outline, solid "Playing" chip. */
  playing: boolean;
  /** False while the screen is not shown: the preview freezes on its still (default true). */
  active?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
  onPlay: () => void;
  onStop: () => void;
  /** Card testID; the play chip is `${testID}-play`. */
  testID?: string;
};

const CHIP_HEIGHT = 36;
const CHIP_ICON = 11;
const PLAYING_BORDER = 1.5;
/** The description keeps two lines of space so every card in a row is the same height. */
const DESCRIPTION_LINES = 2;

/**
 * The mockup's gallery card (md): a live RoomLamp, the name, a two-line description and a Play chip.
 * Tap the card for the program's detail; tap the chip to play or stop it. No emoji.
 */
export const ProgramCard = memo(function ProgramCard({ program, width, segments, playing, active = true, onPress, onLongPress, onPlay, onStop, testID }: ProgramCardProps) {
  const viewport = useInViewport();
  const preview = useProgramPreview({ program, active: active && viewport.inView, segments });
  return (
    <PressableScale
      testID={testID}
      accessibilityLabel={program.name}
      scaleTo={0.97}
      onPress={onPress}
      onLongPress={onLongPress}
      style={[styles.card, { width }, playing ? styles.cardPlaying : null]}>
      <View ref={viewport.ref} onLayout={viewport.onLayout} collapsable={false}>
        <RoomLamp
          testID={testID ? `${testID}-lamp` : undefined}
          colors={preview.colors}
          brightness={preview.brightness}
          on
          size="md"
          animatedFrame={preview.frame}
        />
      </View>
      <View style={styles.body}>
        <AppText variant="callout" numberOfLines={1} style={styles.name}>
          {program.name}
        </AppText>
        <AppText variant="caption" color="textDim" numberOfLines={DESCRIPTION_LINES} style={styles.description}>
          {program.description ?? ''}
        </AppText>
        <PressableScale
          testID={testID ? `${testID}-play` : undefined}
          accessibilityLabel={playing ? `Stop ${program.name}` : `Play ${program.name}`}
          onPress={playing ? onStop : onPlay}
          style={[styles.chip, playing ? styles.chipPlaying : null]}>
          <Icon name={playing ? 'stop' : 'play'} size={CHIP_ICON} color={playing ? 'accentText' : 'accent'} weight="bold" />
          <AppText variant="callout" color={playing ? 'accentText' : 'accent'} style={styles.chipLabel}>
            {playing ? 'Playing' : 'Play'}
          </AppText>
        </PressableScale>
      </View>
    </PressableScale>
  );
});

const styles = StyleSheet.create({
  card: {
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  cardPlaying: {
    borderWidth: PLAYING_BORDER,
    borderColor: Colors.accent,
    shadowColor: Colors.accent,
    shadowOpacity: 0.35,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  body: {
    padding: Spacing.md,
    gap: Spacing.xs,
  },
  name: {
    fontWeight: '600',
  },
  description: {
    minHeight: Type.caption.lineHeight * DESCRIPTION_LINES,
    marginBottom: Spacing.xs,
  },
  chip: {
    height: CHIP_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.accentTint,
    borderWidth: StyleSheet.hairlineWidth,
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
