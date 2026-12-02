/**
 * Keeps a view's content above the iOS keyboard: the bottom padding that lifts it by exactly the
 * part of the view the keyboard covers, measured in window coordinates.
 *
 * KeyboardAvoidingView compares the keyboard with its frame inside its parent, so under a title
 * and a safe area it lifts too little and the composer ends up behind the keyboard. This measures
 * the view where it really is, and follows the keyboard's own animation time.
 */
import { useEffect, useRef, type ComponentRef } from 'react';
import { Keyboard, Platform, type KeyboardEvent, type View } from 'react-native';
import { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

/** Air between the lifted content and the keyboard. */
const KEYBOARD_GAP = 8;
const FALLBACK_MS = 250;

/** How much of a view ending at `bottom` (window y) a keyboard starting at `keyboardTop` covers, plus the gap; 0 when it covers nothing. */
export function keyboardOverlap(bottom: number, keyboardTop: number, gap = KEYBOARD_GAP): number {
  const covered = bottom - keyboardTop;
  return covered > 0 ? Math.round(covered + gap) : 0;
}

export function useKeyboardLift() {
  /** For the plain View that fills the space; `style` goes on an Animated.View filling it. */
  const ref = useRef<ComponentRef<typeof View>>(null);
  const lift = useSharedValue(0);

  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const move = (to: number, e: KeyboardEvent) => {
      lift.set(withTiming(to, { duration: e.duration > 0 ? e.duration : FALLBACK_MS, easing: Easing.bezier(0.17, 0.59, 0.4, 0.77) }));
    };
    const show = Keyboard.addListener('keyboardWillChangeFrame', (e) => {
      const view = ref.current;
      if (!view) return;
      // The padding is inside the view, so its own frame does not move while it is lifted.
      view.measureInWindow((_x, y, _w, height) => move(keyboardOverlap(y + height, e.endCoordinates.screenY), e));
    });
    const hide = Keyboard.addListener('keyboardWillHide', (e) => move(0, e));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [lift]);

  const style = useAnimatedStyle(() => ({ paddingBottom: lift.get() }));
  return { ref, style };
}
