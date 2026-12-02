import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Button, Sheet, TextField } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { haptic } from '@/lib/haptics';

export type JsonSheetProps = {
  visible: boolean;
  title: string;
  /** The JSON shown when the sheet opens. */
  initial: string;
  /** Parses and saves the text; an error message blocks the save and keeps the sheet open. */
  onSave: (text: string) => { error?: string };
  onClose: () => void;
  testID: string;
};

/**
 * A plain JSON editor in a sheet (program and panel specs). The text field is `${testID}` and the
 * save button `${testID}-save`. A blocking error is shown in red and keeps the sheet open; the
 * caller shows the normalizer's warnings once the sheet has closed.
 */
export function JsonSheet({ visible, title, initial, onSave, onClose, testID }: JsonSheetProps) {
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (visible) {
      setText(initial);
      setError(null);
    }
  }, [visible, initial]);

  const save = () => {
    const result = onSave(text);
    if (result.error) {
      haptic('error');
      setError(result.error);
      return;
    }
    haptic('success');
    onClose();
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={title} testID={`${testID}-sheet`}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        <TextField value={text} onChangeText={setText} multiline autoCapitalize="none" testID={testID} />
        {error ? (
          <AppText variant="caption" color="danger">
            {error}
          </AppText>
        ) : null}
        <View style={styles.actions}>
          <Button label="Save" full onPress={save} testID={`${testID}-save`} />
        </View>
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: Spacing.sm,
    paddingTop: Spacing.sm,
  },
  actions: {
    paddingTop: Spacing.sm,
  },
});
