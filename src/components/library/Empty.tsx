import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { Spacing } from '@/constants/theme';

import { Icon, type IconName } from './Icon';

const ICON = 32;

/** An empty list's placeholder: a thin symbol, a title and one line. No emoji. */
export function Empty({ icon, title, body, testID }: { icon: IconName; title: string; body?: string; testID?: string }) {
  return (
    <View testID={testID} style={styles.root}>
      <Icon name={icon} size={ICON} color="textFaint" weight="thin" />
      <AppText variant="h3" center>
        {title}
      </AppText>
      {body ? (
        <AppText variant="caption" color="textDim" center>
          {body}
        </AppText>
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
});
