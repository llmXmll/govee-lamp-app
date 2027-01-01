/**
 * Root layout: gesture root, the dark navigation theme from the tokens, the store hydration gate,
 * one startHubMode() (src/lib/hub/mode.ts on the iPhone: the Mac hub when it answers, else the lamp
 * directly with the LAN and cloud transports from src/lib/govee/register.ts; mode.web.ts in the
 * browser: always the hub that served the page, no direct transports), the player registered as
 * the lamp's program runner, and the root stack: tabs, the connect wizard (modal), Lamp Lab,
 * collection / panel / program detail routes.
 */
import '@/lib/engine/player';

import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { Colors, Fonts } from '@/constants/theme';
import { useStoreHydrated } from '@/hooks/useStoreHydrated';
import { startHubMode } from '@/lib/hub/mode';

const theme: typeof DarkTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: Colors.accent,
    background: Colors.background,
    card: Colors.surface,
    text: Colors.text,
    border: Colors.border,
    notification: Colors.accent,
  },
  fonts: {
    regular: { fontFamily: Fonts.sans, fontWeight: '400' },
    medium: { fontFamily: Fonts.sans, fontWeight: '500' },
    bold: { fontFamily: Fonts.sans, fontWeight: '600' },
    heavy: { fontFamily: Fonts.sans, fontWeight: '700' },
  },
};

export default function RootLayout() {
  const hydrated = useStoreHydrated();

  useEffect(() => {
    void startHubMode(); // waits for the store itself
  }, []);

  return (
    <GestureHandlerRootView style={styles.root}>
      <ThemeProvider value={theme}>
        <StatusBar style="light" />
        {hydrated ? (
          <Stack screenOptions={{ headerShown: false, contentStyle: styles.root }}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="connect" options={{ presentation: 'modal' }} />
            <Stack.Screen name="lab" options={{ headerBackTitle: 'Settings' }} />
            <Stack.Screen name="engine" options={{ headerBackTitle: 'Settings' }} />
            <Stack.Screen name="collection/[id]" />
            <Stack.Screen name="panel/[id]" />
            <Stack.Screen name="program/[id]" />
          </Stack>
        ) : (
          <View testID="hydrating" style={styles.root} />
        )}
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Colors.background,
  },
});
