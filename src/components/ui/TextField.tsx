import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';

import { AppText } from './AppText';

export type TextFieldProps = {
  /** Shown above the field; also the field's accessibility label. */
  label?: string;
  value: string;
  onChangeText: (t: string) => void;
  placeholder?: string;
  /** Hides the text (API keys, tokens). */
  secure?: boolean;
  multiline?: boolean;
  autoCapitalize?: 'none' | 'sentences';
  keyboardType?: 'default' | 'numeric' | 'url';
  testID?: string;
};

/**
 * Labelled text input; the border turns red (the accent) while it has focus. Secure fields and fields with
 * autoCapitalize "none" (IPs, keys, repo names) get no autocorrect.
 */
export function TextField({
  label,
  value,
  onChangeText,
  placeholder,
  secure = false,
  multiline = false,
  autoCapitalize,
  keyboardType = 'default',
  testID,
}: TextFieldProps) {
  const [focused, setFocused] = useState(false);
  const capitalize = autoCapitalize ?? (secure ? 'none' : 'sentences');
  const correct = !secure && capitalize !== 'none';
  return (
    <View style={styles.root}>
      {label ? (
        <AppText variant="caption" color="textDim" style={styles.label}>
          {label}
        </AppText>
      ) : null}
      <TextInput
        testID={testID}
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={Colors.textFaint}
        secureTextEntry={secure}
        autoCorrect={correct}
        spellCheck={correct}
        autoCapitalize={capitalize}
        keyboardType={keyboardType}
        multiline={multiline}
        keyboardAppearance="dark"
        selectionColor={Colors.accent}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[styles.input, multiline ? styles.multiline : null, focused ? styles.focused : null]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: Spacing.xs,
  },
  label: {
    fontWeight: '600',
  },
  input: {
    minHeight: 48,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: Colors.borderStrong,
    backgroundColor: Colors.surfaceRaised,
    color: Colors.text,
    fontFamily: Fonts.sans,
    // 16 or more keeps mobile Safari from zooming in on focus.
    fontSize: 16,
  },
  multiline: {
    minHeight: 104,
    paddingTop: Spacing.md,
    textAlignVertical: 'top',
  },
  focused: {
    borderColor: Colors.accent,
  },
});
