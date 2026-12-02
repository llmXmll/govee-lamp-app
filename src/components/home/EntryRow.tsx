/** A 60-pt entry row ("Studio · Paint segments, effects, scenes, music") with an accent icon box and a chevron. */
import { StyleSheet, View } from 'react-native';

import { AppText, PressableScale, Icon, type IconName } from '@/components/ui';
import { Colors, Radius, Spacing } from '@/constants/theme';

export type EntryRowProps = {
  icon: IconName;
  title: string;
  subtitle: string;
  onPress: () => void;
  /** Accent (red) or magic (coral, for AI). */
  tone?: 'accent' | 'magic';
  testID?: string;
};

const HEIGHT = 60;
const ICON_BOX = 36;
const GLYPH = 20;
const CHEVRON = 18;

export function EntryRow({ icon, title, subtitle, onPress, tone = 'accent', testID }: EntryRowProps) {
  const color = tone === 'magic' ? Colors.magic : Colors.accent;
  return (
    <PressableScale testID={testID} accessibilityLabel={title} accessibilityValue={{ text: subtitle }} onPress={onPress} scaleTo={0.98} style={styles.row}>
      <View style={[styles.iconBox, { backgroundColor: tone === 'magic' ? Colors.magicTint : Colors.accentTint }]}>
        <Icon name={icon} size={GLYPH} color={color} />
      </View>
      <View style={styles.text}>
        <AppText variant="h3" numberOfLines={1}>
          {title}
        </AppText>
        <AppText variant="caption" color="textDim" numberOfLines={1}>
          {subtitle}
        </AppText>
      </View>
      <Icon name="chevron.right" size={CHEVRON} color={Colors.textFaint} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  row: {
    height: HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  iconBox: {
    width: ICON_BOX,
    height: ICON_BOX,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    flex: 1,
  },
});
