/** Six of the lamp's own scenes as chips; the one playing is filled. */
import { View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useLampState } from '@/hooks/useLamp';
import { SCENE_CATALOG } from '@/lib/govee/scenes';
import { lamp } from '@/lib/lamp/service';

import { ChipRow, LookChip } from './LookChip';
import { SectionTitle } from './SectionTitle';

export const QUICK_SCENES = SCENE_CATALOG.slice(0, 6);

export function QuickScenes() {
  const state = useLampState();
  return (
    <View style={{ gap: Spacing.sm }}>
      <SectionTitle title="Lamp scenes" />
      <ChipRow testID="home-scenes">
        {QUICK_SCENES.map((scene) => (
          <LookChip
            key={scene.code}
            testID={`home-scene-${scene.code}`}
            label={scene.name}
            selected={state.scene?.code === scene.code}
            onPress={() => void lamp.playScene({ code: scene.code, name: scene.name })}
          />
        ))}
      </ChipRow>
    </View>
  );
}
