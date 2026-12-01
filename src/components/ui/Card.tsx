import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Colors, Radius, Spacing } from '@/constants/theme';

import { PressableScale } from './PressableScale';

export type CardProps = {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Optional colored glow/border, e.g. the lamp's current color. */
  glow?: string | null;
  /** Makes the whole card a button (press spring and a light haptic). */
  onPress?: () => void;
  padded?: boolean;
  testID?: string;
};

/** Rounded surface used for every grouped block of UI. */
export function Card({ children, style, glow, onPress, padded = true, testID }: CardProps) {
  const cardStyle = [
    styles.card,
    padded && styles.padded,
    glow ? { borderColor: glow, shadowColor: glow, shadowOpacity: 0.35, shadowRadius: 18 } : null,
    style,
  ];
  if (!onPress) {
    return (
      <View testID={testID} style={cardStyle}>
        {children}
      </View>
    );
  }
  return (
    <PressableScale testID={testID} onPress={onPress} style={cardStyle}>
      {children}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: Colors.surface,
    borderRadius: Radius.lg,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    shadowOffset: { width: 0, height: 0 },
  },
  padded: {
    padding: Spacing.lg,
  },
});
