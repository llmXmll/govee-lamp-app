import { Text, type TextProps } from 'react-native';

import { Colors, Fonts, Type, type ColorToken, type TypeVariant } from '@/constants/theme';

export type AppTextProps = TextProps & {
  variant?: TypeVariant;
  color?: ColorToken;
  /** Monospace (packet dumps, ids). */
  mono?: boolean;
  center?: boolean;
};

/** The only Text component screens should use. */
export function AppText({ variant = 'body', color = 'text', mono, center, style, ...rest }: AppTextProps) {
  return (
    <Text
      style={[
        Type[variant],
        { color: Colors[color], fontFamily: mono ? Fonts.mono : Fonts.sans },
        center ? { textAlign: 'center' } : null,
        style,
      ]}
      {...rest}
    />
  );
}
