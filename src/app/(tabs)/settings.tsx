/**
 * SETTINGS. Direct mode on the iPhone: lamp, AI, app and advanced rows, as before, under "Lamp
 * connection" with the "Use the Mac hub" switch. Hub mode (docs/design/hub-mockup.html):
 * - the lamp row says how the lamp is reached ("Connected via Mac hub" in the browser, "Via Mac hub"
 *   in the app); Lamp Lab, Segments and the transport row are away (they drive a lamp directly);
 * - Friends (the invite card) and You (your name, people here) appear;
 * - in the browser the hub's own things (API keys, the model, the engine, export and import) show
 *   only for the owner, and the keys are the Mac's (secrets.* on the hub);
 * - in the iPhone app the phone's own rows stay; "Pair as owner" shows until the phone is paired,
 *   and Import (owner only on the hub) with it; a paired phone's key saves reach the Mac too.
 */
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, Share, StyleSheet, View } from 'react-native';

import { Avatar, personColor } from '@/components/hub/Avatar';
import { InviteCard } from '@/components/hub/InviteCard';
import { PairCode } from '@/components/hub/PairCode';
import { ConnectionBanner } from '@/components/lamp/ConnectionBanner';
import { SettingsGroup, SettingsRow, SettingsSwitchRow, type TileIcon } from '@/components/settings/SettingsGroup';
import { directLampSummary, EFFORT_OPTIONS, engineSummary, hubLampSummary, maskSecret, MODEL_OPTIONS, modelSummary, runSecretSave, type LampTone } from '@/components/settings/settingsLogic';
import { AppText, Button, Screen, SegmentedControl, TextField } from '@/components/ui';
import { Spacing, type ColorToken } from '@/constants/theme';
import { useHubInfo, useHubName } from '@/hooks/useHubInfo';
import { useConnectionStatus } from '@/hooks/useLamp';
import { useHubSecret, useSecret } from '@/hooks/useSecret';
import { haptic } from '@/lib/haptics';
import { getHubOrigin, pairAsOwner, setHubName, setUseHub } from '@/lib/hub/mode';
import { connectLamp } from '@/lib/lamp/connection';
import { lamp } from '@/lib/lamp/service';
import type { SecretName } from '@/lib/store/secrets';
import { useAppStore } from '@/lib/store/store';
import type { TransportPreference } from '@/lib/store/types';

const ICONS = {
  lamp: { symbol: 'lamp.floor.fill', fallback: '▮', tint: 'accent' },
  segments: { symbol: 'rectangle.split.3x1.fill', fallback: '≡', tint: 'tileIndigo' },
  connection: { symbol: 'antenna.radiowaves.left.and.right', fallback: '◉', tint: 'tileTeal' },
  lab: { symbol: 'waveform.path.ecg', fallback: '~', tint: 'success' },
  key: { symbol: 'key.fill', fallback: '⚷', tint: 'magic', fg: 'magicText' },
  model: { symbol: 'brain.head.profile', fallback: '◎', tint: 'tileOrange' },
  haptics: { symbol: 'iphone.radiowaves.left.and.right', fallback: '≋', tint: 'tileTeal' },
  engine: { symbol: 'dial.medium.fill', fallback: '◐', tint: 'tileIndigo' },
  developer: { symbol: 'hammer.fill', fallback: '⌗', tint: 'tileGrayDark' },
  about: { symbol: 'info.circle.fill', fallback: 'i', tint: 'tileGray' },
  data: { symbol: 'square.and.arrow.up.fill', fallback: '↥', tint: 'tileGrayDark' },
  advanced: { symbol: 'slider.horizontal.3', fallback: '⋯', tint: 'tileGray' },
  hub: { symbol: 'laptopcomputer', fallback: '▭', tint: 'tileTeal', icon: 'laptopcomputer' },
  name: { symbol: 'person.fill', fallback: '•', tint: 'tileIndigo', icon: 'person.fill' },
  people: { symbol: 'person.2.fill', fallback: '••', tint: 'tileTeal', icon: 'person.2.fill' },
} satisfies Record<string, TileIcon>;

const DOT_TONE: Record<LampTone, ColorToken> = { ok: 'text', busy: 'warning', error: 'danger', off: 'textFaint', live: 'success' };
/** The hub cuts names at this length (hub/src/server.ts MAX_NAME). */
const MAX_NAME = 24;
const TRANSPORTS: { value: TransportPreference; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'lan', label: 'Wi-Fi' },
  { value: 'cloud', label: 'Cloud' },
  { value: 'demo', label: 'Demo' },
];

type Section = 'connection' | 'key' | 'model' | 'data' | 'advanced' | 'name' | 'people';

/** Where a key row keeps its value: this device, the Mac hub, or both (a paired iPhone). */
type KeyHome = 'device' | 'hub' | 'both';

/**
 * Secure text field with Save (and Remove once set); the value only ever goes to setSecret. A Keychain
 * failure shows its reason under the buttons and the row is usable again (busy cleared).
 */
function SecretEditor({ name, label, placeholder, home, askMac, testID }: { name: SecretName; label: string; placeholder: string; home: KeyHome; askMac: boolean; testID: string }) {
  const own = useSecret(name);
  const mac = useHubSecret(name, askMac);
  const secret = {
    value: home === 'hub' ? (mac.set ? 'set' : null) : own.value,
    save: async (value: string | null) => {
      if (home !== 'hub') await own.save(value);
      if (home !== 'device') await mac.save(value);
    },
  };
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

/** "Your name": one field and Save; everyone on the hub sees the new name from the next change on. */
function NameEditor({ name, onDone }: { name: string; onDone: () => void }) {
  const [draft, setDraft] = useState(name);
  const clean = draft.trim().slice(0, MAX_NAME);
  const save = () => {
    haptic('success');
    void setHubName(clean);
    onDone();
  };
  return (
    <>
      <TextField testID="settings-name" label="Your name" value={draft} onChangeText={setDraft} placeholder="Your name" />
      <View style={styles.buttons}>
        <Button testID="settings-name-save" label="Save" disabled={clean === '' || clean === name} onPress={save} />
      </View>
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
  const hub = useHubInfo();
  const myName = useHubName();
  const web = Platform.OS === 'web';
  const remote = hub.mode === 'hub';
  /** The hub's own things: anyone's in direct mode, the owner's in hub mode. */
  const owner = !remote || hub.owner;
  /** The browser shows the hub's rows to the owner only; the iPhone app keeps its own rows. */
  const ownRows = web ? owner : true;
  const keyHome: KeyHome = !remote ? 'device' : web ? 'hub' : hub.owner ? 'both' : 'device';
  const anthropicKey = useSecret('anthropicApiKey');
  /** Whether the Mac's keys can be asked about: its owner, connected (asked again after each reconnect). */
  const askMac = keyHome === 'hub' && hub.connected && hub.owner;
  const macKey = useHubSecret('anthropicApiKey', askMac);
  const [open, setOpen] = useState<Section | null>(null);
  const [exported, setExported] = useState('');
  const [importText, setImportText] = useState('');
  const [importResult, setImportResult] = useState<{ ok: boolean; error?: string } | null>(null);

  const toggle = (s: Section) => setOpen((cur) => (cur === s ? null : s));
  const summary = remote ? hubLampSummary(status, hub, web) : directLampSummary(status, connection);
  const version = Constants.expoConfig?.version ?? '1.0';
  const masked = keyHome === 'hub' ? (macKey.set ? 'On your Mac' : null) : maskSecret(anthropicKey.value);
  const inviteUrl = remote ? (web ? (globalThis.location?.origin ?? null) : getHubOrigin()) : null;
  const about = <SettingsRow testID="settings-about" icon={ICONS.about} title="About" value={`Lamp Studio ${version}`} />;
  const keyNote = keyHome === 'hub' ? 'Kept on your Mac, never in exports.' : keyHome === 'both' ? 'Stored in the iPhone Keychain and on your Mac, never in exports.' : 'Stored in the phone’s secure keystore, never in exports.';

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

  const friends =
    remote && inviteUrl ? (
      <SettingsGroup title="Friends" plain>
        <InviteCard url={inviteUrl} />
      </SettingsGroup>
    ) : null;
  const you = remote ? (
    <SettingsGroup title="You">
      <SettingsRow first testID="settings-name-row" icon={ICONS.name} title="Your name" value={myName || 'Not set'} onPress={() => toggle('name')} expanded={open === 'name'}>
        <NameEditor name={myName ?? ''} onDone={() => setOpen(null)} />
      </SettingsRow>
      <SettingsRow testID="settings-people-row" icon={ICONS.people} title="People here" value={String(hub.people)} onPress={hub.names.length > 0 ? () => toggle('people') : undefined} expanded={open === 'people'}>
        {hub.names.map((person, i) => (
          <View key={`${i}-${person}`} style={styles.person}>
            <Avatar name={person} color={personColor(person, hub.names)} />
            <AppText numberOfLines={1} style={styles.personName}>
              {person}
            </AppText>
          </View>
        ))}
      </SettingsRow>
      {ownRows ? null : about}
    </SettingsGroup>
  ) : null;

  return (
    <Screen testID="settings-screen" title="Settings" subtitle={ownRows ? 'Lamp, Claude and the app' : 'Lamp, friends and you'}>
      <View style={styles.stack}>
        <SettingsGroup title={web ? 'Lamp' : 'Lamp connection'}>
          <SettingsRow first testID="settings-lamp-row" icon={ICONS.lamp} title={`Govee ${lamp.profile.sku}`} subtitle={summary.subtitle} value={summary.value} dot={DOT_TONE[summary.tone]} onPress={remote ? undefined : () => router.push('/connect')} />
          {remote ? null : (
            <>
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
            </>
          )}
          {web ? null : <SettingsSwitchRow testID="settings-use-hub" icon={ICONS.hub} title="Use the Mac hub" subtitle="Off: Direct, phone to lamp" value={connection.useHub} onValueChange={(on) => void setUseHub(on)} />}
          {remote ? null : <SettingsRow testID="settings-lamp-lab" icon={ICONS.lab} title="Check my lamp" subtitle="Lamp Lab" accent onPress={() => router.push('/lab')} />}
        </SettingsGroup>
        {!web && remote && hub.connected && !hub.owner ? <PairCode onSubmit={pairAsOwner} /> : null}
      </View>

      {web ? friends : null}
      {web ? you : null}

      {ownRows ? (
        <SettingsGroup title="AI">
          <SettingsRow first testID="settings-anthropic-key-row" icon={ICONS.key} title="Claude API key" subtitle={masked && keyHome !== 'hub' ? 'Key saved' : undefined} value={masked ?? 'Not set'} valueMono={!!masked && keyHome !== 'hub'} onPress={() => toggle('key')} expanded={open === 'key'}>
            <SecretEditor name="anthropicApiKey" label="Claude API key" placeholder="sk-ant-…" home={keyHome} askMac={askMac} testID="settings-anthropic-key" />
            <AppText variant="caption" color="textDim">
              {keyNote}
            </AppText>
          </SettingsRow>
          <SettingsRow testID="settings-model-row" icon={ICONS.model} title="Model" value={modelSummary(settings.aiModel, settings.aiEffort)} onPress={() => toggle('model')} expanded={open === 'model'}>
            <SegmentedControl testID="settings-model" options={MODEL_OPTIONS} value={settings.aiModel} onChange={(aiModel) => setSettings({ aiModel })} />
            <SegmentedControl testID="settings-effort" options={EFFORT_OPTIONS} value={settings.aiEffort} onChange={(aiEffort) => setSettings({ aiEffort })} />
          </SettingsRow>
        </SettingsGroup>
      ) : null}

      {ownRows ? (
        <SettingsGroup title="App">
          {web ? null : <SettingsSwitchRow first testID="settings-haptics" icon={ICONS.haptics} title="Haptics" value={settings.haptics} onValueChange={(haptics) => setSettings({ haptics })} />}
          <SettingsRow first={web} testID="settings-engine" icon={ICONS.engine} title="Light engine" subtitle="Engine Lab" value={engineSummary(settings)} onPress={() => router.push('/engine')} />
          {remote ? null : <SettingsSwitchRow testID="settings-developer" icon={ICONS.developer} title="Developer mode" subtitle="Raw packet tools in Studio" value={settings.developerMode} onValueChange={(developerMode) => setSettings({ developerMode })} />}
          {about}
          <SettingsRow testID="settings-data-row" icon={ICONS.data} title={owner ? 'Export & import' : 'Export'} onPress={() => toggle('data')} expanded={open === 'data'}>
            <View style={styles.buttons}>
              <Button testID="settings-export" label={web ? 'Copy export' : 'Export…'} variant="secondary" onPress={() => void doExport()} />
            </View>
            {exported ? <TextField testID="settings-export-json" label="Exported data (copied)" value={exported} onChangeText={() => undefined} multiline autoCapitalize="none" /> : null}
            {owner ? (
              <>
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
              </>
            ) : null}
          </SettingsRow>
        </SettingsGroup>
      ) : null}

      {web ? null : friends}
      {web ? null : you}

      {ownRows ? (
        <SettingsGroup title="Advanced">
          <SettingsRow first testID="settings-advanced-row" icon={ICONS.advanced} title="Govee cloud & GitHub" subtitle="Optional keys" onPress={() => toggle('advanced')} expanded={open === 'advanced'}>
            <SecretEditor name="goveeApiKey" label="Govee cloud API key" placeholder="From the Govee app, About us" home={keyHome} askMac={askMac} testID="settings-govee-key" />
            <TextField testID="settings-github-repo" label="GitHub repo for ideas" value={settings.githubRepo ?? ''} onChangeText={(v) => setSettings({ githubRepo: v.trim() || null })} placeholder="owner/repo" autoCapitalize="none" />
            <SecretEditor name="githubToken" label="GitHub token" placeholder="ghp_…" home={keyHome} askMac={askMac} testID="settings-github-token" />
          </SettingsRow>
        </SettingsGroup>
      ) : null}

      {web ? null : (
        <AppText variant="caption" color="textFaint" center>
          Installed with Sideloadly · refresh every 7 days
        </AppText>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  buttons: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  /** The lamp group and the pairing card under it: closer together than two groups. */
  stack: {
    gap: Spacing.md,
  },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  personName: {
    flexShrink: 1,
  },
});
