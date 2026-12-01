import { SymbolView } from 'expo-symbols';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Colors, Radius, Spacing } from '@/constants/theme';
import { haptic } from '@/lib/haptics';

import { AppText } from './AppText';
import { PressableScale } from './PressableScale';

export type ListRowProps = {
  title: string;
  subtitle?: string;
  /** Emoji or short glyph shown at the left. */
  icon?: string;
  /** Shown at the right (a value, a chip). Pressable rows show a chevron when it is absent. */
  right?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  /** Danger color, for delete-like actions. */
  destructive?: boolean;
  testID?: string;
};

const ICON_BOX = 40;
const CHEVRON = 14;
const MIN_HEIGHT = 56;
const LONG_PRESS = [{ name: 'longpress' }];

/**
 * One row of a list or settings group; a button when it has a press handler. The row's button is
 * its icon, text and chevron; the right slot sits beside it, outside the button, so a switch or
 * button there is its own element for VoiceOver and the keyboard, and pressing it never presses
 * the row (also on web, where a click would otherwise bubble to the row).
 */
export function ListRow({ title, subtitle, icon, right, onPress, onLongPress, destructive, testID }: ListRowProps) {
  const main = (
    <>
      {icon ? (
        <View style={styles.icon}>
          <AppText variant="h3">{icon}</AppText>
        </View>
      ) : null}
      <View style={styles.text}>
        <AppText color={destructive ? 'danger' : 'text'} numberOfLines={1} style={styles.title}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" color="textDim" numberOfLines={2}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
    </>
  );

  if (!onPress && !onLongPress) {
    return (
      <View testID={testID} style={[styles.row, styles.padded]}>
        <View style={styles.main}>{main}</View>
        {right}
      </View>
    );
  }
  return (
    <View style={styles.row}>
      {/* The press area spans the full row height (press spring, light haptic). */}
      <PressableScale
        testID={testID}
        scaleTo={0.98}
        accessibilityLabel={title}
        accessibilityValue={subtitle ? { text: subtitle } : undefined}
        accessibilityActions={onLongPress ? LONG_PRESS : undefined}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName !== 'longpress' || !onLongPress) return;
          haptic('light');
          onLongPress();
        }}
        onPress={onPress}
        onLongPress={onLongPress}
        style={[styles.main, styles.press, right ? styles.pressBeforeRight : styles.pressFull]}>
        {main}
        {!right && onPress ? (
          <SymbolView
            name="chevron.right"
            size={CHEVRON}
            weight="semibold"
            tintColor={Colors.textFaint}
            fallback={
              <AppText variant="h3" color="textFaint" aria-hidden>
                ›
              </AppText>
            }
          />
        ) : null}
      </PressableScale>
      {right ? <View style={styles.right}>{right}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
    minHeight: MIN_HEIGHT,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
  },
  padded: {
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
  },
  main: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  press: {
    paddingLeft: Spacing.lg,
    paddingVertical: Spacing.sm,
  },
  pressFull: {
    paddingRight: Spacing.lg,
  },
  pressBeforeRight: {
    paddingRight: Spacing.md,
  },
  right: {
    justifyContent: 'center',
    paddingRight: Spacing.lg,
  },
  icon: {
    width: ICON_BOX,
    height: ICON_BOX,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surfaceRaised,
  },
  text: {
    flex: 1,
  },
  title: {
    fontWeight: '600',
  },
});
