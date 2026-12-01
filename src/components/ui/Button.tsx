import * as Haptics from 'expo-haptics';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Colors, Radius, Spacing } from '@/constants/theme';

import { AppText } from './AppText';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'magic';

export type ButtonProps = {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  /** Emoji or short glyph shown before the label. */
  icon?: string;
  loading?: boolean;
  disabled?: boolean;
  full?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  haptic?: boolean;
};

const BG: Record<ButtonVariant, string> = {
  primary: Colors.accent,
  secondary: Colors.surfaceRaised,
  ghost: 'transparent',
  danger: 'rgba(255,69,58,0.16)',
  magic: Colors.magic,
};

const FG: Record<ButtonVariant, keyof typeof Colors> = {
  primary: 'accentText',
  secondary: 'text',
  ghost: 'text',
  danger: 'danger',
  magic: 'magicText',
};

export function tapHaptic() {
  if (Platform.OS === 'ios') {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }
}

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
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled || loading}
      onPress={() => {
        if (haptic) tapHaptic();
        onPress?.();
      }}
      style={({ pressed }) => [
        styles.base,
        {
          backgroundColor: BG[variant],
          paddingVertical: pad,
          paddingHorizontal: pad + Spacing.sm,
          opacity: disabled ? 0.4 : pressed ? 0.8 : 1,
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
            {icon ? (
              <AppText variant={size === 'lg' ? 'h3' : 'body'} style={styles.icon}>
                {icon}
              </AppText>
            ) : null}
            <AppText variant={size === 'sm' ? 'caption' : size === 'lg' ? 'h3' : 'body'} color={FG[variant]} style={styles.label}>
              {label}
            </AppText>
          </>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  icon: {
    marginRight: 2,
  },
  label: {
    fontWeight: '700',
  },
});
