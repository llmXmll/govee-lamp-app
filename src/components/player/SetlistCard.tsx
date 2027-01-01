/**
 * A program in a setlist: its live RoomLamp (md), the name and a one-line subtitle ("Music mode",
 * "Animated", "Still"); the one on the lamp is outlined red with a red "Playing" subtitle. With
 * `onPill`, a compact Play / Stop pill sits under the text (the collection grid); without, tapping
 * the card plays (the program screen's row).
 */
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import { RoomLamp } from '@/components/lamp/RoomLamp';
import { AppText, Icon, PressableScale } from '@/components/ui';
import { Colors, HitTarget, Radius, Spacing } from '@/constants/theme';
import { useInViewport } from '@/hooks/useInViewport';
import { useProgramPreview } from '@/hooks/useProgramPreview';
import type { LightProgram } from '@/lib/engine/program';

import { kindLabel } from './playerLogic';

export type SetlistCardProps = {
  program: LightProgram;
  width: number;
  segments: number;
  playing: boolean;
  /** True while the card's screen is on view: its lamp animates only then. */
  active: boolean;
  /** Tap on the card. */
  onPress: () => void;
  /** With a compact pill: its tap (play, or stop when playing). */
  onPill?: () => void;
  testID: string;
  lampTestID?: string;
  pillTestID?: string;
};

const PILL_HEIGHT = 32;
const PILL_GLYPH = 11;
const PLAYING_BORDER = 2;
/** The 32 pt pill reaches the 44 pt target without covering the name row above it. */
const PILL_HIT_SLOP = { top: (HitTarget - PILL_HEIGHT) / 2, bottom: (HitTarget - PILL_HEIGHT) / 2, left: 0, right: 0 };

/** Memoised: the collection grid holds a dozen of these and the screen re-renders on player state. */
export const SetlistCard = memo(function SetlistCard({ program, width, segments, playing, active, onPress, onPill, testID, lampTestID, pillTestID }: SetlistCardProps) {
  const viewport = useInViewport();
  const preview = useProgramPreview({ program, active: active && viewport.inView, segments });
  return (
    <PressableScale
      testID={testID}
      accessibilityLabel={`${program.name}${playing ? ', playing' : ''}`}
      accessibilityState={{ selected: playing }}
      aria-selected={playing}
      onPress={onPress}
      scaleTo={0.97}
      style={[styles.card, { width }, playing && styles.playing]}>
      <View ref={viewport.ref} onLayout={viewport.onLayout} collapsable={false}>
        <RoomLamp testID={lampTestID} colors={preview.colors} brightness={preview.brightness} on size="md" animatedFrame={preview.frame} />
      </View>
      <View style={styles.body}>
        <AppText variant="callout" numberOfLines={2} style={styles.name}>
          {program.name}
        </AppText>
        <AppText variant="caption" color={playing ? 'accent' : 'textDim'} numberOfLines={1} style={playing && styles.playingLabel}>
          {playing ? 'Playing' : kindLabel(program)}
        </AppText>
        {onPill ? (
          <PressableScale
            testID={pillTestID}
            accessibilityLabel={playing ? `Stop ${program.name}` : `Play ${program.name}`}
            onPress={onPill}
            hitSlop={PILL_HIT_SLOP}
            style={[styles.pill, playing ? styles.pillPlaying : styles.pillIdle]}>
            <Icon name={playing ? 'stop.fill' : 'play.fill'} size={PILL_GLYPH} color={playing ? Colors.accentText : Colors.accent} />
            <AppText variant="caption" color={playing ? 'accentText' : 'accent'} style={styles.pillLabel}>
              {playing ? 'Stop' : 'Play'}
            </AppText>
          </PressableScale>
        ) : null}
      </View>
    </PressableScale>
  );
});

const styles = StyleSheet.create({
  card: {
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    overflow: 'hidden',
  },
  playing: {
    borderWidth: PLAYING_BORDER,
    borderColor: Colors.accent,
  },
  body: {
    padding: Spacing.md,
    gap: Spacing.xs,
  },
  name: {
    fontWeight: '600',
  },
  playingLabel: {
    fontWeight: '600',
  },
  pill: {
    marginTop: Spacing.xs,
    height: PILL_HEIGHT,
    minWidth: HitTarget,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    borderWidth: 1,
  },
  pillIdle: {
    backgroundColor: Colors.accentTint,
    borderColor: Colors.accentEdge,
  },
  pillPlaying: {
    backgroundColor: Colors.accent,
    borderColor: Colors.accent,
  },
  pillLabel: {
    fontWeight: '600',
  },
});
