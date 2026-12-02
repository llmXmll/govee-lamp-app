import { StyleSheet, TextInput, View } from 'react-native';

import { PressableScale } from '@/components/ui';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';

import { Glyph } from './Glyph';

export type ComposerProps = {
  value: string;
  onChangeText: (t: string) => void;
  onSend: () => void;
  onCancel: () => void;
  /** A request is in flight: the field is disabled and the button cancels. */
  busy: boolean;
};

const HEIGHT = 48;
const ICON = 20;

/** "Describe a look…" pill with a coral circular send button; Cancel while the assistant thinks. */
export function Composer({ value, onChangeText, onSend, onCancel, busy }: ComposerProps) {
  const canSend = value.trim() !== '' && !busy;
  return (
    <View style={styles.row}>
      <TextInput
        testID="ai-input"
        accessibilityLabel="Describe a look"
        value={value}
        onChangeText={onChangeText}
        placeholder="Describe a look…"
        placeholderTextColor={Colors.textDim}
        editable={!busy}
        returnKeyType="send"
        onSubmitEditing={canSend ? onSend : undefined}
        blurOnSubmit={false}
        keyboardAppearance="dark"
        selectionColor={Colors.magic}
        style={[styles.input, busy ? styles.inputBusy : null]}
      />
      {busy ? (
        <PressableScale testID="ai-cancel" accessibilityLabel="Cancel" onPress={onCancel} style={[styles.button, styles.cancel]}>
          <Glyph symbol="xmark" fallback="×" size={ICON} color="text" />
        </PressableScale>
      ) : (
        <PressableScale
          testID="ai-send"
          accessibilityLabel="Send"
          disabled={!canSend}
          onPress={onSend}
          style={[styles.button, styles.send, canSend ? null : styles.sendIdle]}>
          <Glyph symbol="arrow.up" fallback="↑" size={ICON} color="magicText" weight="bold" />
        </PressableScale>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  input: {
    flex: 1,
    height: HEIGHT,
    paddingHorizontal: Spacing.lg,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.borderStrong,
    color: Colors.text,
    fontFamily: Fonts.sans,
    fontSize: 17,
  },
  inputBusy: {
    opacity: 0.6,
  },
  button: {
    width: HEIGHT,
    height: HEIGHT,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  send: {
    backgroundColor: Colors.magic,
    shadowColor: Colors.magic,
    shadowOpacity: 0.5,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  sendIdle: {
    opacity: 0.8,
  },
  cancel: {
    backgroundColor: Colors.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.borderStrong,
  },
});
