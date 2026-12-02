import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/AppText';
import { Card } from '@/components/ui/Card';
import { Chip } from '@/components/ui/Chip';
import { ListRow } from '@/components/ui/ListRow';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { TextField } from '@/components/ui/TextField';
import { Spacing } from '@/constants/theme';
import { useLampState } from '@/hooks/useLamp';
import { usePlayerState, usePreviewFrame } from '@/hooks/usePlayer';
import { SCENE_CATALOG, type SceneInfo } from '@/lib/govee/scenes';
import { haptic } from '@/lib/haptics';
import { lamp } from '@/lib/lamp/service';

import { PreviewCard } from './PreviewCard';
import { filterScenes, groupScenes } from './studioLogic';

/** Scenes: search the lamp's own scene catalog, grouped by category; tap one to play it on the lamp. */
export function ScenesTab() {
  const state = useLampState();
  const preview = usePreviewFrame();
  const playerState = usePlayerState();
  const [query, setQuery] = useState('');
  const groups = useMemo(() => groupScenes(filterScenes(query, SCENE_CATALOG)), [query]);
  const current = state.scene;
  const playing = playerState.playing && playerState.program;

  const play = (scene: SceneInfo) => {
    haptic('light');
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
      <TextField label="Search" value={query} onChangeText={setQuery} placeholder="Search scenes" autoCapitalize="none" testID="studio-scene-search" />
      {groups.length === 0 ? (
        <AppText variant="callout" color="textDim" center>
          No scene matches "{query.trim()}".
        </AppText>
      ) : null}
      {groups.map((group) => (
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
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: Spacing.lg,
  },
});
