import { SymbolView } from 'expo-symbols';
import { ActivityIndicator, StyleSheet } from 'react-native';

import { AppText } from '@/components/ui/AppText';
import { PressableScale } from '@/components/ui/PressableScale';
import { Colors, Radius, Spacing } from '@/constants/theme';
import type { ConnectionStatus } from '@/lib/lamp/service';

export type ConnectionBannerProps = {
  status: ConnectionStatus;
  /** Usually opens the connect screen. */
  onPress: () => void;
  testID?: string;
};

type Tone = 'info' | 'busy' | 'error';

/**
 * Background and border per tone. Info (demo lamp, no lamp) is neutral: next to the red accent, a
 * red-tinted info banner would read as an error. Errors use the danger tint, with an icon and words.
 */
const TONES: Record<Tone, { backgroundColor: string; borderColor: string }> = {
  info: { backgroundColor: Colors.neutralTint, borderColor: Colors.borderStrong },
  busy: { backgroundColor: Colors.surfaceRaised, borderColor: Colors.borderStrong },
  error: { backgroundColor: Colors.dangerTint, borderColor: Colors.dangerEdge },
};
const MIN_HEIGHT = 48;
const ICON = 17;
const CHEVRON = 14;

/** What the banner says, or null when a real lamp is connected and working. */
function messageFor(status: ConnectionStatus): { text: string; tone: Tone } | null {
  if (status.connecting) return { text: 'Connecting…', tone: 'busy' };
  if (status.error) return { text: status.error, tone: 'error' };
  if (status.kind === 'demo') return { text: 'Demo lamp · tap to connect your lamp', tone: 'info' };
  if (status.connected) return null;
  return { text: 'No lamp connected · tap to connect', tone: 'info' };
}

/**
 * Tappable banner saying the app drives the demo lamp, is connecting, or hit an error.
 * Hidden while a real lamp (LAN, cloud or Bluetooth) is connected without error.
 */
export function ConnectionBanner({ status, onPress, testID = 'connection-banner' }: ConnectionBannerProps) {
  const message = messageFor(status);
  if (!message) return null;
  const { text, tone } = message;
  return (
    <PressableScale
      testID={testID}
      accessibilityLabel={text}
      scaleTo={0.98}
      onPress={onPress}
      style={[styles.banner, TONES[tone]]}>
      {tone === 'busy' ? (
        <ActivityIndicator color={Colors.accent} />
      ) : tone === 'error' ? (
        <SymbolView
          name="exclamationmark.triangle.fill"
          size={ICON}
          weight="semibold"
          tintColor={Colors.danger}
          fallback={<AppText>⚠️</AppText>}
        />
      ) : (
        <SymbolView name="lightbulb.fill" size={ICON} weight="semibold" tintColor={Colors.textDim} fallback={<AppText>💡</AppText>} />
      )}
      <AppText style={styles.text} numberOfLines={2}>
        {text}
      </AppText>
      <SymbolView
        name="chevron.right"
        size={CHEVRON}
        weight="semibold"
        tintColor={Colors.textDim}
        fallback={
          <AppText variant="h3" color="textDim">
            ›
          </AppText>
        }
      />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    minHeight: MIN_HEIGHT,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  text: {
    flex: 1,
    fontWeight: '600',
  },
});
