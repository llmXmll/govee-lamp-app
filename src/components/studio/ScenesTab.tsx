import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Card, Chip, ListRow, PressableScale, SectionHeader, SegmentedControl, TextField } from '@/components/ui';
import { Colors, Radius, Spacing } from '@/constants/theme';
import { useLampState } from '@/hooks/useLamp';
import { usePlayerState, usePreviewFrame } from '@/hooks/usePlayer';
import { SCENE_CATALOG, type SceneInfo } from '@/lib/govee/scenes';
import { haptic } from '@/lib/haptics';
import { lamp } from '@/lib/lamp/service';

import { PreviewCard } from './PreviewCard';
import { useScenesPrefs, type ScenesPill, type ScenesView } from './scenesPrefs';
import { filterScenes, groupScenes, recentScenes, shelveScenes } from './studioLogic';

const VIEWS: { value: ScenesView; label: string }[] = [
  { value: 'grouped', label: 'Groups' },
  { value: 'all', label: 'All' },
];

/** One scene as a compact tile: two to a row, the playing one outlined in red with a dot. */
function SceneTile({ scene, playing, onPress }: { scene: SceneInfo; playing: boolean; onPress: () => void }) {
  return (
    <PressableScale
      testID={`studio-scene-${scene.code}`}
      accessibilityLabel={scene.name}
      accessibilityState={{ selected: playing }}
      aria-selected={playing}
      scaleTo={0.97}
      onPress={onPress}
      style={[styles.tile, playing ? styles.tilePlaying : null]}>
      <AppText variant="callout" numberOfLines={1} style={styles.tileLabel}>
        {scene.name}
      </AppText>
      {playing ? <View testID={`studio-scene-${scene.code}-playing`} style={styles.playingDot} /> : null}
    </PressableScale>
  );
}

/** Tiles two to a row; an odd last tile keeps its half width, so the columns stay aligned. */
function SceneGrid({ scenes, current, onPlay }: { scenes: SceneInfo[]; current: number | undefined; onPlay: (s: SceneInfo) => void }) {
  const rows: SceneInfo[][] = [];
  for (let i = 0; i < scenes.length; i += 2) rows.push(scenes.slice(i, i + 2));
  return (
    <View style={styles.grid}>
      {rows.map((row) => (
        <View key={row[0].code} style={styles.gridRow}>
          {row.map((scene) => (
            <SceneTile key={scene.code} scene={scene} playing={current === scene.code} onPress={() => onPlay(scene)} />
          ))}
          {row.length === 1 ? <View style={styles.tileSpacer} /> : null}
        </View>
      ))}
    </View>
  );
}

/**
 * Scenes: the lamp's own scene catalog. Grouped view: one pill per group (and Recent), the open
 * group as a two-column grid, so no group needs a long scroll. All view: every scene in one list
 * under its category. A search shows its matches as a grid in either view. Tap a scene to play it.
 */
export function ScenesTab() {
  const state = useLampState();
  const preview = usePreviewFrame();
  const playerState = usePlayerState();
  const [query, setQuery] = useState('');
  const view = useScenesPrefs((s) => s.view);
  const storedPill = useScenesPrefs((s) => s.pill);
  const recentCodes = useScenesPrefs((s) => s.recent);
  const setView = useScenesPrefs((s) => s.setView);
  const setPill = useScenesPrefs((s) => s.setPill);
  const played = useScenesPrefs((s) => s.played);

  const searching = query.trim().length > 0;
  const matches = useMemo(() => filterScenes(query, SCENE_CATALOG), [query]);
  const groups = useMemo(() => groupScenes(SCENE_CATALOG), []);
  const shelves = useMemo(() => shelveScenes(SCENE_CATALOG), []);
  const recent = useMemo(() => recentScenes(recentCodes, SCENE_CATALOG), [recentCodes]);
  const current = state.scene;
  const playing = playerState.playing && playerState.program;

  // The pill last open, when it still has something to show; else Recent, else the first shelf.
  const pills: { id: ScenesPill; label: string; count: number | null }[] = [
    ...(recent.length > 0 ? [{ id: 'recent' as const, label: 'Recent', count: null }] : []),
    ...shelves.map((s) => ({ id: s.id, label: s.label, count: s.scenes.length })),
  ];
  const pill = pills.find((p) => p.id === storedPill)?.id ?? pills[0]?.id;
  const shelf = shelves.find((s) => s.id === pill);
  const open = pill === 'recent' ? { label: 'Recently played', scenes: recent } : shelf ? { label: shelf.label, scenes: shelf.scenes } : null;

  const play = (scene: SceneInfo) => {
    haptic('light');
    played(scene.code);
    void lamp.playScene({ code: scene.code, name: scene.name, param: scene.param, cloud: scene.cloud });
  };

  return (
    <View style={styles.root}>
      <PreviewCard
        colors={preview.colors}
        brightness={preview.brightness}
        on={preview.on}
        name={current?.name ?? (playing ? playerState.program!.name : 'Lamp')}
        description={current ? 'Lamp scene' : `${SCENE_CATALOG.length} built-in scenes`}
        tag={current ? 'Scene' : playing ? `Playing · ${playerState.fps} fps` : state.on ? 'Live' : 'Off'}
        live={!!current || !!playing}
        testID="lamp-preview"
      />
      <TextField label="Search" value={query} onChangeText={setQuery} placeholder={`Search ${SCENE_CATALOG.length} scenes`} autoCapitalize="none" testID="studio-scene-search" />

      {searching ? (
        matches.length === 0 ? (
          <AppText variant="callout" color="textDim" center>
            No scene matches "{query.trim()}".
          </AppText>
        ) : (
          <View>
            <SectionHeader title="Results" hint={String(matches.length)} />
            <SceneGrid scenes={matches} current={current?.code} onPlay={play} />
          </View>
        )
      ) : (
        <>
          <SegmentedControl options={VIEWS} value={view} onChange={setView} testID="studio-scene-view" />
          {view === 'grouped' ? (
            <>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pills} style={styles.pillScroll} testID="studio-scene-pills">
                {pills.map((p) => (
                  <Chip key={p.id} label={p.count === null ? p.label : `${p.label} ${p.count}`} selected={p.id === pill} onPress={() => setPill(p.id)} testID={`studio-scene-pill-${p.id}`} />
                ))}
              </ScrollView>
              {open ? (
                <View>
                  <SectionHeader title={open.label} hint={pill === 'recent' ? undefined : `${open.scenes.length} scenes`} />
                  <SceneGrid scenes={open.scenes} current={current?.code} onPlay={play} />
                </View>
              ) : null}
            </>
          ) : (
            groups.map((group) => (
              <View key={group.category}>
                <SectionHeader title={group.label} hint={String(group.scenes.length)} />
                <Card padded={false}>
                  {group.scenes.map((scene) => (
                    <ListRow
                      key={scene.code}
                      title={scene.name}
                      subtitle={`Scene ${scene.code}`}
                      right={current?.code === scene.code ? <Chip label="Playing" selected /> : undefined}
                      onPress={() => play(scene)}
                      testID={`studio-scene-${scene.code}`}
                    />
                  ))}
                </Card>
              </View>
            ))
          )}
        </>
      )}
    </View>
  );
}

const TILE_HEIGHT = 48;
const PLAYING_DOT = 8;

const styles = StyleSheet.create({
  root: {
    gap: Spacing.lg,
  },
  pillScroll: {
    flexGrow: 0,
  },
  pills: {
    gap: Spacing.sm,
  },
  grid: {
    gap: Spacing.sm,
  },
  gridRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  tile: {
    flex: 1,
    height: TILE_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  tilePlaying: {
    borderColor: Colors.accentEdge,
  },
  tileSpacer: {
    flex: 1,
  },
  tileLabel: {
    flex: 1,
    fontWeight: '500',
  },
  playingDot: {
    width: PLAYING_DOT,
    height: PLAYING_DOT,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.accent,
  },
});
