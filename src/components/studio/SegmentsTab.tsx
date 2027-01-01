import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { QUICK_COLORS } from '@/components/color/palettes';
import { Slider } from '@/components/color/Slider';
import { Swatches } from '@/components/color/Swatches';
import { AppText } from '@/components/ui/AppText';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Chip } from '@/components/ui/Chip';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { Spacing } from '@/constants/theme';
import { useLampProfile, useLampState } from '@/hooks/useLamp';
import { usePlayerState } from '@/hooks/usePlayer';
import { parseHex, toHex, type RGB } from '@/lib/color';
import { haptic } from '@/lib/haptics';
import { previewColorsFromState } from '@/lib/lamp/preview';
import { lamp } from '@/lib/lamp/service';

import { PainterStrip } from './PainterStrip';
import { useStudioStore } from './studioStore';
import { LivePreviewCard } from './LivePreviewCard';
import { WheelSheet } from './WheelSheet';
import { gradientFill, mirrorBottomToTop } from './studioLogic';

/**
 * Segments: paint the lamp's segments (the profile's count) with a brush, fill a gradient or mirror
 * the bottom half, apply the colours to the lamp, and set one segment's brightness. The painted
 * colours, brush and selection live in the studio store, so leaving the tab keeps them.
 */
export function SegmentsTab() {
  const lampProfile = useLampProfile();
  const state = useLampState();
  const playerState = usePlayerState();
  const count = lampProfile.segments;

  const { colors: painted, brush, selected } = useStudioStore((s) => s.segments);
  const setSegments = useStudioStore((s) => s.setSegments);
  const [wheel, setWheel] = useState(false);
  const [segmentBrightness, setSegmentBrightness] = useState(state.brightness);

  // Unpainted (or a lamp with another segment count answered): the draft is what the lamp shows,
  // as it was when no program played (a program's frames would repaint the strip at its rate).
  const idleState = useRef(state);
  if (!playerState.playing) idleState.current = state;
  const shown = idleState.current;
  const draft = useMemo(
    () => (painted && painted.length === count ? painted : previewColorsFromState(shown, count)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [painted, count, painted ? null : shown],
  );
  const setDraft = (next: RGB[]) => setSegments({ colors: next });
  const setBrush = (rgb: RGB) => setSegments({ brush: rgb });
  const setSelected = (i: number | null) => setSegments({ selected: i });
  useEffect(() => {
    if (selected !== null && selected >= count) setSegments({ selected: null });
  }, [count, selected, setSegments]);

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
    setDraft(gradientFill(draft[0] ?? brush, brush, draft.length));
  };
  const mirror = () => {
    haptic('light');
    setDraft(mirrorBottomToTop(draft));
  };
  const pickBrush = (hex: string) => {
    const rgb = parseHex(hex);
    if (rgb) setBrush(rgb);
  };

  return (
    <View style={styles.root}>
      <LivePreviewCard
        name={name}
        description={description}
        tag={tag}
        live={!!playing}
        testID="lamp-preview"
      />

      <View>
        <SectionHeader
          title="Segments"
          right={
            <AppText variant="callout" color="accent" style={styles.count} testID="studio-segment-count">
              {count}
            </AppText>
          }
        />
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
            min={lampProfile.brightness.min}
            max={lampProfile.brightness.max}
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
  count: {
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
});
