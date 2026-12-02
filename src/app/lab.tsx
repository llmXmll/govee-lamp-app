import { Stack } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Glyph } from '@/components/chat/Glyph';
import { AppText, Screen } from '@/components/ui';
import { Colors, Radius, Spacing } from '@/constants/theme';

const ICON = 28;
const BADGE = 64;

/** Lamp Lab placeholder: the probes (frame rate, latency, segments, colour, scenes) come in a later task. */
export default function LabScreen() {
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: '', headerBackTitle: 'Settings', headerShadowVisible: false, headerStyle: { backgroundColor: Colors.background }, headerTintColor: Colors.accent, headerTitleStyle: { color: Colors.text } }} />
      <Screen testID="lab-screen" title="Lamp Lab" subtitle="What your lamp can really do" tabBar={false}>
        <View style={styles.empty}>
          <View style={styles.badge}>
            <Glyph symbol="waveform.path.ecg" fallback="~" size={ICON} color="success" />
          </View>
          <AppText variant="h3" center>
            Coming soon
          </AppText>
          <AppText color="textDim" center>
            The Lab will probe your lamp's real limits: frame rate, latency, segments, colour, whites, scenes and streaming, then tune the app to what it finds.
          </AppText>
        </View>
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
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
