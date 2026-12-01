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
 * its icon and text: the right slot stays outside it, so a switch or button there is its own
 * element for VoiceOver (and never swallowed by the row).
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
      <View testID={testID} style={styles.row}>
        <View style={styles.main}>{main}</View>
        {right}
      </View>
    );
  }
  return (
    // The whole row takes touches (press spring, light haptic); screen readers get the main part
    // as the button and the right slot as separate elements.
    <PressableScale
      testID={testID}
      accessible={false}
      scaleTo={0.98}
      onPress={onPress}
      onLongPress={onLongPress}
      style={styles.row}>
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityValue={subtitle ? { text: subtitle } : undefined}
        accessibilityActions={onLongPress ? LONG_PRESS : undefined}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName !== 'longpress' || !onLongPress) return;
          haptic('light');
          onLongPress();
        }}
        onAccessibilityTap={
          onPress
            ? () => {
                haptic('light');
                onPress();
              }
            : undefined
        }
        style={styles.main}>
        {main}
      </View>
      {right ?? (onPress ? (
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
      ) : null)}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    minHeight: MIN_HEIGHT,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
  },
  main: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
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
