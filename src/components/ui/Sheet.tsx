import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Colors, MaxContentWidth, Radius, Spacing } from '@/constants/theme';

import { AppText } from './AppText';
import { tapHaptic } from './Button';

export type SheetProps = {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  /** Set on the panel; the backdrop gets `${testID}-backdrop`, the close button `${testID}-close`. */
  testID?: string;
};

/**
 * Bottom sheet (RN Modal): a panel that slides up over a dark overlay. It closes from the ✕ button,
 * a tap on the overlay, Android back, Escape on web and the VoiceOver escape gesture.
 * Children are not scrolled: wrap long content in a ScrollView.
 */
export function Sheet({ visible, onClose, title, children, testID }: SheetProps) {
  const prefix = testID ?? 'sheet';
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay} onAccessibilityEscape={onClose}>
        {/* Touch only: screen readers and keyboards use the close button, VoiceOver escape or Escape. */}
        <Pressable
          testID={`${prefix}-backdrop`}
          accessible={false}
          tabIndex={-1}
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <SafeAreaView testID={prefix} edges={['bottom']} style={styles.panel}>
          <View style={styles.header}>
            {title ? (
              <AppText variant="h2" numberOfLines={1} style={styles.title}>
                {title}
              </AppText>
            ) : null}
            <Pressable
              testID={`${prefix}-close`}
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={() => {
                tapHaptic();
                onClose();
              }}
              style={({ pressed }) => [styles.close, { opacity: pressed ? 0.7 : 1 }]}>
              <AppText variant="h3" color="textDim">
                ✕
              </AppText>
            </Pressable>
          </View>
          {children}
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: Colors.overlay,
  },
  panel: {
    width: '100%',
    maxWidth: MaxContentWidth,
    maxHeight: '90%',
    alignSelf: 'center',
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.lg,
    backgroundColor: Colors.surface,
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
    borderColor: Colors.borderStrong,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: Spacing.md,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.md,
  },
  title: {
    flex: 1,
  },
  close: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surfaceRaised,
  },
});
