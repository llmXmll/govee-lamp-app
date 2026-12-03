import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { QUICK_COLORS } from '@/components/color/palettes';
import { Slider } from '@/components/color/Slider';
import { Swatches } from '@/components/color/Swatches';
import { AppText } from '@/components/ui/AppText';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Chip } from '@/components/ui/Chip';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { SwitchRow } from '@/components/ui/SwitchRow';
import { LampSwatchColors, Spacing } from '@/constants/theme';
import { useLampProfile, useLampState } from '@/hooks/useLamp';
import { usePreviewFrame } from '@/hooks/usePlayer';
import { parseHex, toHex, type RGB } from '@/lib/color';
import type { MusicOptions } from '@/lib/govee/types';
import { haptic } from '@/lib/haptics';
import { lamp } from '@/lib/lamp/service';

import { PreviewCard } from './PreviewCard';

const DEFAULT_COLOR: RGB = parseHex(LampSwatchColors.red)!;

/**
 * Music: the lamp's six music modes, sensitivity, automatic colours or one colour of your own.
 * Start sends the mode; while it runs, every change is sent as it happens.
 */
export function MusicTab() {
  const lampProfile = useLampProfile();
  const state = useLampState();
  const preview = usePreviewFrame();
  const modes = lampProfile.musicModes;
  const active = state.music;

  const [mode, setMode] = useState(active?.mode ?? modes[0]?.id ?? 1);
  const [sensitivity, setSensitivity] = useState(active?.sensitivity ?? 50);
  const [autoColor, setAutoColor] = useState(active?.autoColor ?? true);
  const [color, setColor] = useState<RGB>(active?.rgb ?? DEFAULT_COLOR);

  const options = (patch: Partial<MusicOptions> = {}): MusicOptions => ({
    mode,
    sensitivity,
    autoColor,
    rgb: autoColor ? undefined : color,
    ...patch,
  });
  const send = (patch: Partial<MusicOptions> = {}) => void lamp.setMusic(options(patch));
  /** Sends only while music mode runs on the lamp. */
  const sendIfActive = (patch: Partial<MusicOptions> = {}) => {
    if (active) send(patch);
  };

  const start = () => {
    haptic('light');
    send();
  };
  const pickMode = (id: number) => {
    setMode(id);
    sendIfActive({ mode: id });
  };
  const toggleAuto = (v: boolean) => {
    setAutoColor(v);
    sendIfActive({ autoColor: v, rgb: v ? undefined : color });
  };
  const pickColor = (hex: string) => {
    const rgb = parseHex(hex);
    if (!rgb) return;
    setColor(rgb);
    sendIfActive({ autoColor: false, rgb });
  };
  const modeName = modes.find((m) => m.id === mode)?.name ?? `Mode ${mode}`;

  return (
    <View style={styles.root}>
      <PreviewCard
        colors={preview.colors}
        brightness={preview.brightness}
        on={preview.on}
        name={active ? `Music · ${modes.find((m) => m.id === active.mode)?.name ?? active.mode}` : 'Music'}
        description={active ? 'Reacting to sound' : 'The lamp listens with its own microphone'}
        tag={active ? 'Listening' : state.on ? 'Live' : 'Off'}
        live={!!active}
        testID="lamp-preview"
      />

      <View>
        <SectionHeader title="Mode" hint={modeName} />
        <View style={styles.wrap}>
          {modes.map((m) => (
            <Chip key={m.id} label={m.name} selected={mode === m.id} onPress={() => pickMode(m.id)} testID={`studio-music-mode-${m.id}`} />
          ))}
        </View>
      </View>

      <Card>
        <Slider
          label="Sensitivity"
          value={sensitivity}
          min={0}
          max={100}
          formatValue={(v) => `${Math.round(v)}%`}
          onChange={(v) => {
            setSensitivity(v);
            sendIfActive({ sensitivity: v });
          }}
          onChangeEnd={(v) => sendIfActive({ sensitivity: v })}
          testID="studio-music-sensitivity"
        />
      </Card>

      <Card padded={false}>
        <SwitchRow title="Auto colour" subtitle="The lamp picks colours with the beat" value={autoColor} onValueChange={toggleAuto} testID="studio-music-auto" />
      </Card>

      {autoColor ? null : (
        <View>
          <SectionHeader title="Colour" hint={toHex(color)} />
          <Swatches colors={QUICK_COLORS} selected={toHex(color)} onSelect={pickColor} testID="studio-music-swatch" />
        </View>
      )}

      <Button label={active ? 'Update music mode' : 'Start music mode'} size="lg" full onPress={start} testID="studio-music-start" />
      {active ? (
        <AppText variant="caption" color="textDim" center>
          Any colour or scene stops music mode.
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: Spacing.lg,
  },
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
});
