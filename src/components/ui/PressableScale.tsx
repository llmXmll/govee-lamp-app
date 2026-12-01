import { useState, type ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  type AccessibilityRole,
  type Insets,
  type PressableProps,
  type StyleProp,
  type TransformsStyle,
  type ViewStyle,
} from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { HitTarget, Motion, ReducedMotionFadeMs } from '@/constants/theme';
import { haptic as playHaptic, type HapticKind } from '@/lib/haptics';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** Opacity while pressed when Reduce Motion replaces the scale with a fade. */
const REDUCED_MOTION_PRESSED_OPACITY = 0.6;

type Transform = Exclude<TransformsStyle['transform'], string | undefined>;

export type PressableScaleProps = Omit<PressableProps, 'style' | 'children' | 'onPress' | 'onLongPress' | 'disabled' | 'hitSlop'> & {
  onPress?: () => void;
  onLongPress?: () => void;
  /** Played on press and long press (default 'light'); `false` for none. */
  haptic?: HapticKind | false;
  /** Scale while pressed (default 0.96). */
  scaleTo?: number;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  testID?: string;
  accessibilityLabel?: string;
  /** Default 'button'. */
  accessibilityRole?: AccessibilityRole;
  /**
   * Extra touch area. Leave it out and views smaller than 44 x 44 pt get enough to reach it;
   * a value given here is used as is (e.g. stacked lamp segments that must not overlap).
   */
  hitSlop?: Insets;
};

/** Half of what `size` lacks to reach the 44 pt target (0 when unknown or big enough). */
const slopFor = (size: number | undefined) => (size === undefined ? 0 : Math.max(0, (HitTarget - size) / 2));

/**
 * The one tappable (docs/DESIGN.md §1): springs to `scaleTo` on press-in and back on release
 * (Motion.press, on the UI thread), plays a haptic on press, keeps a 44 pt minimum hit area and is a
 * button for screen readers. With Reduce Motion on, it fades instead of scaling.
 */
export function PressableScale({
  onPress,
  onLongPress,
  haptic = 'light',
  scaleTo = 0.96,
  disabled,
  style,
  children,
  accessibilityRole = 'button',
  hitSlop,
  onPressIn,
  onPressOut,
  onLayout,
  ...rest
}: PressableScaleProps) {
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const dim = useSharedValue(0);
  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null);

  const flat = StyleSheet.flatten(style) ?? {};
  const baseTransform: Transform = Array.isArray(flat.transform) ? flat.transform : [];
  const baseOpacity = flat.opacity ?? 1;
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [...baseTransform, { scale: scale.get() }],
    opacity: baseOpacity * (1 - (1 - REDUCED_MOTION_PRESSED_OPACITY) * dim.get()),
  }));

  const width = measured?.width ?? (typeof flat.width === 'number' ? flat.width : undefined);
  const height = measured?.height ?? (typeof flat.height === 'number' ? flat.height : undefined);
  const slop = hitSlop ?? { top: slopFor(height), bottom: slopFor(height), left: slopFor(width), right: slopFor(width) };

  const press = (down: boolean) => {
    // The fade is the Reduce Motion version of the spring: it must run even though the system flag is on.
    if (reduceMotion) dim.set(withTiming(down ? 1 : 0, { duration: ReducedMotionFadeMs, reduceMotion: ReduceMotion.Never }));
    else scale.set(withSpring(down ? scaleTo : 1, Motion.press));
  };
  const withHaptic = (handler?: () => void) =>
    handler &&
    (() => {
      if (haptic) playHaptic(haptic);
      handler();
    });

  return (
    <AnimatedPressable
      {...rest}
      accessibilityRole={accessibilityRole}
      disabled={disabled}
      hitSlop={slop}
      onPress={withHaptic(onPress)}
      onLongPress={withHaptic(onLongPress)}
      onPressIn={(e) => {
        press(true);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        press(false);
        onPressOut?.(e);
      }}
      onLayout={(e) => {
        // Only an automatic hit area needs the size.
        if (!hitSlop) {
          const { width: w, height: h } = e.nativeEvent.layout;
          setMeasured((m) => (m && m.width === w && m.height === h ? m : { width: w, height: h }));
        }
        onLayout?.(e);
      }}
      style={[style, animatedStyle]}>
      {children}
    </AnimatedPressable>
  );
}
