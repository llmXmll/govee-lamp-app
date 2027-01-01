/**
 * The tab bar on Android: expo-router Tabs with the floating glass bar, as on web (NativeTabs with SF Symbols is iOS-only).
 * HubOverlays floats over the tabs in hub mode: the activity toast and the name prompt.
 */
import { Tabs } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { HubOverlays } from '@/components/hub/HubOverlays';
import { FloatingTabBar, TABS } from '@/components/navigation/FloatingTabBar';
import { Colors } from '@/constants/theme';

export default function TabsLayout() {
  return (
    <View style={styles.root}>
      <Tabs tabBar={(props) => <FloatingTabBar {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: Colors.background } }}>
        {TABS.map((tab) => (
          <Tabs.Screen key={tab.name} name={tab.name} options={{ title: tab.label }} />
        ))}
      </Tabs>
      <HubOverlays />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
