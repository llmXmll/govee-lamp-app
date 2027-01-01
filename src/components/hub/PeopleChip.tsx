/**
 * The chip beside the Home title in hub mode: who is here (up to three coloured initials, in
 * joining order) and how many ("4 here"). The mockup's .people: 32 pt tall, the avatars 24 pt.
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/AppText';
import { Colors, Radius, Spacing } from '@/constants/theme';

import { Avatar, personColor } from './Avatar';

const HEIGHT = 32;
const SHOWN = 3;

export type PeopleChipProps = { count: number; names: readonly string[]; testID?: string };

export function PeopleChip({ count, names, testID = 'people-chip' }: PeopleChipProps) {
  const shown = names.slice(0, SHOWN);
  return (
    <View testID={testID} accessible accessibilityLabel={`${count} ${count === 1 ? 'person' : 'people'} here`} style={[styles.chip, shown.length === 0 ? styles.bare : null]}>
      {shown.length > 0 ? (
        <View style={styles.avatars}>
          {shown.map((name, i) => (
            <View key={`${i}-${name}`} style={i > 0 ? styles.next : null}>
              <Avatar testID={`${testID}-avatar-${i}`} name={name} color={personColor(name, names)} ring />
            </View>
          ))}
        </View>
      ) : null}
      <AppText variant="caption" numberOfLines={1} style={styles.text}>
        {`${count} here`}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    height: HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingLeft: Spacing.xs,
    paddingRight: Spacing.md,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  bare: {
    paddingLeft: Spacing.md,
  },
  avatars: {
    flexDirection: 'row',
  },
  /** Each next avatar overlaps the one before by 4 pt; its ring keeps them apart. */
  next: {
    marginLeft: -Spacing.xs,
  },
  text: {
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
});
