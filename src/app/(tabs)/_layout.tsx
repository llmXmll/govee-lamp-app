/**
 * The tab bar (iOS): NativeTabs with SF Symbols, the liquid-glass bar, tinted the owner's red.
 * Home, Studio, AI, Library, Settings. Web and Android use _layout.web.tsx / _layout.android.tsx (the floating glass bar).
 * HubOverlays floats over the tabs in hub mode: the activity toast and the name prompt.
 */
import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { StyleSheet, View } from 'react-native';

import { HubOverlays } from '@/components/hub/HubOverlays';
import { Colors } from '@/constants/theme';

export default function TabsLayout() {
  return (
    <View style={styles.root}>
      <NativeTabs tintColor={Colors.accent} iconColor={Colors.textDim} labelStyle={{ color: Colors.textDim }} minimizeBehavior="onScrollDown">
        <NativeTabs.Trigger name="index">
          <NativeTabs.Trigger.Icon sf="lamp.floor.fill" />
          <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="studio">
          <NativeTabs.Trigger.Icon sf="slider.horizontal.3" />
          <NativeTabs.Trigger.Label>Studio</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="ai">
          <NativeTabs.Trigger.Icon sf="lightbulb.fill" />
          <NativeTabs.Trigger.Label>AI</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="library">
          <NativeTabs.Trigger.Icon sf="square.stack.fill" />
          <NativeTabs.Trigger.Label>Library</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="settings">
          <NativeTabs.Trigger.Icon sf="gearshape.fill" />
          <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
      <HubOverlays />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
