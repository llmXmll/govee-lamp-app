import { StyleSheet, View } from 'react-native';

import { AppText, Button, Sheet } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { haptic } from '@/lib/haptics';

export type ConfirmSheetProps = {
  visible: boolean;
  title: string;
  body?: string;
  /** The destructive button's label, e.g. "Delete". */
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  testID?: string;
};

/**
 * "Are you sure?" for a delete: a sheet with one red destructive button and Cancel (works the same
 * on iOS and web, unlike Alert). The confirm button is `${testID}-confirm`, Cancel `${testID}-cancel`.
 */
export function ConfirmSheet({ visible, title, body, confirmLabel, onConfirm, onCancel, testID = 'confirm' }: ConfirmSheetProps) {
  return (
    <Sheet visible={visible} onClose={onCancel} title={title} testID={testID}>
      <View style={styles.body}>
        {body ? <AppText color="textDim">{body}</AppText> : null}
        <Button
          label={confirmLabel}
          variant="danger"
          full
          testID={`${testID}-confirm`}
          onPress={() => {
            haptic('warning');
            onConfirm();
          }}
        />
        <Button label="Cancel" variant="secondary" full testID={`${testID}-cancel`} onPress={onCancel} />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: Spacing.md,
    paddingTop: Spacing.sm,
  },
});
