import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Colors, Radius, Spacing } from '@/constants/theme';

import { AppText } from './AppText';
import { PressableScale } from './PressableScale';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'magic';

export type ButtonProps = {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  /** Short glyph (text) or an element (an SF Symbol) shown before the label. */
  icon?: string | ReactNode;
  loading?: boolean;
  disabled?: boolean;
  full?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  /** Light impact on press (default true). */
  haptic?: boolean;
};

const BG: Record<ButtonVariant, string> = {
  primary: Colors.accent,
  secondary: Colors.surfaceRaised,
  ghost: 'transparent',
  danger: Colors.dangerTint,
  magic: Colors.magic,
};

const FG: Record<ButtonVariant, keyof typeof Colors> = {
  primary: 'accentText',
  secondary: 'text',
  ghost: 'text',
  danger: 'danger',
  magic: 'magicText',
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  loading,
  disabled,
  full,
  style,
  testID,
  haptic = true,
}: ButtonProps) {
  const pad = size === 'sm' ? Spacing.sm : size === 'lg' ? Spacing.lg : Spacing.md;
  return (
    <PressableScale
      testID={testID}
      accessibilityLabel={label}
      aria-busy={loading}
      disabled={disabled || loading}
      haptic={haptic ? 'light' : false}
      onPress={onPress}
      style={[
        styles.base,
        {
          backgroundColor: BG[variant],
          paddingVertical: pad,
          paddingHorizontal: pad + Spacing.sm,
          opacity: disabled ? 0.4 : 1,
          alignSelf: full ? 'stretch' : 'auto',
          borderWidth: variant === 'ghost' ? StyleSheet.hairlineWidth : 0,
          borderColor: Colors.borderStrong,
        },
        style,
      ]}>
      <View style={styles.row}>
        {loading ? (
          <ActivityIndicator color={Colors[FG[variant]]} />
        ) : (
          <>
            {typeof icon === 'string' ? <AppText variant={size === 'lg' ? 'h3' : 'body'}>{icon}</AppText> : (icon ?? null)}
            <AppText variant={size === 'sm' ? 'caption' : size === 'lg' ? 'h3' : 'body'} color={FG[variant]} style={styles.label}>
              {label}
            </AppText>
          </>
        )}
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  label: {
    fontWeight: '700',
  },
});
