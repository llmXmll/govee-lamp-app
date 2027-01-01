/**
 * The row under the hero: the red 56-pt power button and the brightness slider card, the value in
 * tabular numerals. Brightness sends go through the Slider's 50 ms throttle.
 */
import { StyleSheet, View } from 'react-native';

import { Slider } from '@/components/color/Slider';
import { PressableScale, Icon } from '@/components/ui';
import { Colors, Radius, Spacing } from '@/constants/theme';
import { useLampProfile, useLampState } from '@/hooks/useLamp';
import { lamp } from '@/lib/lamp/service';

const POWER = 56;
const GLYPH = 26;

const percent = (v: number) => `${Math.round(v)}%`;

export function PowerRow() {
  const lampProfile = useLampProfile();
  const state = useLampState();
  return (
    <View style={styles.row}>
      <PressableScale
        testID="home-power"
        accessibilityLabel={state.on ? 'Power, on' : 'Power, off'}
        accessibilityRole="switch"
        accessibilityState={{ checked: state.on }}
        haptic="medium"
        onPress={() => void lamp.power(!state.on)}
        style={[styles.power, !state.on && styles.powerOff]}>
        <Icon name="power" size={GLYPH} color={state.on ? Colors.accentText : Colors.textDim} weight="semibold" />
      </PressableScale>
      <View style={styles.card}>
        <Slider
          testID="home-brightness"
          label="Brightness"
          value={state.brightness}
          min={lampProfile.brightness.min}
          max={lampProfile.brightness.max}
          formatValue={percent}
          onChange={(v) => void lamp.setBrightness(v)}
          onChangeEnd={(v) => void lamp.setBrightness(v)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  power: {
    width: POWER,
    height: POWER,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: Colors.accent,
    shadowOpacity: 0.55,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  powerOff: {
    backgroundColor: Colors.surfaceRaised,
    shadowOpacity: 0,
  },
  card: {
    flex: 1,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.xs,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
});
