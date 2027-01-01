/**
 * A person on the hub as a coloured initial (the people chip, the activity toast). The colour is
 * the person's place among the people here, so the chip and the toast agree; a name the hub did
 * not list gets a colour from its letters.
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/AppText';
import { Colors, Radius, type ColorToken } from '@/constants/theme';

/** In joining order: the owner's red first, then the Settings tile tints. */
const PALETTE = ['accent', 'tileIndigo', 'tileTeal', 'tileOrange', 'success', 'magic'] as const satisfies readonly ColorToken[];

export type AvatarSize = 24 | 28;
const LETTER: Record<AvatarSize, number> = { 24: 11, 28: 13 };
/** The ring that separates overlapping avatars: the chip's surface colour, drawn outside the disc (it takes no room). */
const RING = `0 0 0 2px ${Colors.surface}`;

export const initialOf = (name: string): string => name.trim().charAt(0).toUpperCase() || '?';

export function personColor(name: string, names: readonly string[]): ColorToken {
  const place = names.indexOf(name);
  const index = place >= 0 ? place : [...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  return PALETTE[index % PALETTE.length]!;
}

export type AvatarProps = { name: string; color: ColorToken; size?: AvatarSize; ring?: boolean; testID?: string };

export function Avatar({ name, color, size = 24, ring = false, testID }: AvatarProps) {
  return (
    <View testID={testID} style={[styles.avatar, { width: size, height: size, backgroundColor: Colors[color] }, ring ? styles.ring : null]}>
      <AppText aria-hidden color="accentText" style={[styles.letter, { fontSize: LETTER[size], lineHeight: size }]}>
        {initialOf(name)}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: {
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ring: {
    boxShadow: RING,
  },
  letter: {
    fontWeight: '700',
    textAlign: 'center',
  },
});
