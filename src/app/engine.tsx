/**
 * ENGINE LAB: "How light moves". The engine is how every animation is sent to the lamp: frames a
 * second, softness (how far each segment blends into its neighbours) and speed. The hero shows what
 * the lamp is being sent. Below: the test glide, the profiles (Sharp and Soft built in, then the
 * ones made here), the three sliders that tune the live engine, and Save / Copy. Every change is
 * stored at once and reaches the running animation on its next frame.
 */
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Slider } from '@/components/color/Slider';
import { RoomLamp } from '@/components/lamp/RoomLamp';
import { AppText, Button, Chip, Icon, PressableScale, Screen, Sheet, TextField } from '@/components/ui';
import { Colors, HitTarget, Radius, RoomLampArt, Spacing } from '@/constants/theme';
import { usePlayerState, usePreviewFrame } from '@/hooks/usePlayer';
import {
  allProfiles,
  ENGINE_RANGE,
  ENGINE_TEST_PROGRAM,
  engineShareText,
  formatRate,
  formatSoftness,
  formatSpeed,
  isBuiltinProfile,
  makeProfile,
  matchingProfile,
  MAX_CUSTOM_PROFILES,
  MAX_PROFILE_NAME,
  nextProfileName,
  type EngineProfile,
  type EngineValues,
} from '@/lib/engine/engineProfile';
import { player } from '@/lib/engine/player';
import { haptic } from '@/lib/haptics';
import { newId } from '@/lib/ids';
import { useAppStore } from '@/lib/store/store';

const HERO_HEIGHT = 180;
const CLOSE_GLYPH = 20;
/** The lamp's bar sits at this fraction of the lg room render's height (see lab.tsx). */
const BAR_CENTRE = 0.572;
const COPIED_MS = 1600;

export default function EngineScreen() {
  const router = useRouter();
  const engine = useAppStore((s) => s.settings.engine);
  const custom = useAppStore((s) => s.settings.engineProfiles);
  const setSettings = useAppStore((s) => s.setSettings);
  const preview = usePreviewFrame();
  const playing = usePlayerState().programId === ENGINE_TEST_PROGRAM.id;

  const [heroWidth, setHeroWidth] = useState(0);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [copied, setCopied] = useState(false);

  const active = matchingProfile(engine, custom);
  const full = custom.length >= MAX_CUSTOM_PROFILES;
  const renderHeight = heroWidth / RoomLampArt.lg.aspect;
  const cropTop = HERO_HEIGHT / 2 - BAR_CENTRE * renderHeight;

  const tune = (patch: Partial<EngineValues>) => setSettings({ engine: { ...engine, ...patch } });
  const pick = (p: EngineProfile) => setSettings({ engine: { rateHz: p.rateHz, softness: p.softness, speed: p.speed } });
  const back = () => (router.canGoBack() ? router.back() : router.replace('/settings'));
  const toggleGlide = () => {
    if (playing) player.stop();
    else void player.play(ENGINE_TEST_PROGRAM).catch(() => haptic('warning'));
  };
  const openNaming = () => {
    setName(nextProfileName(custom));
    setNaming(true);
  };
  const save = () => {
    const made = makeProfile(name, engine, custom, newId('engine'));
    if (!made) return haptic('warning');
    setSettings({ engineProfiles: [...custom, made] });
    setNaming(false);
    haptic('success');
  };
  const remove = (id: string) => {
    setSettings({ engineProfiles: custom.filter((p) => p.id !== id) });
    haptic('light');
  };
  const copy = async () => {
    await Clipboard.setStringAsync(engineShareText(engine, custom));
    haptic('success');
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_MS);
  };

  return (
    <Screen
      testID="engine-screen"
      title="Engine Lab"
      subtitle="How light moves"
      tabBar={false}
      headerRight={
        <PressableScale testID="engine-close" accessibilityLabel="Close" onPress={back} style={styles.close}>
          <Icon name="xmark" size={CLOSE_GLYPH} color={Colors.textDim} />
        </PressableScale>
      }>
      <View testID="engine-hero" style={styles.hero} onLayout={(e) => setHeroWidth(Math.round(e.nativeEvent.layout.width))}>
        {heroWidth > 0 ? (
          <View style={[styles.render, { top: cropTop }]}>
            <RoomLamp testID="engine-hero-lamp" colors={preview.colors} brightness={preview.brightness} on={preview.on} size="lg" exposure="stage" />
          </View>
        ) : null}
      </View>

      <Button testID="engine-glide" label={playing ? 'Stop test glide' : 'Play test glide'} variant={playing ? 'ghost' : 'primary'} onPress={toggleGlide} full />

      <View style={styles.section}>
        <AppText variant="caption" color="textDim">
          Profile
        </AppText>
        <View testID="engine-profiles" style={styles.chips}>
          {allProfiles(custom).map((p) => (
            <Chip key={p.id} testID={`engine-profile-${p.id}`} label={p.name} selected={active?.id === p.id} onPress={() => pick(p)} />
          ))}
        </View>
      </View>

      <View style={styles.card}>
        <Slider testID="engine-rate" label="Frames" value={engine.rateHz} {...ENGINE_RANGE.rateHz} onChange={(rateHz) => tune({ rateHz })} formatValue={formatRate} />
        <Slider testID="engine-softness" label="Softness" value={engine.softness} {...ENGINE_RANGE.softness} onChange={(softness) => tune({ softness })} formatValue={formatSoftness} />
        <Slider testID="engine-speed" label="Speed" value={engine.speed} {...ENGINE_RANGE.speed} onChange={(speed) => tune({ speed })} formatValue={formatSpeed} />
      </View>

      <View style={styles.buttons}>
        <View style={styles.half}>
          <Button testID="engine-save" label="Save as profile" variant="secondary" disabled={active !== null || full} onPress={openNaming} full />
        </View>
        <View style={styles.half}>
          <Button testID="engine-copy" label={copied ? 'Copied' : 'Copy settings'} variant="ghost" onPress={() => void copy()} full />
        </View>
      </View>
      {active && !isBuiltinProfile(active.id) ? <Button testID="engine-delete" label={`Delete "${active.name}"`} variant="ghost" onPress={() => remove(active.id)} full /> : null}

      <AppText testID="engine-footer" variant="caption" color="textDim">
        {active ? `Using ${active.name}.` : 'Tuned by hand. Save it to keep it as a profile.'} Sharp keeps every segment distinct. Softness blends neighbours, which hides the lamp's own small pauses.
      </AppText>

      <Sheet testID="engine-sheet" visible={naming} onClose={() => setNaming(false)}>
        <View style={styles.sheet}>
          <AppText variant="h3">Name this profile</AppText>
          <TextField testID="engine-name" label="Name" value={name} onChangeText={(t) => setName(t.slice(0, MAX_PROFILE_NAME))} placeholder="Custom 1" />
          <Button testID="engine-name-save" label="Save" size="lg" disabled={name.trim() === ''} onPress={save} full />
        </View>
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  close: {
    width: HitTarget,
    height: HitTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hero: {
    height: HERO_HEIGHT,
    borderRadius: Radius.lg,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: Colors.roomBackdrop,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  render: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  section: {
    gap: Spacing.sm,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  card: {
    gap: Spacing.lg,
    padding: Spacing.lg,
    backgroundColor: Colors.surface,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  buttons: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  half: {
    flex: 1,
    flexBasis: 0,
  },
  sheet: {
    gap: Spacing.xl,
    paddingBottom: Spacing.sm,
  },
});
