/**
 * Program detail: the program in the room (live, from renderFrame), Play/Stop, its params, Duplicate,
 * Edit JSON (normalizeProgram warnings) and Delete for user programs.
 */
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { QUICK_COLORS } from '@/components/color/palettes';
import { Slider } from '@/components/color/Slider';
import { Swatches } from '@/components/color/Swatches';
import { RoomLamp } from '@/components/lamp/RoomLamp';
import { ActionRow, ConfirmSheet, Empty, groupTitleOf, Icon, JsonSheet, NavBar, stashWarnings, takeWarnings } from '@/components/library';
import { AppText, Button, Card, PressableScale, Screen, SwitchRow } from '@/components/ui';
import { Colors, HitTarget, Radius, Spacing } from '@/constants/theme';
import { usePlayerState } from '@/hooks/usePlayer';
import { useProgramPreview } from '@/hooks/useProgramPreview';
import { findBuiltin } from '@/lib/engine/builtins';
import { defaultParamValues, normalizeProgram } from '@/lib/engine/normalize';
import { player } from '@/lib/engine/player';
import { PROGRAM_VERSION, type LightProgram, type ParamDef, type ParamValues, type ProgramSpec } from '@/lib/engine/program';
import { haptic } from '@/lib/haptics';
import { newId } from '@/lib/ids';
import { lamp } from '@/lib/lamp/service';
import { useAppStore } from '@/lib/store/store';

const PLAY_ICON = 13;
const DOT = 8;

/** The editable part of a program (what Edit JSON shows). */
function specOf(program: LightProgram): ProgramSpec {
  const { id: _id, version: _v, createdBy: _c, createdAt: _ca, updatedAt: _u, ...spec } = program;
  return spec;
}

function kindLabel(program: LightProgram): string {
  if (program.kind === 'native') return program.native?.kind === 'music' ? 'Music mode' : 'Lamp scene';
  if (program.kind === 'static') return 'Still look';
  const seconds = Math.round((program.durationMs ?? 10000) / 1000);
  return `${seconds} s loop · ${program.layers.length} ${program.layers.length === 1 ? 'layer' : 'layers'}`;
}

export default function ProgramScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const stored = useAppStore((s) => s.programs);
  const own = stored.find((p) => p.id === id);
  const program = own ?? (id ? findBuiltin(id) : undefined);
  if (!program) {
    return (
      <Screen tabBar={false} testID="program-screen">
        <NavBar back="Library" backHref="/library" title="Program" testID="program-nav" />
        <Empty icon="books" title="Program not found" body="It may have been deleted." />
      </Screen>
    );
  }
  return <ProgramDetail key={program.id} program={program} isUser={own !== undefined} />;
}

function ProgramDetail({ program, isUser }: { program: LightProgram; isUser: boolean }) {
  const segments = lamp.profile.segments;
  const playerState = usePlayerState();
  const active = playerState.programId === program.id;
  const addProgram = useAppStore((s) => s.addProgram);
  const updateProgram = useAppStore((s) => s.updateProgram);
  const deleteProgram = useAppStore((s) => s.deleteProgram);

  const [params, setParams] = useState<ParamValues>(() => (active ? playerState.params : defaultParamValues(program)));
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // Warnings stashed by an Edit JSON that landed here (a built-in's edit saves a copy and navigates).
  const [warnings, setWarnings] = useState<string[]>(() => takeWarnings(program.id));
  const focused = useIsFocused();
  const preview = useProgramPreview({ program, active: focused, segments, params });
  const json = useMemo(() => JSON.stringify(specOf(program), null, 2), [program]);

  const setParam = (key: string, value: string | number | boolean) => {
    setParams((p) => ({ ...p, [key]: value }));
    if (active) player.setParam(key, value);
  };
  const play = () => {
    haptic('medium');
    void player.play(program, params);
  };
  const stop = () => player.stop();
  const duplicate = () => {
    const now = Date.now();
    const copy: LightProgram = { ...program, id: newId('prog'), name: `${program.name} copy`, version: PROGRAM_VERSION, createdBy: 'user', createdAt: now, updatedAt: now };
    addProgram(copy);
    haptic('success');
    router.push(`/program/${copy.id}`);
  };
  const saveJson = (text: string): { error?: string } => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { error: 'That is not valid JSON.' };
    }
    const result = normalizeProgram(parsed);
    const now = Date.now();
    if (isUser) {
      setWarnings(result.warnings);
      updateProgram(program.id, { ...result.program, updatedAt: now });
    } else {
      const copy: LightProgram = { ...result.program, id: newId('prog'), version: PROGRAM_VERSION, createdBy: 'user', createdAt: now, updatedAt: now };
      addProgram(copy);
      stashWarnings(copy.id, result.warnings);
      router.replace(`/program/${copy.id}`);
    }
    return {};
  };
  const remove = () => {
    if (active) player.stop();
    deleteProgram(program.id);
    setConfirming(false);
    if (router.canGoBack()) router.back();
    else router.replace('/library');
  };

  return (
    <Screen tabBar={false} testID="program-screen">
      <NavBar
        back="Library"
        backHref="/library"
        title={groupTitleOf(program)}
        testID="program-nav"
        right={
          <PressableScale accessibilityLabel="Duplicate" onPress={duplicate} testID="program-duplicate" style={styles.navAction}>
            <AppText color="accent" style={styles.navActionText}>
              Duplicate
            </AppText>
          </PressableScale>
        }
      />

      <View style={styles.hero}>
        <RoomLamp testID="program-hero" colors={preview.colors} brightness={preview.brightness} on size="lg" animatedFrame={preview.frame} />
        <View style={[styles.pill, styles.pillLeft]}>
          <AppText variant="caption" numberOfLines={1} style={styles.pillText}>
            {program.name}
          </AppText>
        </View>
        {active ? (
          <View style={[styles.pill, styles.pillRight]} testID="program-now-playing">
            <View style={styles.dot} />
            <AppText variant="caption" style={[styles.pillText, styles.tabular]}>
              {playerState.playing ? `Now playing · ${playerState.fps} fps` : 'Now playing'}
            </AppText>
          </View>
        ) : (
          <View style={[styles.pill, styles.pillRight]}>
            <AppText variant="caption" color="textDim" style={[styles.pillText, styles.tabular]}>
              {`${segments} segments`}
            </AppText>
          </View>
        )}
      </View>

      <View>
        <AppText variant="h2">{program.name}</AppText>
        <AppText variant="caption" color="textDim">
          {kindLabel(program)}
        </AppText>
        {program.description ? (
          <AppText color="textDim" style={styles.description}>
            {program.description}
          </AppText>
        ) : null}
      </View>

      <View style={styles.row}>
        <Button label="Play" icon={<Icon name="play" size={PLAY_ICON} color="accentText" weight="bold" />} size="lg" onPress={play} style={styles.half} testID="program-play" />
        <Button
          label="Stop"
          icon={<Icon name="stop" size={PLAY_ICON} color="text" weight="bold" />}
          variant="ghost"
          size="lg"
          onPress={stop}
          disabled={!active}
          style={styles.half}
          testID="program-stop"
        />
      </View>

      {warnings.length > 0 ? (
        <Card style={styles.warnings}>
          {warnings.map((w) => (
            <AppText key={w} variant="caption" color="warning">
              {w}
            </AppText>
          ))}
        </Card>
      ) : null}

      {program.params && program.params.length > 0 ? (
        <Card style={styles.params} testID="program-params">
          {program.params.map((def) => (
            <ParamControl key={def.key} def={def} value={params[def.key] ?? def.default} onChange={(v) => setParam(def.key, v)} />
          ))}
        </Card>
      ) : null}

      <Card padded={false}>
        <ActionRow icon="edit" label="Edit JSON" onPress={() => setEditing(true)} testID="program-edit-json" />
        {isUser ? <ActionRow icon="trash" label="Delete" destructive onPress={() => setConfirming(true)} testID="program-delete" /> : null}
      </Card>

      <JsonSheet visible={editing} title="Edit JSON" initial={json} onSave={saveJson} onClose={() => setEditing(false)} testID="program-json" />
      <ConfirmSheet
        visible={confirming}
        title={`Delete ${program.name}?`}
        body="This cannot be undone."
        confirmLabel="Delete"
        onConfirm={remove}
        onCancel={() => setConfirming(false)}
        testID="program-confirm"
      />
    </Screen>
  );
}

function ParamControl({ def, value, onChange }: { def: ParamDef; value: string | number | boolean; onChange: (v: string | number | boolean) => void }) {
  if (def.type === 'number') {
    return (
      <Slider
        testID={`program-param-${def.key}`}
        label={def.label}
        value={typeof value === 'number' ? value : Number(def.default) || 0}
        min={def.min ?? 0}
        max={def.max ?? 100}
        step={def.step ?? 1}
        onChange={onChange}
      />
    );
  }
  if (def.type === 'boolean') {
    return <SwitchRow title={def.label} value={value === true} onValueChange={onChange} testID={`program-param-${def.key}`} />;
  }
  const current = typeof value === 'string' ? value.toLowerCase() : null;
  const colors = current && current.startsWith('#') && !QUICK_COLORS.includes(current) ? [current, ...QUICK_COLORS] : QUICK_COLORS;
  return (
    <View style={styles.param}>
      <AppText variant="caption" color="textDim" style={styles.paramLabel}>
        {def.label}
      </AppText>
      <Swatches colors={colors} selected={current} onSelect={onChange} testID={`program-param-${def.key}`} />
    </View>
  );
}


const styles = StyleSheet.create({
  navAction: {
    minHeight: HitTarget,
    justifyContent: 'center',
  },
  navActionText: {
    fontWeight: '600',
  },
  hero: {
    borderRadius: Radius.lg,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: Colors.roomBackdrop,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  pill: {
    position: 'absolute',
    top: Spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.overlay,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.borderStrong,
  },
  pillLeft: {
    left: Spacing.md,
    maxWidth: '55%',
  },
  pillRight: {
    right: Spacing.md,
  },
  pillText: {
    fontWeight: '600',
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  dot: {
    width: DOT,
    height: DOT,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.accent,
  },
  description: {
    marginTop: Spacing.sm,
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  half: {
    flex: 1,
  },
  warnings: {
    gap: Spacing.xs,
  },
  params: {
    gap: Spacing.lg,
  },
  param: {
    gap: Spacing.sm,
  },
  paramLabel: {
    fontWeight: '600',
  },
});
