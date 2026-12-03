/**
 * What floats over the tabs in hub mode, mounted once by both tab layouts: the activity toast and,
 * until this device has a name, the name prompt. Nothing in direct mode. (The reconnect banner sits
 * in each tab screen's own flow, under its title: ui/Screen. The people chip sits beside Home's title.)
 */
import { StyleSheet, View } from 'react-native';

import { useHubInfo } from '@/hooks/useHubInfo';

import { ActivityToast } from './ActivityToast';
import { NamePrompt } from './NamePrompt';

export function HubOverlays() {
  const hub = useHubInfo();
  if (hub.mode !== 'hub') return null;
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <ActivityToast names={hub.names} />
      <NamePrompt />
    </View>
  );
}
