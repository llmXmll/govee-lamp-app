import { StyleSheet } from 'react-native';

import { AppText, PressableScale } from '@/components/ui';
import { HitTarget, Spacing } from '@/constants/theme';

import { Icon, type IconName } from './Icon';

const ICON = 15;

export type ActionRowProps = { icon: IconName; label: string; onPress: () => void; destructive?: boolean; testID: string };

/** One action in a grouped card (Edit JSON, Delete): a symbol and a label, red when destructive. */
export function ActionRow({ icon, label, onPress, destructive, testID }: ActionRowProps) {
  return (
    <PressableScale accessibilityLabel={label} onPress={onPress} scaleTo={0.98} testID={testID} style={styles.row}>
      <Icon name={icon} size={ICON} color={destructive ? 'danger' : 'text'} />
      <AppText color={destructive ? 'danger' : 'text'} style={styles.label}>
        {label}
      </AppText>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    minHeight: HitTarget,
  },
  label: {
    fontWeight: '600',
  },
});
