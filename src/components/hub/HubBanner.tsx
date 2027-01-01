/**
 * "Reconnecting to the lamp hub": the calm banner under a tab screen's title while the hub is lost
 * (Screen shows it and dims what is below). It springs in from above while its place opens, keeps
 * its spinner turning, and leaves on a short ease-in when the hub answers (the mockup's .hubbanner).
 */
import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withSpring, withTiming } from 'react-native-reanimated';

import { AppText } from '@/components/ui/AppText';
import { Colors, Motion, Radius, Spacing } from '@/constants/theme';

export const BANNER_COPY = 'Reconnecting to the lamp hub';
export const BANNER_EXIT_MS = 250;
const HEIGHT = 56;
const SPINNER = 20;
const SPINNER_LINE = 2.5;
const SPIN_MS = 900;
/** It starts this far above its place, a little smaller (the mockup's first keyframe). */
const RISE = 28;
const SMALL = 0.94;
const EXIT = { duration: BANNER_EXIT_MS, easing: Easing.bezier(0.4, 0, 1, 1) };

export type HubBannerProps = {
  visible: boolean;
  /** The gap the parent puts after each child: taken back while the banner's place is closed. */
  gap?: number;
  testID?: string;
};

export function HubBanner({ visible, gap = Spacing.lg, testID = 'hub-banner' }: HubBannerProps) {
  const [mounted, setMounted] = useState(visible);
  /** The banner itself: bouncy in, ease out. */
  const shown = useSharedValue(visible ? 1 : 0);
  /** Its place in the layout: opens without overshoot, so what is below never bounces. */
  const room = useSharedValue(visible ? 1 : 0);
  const turn = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      shown.set(withSpring(1, Motion.bouncy));
      room.set(withSpring(1, Motion.gentle));
      return;
    }
    shown.set(withTiming(0, EXIT));
    room.set(withTiming(0, EXIT));
    const done = setTimeout(() => setMounted(false), BANNER_EXIT_MS);
    return () => clearTimeout(done);
  }, [visible, shown, room]);

  useEffect(() => {
    if (!mounted) return;
    turn.set(0);
    turn.set(withRepeat(withTiming(360, { duration: SPIN_MS, easing: Easing.linear }), -1));
  }, [mounted, turn]);

  const place = useAnimatedStyle(() => {
    const r = Math.min(1, Math.max(0, room.get()));
    const closed = r - 1;
    return { height: HEIGHT * r, marginBottom: gap * closed };
  });
  const motion = useAnimatedStyle(() => {
    const p = shown.get();
    return { opacity: Math.min(1, Math.max(0, p)), transform: [{ translateY: (p - 1) * RISE }, { scale: SMALL + (1 - SMALL) * p }] };
  });
  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get()}deg` }] }));

  if (!mounted) return null;
  return (
    <Animated.View style={place}>
      <Animated.View testID={testID} accessible accessibilityRole="alert" accessibilityLiveRegion="polite" accessibilityLabel={BANNER_COPY} style={[styles.banner, motion]}>
        <Animated.View style={[styles.spinner, spin]} />
        <AppText variant="h3" numberOfLines={1} style={styles.text}>
          {BANNER_COPY}
        </AppText>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  banner: {
    height: HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    backgroundColor: Colors.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.borderStrong,
    shadowColor: Colors.background,
    shadowOpacity: 0.9,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 16 },
  },
  spinner: {
    width: SPINNER,
    height: SPINNER,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    borderWidth: SPINNER_LINE,
    borderColor: Colors.spinnerTrack,
    borderTopColor: Colors.text,
  },
  text: {
    flexShrink: 1,
  },
});
