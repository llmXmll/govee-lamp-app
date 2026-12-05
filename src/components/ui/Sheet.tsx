import { SymbolView } from 'expo-symbols';
import type { ReactNode } from 'react';
import { Modal, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Colors, HitTarget, MaxContentWidth, Radius, Spacing } from '@/constants/theme';

import { AppText } from './AppText';
import { PressableScale } from './PressableScale';

const CLOSE_GLYPH = 15;

export type SheetProps = {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  /** Set on the panel; the close button gets `${testID}-close` (and the web backdrop `${testID}-backdrop`). */
  testID?: string;
  /**
   * false keeps the sheet up until a button closes it: no swipe down on iOS and an inert backdrop on
   * web (the close button, VoiceOver's escape, Escape and Android back still call onClose). For a
   * sheet whose dismissal would do something the person did not mean, like stopping a run. Default true.
   */
  dismissable?: boolean;
};

/**
 * A sheet for a short task. On iOS it is the native page sheet (`Modal presentationStyle="pageSheet"`):
 * a card that slides up while iOS dims and shrinks the screen behind it, and closes with a swipe down.
 * On web it fades in over a dark backdrop that closes it when tapped. Both close from the ✕ button,
 * VoiceOver's escape gesture, Escape on web and Android back. `dismissable={false}` turns the swipe
 * and the backdrop off. Children are not scrolled: wrap long content in a ScrollView.
 */
export function Sheet({ visible, onClose, title, children, testID, dismissable = true }: SheetProps) {
  const prefix = testID ?? 'sheet';
  const header = (
    <View style={styles.header}>
      {title ? (
        <AppText variant="h2" numberOfLines={1} style={styles.title}>
          {title}
        </AppText>
      ) : null}
      <PressableScale testID={`${prefix}-close`} accessibilityLabel="Close" onPress={onClose} style={styles.close}>
        <SymbolView
          name="xmark"
          size={CLOSE_GLYPH}
          weight="semibold"
          tintColor={Colors.textDim}
          fallback={
            <AppText variant="h3" color="textDim">
              ✕
            </AppText>
          }
        />
      </PressableScale>
    </View>
  );

  if (Platform.OS !== 'web') {
    return (
      <Modal
        visible={visible}
        animationType="slide"
        presentationStyle="pageSheet"
        allowSwipeDismissal={dismissable}
        backdropColor={Colors.surface}
        onRequestClose={onClose}>
        <SafeAreaView testID={prefix} edges={['bottom']} onAccessibilityEscape={onClose} style={styles.page}>
          {header}
          {children}
        </SafeAreaView>
      </Modal>
    );
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay} onAccessibilityEscape={onClose}>
        {/* Touch only (no scale, no haptic): screen readers and keyboards use the close button or Escape. */}
        <PressableScale
          testID={`${prefix}-backdrop`}
          accessible={false}
          tabIndex={-1}
          scaleTo={1}
          haptic={false}
          onPress={dismissable ? onClose : undefined}
          style={StyleSheet.absoluteFill}
        />
        <SafeAreaView testID={prefix} edges={['bottom']} style={styles.panel}>
          {header}
          {children}
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.lg,
    backgroundColor: Colors.surface,
  },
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
    borderCurve: 'continuous',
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
    width: HitTarget,
    height: HitTarget,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surfaceRaised,
  },
});
