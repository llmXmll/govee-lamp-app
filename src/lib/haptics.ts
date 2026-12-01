/**
 * The one haptics helper (docs/DESIGN.md §1): every tap, tick and buzz in the app goes through it, so
 * the "Haptics" setting turns them all off. Selection ticks for discrete changes, light impacts for
 * primary actions, medium for power, notifications for save (success) and errors (warning/error).
 */
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

import { useAppStore } from '@/lib/store/store';

export type HapticKind = 'selection' | 'light' | 'medium' | 'success' | 'warning' | 'error';

const PLAY: Record<HapticKind, () => Promise<void>> = {
  selection: () => Haptics.selectionAsync(),
  light: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
  medium: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium),
  success: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
  warning: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning),
  error: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error),
};

/** Plays `kind`; does nothing on web or when the user turned haptics off. Never throws. */
export function haptic(kind: HapticKind): void {
  if (Platform.OS === 'web' || !useAppStore.getState().settings.haptics) return;
  PLAY[kind]().catch(() => {
    // No haptic engine (simulator, old device): feedback is optional.
  });
}
