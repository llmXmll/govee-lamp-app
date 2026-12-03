/**
 * Renders a custom panel (src/lib/panels/panel.ts): sections of widgets that drive the lamp and
 * the player. Widgets get testIDs `panel-w-<sectionIndex>-<widgetIndex>`. Emoji fields are content
 * the renderer does not show (docs/design: no emoji in the UI).
 */
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ColorWheel } from '@/components/color/ColorWheel';
import { QUICK_COLORS } from '@/components/color/palettes';
import { Slider } from '@/components/color/Slider';
import { Swatches } from '@/components/color/Swatches';
import { SegmentPainter } from '@/components/lamp/SegmentPainter';
import { AppText, Button, Card, SectionHeader, SwitchRow } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useLampProfile } from '@/hooks/useLamp';
import { parseHex, toHex, type RGB } from '@/lib/color';
import { findProgram as findStoredProgram, player, type Player } from '@/lib/engine/player';
import type { LightProgram } from '@/lib/engine/program';
import { H8076_PROFILE } from '@/lib/govee/profile';
import { missingProgramIds } from '@/lib/lamp/availability';
import { lamp, type LampService } from '@/lib/lamp/service';
import type { PanelSpec, Widget } from '@/lib/panels/panel';

export type PanelDeps = {
  lamp?: Pick<LampService, 'run' | 'setBrightness' | 'setWhite' | 'setColor' | 'setSegments' | 'playScene'>;
  player?: Pick<Player, 'play' | 'setParam' | 'getState'>;
  findProgram?: (id: string) => LightProgram | undefined;
};

export type PanelRendererProps = {
  panel: PanelSpec;
  deps?: PanelDeps;
  /** Segment count for the painter (default: the lamp's profile). */
  segments?: number;
};

const WHITE_RANGE = { min: H8076_PROFILE.kelvin.min, max: H8076_PROFILE.kelvin.max, step: 100, initial: 2700 };
const BRIGHTNESS_RANGE = { min: 1, max: 100, step: 1, initial: 80 };
const PAINTER_HEIGHT = 240;
const DEFAULT_COLOR: RGB = { r: 255, g: 181, b: 71 };

export function PanelRenderer({ panel, deps, segments }: PanelRendererProps) {
  const lampProfile = useLampProfile();
  const resolved = useMemo<Required<PanelDeps>>(
    () => ({ lamp: deps?.lamp ?? lamp, player: deps?.player ?? player, findProgram: deps?.findProgram ?? findStoredProgram }),
    [deps],
  );
  const segmentCount = segments ?? lampProfile.segments;
  return (
    <View style={styles.sections}>
      {panel.sections.map((section, s) => (
        <View key={s}>
          {section.title ? <SectionHeader title={section.title} /> : null}
          <Card style={styles.card}>
            {section.widgets.map((widget, w) => (
              <WidgetView key={w} widget={widget} deps={resolved} segments={segmentCount} testID={`panel-w-${s}-${w}`} />
            ))}
          </Card>
        </View>
      ))}
    </View>
  );
}

type WidgetProps = { widget: Widget; deps: Required<PanelDeps>; segments: number; testID: string };

function WidgetView({ widget, deps, segments, testID }: WidgetProps) {
  switch (widget.type) {
    case 'button': {
      // A persisted button naming a program a later build removed renders disabled, never "Program not found".
      const missing = missingProgramIds(widget.action, (id) => deps.findProgram(id) !== undefined).length > 0;
      return (
        <View style={styles.stack}>
          <Button label={widget.label} variant="secondary" full disabled={missing} testID={testID} onPress={() => void deps.lamp.run(widget.action)} />
          {missing ? (
            <AppText variant="caption" color="textFaint" center>
              Not available
            </AppText>
          ) : null}
        </View>
      );
    }
    case 'toggle':
      return <ToggleWidget widget={widget} deps={deps} testID={testID} />;
    case 'slider':
      return <SliderWidget widget={widget} deps={deps} testID={testID} />;
    case 'colorPicker':
      return <ColorPickerWidget widget={widget} deps={deps} testID={testID} />;
    case 'palette':
      return (
        <Labelled label={widget.label}>
          <Swatches colors={widget.colors} onSelect={(hex) => sendColor(deps, hex)} testID={testID} />
        </Labelled>
      );
    case 'segmentPainter':
      return <PainterWidget label={widget.label} deps={deps} segments={segments} testID={testID} />;
    case 'program': {
      const program = deps.findProgram(widget.programId);
      return (
        <View style={styles.stack}>
          <Button
            label={widget.label}
            variant="primary"
            full
            disabled={!program}
            testID={testID}
            onPress={() => {
              if (program) void deps.player.play(program);
            }}
          />
          {!program ? (
            <AppText variant="caption" color="textFaint" center>
              Not available
            </AppText>
          ) : null}
        </View>
      );
    }
    case 'scene':
      return <Button label={widget.label} variant="secondary" full testID={testID} onPress={() => void deps.lamp.playScene({ code: widget.code, name: widget.label })} />;
    case 'note':
      return (
        <AppText color="textDim" testID={testID}>
          {widget.text}
        </AppText>
      );
    default:
      // A widget kind this build does not know (newer data): say so instead of crashing the panel.
      return (
        <AppText variant="caption" color="textFaint" testID={testID}>
          Unsupported control
        </AppText>
      );
  }
}

function sendColor(deps: Required<PanelDeps>, hex: string) {
  const rgb = parseHex(hex);
  if (rgb) void deps.lamp.setColor(rgb);
}

function Labelled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={styles.stack}>
      <AppText variant="caption" color="textDim" style={styles.label}>
        {label}
      </AppText>
      {children}
    </View>
  );
}

function ToggleWidget({ widget, deps, testID }: { widget: Extract<Widget, { type: 'toggle' }>; deps: Required<PanelDeps>; testID: string }) {
  const [on, setOn] = useState(false);
  return (
    <SwitchRow
      title={widget.label}
      value={on}
      testID={testID}
      onValueChange={(v) => {
        setOn(v);
        void deps.lamp.run(v ? widget.onAction : widget.offAction);
      }}
    />
  );
}

function SliderWidget({ widget, deps, testID }: { widget: Extract<Widget, { type: 'slider' }>; deps: Required<PanelDeps>; testID: string }) {
  const param =
    widget.target === 'programParam' && widget.programId && widget.paramKey
      ? deps.findProgram(widget.programId)?.params?.find((p) => p.key === widget.paramKey)
      : undefined;
  const range = widget.target === 'white' ? WHITE_RANGE : widget.target === 'brightness' ? BRIGHTNESS_RANGE : null;
  const min = widget.min ?? param?.min ?? range?.min ?? 0;
  const max = widget.max ?? param?.max ?? range?.max ?? 100;
  const step = widget.step ?? param?.step ?? range?.step ?? 1;
  const initial = typeof param?.default === 'number' ? param.default : (range?.initial ?? min);
  const [value, setValue] = useState(initial);
  const missing = widget.target === 'programParam' && !widget.paramKey;
  const send = (v: number) => {
    setValue(v);
    if (widget.target === 'brightness') void deps.lamp.setBrightness(v);
    else if (widget.target === 'white') void deps.lamp.setWhite(v);
    else if (widget.paramKey) deps.player.setParam(widget.paramKey, v);
  };
  const format = widget.target === 'white' ? (v: number) => `${Math.round(v)} K` : widget.target === 'brightness' ? (v: number) => `${Math.round(v)}%` : undefined;
  return <Slider testID={testID} label={widget.label} value={value} min={min} max={max} step={step} onChange={send} formatValue={format} disabled={missing} />;
}

function ColorPickerWidget({ widget, deps, testID }: { widget: Extract<Widget, { type: 'colorPicker' }>; deps: Required<PanelDeps>; testID: string }) {
  const [color, setColor] = useState<RGB>(DEFAULT_COLOR);
  const apply = (rgb: RGB) => {
    if (widget.target === 'lamp') void deps.lamp.setColor(rgb);
    else if (widget.paramKey) deps.player.setParam(widget.paramKey, toHex(rgb));
  };
  return (
    <Labelled label={widget.label}>
      <View style={styles.center}>
        <ColorWheel
          testID={testID}
          value={color}
          onChange={(rgb) => {
            setColor(rgb);
            apply(rgb);
          }}
          onChangeEnd={(rgb) => {
            setColor(rgb);
            apply(rgb);
          }}
        />
      </View>
    </Labelled>
  );
}

function PainterWidget({ label, deps, segments, testID }: { label: string; deps: Required<PanelDeps>; segments: number; testID: string }) {
  const [brush, setBrush] = useState(QUICK_COLORS[2]);
  const [colors, setColors] = useState<RGB[]>(() => Array.from({ length: segments }, () => DEFAULT_COLOR));
  return (
    <Labelled label={label}>
      <Swatches colors={QUICK_COLORS} selected={brush} onSelect={setBrush} testID={`${testID}-brush`} />
      <SegmentPainter
        testID={testID}
        value={colors}
        brush={parseHex(brush) ?? DEFAULT_COLOR}
        height={PAINTER_HEIGHT}
        onChange={setColors}
        onChangeEnd={(next) => {
          setColors(next);
          void deps.lamp.setSegments(next);
        }}
      />
    </Labelled>
  );
}

const styles = StyleSheet.create({
  sections: {
    gap: Spacing.lg,
  },
  card: {
    gap: Spacing.md,
  },
  stack: {
    gap: Spacing.sm,
  },
  label: {
    fontWeight: '600',
  },
  center: {
    alignItems: 'center',
  },
});
