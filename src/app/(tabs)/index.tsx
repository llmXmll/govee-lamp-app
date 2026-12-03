/**
 * HOME (simple mode, docs/design/mockup.html): "Lamp Studio" with the status pill, the lamp hero,
 * power + brightness, the Red collection, the Fire collection, more looks (Fire first), the Studio entry; below the fold: white,
 * colours, favourites, lamp scenes and Ask AI. One obvious action per area.
 * In hub mode the title's right side shows who is here (the people chip) while the lamp is fine,
 * the status pill when the hub cannot reach the lamp, and nothing while the hub itself is lost
 * (Screen's banner says that).
 */
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { CollectionRow, togglePlay } from '@/components/home/CollectionRow';
import { ColorsSection } from '@/components/home/ColorsSection';
import { EntryRow } from '@/components/home/EntryRow';
import { FavoritesGrid } from '@/components/home/FavoritesGrid';
import { LampHero } from '@/components/home/LampHero';
import { ChipRow, LookChip } from '@/components/home/LookChip';
import { NowPlaying } from '@/components/home/NowPlaying';
import { PowerRow } from '@/components/home/PowerRow';
import { QuickScenes } from '@/components/home/QuickScenes';
import { SectionTitle } from '@/components/home/SectionTitle';
import { StatusPill } from '@/components/home/StatusPill';
import { WhiteSlider } from '@/components/home/WhiteSlider';
import { PeopleChip } from '@/components/hub/PeopleChip';
import { Screen } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useHubInfo } from '@/hooks/useHubInfo';
import { useConnectionStatus } from '@/hooks/useLamp';
import { usePlayerState } from '@/hooks/usePlayer';
import { COLLECTIONS, FIRE, RED } from '@/lib/collections';
import { BUILTIN_PROGRAMS, findBuiltin } from '@/lib/engine/builtins';

/** The everyday built-ins (not in a collection), for the "More looks" chips. */
const EVERYDAY = BUILTIN_PROGRAMS.filter((p) => !COLLECTIONS.some((c) => c.programs.includes(p)));
const OTHER_COLLECTIONS = COLLECTIONS.filter((c) => c !== RED && c !== FIRE);
/** The "Fire" quick action: one tap for the fire mode. */
const QUICK_FIRE = findBuiltin('builtin-fire-campfire');

export default function HomeScreen() {
  const router = useRouter();
  const status = useConnectionStatus();
  const { programId } = usePlayerState();
  const hub = useHubInfo();

  // The connect wizard sets up a direct lamp: in hub mode the pill leads to Settings, where the hub's lamp line is.
  const pill = <StatusPill status={status} onPress={() => router.push(hub.mode === 'hub' ? '/settings' : '/connect')} />;
  const headerRight = hub.mode !== 'hub' ? pill : !hub.connected ? null : status.connected ? <PeopleChip count={hub.people} names={hub.names} /> : pill;

  return (
    <Screen testID="home-screen" title="Lamp Studio" subtitle="Your lamp, your looks" headerRight={headerRight}>
      <LampHero />
      <PowerRow />
      <CollectionRow collection={RED} />
      <CollectionRow collection={FIRE} />
      <NowPlaying />

      <View style={styles.section}>
        <SectionTitle title="More looks" link={{ label: 'Library', testID: 'home-library', onPress: () => router.push('/library') }} />
        <ChipRow testID="home-looks">
          {QUICK_FIRE ? (
            <LookChip testID="home-quick-fire" label="Fire" icon="flame" selected={programId === QUICK_FIRE.id} onPress={() => togglePlay(QUICK_FIRE, programId)} />
          ) : null}
          {EVERYDAY.map((program) => (
            <LookChip
              key={program.id}
              testID={`home-program-${program.id}`}
              label={program.name}
              selected={programId === program.id}
              onPress={() => togglePlay(program, programId)}
            />
          ))}
        </ChipRow>
      </View>

      <View style={styles.section}>
        <SectionTitle title="Collections" />
        <ChipRow testID="home-collections">
          {OTHER_COLLECTIONS.map((c) => (
            <LookChip key={c.id} testID={`home-collection-${c.id}`} label={c.name} icon="chevron.right" onPress={() => router.push(`/collection/${c.id}`)} />
          ))}
        </ChipRow>
      </View>

      <EntryRow testID="home-studio" icon="slider.horizontal.3" title="Studio" subtitle="Paint segments, effects, scenes, music" onPress={() => router.push('/studio')} />

      <WhiteSlider />
      <ColorsSection />
      <FavoritesGrid />
      <QuickScenes />

      <EntryRow testID="home-ask-ai" icon="lightbulb.fill" title="Ask AI" subtitle="Describe a look and Claude builds it" onPress={() => router.push('/ai')} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: Spacing.sm,
  },
});
