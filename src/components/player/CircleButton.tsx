/** The player page's circular controls: a 44 pt flat dark circle, or the 72 pt red primary. */
import { StyleSheet } from 'react-native';

import { Icon, PressableScale, type IconName } from '@/components/ui';
import { Colors, HitTarget, Radius } from '@/constants/theme';

export const PRIMARY_SIZE = 72;
const GLYPH_RATIO = 0.42;

export type CircleButtonProps = {
  icon: IconName;
  label: string;
  onPress: () => void;
  primary?: boolean;
  /** A toggle that is on (the loop button): red glyph on a red tint. */
  active?: boolean;
  disabled?: boolean;
  size?: number;
  testID?: string;
};

export function CircleButton({ icon, label, onPress, primary, active, disabled, size, testID }: CircleButtonProps) {
  const diameter = size ?? (primary ? PRIMARY_SIZE : HitTarget);
  const color = primary ? Colors.accentText : active ? Colors.accent : Colors.text;
  return (
    <PressableScale
      testID={testID}
      accessibilityLabel={label}
      accessibilityState={{ selected: active, disabled }}
      aria-selected={active}
      disabled={disabled}
      onPress={onPress}
      scaleTo={0.92}
      haptic={primary ? 'medium' : 'light'}
      style={[styles.circle, { width: diameter, height: diameter }, primary ? styles.primary : active ? styles.active : styles.flat, disabled && styles.disabled]}>
      <Icon name={icon} size={Math.round(diameter * GLYPH_RATIO)} color={color} weight="bold" />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  circle: {
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: {
    backgroundColor: Colors.accent,
    shadowColor: Colors.accentGlow,
    shadowOffset: { width: 0, height: 8 },
    shadowRadius: 16,
    shadowOpacity: 1,
  },
  flat: {
    backgroundColor: Colors.surfaceRaised,
  },
  active: {
    backgroundColor: Colors.accentTint,
    borderWidth: 1,
    borderColor: Colors.accentEdge,
  },
  disabled: {
    opacity: 0.4,
  },
});
