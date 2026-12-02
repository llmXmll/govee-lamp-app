/** A section's headline with an accent link at the right ("Red collection ... See all 12"). */
import { StyleSheet, View } from 'react-native';

import { AppText, PressableScale } from '@/components/ui';
import { HitTarget, Spacing } from '@/constants/theme';

export type SectionTitleProps = {
  title: string;
  link?: { label: string; onPress: () => void; testID?: string };
};

export function SectionTitle({ title, link }: SectionTitleProps) {
  return (
    <View style={styles.row}>
      <AppText variant="h3" style={styles.title}>
        {title}
      </AppText>
      {link ? (
        <PressableScale testID={link.testID} accessibilityLabel={link.label} onPress={link.onPress} scaleTo={0.98} style={styles.link}>
          <AppText variant="callout" color="accent" style={styles.linkText}>
            {link.label}
          </AppText>
        </PressableScale>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: HitTarget,
    gap: Spacing.md,
  },
  title: {
    flex: 1,
  },
  link: {
    minHeight: HitTarget,
    justifyContent: 'center',
  },
  linkText: {
    fontWeight: '500',
  },
});
