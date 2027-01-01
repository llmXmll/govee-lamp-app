/**
 * The activity toast (hub): when someone else changes the lamp, "Rahul played Blood Moon" drops in
 * from above on the bouncy spring, stays 3 seconds and leaves on a short ease-in (the mockup's
 * .toast keyframes). The motion runs on the UI thread; a newer line replaces the one showing and
 * gets its own 3 seconds. It floats over the tabs and never takes a touch.
 */
import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View, type ViewStyle } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/AppText';
import { Colors, gutter, Motion, Radius, Spacing } from '@/constants/theme';
import { onHubActivity, type HubActivity } from '@/lib/hub/session';

import { Avatar, personColor } from './Avatar';

/** How long a line stays. */
export const TOAST_MS = 3000;
export const TOAST_EXIT_MS = 250;
const HEIGHT = 44;
/** Where it rests under the top safe area: just under a tab screen's title, over the top of the Home hero. */
const TOP = 96;
/** It starts this far above its place, a little smaller (the mockup's first keyframe). */
const DROP = 104;
const SMALL = 0.92;
const EXIT = Easing.bezier(0.4, 0, 1, 1);

const GLASS = Platform.select<ViewStyle>({ web: { backdropFilter: 'blur(24px) saturate(1.4)' } as ViewStyle, default: {} });

export type ActivityToastProps = {
  /** Names of the people here, for the avatar's colour. */
  names: readonly string[];
  /** Where the lines come from (tests); the hub session by default. */
  subscribe?: (fn: (a: HubActivity) => void) => () => void;
};

export function ActivityToast({ names, subscribe = onHubActivity }: ActivityToastProps) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [line, setLine] = useState<HubActivity | null>(null);
  const shown = useSharedValue(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    const clear = () => {
      timers.current.forEach(clearTimeout);
      timers.current = [];
    };
    const off = subscribe((activity) => {
      clear();
      setLine(activity);
      shown.set(withSpring(1, Motion.bouncy));
      timers.current = [
        setTimeout(() => shown.set(withTiming(0, { duration: TOAST_EXIT_MS, easing: EXIT })), TOAST_MS),
        setTimeout(() => setLine(null), TOAST_MS + TOAST_EXIT_MS),
      ];
    });
    return () => {
      off();
      clear();
    };
  }, [subscribe, shown]);

  const motion = useAnimatedStyle(() => {
    const p = shown.get();
    return { opacity: Math.min(1, Math.max(0, p)), transform: [{ translateY: (p - 1) * DROP }, { scale: SMALL + (1 - SMALL) * p }] };
  });

  if (!line) return null;
  return (
    <View pointerEvents="none" style={[styles.host, { top: insets.top + TOP, paddingHorizontal: gutter(width) }]}>
      <Animated.View testID="activity-toast" accessible accessibilityRole="alert" accessibilityLiveRegion="polite" accessibilityLabel={`${line.who} ${line.what}`} style={[styles.toast, GLASS, motion]}>
        <Avatar name={line.who} color={personColor(line.who, names)} size={28} />
        <AppText numberOfLines={1} style={styles.text}>
          <AppText style={styles.who}>{line.who}</AppText>
          {` ${line.what}`}
        </AppText>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  toast: {
    maxWidth: '100%',
    height: HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingLeft: Spacing.sm,
    paddingRight: Spacing.lg,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.toastGlass,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.toastEdge,
    shadowColor: Colors.background,
    shadowOpacity: 0.85,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 12 },
  },
  text: {
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '500',
    color: Colors.toastText,
  },
  who: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: Colors.accentText,
  },
});
