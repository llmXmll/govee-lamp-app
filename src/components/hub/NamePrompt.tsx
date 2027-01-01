/**
 * "What should we call you?": asked once per device in hub mode, before anything else (the
 * mockup's first screen). One field, one button, the lamp glowing behind. It covers the tabs while
 * no name is stored and goes away for good once Join saved one (Settings can change it later).
 */
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Keyboard, Platform, StyleSheet, TextInput, useWindowDimensions, View, type KeyboardEvent } from 'react-native';
import Animated, { Easing, FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { RoomLamp } from '@/components/lamp/RoomLamp';
import { AppText } from '@/components/ui/AppText';
import { Button } from '@/components/ui/Button';
import { Colors, Fonts, gutter, Radius, ReducedMotionFadeMs, RoomLampArt, Spacing } from '@/constants/theme';
import { useHubInfo, useHubName } from '@/hooks/useHubInfo';
import { keyboardOverlap } from '@/hooks/useKeyboardLift';
import { useLampProfile } from '@/hooks/useLamp';
import { findBuiltin } from '@/lib/engine/builtins';
import { renderFrame } from '@/lib/engine/render';
import { setHubName } from '@/lib/hub/mode';
import { lamp } from '@/lib/lamp/service';

/** The hub cuts names at this length (hub/src/server.ts MAX_NAME). */
const MAX_NAME = 24;
/** The mockup's phone: a 393 pt column, the room 480 pt tall, the words starting 24 pt above its end. */
const COLUMN = 393;
const ROOM = 480;
const OVERLAP = Spacing.xl;
const SCRIM = 200;
const FIELD = 52;
const FIELD_BORDER = 1.5;
/** The glow around the field: a 4 pt accent ring outside it (it takes no room). */
const GLOW = `0 0 0 ${Spacing.xs}px ${Colors.accentTint}`;
const TITLE = { fontSize: 28, lineHeight: 34 };
const KEYBOARD_MS = 250;
/** The look behind the prompt: the Red collection's Wine-Dark Sea, a still frame. */
const BACKDROP = 'builtin-red-wine-dark-sea';
const BACKDROP_AT_MS = 1200;

export function NamePrompt() {
  const hub = useHubInfo();
  const name = useHubName();
  if (hub.mode !== 'hub' || name !== '') return null;
  return <Prompt />;
}

function Prompt() {
  const lampProfile = useLampProfile();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const clean = draft.trim();

  const column = Math.min(width, COLUMN);
  const room = Math.min(ROOM, column / RoomLampArt.lg.aspect, Math.max(0, height - insets.top) * 0.56);
  const colors = useMemo(() => {
    const program = findBuiltin(BACKDROP);
    return program ? renderFrame(program, BACKDROP_AT_MS, {}, lampProfile.segments).colors : [];
  }, [lampProfile.segments]);

  // The words, field and button stay above the iOS keyboard: the whole column slides up by what it covers.
  const body = useRef<ComponentRef<typeof View>>(null);
  const lift = useSharedValue(0);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const move = (to: number, e: KeyboardEvent) => lift.set(withTiming(to, { duration: e.duration > 0 ? e.duration : KEYBOARD_MS, easing: Easing.bezier(0.17, 0.59, 0.4, 0.77) }));
    const show = Keyboard.addListener('keyboardWillShow', (e) => {
      body.current?.measureInWindow((_x, y, _w, h) => move(keyboardOverlap(y + h + lift.get(), e.endCoordinates.screenY), e));
    });
    const hide = Keyboard.addListener('keyboardWillHide', (e) => move(0, e));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [lift]);
  const lifted = useAnimatedStyle(() => ({ transform: [{ translateY: -lift.get() }] }));

  const join = () => {
    if (!clean || saving) return;
    setSaving(true);
    Keyboard.dismiss();
    void setHubName(clean).finally(() => setSaving(false));
  };

  return (
    <Animated.View testID="name-prompt" accessibilityViewIsModal entering={FadeIn.duration(ReducedMotionFadeMs)} exiting={FadeOut.duration(ReducedMotionFadeMs)} style={styles.root}>
      <Animated.View style={[styles.column, { width: column, paddingTop: insets.top }, lifted]}>
        <View style={[styles.room, { height: room }]}>
          <RoomLamp colors={colors} brightness={100} on size="lg" exposure="thumb" />
          <LinearGradient pointerEvents="none" colors={[Colors.backgroundClear, Colors.background]} style={styles.scrim} />
        </View>
        <View ref={body} style={[styles.body, { paddingHorizontal: gutter(width) }]}>
          <AppText accessibilityRole="header" center style={styles.title}>
            What should we call you?
          </AppText>
          <AppText color="textDim" center style={styles.lead}>
            Everyone sees your name when you change the lamp.
          </AppText>
          <TextInput
            testID="name-prompt-field"
            accessibilityLabel="Your name"
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={join}
            placeholder="Your name"
            placeholderTextColor={Colors.textFaint}
            maxLength={MAX_NAME}
            autoFocus
            autoCapitalize="words"
            autoCorrect={false}
            spellCheck={false}
            autoComplete="given-name"
            returnKeyType="join"
            enterKeyHint="go"
            keyboardAppearance="dark"
            selectionColor={Colors.accent}
            style={styles.field}
          />
          <Button testID="name-prompt-join" label="Join" size="lg" full disabled={!clean} loading={saving} onPress={join} style={styles.join} />
          <AppText variant="caption" color="textFaint" center style={styles.note}>
            No account. Asked once on this device.
          </AppText>
        </View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    backgroundColor: Colors.background,
  },
  column: {
    flex: 1,
  },
  room: {
    overflow: 'hidden',
    backgroundColor: Colors.roomBackdrop,
  },
  scrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: SCRIM,
  },
  body: {
    marginTop: -OVERLAP,
  },
  title: {
    ...TITLE,
    fontWeight: '700',
    letterSpacing: -0.34,
  },
  lead: {
    marginTop: Spacing.sm,
  },
  field: {
    marginTop: Spacing.xl,
    height: FIELD,
    paddingHorizontal: Spacing.lg,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: FIELD_BORDER,
    borderColor: Colors.accent,
    backgroundColor: Colors.surface,
    boxShadow: GLOW,
    color: Colors.text,
    fontFamily: Fonts.sans,
    fontSize: 17,
  },
  join: {
    marginTop: Spacing.md,
    height: FIELD,
    paddingVertical: 0,
  },
  note: {
    marginTop: Spacing.lg,
  },
});
