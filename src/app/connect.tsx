/**
 * Lamp setup (modal). Every action goes through src/lib/lamp/setup.ts, which returns one sentence
 * or a connection: "Scan my Wi-Fi" (scanForLamps, one row per lamp found -> connectToLamp), a typed
 * IP (connectByIp), the Govee cloud key (saveCloudKey), and "Use demo lamp for now". Each sentence
 * shows under the control it came from; a refused Local Network permission gets a Retry button.
 *
 * A connection that only reached the demo lamp is not "connected": its status.detail shows and the
 * controls stay. A first LAN connection asks the green check (sendGreenCheck paints the lamp green,
 * answerGreenCheck records what the owner saw, then the lamp state is refreshed); "Later" records
 * nothing. Every connection ends back on Home.
 *
 * One action runs at a time (the other buttons are disabled, a double tap does nothing). The Govee
 * key leaves component state the moment it is submitted, whatever the outcome: a failed key is typed
 * again, not resent.
 */
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, Card, ListRow, PressableScale, Screen, Icon, TextField, type IconName } from '@/components/ui';
import { Colors, HitTarget, Radius, Spacing } from '@/constants/theme';
import { useConnectionStatus } from '@/hooks/useLamp';
import { useSecret } from '@/hooks/useSecret';
import type { DiscoveredLamp } from '@/lib/govee/types';
import { haptic } from '@/lib/haptics';
import { connectLamp } from '@/lib/lamp/connection';
import { lamp } from '@/lib/lamp/service';
import { answerGreenCheck, connectByIp, connectToLamp, saveCloudKey, scanForLamps, sendGreenCheck, SETUP_COPY, type SetupOutcome } from '@/lib/lamp/setup';
import { useAppStore } from '@/lib/store/store';

const GLYPH = 18;
const CLOSE_GLYPH = 20;
const CHECK_GLYPH = 28;
const LAMP_NAME = 'Govee Floor Lamp';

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

/** One sentence under a control; the Local Network refusal gets a Retry button where a retry can help. */
function Note({ testID, message, onRetry }: { testID: string; message: string | null; onRetry?: () => void }) {
  if (!message) return null;
  const refused = onRetry !== undefined && message === SETUP_COPY.permission;
  return (
    <View style={styles.note}>
      <View style={styles.noteRow}>
        <Icon name="exclamationmark.triangle.fill" size={GLYPH} color={Colors.textDim} />
        <AppText testID={testID} variant="caption" color="textDim" style={styles.noteText}>
          {message}
        </AppText>
      </View>
      {refused ? <Button testID={`${testID.replace(/-note$/, '')}-retry`} label="Retry" variant="secondary" size="sm" onPress={onRetry} /> : null}
    </View>
  );
}

export default function ConnectScreen() {
  const router = useRouter();
  const status = useConnectionStatus();
  const setSettings = useAppStore((s) => s.setSettings);
  const connection = useAppStore((s) => s.connection);
  const cloudKey = useSecret('goveeApiKey');
  const [scanning, setScanning] = useState(false);
  const [found, setFound] = useState<DiscoveredLamp[]>([]);
  const [scanNote, setScanNote] = useState<string | null>(null);
  const [ip, setIp] = useState(connection.ip ?? '');
  const [ipBusy, setIpBusy] = useState(false);
  const [ipNote, setIpNote] = useState<string | null>(null);
  const [key, setKey] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyNote, setKeyNote] = useState<string | null>(null);
  const [greenCheck, setGreenCheck] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The action in flight, if any: set synchronously so a second tap before the re-render is ignored too. */
  const inFlight = useRef(false);

  const goHome = () => (router.canGoBack() ? router.back() : router.replace('/'));

  /** Runs one action at a time; a tap while another runs does nothing. */
  const run = async (action: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  /** What a setup call ended in, shown under the control it came from. */
  const finish = async (outcome: SetupOutcome, note: (m: string | null) => void) => {
    if (!outcome.ok) {
      haptic('warning');
      note(outcome.message);
      return;
    }
    if (outcome.status.kind === 'demo') {
      // Only the demo lamp answered: say so and keep the controls; never "connected".
      haptic('warning');
      note(outcome.status.detail);
      return;
    }
    note(null);
    if (outcome.needsGreenCheck && (await sendGreenCheck())) {
      setGreenCheck(true);
      return;
    }
    haptic('success');
    goHome();
  };

  const scan = () =>
    run(async () => {
      setScanning(true);
      setScanNote(null);
      setFound([]);
      const result = await scanForLamps({ onFound: (l) => setFound((prev) => (prev.some((p) => p.device === l.device) ? prev : [...prev, l])) });
      setScanning(false);
      setFound(result.lamps);
      if (result.message) haptic('warning');
      setScanNote(result.message);
    });

  const pickLamp = (l: DiscoveredLamp) => run(async () => finish(await connectToLamp(l), setScanNote));

  const manual = () =>
    run(async () => {
      setIpBusy(true);
      setIpNote(null);
      const outcome = await connectByIp(ip);
      setIpBusy(false);
      await finish(outcome, setIpNote);
    });

  const saveKey = () =>
    run(async () => {
      // The key leaves the state before the check runs; whatever the outcome, it is not kept.
      const submitted = key;
      setKey('');
      setKeyBusy(true);
      setKeyNote(null);
      const outcome = await saveCloudKey(submitted);
      setKeyBusy(false);
      await finish(outcome, setKeyNote);
    });

  const answerGreen = (seen: boolean | null) =>
    run(async () => {
      if (seen !== null) answerGreenCheck(seen);
      await lamp.refresh();
      haptic('success');
      goHome();
    });

  const demo = () =>
    run(async () => {
      setSettings({ transportPreference: 'demo' });
      await connectLamp();
      goHome();
    });

  if (greenCheck) {
    return (
      <Screen testID="connect-screen" title="Your lamp" subtitle={status.detail ?? undefined} tabBar={false}>
        <Card testID="connect-green-check" style={styles.step}>
          <View style={styles.stepTitle}>
            <Icon name="lightbulb.fill" size={CHECK_GLYPH} color={Colors.success} />
            <AppText variant="h3" style={styles.stepTitleText}>
              {SETUP_COPY.greenCheck}
            </AppText>
          </View>
          <Button testID="connect-green-yes" label={SETUP_COPY.greenYes} full disabled={busy} onPress={() => void answerGreen(true)} />
          <Button testID="connect-green-no" label={SETUP_COPY.greenNo} variant="secondary" full disabled={busy} onPress={() => void answerGreen(false)} />
          <Button testID="connect-green-later" label={SETUP_COPY.greenLater} variant="ghost" full disabled={busy} onPress={() => void answerGreen(null)} />
        </Card>
      </Screen>
    );
  }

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
      <Step icon="wifi" title="Turn on LAN Control">
        <AppText variant="callout" color="textDim">
          In the Govee Home app open your lamp, then Settings, and switch on LAN Control. The lamp then answers this app directly over your Wi-Fi: no account, no cloud.
        </AppText>
      </Step>

      <Step icon="lamp.floor.fill" title="Find the lamp">
        <Button testID="connect-scan" label={scanning ? 'Scanning...' : 'Scan my Wi-Fi'} loading={scanning} full disabled={busy} onPress={() => void scan()} />
        {found.map((l) => (
          <ListRow key={l.device} testID={`connect-lamp-${l.device}`} title={`${LAMP_NAME} · ${l.ip}`} subtitle={l.device} onPress={() => void pickLamp(l)} />
        ))}
        <Note testID="connect-scan-note" message={scanNote} onRetry={() => void scan()} />
        <AppText variant="caption" color="textFaint">
          Or type its IP (the Govee app shows it under Device info).
        </AppText>
        <TextField testID="connect-ip" label="Lamp IP" value={ip} onChangeText={setIp} placeholder="192.168.1.42" keyboardType="numeric" autoCapitalize="none" />
        <Button testID="connect-ip-go" label="Connect" variant="secondary" loading={ipBusy} full disabled={busy} onPress={() => void manual()} />
        <Note testID="connect-ip-note" message={ipNote} onRetry={() => void manual()} />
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
          placeholder={cloudKey.value ? 'Saved. Paste a new key to replace it' : 'Paste the key'}
          secure
          autoCapitalize="none"
        />
        <Button testID="connect-cloud-go" label="Save key and connect" variant="secondary" loading={keyBusy} full disabled={busy} onPress={() => void saveKey()} />
        <Note testID="connect-cloud-note" message={keyNote} />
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
  note: {
    gap: Spacing.sm,
  },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  noteText: {
    flex: 1,
  },
});
