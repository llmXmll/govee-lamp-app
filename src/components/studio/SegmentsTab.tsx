import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { QUICK_COLORS } from '@/components/color/palettes';
import { Slider } from '@/components/color/Slider';
import { Swatches } from '@/components/color/Swatches';
import { AppText } from '@/components/ui/AppText';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Chip } from '@/components/ui/Chip';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { LampSwatchColors, Spacing } from '@/constants/theme';
import { useLampState } from '@/hooks/useLamp';
import { usePlayerState, usePreviewFrame } from '@/hooks/usePlayer';
import { parseHex, toHex, type RGB } from '@/lib/color';
import { haptic } from '@/lib/haptics';
import { previewColorsFromState } from '@/lib/lamp/preview';
import { lamp } from '@/lib/lamp/service';

import { PainterStrip } from './PainterStrip';
import { PreviewCard } from './PreviewCard';
import { WheelSheet } from './WheelSheet';
import { gradientFill, mirrorBottomToTop } from './studioLogic';

const DEFAULT_BRUSH: RGB = parseHex(LampSwatchColors.red)!;

/**
 * Segments: paint the lamp's segments (the profile's count) with a brush, fill a gradient or mirror
 * the bottom half, apply the colours to the lamp, and set one segment's brightness.
 */
export function SegmentsTab() {
  const state = useLampState();
  const preview = usePreviewFrame();
  const playerState = usePlayerState();
  const count = lamp.profile.segments;

  const [draft, setDraft] = useState<RGB[]>(() => previewColorsFromState(state, count));
  const [brush, setBrush] = useState<RGB>(DEFAULT_BRUSH);
  const [selected, setSelected] = useState<number | null>(null);
  const [wheel, setWheel] = useState(false);
  const [segmentBrightness, setSegmentBrightness] = useState(state.brightness);

  // A lamp with a different segment count (the real one answered) resizes the draft.
  useEffect(() => {
    setDraft((d) => (d.length === count ? d : previewColorsFromState(lamp.getState(), count)));
    setSelected((s) => (s !== null && s >= count ? null : s));
  }, [count]);

  const brushHex = toHex(brush);
  const playing = playerState.playing && playerState.program;
  const name = playing ? playerState.program!.name : 'Lamp';
  const tag = playing ? `Playing · ${playerState.fps} fps` : state.on ? 'Live' : 'Off';
  const description = useMemo(() => `${count} segments · ${state.on ? `${Math.round(state.brightness)}%` : 'off'}`, [count, state.on, state.brightness]);

  const apply = () => {
    haptic('light');
    void lamp.setSegments(draft);
  };
  const fillGradient = () => {
    haptic('light');
    setDraft((d) => gradientFill(d[0] ?? brush, brush, d.length));
  };
  const mirror = () => {
    haptic('light');
    setDraft((d) => mirrorBottomToTop(d));
  };
  const pickBrush = (hex: string) => {
    const rgb = parseHex(hex);
    if (rgb) setBrush(rgb);
  };

  return (
    <View style={styles.root}>
      <PreviewCard
        colors={preview.colors}
        brightness={preview.brightness}
        on={preview.on}
        name={name}
        description={description}
        tag={tag}
        live={!!playing}
        testID="lamp-preview"
      />

      <View>
        <SectionHeader title="Segments" hint={String(count)} />
        <PainterStrip value={draft} brush={brush} selected={selected} onChange={setDraft} onChangeEnd={setDraft} onSelect={setSelected} testID="painter" />
        <View style={styles.tools}>
          <Chip label="Gradient fill" onPress={fillGradient} testID="studio-gradient-fill" />
          <Chip label="Mirror" onPress={mirror} testID="studio-mirror" />
          <AppText variant="caption" color="textDim" style={styles.hint} numberOfLines={1}>
            Tap or drag to paint
          </AppText>
        </View>
      </View>

      <View>
        <SectionHeader title="Brush" hint={brushHex} />
        <Swatches colors={QUICK_COLORS} selected={brushHex} onSelect={pickBrush} testID="swatch" />
        <View style={styles.tools}>
          <Chip label="More colours" dot={brushHex} onPress={() => setWheel(true)} testID="studio-brush-more" />
        </View>
      </View>

      <Button label="Apply to lamp" size="lg" full onPress={apply} testID="studio-apply" />

      {selected !== null ? (
        <Card testID="studio-segment-brightness-card">
          <Slider
            label={`Segment ${selected + 1} brightness`}
            value={segmentBrightness}
            min={lamp.profile.brightness.min}
            max={lamp.profile.brightness.max}
            formatValue={(v) => `${Math.round(v)}%`}
            onChange={(v) => {
              setSegmentBrightness(v);
              void lamp.setSegmentBrightness([selected], v);
            }}
            onChangeEnd={(v) => void lamp.setSegmentBrightness([selected], v)}
            testID="studio-segment-brightness"
          />
        </Card>
      ) : null}

      <WheelSheet visible={wheel} title="Brush colour" value={brush} onChange={setBrush} onClose={() => setWheel(false)} testID="studio-wheel" />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: Spacing.lg,
  },
  tools: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    marginTop: Spacing.sm,
  },
  hint: {
    flex: 1,
    textAlign: 'right',
  },
});
