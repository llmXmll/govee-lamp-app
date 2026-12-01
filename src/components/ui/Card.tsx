import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Colors, Radius, Spacing } from '@/constants/theme';

export type CardProps = {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Optional colored glow/border, e.g. the lamp's current color. */
  glow?: string | null;
  onPress?: () => void;
  padded?: boolean;
  testID?: string;
};

/** Rounded surface used for every grouped block of UI. */
export function Card({ children, style, glow, onPress, padded = true, testID }: CardProps) {
  const content = (
    <View
      testID={onPress ? undefined : testID}
      style={[
        styles.card,
        padded && styles.padded,
        glow ? { borderColor: glow, shadowColor: glow, shadowOpacity: 0.35, shadowRadius: 18 } : null,
        style,
      ]}>
      {children}
    </View>
  );
  if (!onPress) return content;
  return (
    <Pressable testID={testID} onPress={onPress} style={({ pressed }) => [{ opacity: pressed ? 0.85 : 1 }]}>
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: Colors.surface,
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    shadowOffset: { width: 0, height: 0 },
  },
  padded: {
    padding: Spacing.lg,
  },
});
