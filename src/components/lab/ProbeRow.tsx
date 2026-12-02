/**
 * One Lamp Lab probe row (the mockup's `.probe`): a 10 pt status dot, the title with an optional
 * subtitle, and the result right-aligned in tabular numerals; a row that needs a look carries a
 * note under it saying why. Dots: white passed, amber check this, red failed. A running row's dot pulses with
 * Motion.gentle (a fade under Reduce Motion). Tappable rows re-run just that probe.
 */
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { cancelAnimation, ReduceMotion, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withSequence, withSpring, withTiming } from 'react-native-reanimated';

import { AppText, PressableScale } from '@/components/ui';
import { Colors, HitTarget, Motion, Radius, ReducedMotionFadeMs, Spacing } from '@/constants/theme';
import type { LampLabProbeId } from '@/lib/store/types';

import type { ProbeRowStatus } from './labLogic';

export type ProbeRowProps = {
  id: LampLabProbeId;
  title: string;
  subtitle?: string;
  status: ProbeRowStatus;
  /** The summary (or the live step while running); null shows nothing. */
  result: string | null;
  /** Why the row is amber or red, under the row; null shows nothing. */
  note?: string | null;
  onPress?: () => void;
  /** No separator above (the first row of the list). */
  first?: boolean;
  testID?: string;
};

const DOT = 10;
/** The separator starts after the dot: row padding + dot + gap. */
const SEPARATOR_INSET = Spacing.md + DOT + Spacing.md;
const PULSE_LOW = 0.35;

const DOT_COLOR: Record<ProbeRowStatus, string> = {
  ok: Colors.text,
  warn: Colors.warning,
  fail: Colors.accent,
  running: Colors.accent,
  skipped: Colors.textFaint,
  wait: Colors.textFaint,
};

export function ProbeRow({ id, title, subtitle, status, result, note, onPress, first, testID }: ProbeRowProps) {
  const prefix = testID ?? `lab-row-${id}`;
  const reduceMotion = useReducedMotion();
  const pulse = useSharedValue(1);

  useEffect(() => {
    if (status !== 'running') {
      cancelAnimation(pulse);
      pulse.set(1);
      return;
    }
    if (reduceMotion) {
      pulse.set(0);
      pulse.set(withTiming(1, { duration: ReducedMotionFadeMs, reduceMotion: ReduceMotion.Never }));
      return;
    }
    pulse.set(withRepeat(withSequence(withSpring(PULSE_LOW, Motion.gentle), withSpring(1, Motion.gentle)), -1, false));
    return () => cancelAnimation(pulse);
  }, [status, reduceMotion, pulse]);

  const dotStyle = useAnimatedStyle(() => ({ opacity: pulse.get() }));
  const dim = status === 'wait' || status === 'skipped';

  const content = (
    <>
      <Animated.View testID={`${prefix}-dot`} style={[styles.dot, { backgroundColor: DOT_COLOR[status] }, status === 'running' ? styles.glow : null, dotStyle]} />
      <View style={styles.text}>
        <AppText numberOfLines={1} style={styles.title}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText color="textDim" numberOfLines={1} style={styles.subtitle}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {result ? (
        <AppText testID={`${prefix}-result`} color={dim ? 'textDim' : 'text'} numberOfLines={1} style={styles.result}>
          {result}
        </AppText>
      ) : null}
    </>
  );

  return (
    <View style={styles.wrap}>
      {first ? null : <View style={styles.separator} />}
      {onPress ? (
        <PressableScale testID={prefix} accessibilityLabel={title} accessibilityValue={result ? { text: result } : undefined} scaleTo={0.98} onPress={onPress} style={styles.row}>
          {content}
        </PressableScale>
      ) : (
        <View testID={prefix} style={styles.row}>
          {content}
        </View>
      )}
      {note ? (
        <AppText testID={`${prefix}-note`} color="textDim" style={styles.note}>
          {note}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'relative',
  },
  separator: {
    position: 'absolute',
    top: 0,
    left: SEPARATOR_INSET,
    right: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: Colors.border,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    minHeight: HitTarget,
    paddingHorizontal: Spacing.md,
  },
  dot: {
    width: DOT,
    height: DOT,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
  },
  glow: {
    shadowColor: Colors.accentGlow,
    shadowOpacity: 1,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 0 },
  },
  text: {
    flex: 1,
    justifyContent: 'center',
  },
  title: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 16,
  },
  note: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: -Spacing.xs,
    paddingLeft: SEPARATOR_INSET,
    paddingRight: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  result: {
    fontSize: 15,
    lineHeight: 20,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    flexShrink: 1,
  },
});
