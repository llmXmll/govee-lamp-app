import { SymbolView } from 'expo-symbols';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';

import { AppText } from '@/components/ui/AppText';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { PressableScale } from '@/components/ui/PressableScale';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { TextField } from '@/components/ui/TextField';
import { Colors, LampSwatchColors, Radius, Spacing } from '@/constants/theme';
import { useLampProfile, useLampState } from '@/hooks/useLamp';
import { usePlayerState } from '@/hooks/usePlayer';
import { parseHex, toHex, type RGB } from '@/lib/color';
import { player } from '@/lib/engine/player';
import type { EffectType, LightProgram } from '@/lib/engine/program';
import { renderFrame } from '@/lib/engine/render';
import { haptic } from '@/lib/haptics';
import { newId } from '@/lib/ids';
import { useAppStore } from '@/lib/store/store';

import { KnobCard } from './KnobCard';
import { useStudioStore } from './studioStore';
import { PaletteRow } from './PaletteRow';
import { PreviewCard } from './PreviewCard';
import { WheelSheet } from './WheelSheet';
import {
  DIRECTIONAL,
  EFFECT_LABELS,
  PALETTE_FREE,
  STUDIO_EFFECTS,
  describeDraft,
  draftFromProgram,
  draftProgram,
  draftStructure,
  formatPercent,
  formatSpeed,
  type Direction,
} from './studioLogic';

/** The draft plays on the lamp under this id, so a new Play replaces the old draft. */
export const DRAFT_ID = 'studio-draft';
/** The local preview renders at the mockup's rate. */
const PREVIEW_FPS = 20;
const DIRECTIONS: { value: Direction; label: string }[] = [
  { value: 'up', label: 'Up' },
  { value: 'down', label: 'Down' },
  { value: 'bounce', label: 'Bounce' },
];
const ICON = 18;
/** How long "Saved to Library" stays. */
const SAVED_MS = 2500;

/**
 * Effects: pick an effect, a palette (up to 6), speed, intensity and direction; the preview card
 * renders the draft locally at 20 fps (renderFrame, not the lamp); Play sends it to the lamp through
 * the player; Save adds it to the Library as a user program. The draft lives in the studio store, so
 * leaving and returning keeps it; mounting over a draft already on the lamp seeds from it and never
 * re-sends. Only a change the user makes replays (knobs retune through setParam).
 */
export function EffectsTab() {
  const lampProfile = useLampProfile();
  const state = useLampState();
  const playerState = usePlayerState();
  const addProgram = useAppStore((s) => s.addProgram);
  const count = lampProfile.segments;

  const { effect, colors, selected, speed, intensity, direction, name } = useStudioStore((s) => s.effects);
  const setEffects = useStudioStore((s) => s.setEffects);
  const [wheel, setWheel] = useState(false);
  const [saved, setSaved] = useState(false);

  const opts = useMemo(() => ({ effect, colors, speed, intensity, direction, name }), [effect, colors, speed, intensity, direction, name]);
  const draft = useMemo(() => draftProgram(opts), [opts]);
  const onLamp = playerState.programId === DRAFT_ID && playerState.playing;
  const onLampRef = useRef(onLamp);
  onLampRef.current = onLamp;

  // The local preview loop: the newest draft, sampled at 20 fps from one clock, into a shared frame.
  const [firstFrame] = useState(() => renderFrame(draft, 0, {}, count).colors);
  const frame = useSharedValue<RGB[]>(firstFrame);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  useEffect(() => {
    const t0 = performance.now();
    const id = setInterval(() => {
      frame.set(renderFrame(draftRef.current, performance.now() - t0, {}, count).colors);
    }, 1000 / PREVIEW_FPS);
    return () => clearInterval(id);
  }, [frame, count]);

  // The structure the lamp last got from this tab; a structure already playing is never re-sent.
  const played = useRef<string | null>(null);
  // Mounting over a draft already on the lamp shows that draft (seeded from the player) instead of
  // sending anything; the store may have been reset or edited elsewhere meanwhile.
  useEffect(() => {
    const state = player.getState();
    const fromPlayer = state.programId === DRAFT_ID && state.playing && state.program ? draftFromProgram(state.program, state.params) : null;
    if (!fromPlayer) return;
    const current = useStudioStore.getState().effects;
    // A palette-free draft (fire, rainbow, aurora) carries no colours: the palette the user has stays.
    const seed = fromPlayer.colors.length > 0 ? fromPlayer : { ...fromPlayer, colors: current.colors };
    played.current = draftStructure(seed);
    if (draftStructure(current) !== played.current || current.speed !== seed.speed || current.intensity !== seed.intensity) {
      const selected = Math.min(current.selected, Math.max(0, seed.colors.length - 1));
      useStudioStore.getState().setEffects({ ...seed, selected });
    }
  }, []);
  // A structural change (effect, palette, direction) while the draft plays on the lamp restarts it,
  // once the wheel sheet is closed (wheel drags only move the local preview). Knobs use setParam.
  // Never on mount: only a change the user makes here replays.
  const structure = wheel ? null : draftStructure(opts);
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    if (structure === null || !onLampRef.current || structure === played.current) return;
    played.current = structure;
    void player.play(asProgram(draftRef.current));
  }, [structure]);

  const play = () => {
    haptic('light');
    played.current = draftStructure(opts);
    void player.play(asProgram(draft));
  };
  const stop = () => {
    haptic('light');
    player.stop();
  };
  const tune = (key: 'speed' | 'intensity', v: number) => {
    setEffects({ [key]: v });
    if (onLampRef.current) player.setParam(key, v);
  };
  const save = () => {
    const now = Date.now();
    addProgram({ ...draft, id: newId('prog'), createdBy: 'user', createdAt: now, updatedAt: now });
    haptic('success');
    setSaved(true);
  };
  useEffect(() => {
    if (!saved) return;
    const id = setTimeout(() => setSaved(false), SAVED_MS);
    return () => clearTimeout(id);
  }, [saved]);

  const pickEffect = (e: EffectType) => {
    haptic('selection');
    setEffects({ effect: e });
  };
  const pickColor = (i: number) => {
    if (i === selected) setWheel(true);
    setEffects({ selected: i });
  };
  const addColor = () => {
    haptic('light');
    const next = [...colors, colors[selected] ?? LampSwatchColors.red];
    setEffects({ colors: next, selected: next.length - 1 });
    setWheel(true);
  };
  const removeColor = () => {
    haptic('light');
    if (colors.length <= 1) return;
    const next = colors.filter((_, i) => i !== selected);
    setEffects({ colors: next, selected: Math.min(selected, next.length - 1) });
  };
  const paletteFree = PALETTE_FREE.has(effect);
  const selectedRgb = parseHex(colors[selected] ?? LampSwatchColors.red)!;

  return (
    <View style={styles.root}>
      <PreviewCard
        colors={firstFrame}
        brightness={state.brightness}
        on={state.on}
        animatedFrame={frame}
        name={draft.name}
        description={describeDraft(opts)}
        tag={onLamp ? `Playing · ${playerState.fps || PREVIEW_FPS} fps` : `Preview · ${PREVIEW_FPS} fps`}
        live={onLamp}
        testID="lamp-preview"
      />

      <View style={styles.row}>
        <ActionButton label="Play" symbol="play.fill" glyph="▸" primary onPress={play} testID="studio-play" />
        <ActionButton label="Stop" symbol="stop.fill" glyph="■" onPress={stop} testID="studio-stop" />
      </View>

      <View style={styles.row}>
        <KnobCard label="Speed" value={speed} formatValue={formatSpeed} onChange={(v) => tune('speed', v)} testID="studio-knob-speed" />
        <KnobCard label="Intensity" value={intensity} formatValue={formatPercent} onChange={(v) => tune('intensity', v)} testID="studio-knob-intensity" />
      </View>

      <View>
        <SectionHeader title="Colours" hint={paletteFree ? 'Built in' : 'Palette'} />
        {paletteFree ? (
          <AppText variant="caption" color="textDim">
            {EFFECT_LABELS[effect]} brings its own colours.
          </AppText>
        ) : (
          <View style={styles.palette}>
            <PaletteRow colors={colors} selected={selected} onSelect={pickColor} onAdd={addColor} testID="studio-palette" />
            <View style={styles.tools}>
              <Chip label="Edit colour" dot={colors[selected]} onPress={() => setWheel(true)} testID="studio-palette-edit" />
              {colors.length > 1 ? <Chip label="Remove" onPress={removeColor} testID="studio-palette-remove" /> : null}
            </View>
          </View>
        )}
      </View>

      <View>
        <SectionHeader title="Effect" hint={EFFECT_LABELS[effect]} />
        <View style={styles.wrap}>
          {STUDIO_EFFECTS.map((e) => (
            <Chip key={e} label={EFFECT_LABELS[e]} selected={effect === e} onPress={() => pickEffect(e)} testID={`studio-effect-${e}`} />
          ))}
        </View>
      </View>

      {DIRECTIONAL.has(effect) ? (
        <View style={styles.wrap}>
          {DIRECTIONS.map((d) => (
            <Chip key={d.value} label={d.label} selected={direction === d.value} onPress={() => setEffects({ direction: d.value })} testID={`studio-direction-${d.value}`} />
          ))}
        </View>
      ) : null}

      <View style={styles.save}>
        <TextField label="Name" value={name} onChangeText={(t) => setEffects({ name: t })} placeholder={EFFECT_LABELS[effect]} testID="studio-draft-name" />
        <Button label="Save as program" variant="secondary" size="lg" full onPress={save} testID="studio-save-program" />
        {saved ? (
          <AppText variant="caption" color="success" center>
            Saved to Library
          </AppText>
        ) : null}
      </View>

      <WheelSheet
        visible={wheel}
        title={`Colour ${selected + 1}`}
        value={selectedRgb}
        onChange={(rgb) => setEffects({ colors: colors.map((hex, i) => (i === selected ? toHex(rgb) : hex)) })}
        onClose={() => setWheel(false)}
        testID="studio-wheel"
      />
    </View>
  );
}

function asProgram(draft: ReturnType<typeof draftProgram>): LightProgram {
  return { ...draft, id: DRAFT_ID, createdBy: 'user' };
}

type ActionButtonProps = {
  label: string;
  symbol: 'play.fill' | 'stop.fill';
  glyph: string;
  primary?: boolean;
  onPress: () => void;
  testID: string;
};

/** Play (red primary) and Stop (ghost) side by side, each with an SF Symbol. */
function ActionButton({ label, symbol, glyph, primary, onPress, testID }: ActionButtonProps) {
  const color = primary ? Colors.accentText : Colors.text;
  return (
    <PressableScale testID={testID} accessibilityLabel={label} onPress={onPress} style={[styles.action, primary ? styles.primary : styles.ghost]}>
      <SymbolView
        name={symbol}
        size={ICON}
        weight="semibold"
        tintColor={color}
        fallback={
          <AppText variant="caption" color={primary ? 'accentText' : 'text'}>
            {glyph}
          </AppText>
        }
      />
      <AppText variant="h3" color={primary ? 'accentText' : 'text'}>
        {label}
      </AppText>
    </PressableScale>
  );
}

const ACTION_HEIGHT = 50;

const styles = StyleSheet.create({
  root: {
    gap: Spacing.lg,
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  palette: {
    gap: Spacing.sm,
  },
  tools: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  save: {
    gap: Spacing.md,
  },
  action: {
    flex: 1,
    height: ACTION_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
  },
  primary: {
    backgroundColor: Colors.accent,
    shadowColor: Colors.accent,
    shadowOpacity: 0.5,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  ghost: {
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.borderStrong,
  },
});
