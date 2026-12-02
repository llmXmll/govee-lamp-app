/**
 * The player page's head (the owner's reference: the Red collection preview page): an edge-to-edge
 * corner-room render of the program with a close circle at the top-left and a pill of secondary
 * circles (favourite, share, more) at the top-right; the loop bar; the bold title with its one-line
 * description; and the player row: previous, the red play / pause, next, and the loop toggle at the
 * right edge.
 */
import type { ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';

import { RoomLamp } from '@/components/lamp/RoomLamp';
import { AppText, Icon, PressableScale, type IconName } from '@/components/ui';
import { Colors, gutter, HitTarget, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import type { RGB } from '@/lib/color';
import type { LightProgram, ParamValues } from '@/lib/engine/program';

import { CircleButton } from './CircleButton';
import { ProgressBar } from './ProgressBar';

export type PlayerHeaderProps = {
  program: LightProgram;
  preview: { colors: RGB[]; brightness: number; frame?: SharedValue<RGB[]> };
  /** The program is the one on the lamp. */
  playing: boolean;
  /** The player's `startedAt` while this program runs (the loop bar follows it), else null. */
  startedAt: number | null;
  /** The param values the player runs with (the loop length follows them). */
  params?: ParamValues;
  loop: boolean;
  favorite: boolean;
  onPlayPause: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onToggleLoop: () => void;
  onClose: () => void;
  onFavorite: () => void;
  onShare: () => void;
  onMore: () => void;
  /** Shown over the render's bottom-left (the "Now playing · 20 fps" pill). */
  badge?: ReactNode;
  /** A muted line above the title: the collection or setlist this program belongs to. */
  eyebrow?: string;
  testID?: string;
  closeLabel?: string;
  loopLabel?: string;
};

const SECONDARY_GLYPH = 20;

function NavCircle({ icon, label, onPress, testID, active }: { icon: IconName; label: string; onPress: () => void; testID?: string; active?: boolean }) {
  return (
    <PressableScale testID={testID} accessibilityLabel={label} accessibilityState={{ selected: active }} aria-selected={active} onPress={onPress} scaleTo={0.9} style={styles.navCircle}>
      <Icon name={icon} size={SECONDARY_GLYPH} color={active ? Colors.accent : Colors.text} weight="semibold" />
    </PressableScale>
  );
}

export function PlayerHeader(p: PlayerHeaderProps) {
  const { width } = useWindowDimensions();
  const g = gutter(width);
  const bleed = width > MaxContentWidth ? 0 : g;
  const testID = p.testID ?? 'player';
  return (
    <View style={styles.root}>
      <View testID={`${testID}-stage`} style={[styles.stage, { marginHorizontal: -bleed }]}>
        <RoomLamp testID={`${testID}-hero`} colors={p.preview.colors} brightness={p.preview.brightness} on size="stage" animatedFrame={p.preview.frame} />
        <View style={[styles.nav, { left: g, right: g }]}>
          <NavCircle icon="xmark" label={p.closeLabel ?? 'Close'} onPress={p.onClose} testID={`${testID}-close`} />
          <View style={styles.pill}>
            <NavCircle icon={p.favorite ? 'heart.fill' : 'heart'} label={p.favorite ? 'Remove favourite' : 'Save as favourite'} active={p.favorite} onPress={p.onFavorite} testID={`${testID}-favorite`} />
            <NavCircle icon="square.and.arrow.up" label="Share" onPress={p.onShare} testID={`${testID}-share`} />
            <NavCircle icon="ellipsis" label="More" onPress={p.onMore} testID={`${testID}-more`} />
          </View>
        </View>
        {p.badge ? <View style={[styles.badge, { left: g }]}>{p.badge}</View> : null}
      </View>
      <ProgressBar program={p.program} startedAt={p.startedAt} params={p.params} testID={`${testID}-progress`} />
      <View style={styles.titles}>
        {p.eyebrow ? (
          <AppText variant="caption" color="textFaint" numberOfLines={1} style={styles.eyebrow} testID={`${testID}-eyebrow`}>
            {p.eyebrow}
          </AppText>
        ) : null}
        <AppText variant="title" numberOfLines={2} testID={`${testID}-title`}>
          {p.program.name}
        </AppText>
        <AppText color="textDim" numberOfLines={2}>
          {p.program.description ?? ' '}
        </AppText>
      </View>
      <View style={styles.controls}>
        <CircleButton icon="backward.end.fill" label="Previous" onPress={p.onPrevious} testID={`${testID}-previous`} />
        <CircleButton icon={p.playing ? 'pause.fill' : 'play.fill'} label={p.playing ? 'Pause' : 'Play'} primary onPress={p.onPlayPause} testID={p.playing ? `${testID}-stop` : `${testID}-play`} />
        <CircleButton icon="forward.end.fill" label="Next" onPress={p.onNext} testID={`${testID}-next`} />
        <View style={styles.spacer} />
        <CircleButton icon="repeat" label={p.loopLabel ?? (p.loop ? 'Stop looping' : 'Loop')} active={p.loop} onPress={p.onToggleLoop} testID={p.loop ? `${testID}-loop-on` : `${testID}-loop`} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: Spacing.lg,
  },
  stage: {
    overflow: 'hidden',
    backgroundColor: Colors.roomBackdrop,
  },
  nav: {
    position: 'absolute',
    top: Spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  navCircle: {
    width: HitTarget,
    height: HitTarget,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.heroGlass,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.glassEdge,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    padding: Spacing.xs,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.heroGlass,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.glassEdge,
  },
  badge: {
    position: 'absolute',
    bottom: Spacing.md,
  },
  titles: {
    gap: Spacing.xs,
  },
  eyebrow: {
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xl,
  },
  spacer: {
    flex: 1,
  },
});
