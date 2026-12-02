import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, Share, StyleSheet, View } from 'react-native';

import { Slider } from '@/components/color/Slider';
import { ConnectionBanner } from '@/components/lamp/ConnectionBanner';
import { SettingsGroup, SettingsRow, SettingsSwitchRow, type TileIcon } from '@/components/settings/SettingsGroup';
import { EFFORT_OPTIONS, lampSummary, maskSecret, MODEL_OPTIONS, modelSummary, runSecretSave, type LampTone } from '@/components/settings/settingsLogic';
import { AppText, Button, Screen, SegmentedControl, TextField } from '@/components/ui';
import { Spacing, type ColorToken } from '@/constants/theme';
import { useConnectionStatus } from '@/hooks/useLamp';
import { useSecret } from '@/hooks/useSecret';
import { haptic } from '@/lib/haptics';
import { connectLamp } from '@/lib/lamp/connection';
import { lamp } from '@/lib/lamp/service';
import type { SecretName } from '@/lib/store/secrets';
import { MAX_FPS, MIN_FPS, useAppStore } from '@/lib/store/store';
import type { TransportPreference } from '@/lib/store/types';

const ICONS = {
  lamp: { symbol: 'lamp.floor.fill', fallback: '▮', tint: 'accent' },
  segments: { symbol: 'rectangle.split.3x1.fill', fallback: '≡', tint: 'tileIndigo' },
  connection: { symbol: 'antenna.radiowaves.left.and.right', fallback: '◉', tint: 'tileTeal' },
  lab: { symbol: 'waveform.path.ecg', fallback: '~', tint: 'success' },
  key: { symbol: 'key.fill', fallback: '⚷', tint: 'magic', fg: 'magicText' },
  model: { symbol: 'brain.head.profile', fallback: '◎', tint: 'tileOrange' },
  haptics: { symbol: 'iphone.radiowaves.left.and.right', fallback: '≋', tint: 'tileTeal' },
  fps: { symbol: 'speedometer', fallback: '◔', tint: 'tileIndigo' },
  developer: { symbol: 'hammer.fill', fallback: '⌗', tint: 'tileGrayDark' },
  about: { symbol: 'info.circle.fill', fallback: 'i', tint: 'tileGray' },
  data: { symbol: 'square.and.arrow.up.fill', fallback: '↥', tint: 'tileGrayDark' },
  advanced: { symbol: 'slider.horizontal.3', fallback: '⋯', tint: 'tileGray' },
} satisfies Record<string, TileIcon>;

const DOT_TONE: Record<LampTone, ColorToken> = { ok: 'success', busy: 'warning', error: 'danger', off: 'textFaint' };
const TRANSPORTS: { value: TransportPreference; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'lan', label: 'Wi-Fi' },
  { value: 'cloud', label: 'Cloud' },
  { value: 'demo', label: 'Demo' },
];

type Section = 'connection' | 'key' | 'model' | 'fps' | 'data' | 'advanced';

/**
 * Secure text field with Save (and Remove once set); the value only ever goes to setSecret. A Keychain
 * failure shows its reason under the buttons and the row is usable again (busy cleared).
 */
function SecretEditor({ name, label, placeholder, testID }: { name: SecretName; label: string; placeholder: string; testID: string }) {
  const secret = useSecret(name);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (value: string | null) => {
    setBusy(true);
    setError(null);
    const result = await runSecretSave(() => secret.save(value));
    setBusy(false);
    if (result.ok) {
      setDraft('');
      haptic('success');
    } else {
      setError(result.error);
      haptic('warning');
    }
  };
  return (
    <>
      <TextField testID={testID} label={label} value={draft} onChangeText={setDraft} placeholder={secret.value ? 'Paste a new key to replace it' : placeholder} secure />
      <View style={styles.buttons}>
        <Button testID={`${testID}-save`} label="Save" disabled={busy || draft.trim() === ''} loading={busy} onPress={() => void save(draft)} />
        {secret.value ? <Button testID={`${testID}-remove`} label="Remove" variant="ghost" disabled={busy} onPress={() => void save(null)} /> : null}
      </View>
      {error ? (
        <AppText testID={`${testID}-error`} variant="caption" color="danger">
          {error}
        </AppText>
      ) : null}
    </>
  );
}

export default function SettingsScreen() {
  const status = useConnectionStatus();
  const connection = useAppStore((s) => s.connection);
  const settings = useAppStore((s) => s.settings);
  const setSettings = useAppStore((s) => s.setSettings);
  const exportData = useAppStore((s) => s.exportData);
  const importData = useAppStore((s) => s.importData);
  const anthropicKey = useSecret('anthropicApiKey');
  const [open, setOpen] = useState<Section | null>(null);
  const [exported, setExported] = useState('');
  const [importText, setImportText] = useState('');
  const [importResult, setImportResult] = useState<{ ok: boolean; error?: string } | null>(null);

  const toggle = (s: Section) => setOpen((cur) => (cur === s ? null : s));
  const summary = lampSummary(status, connection);
  const version = Constants.expoConfig?.version ?? '1.0';
  const masked = maskSecret(anthropicKey.value);

  const doExport = async () => {
    const json = exportData();
    setExported(json);
    if (Platform.OS === 'web') await Clipboard.setStringAsync(json);
    else await Share.share({ message: json, title: 'Lamp Studio data' });
    haptic('success');
  };
  const doImport = () => {
    const result = importData(importText);
    setImportResult(result);
    haptic(result.ok ? 'success' : 'warning');
    if (result.ok) setImportText('');
  };

  return (
    <Screen testID="settings-screen" title="Settings" subtitle="Lamp, Claude and the app">
      <SettingsGroup title="Lamp">
        <SettingsRow first testID="settings-lamp-row" icon={ICONS.lamp} title={`Govee ${lamp.profile.sku}`} subtitle={summary.subtitle} value={summary.value} dot={DOT_TONE[summary.tone]} onPress={() => router.push('/connect')} />
        <SettingsRow testID="settings-segments" icon={ICONS.segments} title="Segments" value={String(lamp.profile.segments)} />
        <SettingsRow testID="settings-connection-row" icon={ICONS.connection} title="Connection" value={TRANSPORTS.find((t) => t.value === settings.transportPreference)?.label} onPress={() => toggle('connection')} expanded={open === 'connection'}>
          <SegmentedControl testID="settings-transport" options={TRANSPORTS} value={settings.transportPreference} onChange={(transportPreference) => setSettings({ transportPreference })} />
          <ConnectionBanner status={status} onPress={() => router.push('/connect')} />
          <View style={styles.buttons}>
            <Button testID="settings-reconnect" label="Reconnect" variant="secondary" loading={status.connecting} onPress={() => void connectLamp()} />
            <Button testID="settings-setup" label="Set up lamp" variant="ghost" onPress={() => router.push('/connect')} />
          </View>
          {status.detail ? (
            <AppText variant="caption" color="textDim">
              {status.detail}
            </AppText>
          ) : null}
        </SettingsRow>
        <SettingsRow testID="settings-lamp-lab" icon={ICONS.lab} title="Check my lamp" subtitle="Lamp Lab" accent onPress={() => router.push('/lab')} />
      </SettingsGroup>

      <SettingsGroup title="AI">
        <SettingsRow first testID="settings-anthropic-key-row" icon={ICONS.key} title="Claude API key" subtitle={masked ? 'Key saved' : undefined} value={masked ?? 'Not set'} valueMono={!!masked} onPress={() => toggle('key')} expanded={open === 'key'}>
          <SecretEditor name="anthropicApiKey" label="Claude API key" placeholder="sk-ant-…" testID="settings-anthropic-key" />
          <AppText variant="caption" color="textDim">
            Stored in the iPhone Keychain, never in exports.
          </AppText>
        </SettingsRow>
        <SettingsRow testID="settings-model-row" icon={ICONS.model} title="Model" value={modelSummary(settings.aiModel, settings.aiEffort)} onPress={() => toggle('model')} expanded={open === 'model'}>
          <SegmentedControl testID="settings-model" options={MODEL_OPTIONS} value={settings.aiModel} onChange={(aiModel) => setSettings({ aiModel })} />
          <SegmentedControl testID="settings-effort" options={EFFORT_OPTIONS} value={settings.aiEffort} onChange={(aiEffort) => setSettings({ aiEffort })} />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title="App">
        <SettingsSwitchRow first testID="settings-haptics" icon={ICONS.haptics} title="Haptics" value={settings.haptics} onValueChange={(haptics) => setSettings({ haptics })} />
        <SettingsRow testID="settings-fps-row" icon={ICONS.fps} title="Max frame rate" value={`${settings.maxFps} fps`} onPress={() => toggle('fps')} expanded={open === 'fps'}>
          <Slider testID="settings-fps" label="Frames per second" value={settings.maxFps} min={MIN_FPS} max={MAX_FPS} step={1} onChange={(maxFps) => setSettings({ maxFps })} formatValue={(v) => `${v} fps`} />
        </SettingsRow>
        <SettingsSwitchRow testID="settings-developer" icon={ICONS.developer} title="Developer mode" subtitle="Raw packet tools in Studio" value={settings.developerMode} onValueChange={(developerMode) => setSettings({ developerMode })} />
        <SettingsRow testID="settings-about" icon={ICONS.about} title="About" value={`Lamp Studio ${version}`} />
        <SettingsRow testID="settings-data-row" icon={ICONS.data} title="Export & import" onPress={() => toggle('data')} expanded={open === 'data'}>
          <View style={styles.buttons}>
            <Button testID="settings-export" label={Platform.OS === 'web' ? 'Copy export' : 'Export…'} variant="secondary" onPress={() => void doExport()} />
          </View>
          {exported ? <TextField testID="settings-export-json" label="Exported data (copied)" value={exported} onChangeText={() => undefined} multiline autoCapitalize="none" /> : null}
          <TextField testID="settings-import" label="Import" value={importText} onChangeText={setImportText} placeholder="Paste exported JSON here" multiline autoCapitalize="none" />
          <View style={styles.buttons}>
            <Button testID="settings-import-apply" label="Import" variant="secondary" disabled={importText.trim() === ''} onPress={doImport} />
          </View>
          {importResult && !importResult.ok ? (
            <AppText testID="settings-import-error" variant="caption" color="danger">
              Could not import: {importResult.error ?? 'invalid data'}
            </AppText>
          ) : null}
          {importResult?.ok ? (
            <AppText testID="settings-import-ok" variant="caption" color="success">
              Imported.
            </AppText>
          ) : null}
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title="Advanced">
        <SettingsRow first testID="settings-advanced-row" icon={ICONS.advanced} title="Govee cloud & GitHub" subtitle="Optional keys" onPress={() => toggle('advanced')} expanded={open === 'advanced'}>
          <SecretEditor name="goveeApiKey" label="Govee cloud API key" placeholder="From the Govee app, About us" testID="settings-govee-key" />
          <TextField testID="settings-github-repo" label="GitHub repo for ideas" value={settings.githubRepo ?? ''} onChangeText={(v) => setSettings({ githubRepo: v.trim() || null })} placeholder="owner/repo" autoCapitalize="none" />
          <SecretEditor name="githubToken" label="GitHub token" placeholder="ghp_…" testID="settings-github-token" />
        </SettingsRow>
      </SettingsGroup>

      <AppText variant="caption" color="textFaint" center>
        Installed with Sideloadly · refresh every 7 days
      </AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  buttons: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
});
