/**
 * "Invite friends" (Settings, hub mode): the hub's link as a QR code to scan and as text with a
 * Copy button (the mockup's .invite card). The QR is drawn from qrcode-generator's modules as one
 * SVG path on white paper, 10 pt of quiet zone around it.
 */
import * as Clipboard from 'expo-clipboard';
import qrcode from 'qrcode-generator';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { AppText } from '@/components/ui/AppText';
import { PressableScale } from '@/components/ui/PressableScale';
import { Colors, Radius, Spacing } from '@/constants/theme';
import { haptic } from '@/lib/haptics';

const QR_BOX = 120;
const QR_CODE = 100;
/** The link row, and the Copy pill concentric in it: 4 pt of row around the pill. */
const LINK_ROW = 48;
const COPY = 40;
const COPIED_MS = 2000;

/** The QR code for `text` as rows of dark (true) and light modules. */
export function qrModules(text: string): boolean[][] {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => qr.isDark(y, x)));
}

/** One path of unit squares, a square per dark module. */
function qrPath(modules: boolean[][]): string {
  let d = '';
  modules.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) d += `M${x} ${y}h1v1h-1z`;
    }),
  );
  return d;
}

export type InviteCardProps = { url: string; testID?: string };

export function InviteCard({ url, testID = 'invite-card' }: InviteCardProps) {
  const modules = useMemo(() => qrModules(url), [url]);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(t);
  }, [copied]);

  const copy = () => {
    haptic('success');
    void Clipboard.setStringAsync(url);
    setCopied(true);
  };

  return (
    <View testID={testID} style={styles.card}>
      <View style={styles.top}>
        <View style={styles.qr}>
          <Svg width={QR_CODE} height={QR_CODE} viewBox={`0 0 ${modules.length} ${modules.length}`} accessibilityRole="image" accessibilityLabel="QR code for the invite link">
            <Path d={qrPath(modules)} fill={Colors.qrInk} />
          </Svg>
        </View>
        <View style={styles.words}>
          <AppText variant="h2">Invite friends</AppText>
          <AppText color="textDim" style={styles.lead}>
            Scan the code or send the link. Works on this Wi-Fi.
          </AppText>
        </View>
      </View>
      <View style={styles.link}>
        <AppText testID={`${testID}-url`} mono numberOfLines={1} selectable style={styles.url}>
          {url}
        </AppText>
        <PressableScale testID="invite-copy" accessibilityLabel={copied ? 'Copied' : 'Copy the invite link'} haptic={false} scaleTo={0.96} onPress={copy} style={styles.copy}>
          <AppText color="accentText" style={styles.copyText}>
            {copied ? 'Copied' : 'Copy'}
          </AppText>
        </PressableScale>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: Spacing.lg,
    gap: Spacing.lg,
    backgroundColor: Colors.surface,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.lg,
  },
  qr: {
    width: QR_BOX,
    height: QR_BOX,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    // White paper: a camera needs the contrast.
    backgroundColor: Colors.accentText,
  },
  words: {
    flex: 1,
    gap: Spacing.xs,
  },
  lead: {
    fontSize: 15,
    lineHeight: 20,
  },
  link: {
    height: LINK_ROW,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
    paddingLeft: Spacing.md,
    paddingRight: Spacing.xs,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    backgroundColor: Colors.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  url: {
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 20,
  },
  copy: {
    height: COPY,
    justifyContent: 'center',
    paddingHorizontal: Spacing.lg,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.accent,
  },
  copyText: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
  },
});
