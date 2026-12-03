/** White: a kelvin slider over the warm-to-cool track (the profile's 2200-6500 K), in a card. */
import { StyleSheet, View } from 'react-native';

import { KELVIN_TRACK } from '@/components/color/palettes';
import { Slider } from '@/components/color/Slider';
import { Colors, Radius, Spacing } from '@/constants/theme';
import { useLampProfile, useLampState } from '@/hooks/useLamp';
import { lamp } from '@/lib/lamp/service';

import { SectionTitle } from './SectionTitle';

const DEFAULT_KELVIN = 2700;
const STEP = 100;
const kelvin = (v: number) => `${Math.round(v)} K`;

export function WhiteSlider() {
  const lampProfile = useLampProfile();
  const state = useLampState();
  return (
    <View style={styles.section}>
      <SectionTitle title="White" />
      <View style={styles.card}>
        <Slider
          testID="home-white"
          label="Warm to cool"
          value={state.kelvin ?? DEFAULT_KELVIN}
          min={lampProfile.kelvin.min}
          max={lampProfile.kelvin.max}
          step={STEP}
          trackColors={KELVIN_TRACK}
          formatValue={kelvin}
          onChange={(v) => void lamp.setWhite(v)}
          onChangeEnd={(v) => void lamp.setWhite(v)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: Spacing.sm,
  },
  card: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
});
