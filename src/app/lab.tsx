import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { AppText, Glyph, Icon, PressableScale, Screen } from '@/components/ui';
import { Colors, HitTarget, Radius, Spacing } from '@/constants/theme';

const ICON = 28;
const BADGE = 64;
const CLOSE_GLYPH = 20;

/** Lamp Lab placeholder: the probes (frame rate, latency, segments, colour, scenes) come in a later task. */
export default function LabScreen() {
  const router = useRouter();
  const back = () => (router.canGoBack() ? router.back() : router.replace('/settings'));
  return (
    <Screen
      testID="lab-screen"
      title="Lamp Lab"
      subtitle="What your lamp can really do"
      tabBar={false}
      headerRight={
        <PressableScale testID="lab-close" accessibilityLabel="Close" onPress={back} style={styles.close}>
          <Icon name="xmark" size={CLOSE_GLYPH} color={Colors.textDim} />
        </PressableScale>
      }>
      <View style={styles.empty}>
        <View style={styles.badge}>
          <Glyph symbol="waveform.path.ecg" fallback="~" size={ICON} color="success" />
        </View>
        <AppText variant="h3" center>
          Coming soon
        </AppText>
        <AppText color="textDim" center>
          The Lab will probe your lamp&apos;s real limits: frame rate, latency, segments, colour, whites, scenes and streaming, then tune the app to what it finds.
        </AppText>
      </View>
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
  empty: {
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.xxl,
    paddingHorizontal: Spacing.xl,
  },
  badge: {
    width: BADGE,
    height: BADGE,
    borderRadius: Radius.lg,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.sm,
  },
});
