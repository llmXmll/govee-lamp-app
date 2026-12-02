import { StyleSheet, View } from 'react-native';

import { AppText, Glyph, PressableScale } from '@/components/ui';
import { Colors, Radius, Spacing } from '@/constants/theme';

import { EXAMPLE_PROMPTS } from './chatLogic';

const ROW = 52;
const CHEVRON = 13;

/**
 * The empty chat: six ideas to tap (testID `ai-example-<i>`), as one grouped list like an iOS
 * settings group: plain rows, hairline dividers, a faint chevron. No icons, no colour.
 */
export function ExamplePrompts({ onPick }: { onPick: (text: string) => void }) {
  return (
    <View style={styles.root}>
      <AppText variant="caption" color="textDim" style={styles.title}>
        Try one of these
      </AppText>
      <View style={styles.group}>
        {EXAMPLE_PROMPTS.map((text, i) => (
          <PressableScale
            key={text}
            testID={`ai-example-${i}`}
            accessibilityLabel={text}
            scaleTo={0.98}
            onPress={() => onPick(text)}
            style={[styles.row, i > 0 ? styles.divided : null]}>
            <AppText variant="callout" style={styles.text}>
              {text}
            </AppText>
            <Glyph symbol="chevron.right" fallback="›" size={CHEVRON} color="textFaint" />
          </PressableScale>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: Spacing.sm,
    paddingTop: Spacing.sm,
  },
  title: {
    fontWeight: '600',
    paddingHorizontal: Spacing.lg,
  },
  group: {
    borderRadius: Radius.lg,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  row: {
    minHeight: ROW,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
  },
  divided: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
  },
  text: {
    flex: 1,
  },
});
