import { Pressable, StyleSheet, Switch, View } from 'react-native';

import { Colors, Spacing } from '@/constants/theme';

import { AppText } from './AppText';
import { tapHaptic } from './Button';

export type SwitchRowProps = {
  title: string;
  subtitle?: string;
  value: boolean;
  onValueChange: (v: boolean) => void;
  /** Set on the switch itself. */
  testID?: string;
};

/** Settings row with a switch at the right; tapping the text toggles it too (big touch target). */
export function SwitchRow({ title, subtitle, value, onValueChange, testID }: SwitchRowProps) {
  const change = (next: boolean) => {
    tapHaptic();
    onValueChange(next);
  };
  return (
    <View style={styles.row}>
      {/* The switch is the accessible control; the text is only a larger touch target for it. */}
      <Pressable accessible={false} tabIndex={-1} onPress={() => change(!value)} style={styles.text}>
        <AppText style={styles.title}>{title}</AppText>
        {subtitle ? (
          <AppText variant="caption" color="textDim">
            {subtitle}
          </AppText>
        ) : null}
      </Pressable>
      <Switch
        testID={testID}
        accessibilityLabel={title}
        accessibilityHint={subtitle}
        value={value}
        onValueChange={change}
        trackColor={{ false: Colors.surfacePressed, true: Colors.accent }}
        ios_backgroundColor={Colors.surfacePressed}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    minHeight: 56,
    paddingHorizontal: Spacing.lg,
  },
  text: {
    flex: 1,
    justifyContent: 'center',
    alignSelf: 'stretch',
    gap: Spacing.xxs,
    paddingVertical: Spacing.sm,
  },
  title: {
    fontWeight: '600',
  },
});
