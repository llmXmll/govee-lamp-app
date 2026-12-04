/** The tab bar on Android: expo-router Tabs with the floating glass bar, as on web (NativeTabs with SF Symbols is iOS-only). */
import { Tabs } from 'expo-router';

import { FloatingTabBar, TABS } from '@/components/navigation/FloatingTabBar';
import { Colors } from '@/constants/theme';

export default function TabsLayout() {
  return (
    <Tabs tabBar={(props) => <FloatingTabBar {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: Colors.background } }}>
      {TABS.map((tab) => (
        <Tabs.Screen key={tab.name} name={tab.name} options={{ title: tab.label }} />
      ))}
    </Tabs>
  );
}
