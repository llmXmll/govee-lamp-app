/**
 * LAMP LAB (the mockup's Lamp Lab phone): "What your lamp can really do". A 140 pt hero shows the
 * lamp in its room: the probe pattern (LAB_SWEEP_PROGRAM) sweeping while idle, the streamed frame
 * while a run is active (else the lamp's own look), a glass pill with one line of state and a 4 pt
 * progress bar. Below: Run all tests / Stop, the seven probe rows in LAB_ORDER (tap one to redo
 * just that probe), the footer and the last run time. Questions and the streaming confirmation
 * open on a Sheet. All lamp work is useLampLab's; this file only shows it.
 * In hub mode the Lab is not offered (its probes talk to the lamp directly, the hub holds it): no
 * hero, buttons or rows, only the title, Close and one line that says where it runs.
 */
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';

import { heroPill, probeRowState, relativeTime, spreadColors } from '@/components/lab/labLogic';
import { ProbeRow } from '@/components/lab/ProbeRow';
import { RoomLamp } from '@/components/lamp/RoomLamp';
import { AppText, Button, Glyph, Icon, PressableScale, Screen, Sheet } from '@/components/ui';
import { Colors, gutter, HitTarget, MaxContentWidth, Motion, Radius, ReducedMotionFadeMs, RoomLampArt, Spacing } from '@/constants/theme';
import { useHubInfo } from '@/hooks/useHubInfo';
import { useLampProfile, useLampState } from '@/hooks/useLamp';
import { useLampLab } from '@/hooks/useLampLab';
import type { RGB } from '@/lib/color';
import { renderFrame } from '@/lib/engine/render';
import { LAB_COPY, LAB_ORDER, LAB_SWEEP_PROGRAM } from '@/lib/govee/lampLab';
import { previewColorsFromState } from '@/lib/lamp/preview';
import { lamp } from '@/lib/lamp/service';
import type { LampLabProbeId } from '@/lib/store/types';

const HERO_HEIGHT = 140;
/** The idle sweep's frame rate (the lab's own pattern, as the Lab streams it). */
const SWEEP_FPS = 20;
/** The sweep is shown at full brightness (LAB_SWEEP_PROGRAM.brightness). */
const SWEEP_BRIGHTNESS = 100;
/** The relative "Last run" words are refreshed this often while the screen is open. */
const CLOCK_MS = 30_000;
const PROGRESS_HEIGHT = 4;
const PILL_HEIGHT = 32;
const DOT = 8;
const CLOSE_GLYPH = 20;
const BUTTON_GLYPH = 18;
/**
 * The hero is a wide crop of the lg room render (RoomLampArt.lg): the render is as tall as 432/361 of
 * its width, and the lamp's bar is centred at this fraction of that height (roomLight.lampGeometry for
 * 7 segments: the bar spans 146..349 of 432). The crop keeps that centre in the middle of the hero.
 */
const BAR_CENTRE = 0.572;

/** Lamp Lab in hub mode (the plan's Global Constraints). */
export const LAB_REMOTE_LINE = 'Run Lamp Lab from the iPhone app with the hub off.';

const PILL_DOT: Record<'running' | 'done' | 'idle', string> = { running: Colors.accent, done: Colors.text, idle: Colors.textFaint };

export default function LabScreen() {
  const lampProfile = useLampProfile();
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const { available, progress, sheet, frame, last, runAll, runOne, stop } = useLampLab();
  const lampState = useLampState();
  const segments = lampProfile.segments;
  const remote = useHubInfo().mode === 'hub';
  const running = progress.running;
  const busy = running || !available;

  const [now, setNow] = useState(() => Date.now());
  const [planned, setPlanned] = useState(LAB_ORDER.length);
  const [heroWidth, setHeroWidth] = useState(Math.min(MaxContentWidth, windowWidth) - 2 * gutter(windowWidth));

  // The hero's colours live in a shared value: the sweep's 20 fps and the lab's stream never re-render React.
  const [firstSweep] = useState(() => renderFrame(LAB_SWEEP_PROGRAM, 0, {}, segments).colors);
  const heroFrame = useSharedValue<RGB[]>(firstSweep);
  const heroColors: RGB[] = running ? (frame ? spreadColors(frame.colors, segments) : previewColorsFromState(lampState, segments)) : firstSweep;
  const heroBrightness = running ? (frame ? frame.brightness : lampState.brightness) : SWEEP_BRIGHTNESS;
  const heroOn = running && !frame ? lampState.on : true;
  useEffect(() => {
    if (running) heroFrame.set(heroColors);
  }, [running, heroColors, heroFrame]);

  // Idle: the sweep on a timer, only while this screen is focused (torn down on blur and unmount);
  // a still first frame under Reduce Motion. The clock keeps "Last run" honest.
  useFocusEffect(
    useCallback(() => {
      setNow(Date.now());
      const clock = setInterval(() => setNow(Date.now()), CLOCK_MS);
      if (running) return () => clearInterval(clock);
      if (reduceMotion) {
        heroFrame.set(firstSweep);
        return () => clearInterval(clock);
      }
      const t0 = Date.now();
      const sweep = setInterval(() => heroFrame.set(renderFrame(LAB_SWEEP_PROGRAM, Date.now() - t0, {}, segments).colors), 1000 / SWEEP_FPS);
      return () => {
        clearInterval(sweep);
        clearInterval(clock);
      };
    }, [running, reduceMotion, segments, heroFrame, firstSweep]),
  );

  // The 4 pt bar: probes done over probes planned, on a gentle spring (a fade under Reduce Motion).
  const done = progress.done.length;
  const fraction = running || done > 0 ? Math.min(1, done / Math.max(1, planned)) : 0;
  const bar = useSharedValue(fraction);
  useEffect(() => {
    bar.set(reduceMotion ? withTiming(fraction, { duration: ReducedMotionFadeMs, reduceMotion: ReduceMotion.Never }) : withSpring(fraction, Motion.gentle));
  }, [fraction, reduceMotion, bar]);
  const barStyle = useAnimatedStyle(() => ({ width: `${bar.get() * 100}%` }));

  const pill = heroPill(progress, last, now);
  const caption = !available ? LAB_COPY.webOnly : !running && progress.step ? progress.step : null;
  const renderHeight = heroWidth / RoomLampArt.lg.aspect;
  const cropTop = HERO_HEIGHT / 2 - BAR_CENTRE * renderHeight;

  const startAll = () => {
    setPlanned(LAB_ORDER.length);
    runAll();
  };
  const startOne = (id: LampLabProbeId) => {
    setPlanned(1);
    runOne(id);
  };
  const back = () => (router.canGoBack() ? router.back() : router.replace('/settings'));
  const onHeroLayout = (e: LayoutChangeEvent) => {
    const w = Math.round(e.nativeEvent.layout.width);
    if (w > 0 && w !== heroWidth) setHeroWidth(w);
  };
  const closeSheet = () => {
    if (sheet?.kind === 'confirm') sheet.answer(false);
    else stop();
  };
  // A question cannot be swiped away: that would stop a five-minute run with no word (answering or
  // the Stop button are the ways out). Swiping the streaming confirmation away answers "Not now".
  const dismissable = sheet?.kind !== 'question';

  const close = (
    <PressableScale testID="lab-close" accessibilityLabel="Close" onPress={back} style={styles.close}>
      <Icon name="xmark" size={CLOSE_GLYPH} color={Colors.textDim} />
    </PressableScale>
  );

  if (remote) {
    return (
      <Screen testID="lab-screen" title="Lamp Lab" subtitle="What your lamp can really do" tabBar={false} headerRight={close}>
        <AppText testID="lab-remote" color="textDim">
          {LAB_REMOTE_LINE}
        </AppText>
      </Screen>
    );
  }

  return (
    <Screen testID="lab-screen" title="Lamp Lab" subtitle="What your lamp can really do" tabBar={false} headerRight={close}>
      <View testID="lab-hero" style={styles.hero} onLayout={onHeroLayout}>
        <View style={[styles.render, { top: cropTop }]}>
          <RoomLamp testID="lab-hero-lamp" colors={heroColors} brightness={heroBrightness} on={heroOn} size="lg" exposure="stage" animatedFrame={heroFrame} />
        </View>
        <View style={styles.pill}>
          <View style={[styles.pillDot, { backgroundColor: PILL_DOT[pill.tone] }]} />
          <AppText testID="lab-pill" variant="caption" numberOfLines={1} style={[styles.pillText, styles.tabular]}>
            {pill.text}
          </AppText>
        </View>
        <View testID="lab-progress" accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: planned, now: done }} aria-valuenow={done} style={styles.track}>
          <Animated.View style={[styles.fill, barStyle]} />
        </View>
      </View>

      <View style={styles.actions}>
        <View style={styles.buttons}>
          {/* Two equal halves whatever the labels and borders measure. */}
          <View style={styles.half}>
            <Button testID="lab-run-all" label="Run all tests" icon={<Glyph symbol="waveform.path.ecg" fallback="~" size={BUTTON_GLYPH} color="accentText" />} disabled={busy} onPress={startAll} full />
          </View>
          <View style={styles.half}>
            <Button testID="lab-stop" label="Stop" variant="ghost" icon={<Icon name="stop.fill" size={BUTTON_GLYPH} color={Colors.text} />} disabled={!running} onPress={stop} full />
          </View>
        </View>
        {caption ? (
          <AppText testID="lab-caption" variant="caption" color="textDim" center>
            {caption}
          </AppText>
        ) : null}
      </View>

      <View testID="lab-rows" style={styles.list}>
        {LAB_ORDER.map((id, i) => {
          const row = probeRowState(id, progress, last);
          return <ProbeRow key={id} id={id} first={i === 0} title={LAB_COPY.rows[id].title} subtitle={LAB_COPY.rows[id].subtitle} status={row.status} result={row.result} note={row.note} onPress={busy ? undefined : () => startOne(id)} testID={`lab-row-${id}`} />;
        })}
      </View>

      <View style={styles.footer}>
        <AppText variant="caption" color="textDim">
          {LAB_COPY.footer}
        </AppText>
        <AppText testID="lab-last-run" variant="caption" color="textFaint" style={styles.tabular}>
          {last ? `Last run · ${relativeTime(last.finishedAt, now)}` : 'Not run yet'}
        </AppText>
      </View>

      <Sheet testID="lab-sheet" visible={sheet !== null} onClose={closeSheet} dismissable={dismissable}>
        {sheet ? (
          <View style={styles.sheet}>
            <AppText variant="h3">{sheet.text}</AppText>
            <View style={styles.answers}>
              {sheet.kind === 'question' ? (
                sheet.answers.map((label, i) => <Button key={`${i}-${label}`} testID={`lab-answer-${i}`} label={label} variant={i === 0 ? 'primary' : 'secondary'} size="lg" full onPress={() => sheet.answer(i)} />)
              ) : (
                <>
                  <Button testID="lab-answer-0" label="Run streaming test" size="lg" full onPress={() => sheet.answer(true)} />
                  <Button testID="lab-answer-1" label="Not now" variant="ghost" size="lg" full onPress={() => sheet.answer(false)} />
                </>
              )}
            </View>
          </View>
        ) : null}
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
  pill: {
    position: 'absolute',
    top: Spacing.md,
    left: Spacing.md,
    height: PILL_HEIGHT,
    maxWidth: '70%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.heroGlass,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.glassEdge,
  },
  pillDot: {
    width: DOT,
    height: DOT,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
  },
  pillText: {
    fontWeight: '600',
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  track: {
    position: 'absolute',
    left: Spacing.md,
    right: Spacing.md,
    bottom: Spacing.md,
    height: PROGRESS_HEIGHT,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.borderStrong,
    overflow: 'hidden',
  },
  fill: {
    height: PROGRESS_HEIGHT,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.accent,
    shadowColor: Colors.accentGlow,
    shadowOpacity: 1,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 0 },
  },
  actions: {
    gap: Spacing.sm,
  },
  buttons: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  half: {
    flex: 1,
    flexBasis: 0,
  },
  list: {
    backgroundColor: Colors.surface,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    overflow: 'hidden',
  },
  footer: {
    gap: Spacing.xs,
    paddingHorizontal: Spacing.xs,
  },
  sheet: {
    gap: Spacing.xl,
    paddingBottom: Spacing.sm,
  },
  answers: {
    gap: Spacing.sm,
  },
});
