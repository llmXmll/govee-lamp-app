import { StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';

import { AppText } from './AppText';
import { Button } from './Button';

export type EmptyStateProps = {
  emoji: string;
  title: string;
  body?: string;
  /** One obvious next step, shown as a button (testID `${testID}-action`). */
  action?: { label: string; onPress: () => void };
  testID?: string;
};

/** Friendly placeholder for an empty list: a big emoji, a title, an optional line and button. */
export function EmptyState({ emoji, title, body, action, testID }: EmptyStateProps) {
  return (
    <View testID={testID} style={styles.root}>
      <AppText style={styles.emoji}>{emoji}</AppText>
      <AppText variant="h3" center>
        {title}
      </AppText>
      {body ? (
        <AppText color="textDim" center>
          {body}
        </AppText>
      ) : null}
      {action ? (
        <Button
          label={action.label}
          onPress={action.onPress}
          testID={testID ? `${testID}-action` : undefined}
          style={styles.action}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.xxl,
    paddingHorizontal: Spacing.xl,
  },
  emoji: {
    fontSize: 44,
    lineHeight: 54,
  },
  action: {
    marginTop: Spacing.sm,
  },
});
