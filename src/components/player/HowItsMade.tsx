/**
 * "How it's made": a rounded row with a chevron that expands to the program's layers in words
 * (playerLogic.describeLayers). Extra rows (params, Duplicate, Edit JSON, Delete) go in `children`
 * and show under the lines once expanded.
 */
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Icon, PressableScale } from '@/components/ui';
import { Colors, HitTarget, Radius, Spacing } from '@/constants/theme';
import type { ParamValues, ProgramSpec } from '@/lib/engine/program';

import { describeLayers } from './playerLogic';

const CHEVRON = 18;

export function HowItsMade({ program, params, children, testID = 'how-its-made' }: { program: ProgramSpec; params?: ParamValues; children?: ReactNode; testID?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.card} testID={testID}>
      <PressableScale
        testID={`${testID}-toggle`}
        accessibilityLabel="How it's made"
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        onPress={() => setOpen((v) => !v)}
        scaleTo={0.99}
        style={styles.row}>
        <AppText variant="h3" style={styles.label}>
          How it&apos;s made
        </AppText>
        <Icon name={open ? 'chevron.up' : 'chevron.down'} size={CHEVRON} color={Colors.textDim} weight="semibold" />
      </PressableScale>
      {open ? (
        <View style={styles.body} testID={`${testID}-body`}>
          {describeLayers(program, params).map((line) => (
            <AppText key={line} color="textDim">
              {line}
            </AppText>
          ))}
          {children}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Radius.lg,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    overflow: 'hidden',
  },
  row: {
    minHeight: HitTarget + Spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
    gap: Spacing.md,
  },
  label: {
    flex: 1,
  },
  body: {
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.lg,
    gap: Spacing.md,
  },
});
