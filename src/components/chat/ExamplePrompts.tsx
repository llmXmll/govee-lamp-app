import { StyleSheet, View } from 'react-native';

import { AppText, PressableScale } from '@/components/ui';
import { Colors, Radius, Spacing } from '@/constants/theme';

import { EXAMPLE_PROMPTS } from './chatLogic';
import { Glyph } from './Glyph';

const ICON = 15;

/** The empty chat: six ideas to tap (testID `ai-example-<i>`). */
export function ExamplePrompts({ onPick }: { onPick: (text: string) => void }) {
  return (
    <View style={styles.root}>
      <AppText variant="h3">Try one of these</AppText>
      {EXAMPLE_PROMPTS.map((text, i) => (
        <PressableScale key={text} testID={`ai-example-${i}`} accessibilityLabel={text} scaleTo={0.98} onPress={() => onPick(text)} style={styles.card}>
          <Glyph symbol="sparkle" fallback="✦" size={ICON} color="magic" />
          <AppText variant="callout" style={styles.text}>
            {text}
          </AppText>
        </PressableScale>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: Spacing.sm,
    paddingTop: Spacing.sm,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    borderRadius: Radius.lg,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  text: {
    flex: 1,
  },
});
