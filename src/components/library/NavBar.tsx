import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, PressableScale } from '@/components/ui';
import { HitTarget, Spacing } from '@/constants/theme';

import { Icon } from './Icon';

const BACK_ICON = 17;

export type NavBarProps = {
  /** Where back leads (shown beside the chevron). */
  back: string;
  /** Route to go to when the stack has nothing to pop. */
  backHref: string;
  title: string;
  /** Element at the right (an action text or button). */
  right?: ReactNode;
  testID?: string;
};

/** The mockup's nav row: "‹ Back / Title / Action". Back pops the stack, or opens `backHref`. */
export function NavBar({ back, backHref, title, right, testID }: NavBarProps) {
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace(backHref as never);
  };
  return (
    <View style={styles.row} testID={testID}>
      <PressableScale accessibilityLabel={`Back to ${back}`} onPress={goBack} testID={testID ? `${testID}-back` : undefined} style={styles.side}>
        <Icon name="back" size={BACK_ICON} color="accent" weight="semibold" />
        <AppText color="accent" numberOfLines={1}>
          {back}
        </AppText>
      </PressableScale>
      <AppText variant="h3" numberOfLines={1} style={styles.title}>
        {title}
      </AppText>
      <View style={[styles.side, styles.right]}>{right}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: HitTarget,
    gap: Spacing.sm,
  },
  side: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    minHeight: HitTarget,
  },
  right: {
    justifyContent: 'flex-end',
  },
  title: {
    flex: 2,
    textAlign: 'center',
  },
});
