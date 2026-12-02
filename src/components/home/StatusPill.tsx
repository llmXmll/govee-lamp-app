/**
 * The pill beside the Home title: "Connected · LAN", "Demo lamp", "Connecting…" or the error, with
 * a small dot (white when connected, never green). Tapping it opens the connect wizard. Keeps the `connection-banner`
 * testID: it is the connection banner of the plan, worn as the mockup's pill.
 */
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { AppText, PressableScale } from '@/components/ui';
import { Colors, Radius, Spacing } from '@/constants/theme';
import type { ConnectionStatus } from '@/lib/lamp/service';

export type StatusPillProps = {
  status: ConnectionStatus;
  onPress: () => void;
  testID?: string;
};

const DOT = 8;
const HEIGHT = 32;

const KIND_NAMES = { lan: 'LAN', cloud: 'Cloud', ble: 'Bluetooth', demo: 'Demo' } as const;

/** Words and dot colour for a status. */
export function describeStatus(status: ConnectionStatus): { text: string; color: string; busy?: boolean } {
  if (status.connecting) return { text: 'Connecting…', color: Colors.warning, busy: true };
  if (status.error) return { text: 'Not connected', color: Colors.danger };
  if (status.kind === 'demo') return { text: 'Demo lamp', color: Colors.textDim };
  if (status.connected && status.kind) return { text: `Connected · ${KIND_NAMES[status.kind]}`, color: Colors.text };
  return { text: 'No lamp', color: Colors.textFaint };
}

export function StatusPill({ status, onPress, testID = 'connection-banner' }: StatusPillProps) {
  const { text, color, busy } = describeStatus(status);
  const hint = status.error ?? (status.kind === 'demo' ? 'tap to connect your lamp' : 'tap for lamp setup');
  return (
    <PressableScale testID={testID} accessibilityLabel={`${text}, ${hint}`} onPress={onPress} scaleTo={0.97} style={styles.pill}>
      {busy ? <ActivityIndicator size="small" color={color} /> : <View style={[styles.dot, { backgroundColor: color, shadowColor: color }]} />}
      <AppText variant="caption" style={styles.text} numberOfLines={1}>
        {text}
      </AppText>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  pill: {
    height: HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingLeft: Spacing.md,
    paddingRight: Spacing.md,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  dot: {
    width: DOT,
    height: DOT,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    shadowOpacity: 0.7,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 0 },
  },
  text: {
    fontWeight: '600',
  },
});
