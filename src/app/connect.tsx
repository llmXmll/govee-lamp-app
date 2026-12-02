/**
 * Lamp setup (modal): what LAN Control is, "Scan my Wi-Fi" (discoverLamps; iPhone only), a manual
 * IP (probeLamp), the Govee cloud key, and "Use demo lamp for now". A found lamp is saved to the
 * store and connectLamp() runs; every path ends back on Home.
 *
 * Without a real transport (this build: hasRealTransport() is false, Plan 2 brings LAN and cloud) the
 * screen says plainly that the real lamp connects in the next update: Scan and Connect are disabled,
 * a Govee key is only saved for then (no connect, no success haptic), and the demo lamp still works.
 */
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { AppText, Button, Card, ListRow, PressableScale, Screen, Icon, TextField, type IconName } from '@/components/ui';
import { Colors, HitTarget, Radius, Spacing } from '@/constants/theme';
import { useConnectionStatus } from '@/hooks/useLamp';
import { useSecret } from '@/hooks/useSecret';
import { discoverLamps, isLanAvailable, probeLamp } from '@/lib/govee/discovery';
import type { DiscoveredLamp } from '@/lib/govee/types';
import { haptic } from '@/lib/haptics';
import { isValidIp } from '@/lib/ip';
import { connectLamp, hasRealTransport } from '@/lib/lamp/connection';
import { useAppStore } from '@/lib/store/store';

const GLYPH = 18;
const CLOSE_GLYPH = 20;
/** Shown instead of a scan where UDP is unavailable (a build with LAN, on web or in tests). */
const SCAN_NOTE = 'Scanning needs the iPhone app.';
/** Shown while this build has no LAN or cloud transport (v1). */
export const NEXT_UPDATE_NOTE = 'Connecting to your real lamp arrives in the next update. The app runs on the demo lamp for now.';

function Step({ icon, title, children }: { icon: IconName; title: string; children: React.ReactNode }) {
  return (
    <Card style={styles.step}>
      <View style={styles.stepTitle}>
        <View style={styles.iconBox}>
          <Icon name={icon} size={GLYPH} color={Colors.accent} />
        </View>
        <AppText variant="h3" style={styles.stepTitleText}>
          {title}
        </AppText>
      </View>
      {children}
    </Card>
  );
}

export default function ConnectScreen() {
  const router = useRouter();
  const status = useConnectionStatus();
  const setConnection = useAppStore((s) => s.setConnection);
  const setSettings = useAppStore((s) => s.setSettings);
  const connection = useAppStore((s) => s.connection);
  const cloudKey = useSecret('goveeApiKey');
  const [scanning, setScanning] = useState(false);
  const [found, setFound] = useState<DiscoveredLamp[]>([]);
  const realLamp = hasRealTransport();
  const lanAvailable = realLamp && isLanAvailable();
  const [scanNote, setScanNote] = useState<string | null>(lanAvailable ? null : SCAN_NOTE);
  const [keyNote, setKeyNote] = useState<string | null>(null);
  const [ip, setIp] = useState(connection.ip ?? '');
  const [probing, setProbing] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);

  const goHome = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const use = async (lampFound: DiscoveredLamp) => {
    setBusy(true);
    setConnection({ ip: lampFound.ip, device: lampFound.device, sku: lampFound.sku, lastSeenAt: Date.now() });
    setSettings({ transportPreference: 'lan' });
    const result = await connectLamp();
    setBusy(false);
    haptic(result.error ? 'warning' : 'success');
    goHome();
  };

  const scan = async () => {
    if (!lanAvailable) {
      setScanNote(SCAN_NOTE);
      return;
    }
    setScanning(true);
    setScanNote(null);
    setFound([]);
    try {
      const lamps = await discoverLamps({ onFound: (l) => setFound((prev) => (prev.some((p) => p.ip === l.ip) ? prev : [...prev, l])) });
      if (lamps.length === 0) setScanNote('No lamp answered. Is LAN Control on and the phone on the same Wi-Fi?');
    } catch {
      haptic('warning');
      setScanNote('The scan failed. Check that Local Network access is allowed for Lamp Studio.');
    } finally {
      setScanning(false);
    }
  };

  const manual = async () => {
    const text = ip.trim();
    if (!isValidIp(text)) {
      setManualError('Type the lamp’s IP, like 192.168.1.42');
      return;
    }
    setProbing(true);
    setManualError(null);
    let lampFound: DiscoveredLamp | null = null;
    try {
      lampFound = await probeLamp(text);
    } catch {
      lampFound = null;
    } finally {
      setProbing(false);
    }
    if (!lampFound) {
      haptic('warning');
      setManualError(lanAvailable ? `No lamp answered at ${text}. Check LAN Control and the IP.` : `No lamp answered at ${text}. Connecting over Wi-Fi needs the iPhone app.`);
      return;
    }
    await use(lampFound);
  };

  const saveKey = async () => {
    setBusy(true);
    setKeyNote(null);
    try {
      await cloudKey.save(key.trim() || null);
    } catch (e) {
      haptic('warning');
      setKeyNote(e instanceof Error && e.message ? `The key was not saved: ${e.message}` : 'The key was not saved.');
      return;
    } finally {
      setBusy(false);
    }
    if (!realLamp) {
      // Kept in the Keychain for the update that brings the cloud transport: nothing connects now.
      setKey('');
      setKeyNote('Key saved for the next update.');
      return;
    }
    setBusy(true);
    setSettings({ transportPreference: 'auto' });
    const result = await connectLamp();
    setBusy(false);
    haptic(result.error ? 'warning' : 'success');
    goHome();
  };

  const demo = async () => {
    setBusy(true);
    setSettings({ transportPreference: 'demo' });
    await connectLamp();
    setBusy(false);
    goHome();
  };

  return (
    <Screen
      testID="connect-screen"
      title="Your lamp"
      subtitle={status.detail ?? undefined}
      tabBar={false}
      headerRight={
        <PressableScale testID="connect-close" accessibilityLabel="Close" onPress={goHome} style={styles.close}>
          <Icon name="xmark" size={CLOSE_GLYPH} color={Colors.textDim} />
        </PressableScale>
      }>
      {realLamp ? null : (
        <Card style={styles.step}>
          <AppText testID="connect-next-update" variant="callout" color="textDim">
            {NEXT_UPDATE_NOTE}
          </AppText>
        </Card>
      )}

      <Step icon="wifi" title="Turn on LAN Control">
        <AppText variant="callout" color="textDim">
          In the Govee Home app open your lamp, then Settings, and switch on LAN Control. The lamp then answers this app directly over your Wi-Fi: no account, no cloud.
        </AppText>
      </Step>

      <Step icon="lamp.floor.fill" title="Find the lamp">
        <Button testID="connect-scan" label={scanning ? 'Scanning…' : realLamp ? 'Scan my Wi-Fi' : 'Scan my Wi-Fi (next update)'} loading={scanning} full disabled={!realLamp} onPress={() => void scan()} />
        {scanNote ? (
          <AppText testID="connect-scan-note" variant="caption" color="textDim">
            {scanNote}
          </AppText>
        ) : null}
        {found.map((l) => (
          <ListRow key={l.ip} testID={`connect-found-${l.ip}`} title={`${l.sku} at ${l.ip}`} subtitle={l.device} onPress={() => void use(l)} />
        ))}
        <AppText variant="caption" color="textFaint">
          Or type its IP (the Govee app shows it under Device info).
        </AppText>
        <TextField testID="connect-ip" label="Lamp IP" value={ip} onChangeText={setIp} placeholder="192.168.1.42" keyboardType="numeric" autoCapitalize="none" />
        <Button testID="connect-manual" label={realLamp ? 'Connect' : 'Connect (next update)'} variant="secondary" loading={probing} full disabled={!realLamp} onPress={() => void manual()} />
        {manualError ? (
          <View style={styles.error}>
            <Icon name="exclamationmark.triangle.fill" size={GLYPH} color={Colors.danger} />
            <AppText testID="connect-manual-error" variant="caption" color="danger" style={styles.errorText}>
              {manualError}
            </AppText>
          </View>
        ) : null}
      </Step>

      <Step icon="cloud.fill" title="Govee cloud (optional)">
        <AppText variant="caption" color="textDim">
          Away from home, or if LAN Control is off, the app can use a Govee API key from the Govee Home app (Settings, Apply for API key). Slower, about one command a second.
        </AppText>
        <TextField
          testID="connect-cloud-key"
          label={cloudKey.value ? 'Govee API key (saved)' : 'Govee API key'}
          value={key}
          onChangeText={setKey}
          placeholder={cloudKey.value ? '••••••••' : 'Paste the key'}
          secure
          autoCapitalize="none"
        />
        <Button
          testID="connect-cloud-save"
          label={!key.trim() ? 'Skip' : realLamp ? 'Save key and connect' : 'Save key for the next update'}
          variant="secondary"
          full
          disabled={busy}
          onPress={() => (key.trim() ? void saveKey() : goHome())}
        />
        {keyNote ? (
          <AppText testID="connect-cloud-note" variant="caption" color="textDim">
            {keyNote}
          </AppText>
        ) : null}
      </Step>

      <Button testID="connect-demo" label="Use demo lamp for now" variant="ghost" full disabled={busy} onPress={() => void demo()} />
      <AppText variant="caption" color="textFaint" center>
        The demo lamp lives in the app, so you can try every look before the real one is set up.
      </AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  step: {
    gap: Spacing.md,
  },
  stepTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  stepTitleText: {
    flex: 1,
  },
  iconBox: {
    width: HitTarget - Spacing.sm,
    height: HitTarget - Spacing.sm,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    backgroundColor: Colors.accentTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  close: {
    width: HitTarget,
    height: HitTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  error: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  errorText: {
    flex: 1,
  },
});
