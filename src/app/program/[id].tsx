/**
 * Program detail as the full player page: the header (live render, loop bar, title, player row),
 * a horizontally scrolling setlist (the program's collection, or "Everyday" / "Your programs"),
 * "How it's made", then the params and the Duplicate / Edit JSON / Delete rows, and a footnote.
 */
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { QUICK_COLORS } from '@/components/color/palettes';
import { Slider } from '@/components/color/Slider';
import { Swatches } from '@/components/color/Swatches';
import { useTour } from '@/components/collection/useTour';
import { togglePlay } from '@/components/home/CollectionRow';
import { ActionRow, ConfirmSheet, Empty, EVERYDAY_PROGRAMS, groupTitleOf, JsonSheet, NavBar, stashWarnings, takeWarnings } from '@/components/library';
import { favoriteFor, HowItsMade, neighbour, PlayerHeader, SetlistCard } from '@/components/player';
import { AppText, Card, Screen, SwitchRow } from '@/components/ui';
import { Colors, gutter, Radius, Spacing } from '@/constants/theme';
import { useLampProfile } from '@/hooks/useLamp';
import { usePlayerState } from '@/hooks/usePlayer';
import { useProgramPreview } from '@/hooks/useProgramPreview';
import { COLLECTIONS } from '@/lib/collections';
import { findBuiltin } from '@/lib/engine/builtins';
import { defaultParamValues, normalizeProgram } from '@/lib/engine/normalize';
import { player } from '@/lib/engine/player';
import { PROGRAM_VERSION, type LightProgram, type ParamDef, type ParamValues } from '@/lib/engine/program';
import { haptic } from '@/lib/haptics';
import { newId } from '@/lib/ids';
import { lamp } from '@/lib/lamp/service';
import { shareProgram, specOf } from '@/lib/share';
import { useAppStore } from '@/lib/store/store';
import { scrollPulse } from '@/lib/viewport';

const DOT = 8;
/** A setlist card in the horizontal row. */
const SETLIST_CARD_WIDTH = 150;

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

/** The setlist a program belongs to: its collection, else Everyday, else the user's programs (newest first). */
function setlistOf(program: LightProgram, stored: LightProgram[]): { id: string; title: string; programs: LightProgram[] } {
  const collection = COLLECTIONS.find((c) => c.programs.some((p) => p.id === program.id));
  if (collection) return collection;
  if (program.createdBy === 'builtin') return { id: 'everyday', title: groupTitleOf(program), programs: EVERYDAY_PROGRAMS };
  return { id: 'yours', title: groupTitleOf(program), programs: [...stored].reverse() };
}

function ProgramDetail({ program, isUser }: { program: LightProgram; isUser: boolean }) {
  const lampProfile = useLampProfile();
  const segments = lampProfile.segments;
  const playerState = usePlayerState();
  const active = playerState.programId === program.id;
  const stored = useAppStore((s) => s.programs);
  const favorites = useAppStore((s) => s.favorites);
  const addProgram = useAppStore((s) => s.addProgram);
  const updateProgram = useAppStore((s) => s.updateProgram);
  const deleteProgram = useAppStore((s) => s.deleteProgram);
  const addFavorite = useAppStore((s) => s.addFavorite);
  const deleteFavorite = useAppStore((s) => s.deleteFavorite);
  const { width } = useWindowDimensions();
  const g = gutter(width);

  const [params, setParams] = useState<ParamValues>(() => (active ? playerState.params : defaultParamValues(program)));
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // Warnings stashed by an Edit JSON that landed here (a built-in's edit saves a copy and navigates).
  const [warnings, setWarnings] = useState<string[]>(() => takeWarnings(program.id));
  const focused = useIsFocused();
  const preview = useProgramPreview({ program, active: focused, segments, params });
  const setlist = useMemo(() => setlistOf(program, stored), [program, stored]);
  const tour = useTour(setlist);
  const favorite = favoriteFor(favorites, program.id);
  const json = useMemo(() => JSON.stringify(specOf(program), null, 2), [program]);

  const setParam = (key: string, value: string | number | boolean) => {
    setParams((p) => ({ ...p, [key]: value }));
    if (active) player.setParam(key, value);
  };
  const play = () => {
    lamp.cancelSequence();
    void player.play(program, params);
  };
  const stop = () => {
    lamp.cancelSequence();
    player.stop();
  };
  const step = (dir: 1 | -1) => {
    const next = neighbour(setlist.programs, program.id, dir);
    if (!next || next.id === program.id) return;
    togglePlay(next, null);
    router.replace(`/program/${next.id}`);
  };
  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/library');
  };
  const toggleFavorite = () => {
    if (favorite) deleteFavorite(favorite.id);
    else addFavorite({ id: newId('fav'), name: program.name, action: { kind: 'runProgram', programId: program.id }, createdAt: Date.now() });
    haptic('success');
  };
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
      setParams(defaultParamValues(result.program));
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
    setConfirming(false);
    if (router.canGoBack()) router.back();
    else router.replace('/library');
    deleteProgram(program.id);
  };

  return (
    <Screen tabBar={false} testID="program-screen">
      <PlayerHeader
        testID="program"
        program={program}
        preview={preview}
        playing={active}
        startedAt={active ? playerState.startedAt : null}
        params={params}
        loop={tour.running}
        favorite={favorite !== undefined}
        onPlayPause={active ? stop : play}
        onPrevious={() => step(-1)}
        onNext={() => step(1)}
        onToggleLoop={tour.running ? tour.stop : tour.start}
        onClose={close}
        onFavorite={toggleFavorite}
        onShare={() => void shareProgram(program)}
        onMore={() => setEditing(true)}
        eyebrow={setlist.title}
        closeLabel="Back to Library"
        loopLabel={tour.running ? `Stop playing all of ${setlist.title}` : `Play all of ${setlist.title}`}
        badge={
          active ? (
            <View style={styles.pill} testID="program-now-playing">
              <View style={styles.dot} />
              <AppText variant="caption" style={[styles.pillText, styles.tabular]}>
                {playerState.playing ? `Now playing · ${playerState.fps} fps` : 'Now playing'}
              </AppText>
            </View>
          ) : null
        }
      />

      <View style={styles.section}>
        <AppText variant="h2">Setlist</AppText>
        <ScrollView horizontal onScroll={scrollPulse.emit} onMomentumScrollEnd={scrollPulse.emit} scrollEventThrottle={100} showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -g }} contentContainerStyle={[styles.row, { paddingHorizontal: g }]} testID="program-setlist">
          {setlist.programs.map((p) => (
            <SetlistCard
              key={p.id}
              program={p}
              width={SETLIST_CARD_WIDTH}
              segments={segments}
              playing={playerState.programId === p.id}
              active={focused}
              onPress={() => {
                if (p.id === program.id) return active ? stop() : play();
                togglePlay(p, null);
                router.replace(`/program/${p.id}`);
              }}
              testID={`program-setlist-${p.id}`}
              lampTestID={`program-setlist-lamp-${p.id}`}
            />
          ))}
        </ScrollView>
      </View>

      <HowItsMade program={program} params={params} testID="program-how" />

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
        <ActionRow icon="duplicate" label="Duplicate" onPress={duplicate} testID="program-duplicate" />
        <ActionRow icon="edit" label="Edit JSON" onPress={() => setEditing(true)} testID="program-edit-json" />
        {isUser ? <ActionRow icon="trash" label="Delete" destructive onPress={() => setConfirming(true)} testID="program-delete" /> : null}
      </Card>

      <AppText variant="caption" color="textFaint">
        {`Part of ${setlist.title} · ${setlist.programs.length} programs`}
      </AppText>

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
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.heroGlass,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.glassEdge,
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
  section: {
    gap: Spacing.md,
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.md,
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
