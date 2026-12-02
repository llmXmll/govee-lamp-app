import * as Clipboard from 'expo-clipboard';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/AppText';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { SwitchRow } from '@/components/ui/SwitchRow';
import { TextField } from '@/components/ui/TextField';
import { Spacing } from '@/constants/theme';
import { useConnectionStatus, useLampState } from '@/hooks/useLamp';
import { usePlayerState } from '@/hooks/usePlayer';
import { haptic } from '@/lib/haptics';
import { lamp } from '@/lib/lamp/service';
import { useAppStore } from '@/lib/store/store';

import { useStudioStore } from './studioStore';

const PACKET_BYTES = 20;
const MAX_LOG = 8;

/**
 * "33 05 04 16 00 ..." (spaces optional) -> exactly one 20-byte packet, or a reason: the lamp takes
 * nothing else, so a short or long packet is refused rather than sent.
 */
export function parseHexPacket(text: string): { bytes: Uint8Array } | { error: string } {
  const clean = text.replace(/0x/gi, '').replace(/\s/g, '');
  if (clean.length === 0) return { error: 'Type a packet as hex bytes.' };
  if (/[^0-9a-f]/i.test(clean)) return { error: 'Not hex: only 0-9 and a-f.' };
  if (clean.length % 2 !== 0) return { error: 'Odd number of hex digits.' };
  if (clean.length !== PACKET_BYTES * 2) return { error: `A packet is exactly ${PACKET_BYTES} bytes; this is ${clean.length / 2}.` };
  const bytes = new Uint8Array(PACKET_BYTES);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return { bytes };
}

/**
 * Advanced: the gradient switch, DreamView streaming when the connection can stream, a raw packet
 * console in developer mode when the connection takes raw packets, and the lamp's state as JSON
 * with a copy button.
 */
export function AdvancedTab() {
  const state = useLampState();
  const status = useConnectionStatus();
  const playerState = usePlayerState();
  const developerMode = useAppStore((s) => s.settings.developerMode);
  const transport = lamp.getTransport();
  const capabilities = transport?.capabilities;

  const streaming = useStudioStore((s) => s.streaming);
  const setStreaming = useStudioStore((s) => s.setStreaming);
  // A new connection starts without streaming: forget a flag set for an earlier transport.
  const [streamingTransport, setStreamingTransport] = useState(transport);
  if (streamingTransport !== transport) {
    setStreamingTransport(transport);
    if (streaming) setStreaming(false);
  }
  const [packet, setPacket] = useState('');
  const [log, setLog] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);

  const json = useMemo(
    () =>
      JSON.stringify(
        {
          lamp: state,
          connection: { kind: status.kind, connected: status.connected, detail: status.detail, error: status.error },
          player: { programId: playerState.programId, playing: playerState.playing, fps: playerState.fps },
          profile: { sku: lamp.profile.sku, segments: lamp.profile.segments },
        },
        null,
        2,
      ),
    [state, status, playerState],
  );

  const setGradient = (on: boolean) => {
    haptic('selection');
    void lamp.setGradient(on);
  };
  const toggleStreaming = (on: boolean) => {
    haptic('selection');
    setStreaming(on);
    const t = lamp.getTransport();
    void (on ? t?.startStreaming?.() : t?.stopStreaming?.());
  };
  const sendPacket = () => {
    const parsed = parseHexPacket(packet);
    const t = lamp.getTransport();
    if ('error' in parsed || !t?.raw) {
      haptic('warning');
      setLog((l) => [`Not sent: ${'error' in parsed ? parsed.error : 'the connection takes no raw packets.'}`, ...l].slice(0, MAX_LOG));
      return;
    }
    haptic('light');
    const { bytes } = parsed;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
    t.raw([bytes])
      .then(() => setLog((l) => [`Sent ${PACKET_BYTES} bytes: ${hex}`, ...l].slice(0, MAX_LOG)))
      .catch((e: unknown) => setLog((l) => [`Failed: ${e instanceof Error ? e.message : String(e)}`, ...l].slice(0, MAX_LOG)));
  };
  const copy = () => {
    haptic('success');
    void Clipboard.setStringAsync(json);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <View style={styles.root}>
      <Card padded={false}>
        <SwitchRow title="Gradient" subtitle="Blend colours between segments" value={state.gradient ?? false} onValueChange={setGradient} testID="studio-gradient-switch" />
        {capabilities?.frameStreaming ? (
          <SwitchRow title="Streaming" subtitle="DreamView fast frames for animations" value={streaming} onValueChange={toggleStreaming} testID="studio-streaming-switch" />
        ) : null}
      </Card>

      {developerMode && capabilities?.rawPackets ? (
        <View>
          <SectionHeader title="Raw packets" hint="Developer" />
          <Card style={styles.console}>
            <TextField label="Packet (hex)" value={packet} onChangeText={setPacket} placeholder="33 05 04 16 00" autoCapitalize="none" testID="studio-raw-packet" />
            <Button label="Send packet" variant="secondary" onPress={sendPacket} full testID="studio-raw-send" />
            {log.map((line, i) => (
              <AppText key={`${i}-${line}`} variant="caption" color="textDim" mono>
                {line}
              </AppText>
            ))}
          </Card>
        </View>
      ) : null}

      <View>
        <SectionHeader title="State" hint={copied ? 'Copied' : status.kind ?? 'No lamp'} />
        <Card style={styles.console}>
          <AppText variant="caption" mono testID="studio-state-json">
            {json}
          </AppText>
          <Button label="Copy JSON" variant="secondary" onPress={copy} full testID="studio-copy-state" />
        </Card>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: Spacing.lg,
  },
  console: {
    gap: Spacing.md,
  },
});
