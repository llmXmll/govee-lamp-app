import { SymbolView } from 'expo-symbols';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Keyboard, ScrollView, StyleSheet, View } from 'react-native';

import { AdvancedTab } from '@/components/studio/AdvancedTab';
import { EffectsTab } from '@/components/studio/EffectsTab';
import { MusicTab } from '@/components/studio/MusicTab';
import { ScenesTab } from '@/components/studio/ScenesTab';
import { SegmentsTab } from '@/components/studio/SegmentsTab';
import { AppText } from '@/components/ui/AppText';
import { Card } from '@/components/ui/Card';
import { ListRow } from '@/components/ui/ListRow';
import { PressableScale } from '@/components/ui/PressableScale';
import { Screen } from '@/components/ui/Screen';
import { SegmentedControl, type SegmentedOption } from '@/components/ui/SegmentedControl';
import { Sheet } from '@/components/ui/Sheet';
import { Colors, HitTarget, Spacing } from '@/constants/theme';
import { haptic } from '@/lib/haptics';

type Tab = 'segments' | 'effects' | 'scenes' | 'music';

const TABS: SegmentedOption<Tab>[] = [
  { value: 'segments', label: 'Segments' },
  { value: 'effects', label: 'Effects' },
  { value: 'scenes', label: 'Scenes' },
  { value: 'music', label: 'Music' },
];
const CHEVRON = 17;

/**
 * Studio, the detailed mode (mockup): a nav row "‹ Studio / Editing / Done", the four pills
 * Segments (painter), Effects (draft with live preview), Scenes and Music, and an "Advanced" row at
 * the end (the "…" item) that opens gradient, streaming, raw packets and the state JSON as a sheet.
 */
export default function StudioScreen() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('segments');
  const [advanced, setAdvanced] = useState(false);

  const done = () => {
    haptic('light');
    Keyboard.dismiss();
    if (router.canGoBack()) router.back();
    else router.navigate('/');
  };

  return (
    <Screen testID="studio-screen">
      <View style={styles.nav}>
        <PressableScale accessibilityLabel="Back to Home" onPress={done} haptic={false} style={styles.back} testID="studio-back">
          <SymbolView
            name="chevron.left"
            size={CHEVRON}
            weight="semibold"
            tintColor={Colors.accent}
            fallback={
              <AppText variant="body" color="accent">
                ‹
              </AppText>
            }
          />
          <AppText variant="body" color="accent">
            Studio
          </AppText>
        </PressableScale>
        <AppText variant="h3" center style={styles.title}>
          Editing
        </AppText>
        <PressableScale accessibilityLabel="Done" onPress={done} style={styles.done} testID="studio-done">
          <AppText variant="h3" color="accent">
            Done
          </AppText>
        </PressableScale>
      </View>

      <SegmentedControl options={TABS} value={tab} onChange={setTab} testID="studio-tab" />

      {tab === 'segments' ? <SegmentsTab /> : null}
      {tab === 'effects' ? <EffectsTab /> : null}
      {tab === 'scenes' ? <ScenesTab /> : null}
      {tab === 'music' ? <MusicTab /> : null}

      <Card padded={false}>
        <ListRow title="Advanced" subtitle="Gradient, streaming, raw packets, state" icon="…" onPress={() => setAdvanced(true)} testID="studio-tab-advanced" />
      </Card>

      <Sheet visible={advanced} onClose={() => setAdvanced(false)} title="Advanced" testID="studio-advanced">
        <ScrollView contentContainerStyle={styles.sheet} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <AdvancedTab />
        </ScrollView>
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  nav: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: HitTarget,
    marginTop: Spacing.sm,
  },
  back: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: HitTarget,
  },
  title: {
    flex: 1,
  },
  done: {
    flex: 1,
    alignItems: 'flex-end',
    justifyContent: 'center',
    minHeight: HitTarget,
  },
  sheet: {
    paddingBottom: Spacing.xl,
  },
});
