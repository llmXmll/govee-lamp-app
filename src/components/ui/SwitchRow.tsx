import { StyleSheet, Switch, View } from 'react-native';

import { Colors, Spacing } from '@/constants/theme';
import { haptic } from '@/lib/haptics';

import { AppText } from './AppText';
import { PressableScale } from './PressableScale';

export type SwitchRowProps = {
  title: string;
  subtitle?: string;
  value: boolean;
  onValueChange: (v: boolean) => void;
  /** Set on the switch itself. */
  testID?: string;
};

const MIN_HEIGHT = 56;

/** Settings row with a switch at the right; tapping the text toggles it too (big touch target). */
export function SwitchRow({ title, subtitle, value, onValueChange, testID }: SwitchRowProps) {
  const change = (next: boolean) => {
    haptic('selection');
    onValueChange(next);
  };
  return (
    <View style={styles.row}>
      {/* The switch is the accessible control; the text is only a larger touch target for it. */}
      <PressableScale
        accessible={false}
        tabIndex={-1}
        haptic={false}
        scaleTo={0.98}
        onPress={() => change(!value)}
        style={styles.text}>
        <AppText style={styles.title}>{title}</AppText>
        {subtitle ? (
          <AppText variant="caption" color="textDim">
            {subtitle}
          </AppText>
        ) : null}
      </PressableScale>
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
    minHeight: MIN_HEIGHT,
    paddingHorizontal: Spacing.lg,
  },
  text: {
    flex: 1,
    justifyContent: 'center',
    alignSelf: 'stretch',
    paddingVertical: Spacing.sm,
  },
  title: {
    fontWeight: '600',
  },
});
