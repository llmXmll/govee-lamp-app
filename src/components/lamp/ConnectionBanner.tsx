import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';

import { AppText } from '@/components/ui/AppText';
import { tapHaptic } from '@/components/ui/Button';
import { Colors, Radius, Spacing } from '@/constants/theme';
import type { ConnectionStatus } from '@/lib/lamp/service';

export type ConnectionBannerProps = {
  status: ConnectionStatus;
  /** Usually opens the connect screen. */
  onPress: () => void;
  testID?: string;
};

type Tone = 'info' | 'busy' | 'error';

/** Background and border per tone (8-digit hex: the token color at low alpha). */
const TONES: Record<Tone, { backgroundColor: string; borderColor: string }> = {
  info: { backgroundColor: `${Colors.accent}1F`, borderColor: `${Colors.accent}66` },
  busy: { backgroundColor: Colors.surfaceRaised, borderColor: Colors.borderStrong },
  error: { backgroundColor: `${Colors.danger}29`, borderColor: `${Colors.danger}80` },
};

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
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={text}
      onPress={() => {
        tapHaptic();
        onPress();
      }}
      style={({ pressed }) => [styles.banner, TONES[tone], { opacity: pressed ? 0.8 : 1 }]}>
      {tone === 'busy' ? <ActivityIndicator color={Colors.accent} /> : <AppText>{tone === 'error' ? '⚠️' : '💡'}</AppText>}
      <AppText style={styles.text} numberOfLines={2}>
        {text}
      </AppText>
      <AppText variant="h3" color="textDim">
        ›
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    minHeight: 48,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  text: {
    flex: 1,
    fontWeight: '600',
  },
});
