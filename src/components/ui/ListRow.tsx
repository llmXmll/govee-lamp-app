import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Colors, Radius, Spacing } from '@/constants/theme';

import { AppText } from './AppText';
import { tapHaptic } from './Button';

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

/** Wraps a handler so it gives haptic feedback first. */
const withHaptic = (handler?: () => void) =>
  handler &&
  (() => {
    tapHaptic();
    handler();
  });

/** One row of a list or settings group; a button when it has a press handler. */
export function ListRow({ title, subtitle, icon, right, onPress, onLongPress, destructive, testID }: ListRowProps) {
  const content = (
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
      {right ?? (onPress ? <AppText variant="h3" color="textFaint">›</AppText> : null)}
    </>
  );

  if (!onPress && !onLongPress) {
    return (
      <View testID={testID} style={styles.row}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityValue={subtitle ? { text: subtitle } : undefined}
      onPress={withHaptic(onPress)}
      onLongPress={withHaptic(onLongPress)}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}>
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    minHeight: 56,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.md,
  },
  pressed: {
    backgroundColor: Colors.surfacePressed,
  },
  icon: {
    width: 40,
    height: 40,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surfaceRaised,
  },
  text: {
    flex: 1,
    gap: Spacing.xxs,
  },
  title: {
    fontWeight: '600',
  },
});
