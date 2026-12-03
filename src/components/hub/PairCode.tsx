/**
 * "Pair as owner" (Settings on the iPhone, hub mode): six cells for the code the Mac shows. One
 * hidden number field takes the typing; the cell being typed wears the accent ring and a blinking
 * caret (the mockup's .pair card). Six digits send the code by themselves; a wrong one shows the
 * hub's sentence and the cells start over.
 */
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';

import { AppText } from '@/components/ui/AppText';
import { Colors, Radius, Spacing } from '@/constants/theme';
import { haptic } from '@/lib/haptics';

export const PAIR_DIGITS = 6;
const CELL = 52;
const CELL_BORDER = 1.5;
/** The focus glow around the cell being typed: a 4 pt accent ring outside it (it takes no room). */
const GLOW = `0 0 0 ${Spacing.xs}px ${Colors.accentTint}`;
const CARET = { width: 2, height: 22 };
const BLINK_MS = 550;
const FAILED = 'The hub did not take that code.';

export type PairCodeProps = {
  /** Sends the code; a rejection's message is shown under the cells. */
  onSubmit: (code: string) => Promise<void>;
  testID?: string;
};

export function PairCode({ onSubmit, testID = 'pair-code' }: PairCodeProps) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [code, setCode] = useState('');
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const blink = useSharedValue(1);
  useEffect(() => {
    if (!focused) return;
    blink.set(withRepeat(withSequence(withTiming(1, { duration: BLINK_MS, easing: Easing.steps(1) }), withTiming(0, { duration: BLINK_MS, easing: Easing.steps(1) })), -1));
    return () => blink.set(1);
  }, [focused, blink]);
  const caret = useAnimatedStyle(() => ({ opacity: blink.get() }));

  const change = (text: string) => {
    if (busy) return;
    const digits = text.replace(/\D/g, '').slice(0, PAIR_DIGITS);
    setCode(digits);
    if (digits !== code) setError(null);
    if (digits.length < PAIR_DIGITS) return;
    setBusy(true);
    onSubmit(digits)
      .then(() => haptic('success'))
      .catch((e: unknown) => {
        haptic('warning');
        setError(e instanceof Error && e.message ? e.message : FAILED);
        setCode('');
      })
      .finally(() => setBusy(false));
  };

  return (
    <View testID={testID} style={styles.card}>
      <AppText variant="h3">Pair as owner</AppText>
      <AppText color="textDim" style={styles.lead}>
        Enter the 6-digit code shown on your Mac.
      </AppText>
      <Pressable accessible={false} onPress={() => input.current?.focus()} style={[styles.cells, busy ? styles.busy : null]}>
        {Array.from({ length: PAIR_DIGITS }, (_, i) => {
          const on = focused && !busy && i === code.length;
          return (
            <View key={i} testID={`${testID}-cell-${i}`} style={[styles.cell, on ? styles.cellOn : null]}>
              {on ? (
                <Animated.View style={[styles.caret, caret]} />
              ) : (
                <AppText aria-hidden variant="h2" style={styles.digit}>
                  {code[i] ?? ''}
                </AppText>
              )}
            </View>
          );
        })}
        <TextInput
          ref={input}
          testID={`${testID}-input`}
          accessibilityLabel="Pairing code, 6 digits"
          value={code}
          onChangeText={change}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          keyboardType="number-pad"
          inputMode="numeric"
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
          maxLength={PAIR_DIGITS}
          caretHidden
          keyboardAppearance="dark"
          style={styles.input}
        />
      </Pressable>
      {error ? (
        <AppText testID={`${testID}-error`} variant="caption" color="danger" style={styles.error}>
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: Spacing.lg,
    backgroundColor: Colors.surface,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  lead: {
    fontSize: 15,
    lineHeight: 20,
  },
  cells: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: Spacing.md,
  },
  busy: {
    opacity: 0.4,
  },
  cell: {
    flex: 1,
    flexBasis: 0,
    height: CELL,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    backgroundColor: Colors.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  cellOn: {
    borderWidth: CELL_BORDER,
    borderColor: Colors.accent,
    boxShadow: GLOW,
  },
  digit: {
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  caret: {
    ...CARET,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.accent,
  },
  // The real field lies over the cells, invisible: a tap anywhere on them focuses it.
  input: {
    ...StyleSheet.absoluteFill,
    opacity: 0,
  },
  error: {
    marginTop: Spacing.sm,
  },
});
