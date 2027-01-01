/**
 * The floating glass tab bar for platforms without NativeTabs (web and Android): a pill above the bottom safe
 * area, five equal items, the active one tinted red (docs/design/mockup.html). iOS uses NativeTabs.
 */
import { LinearGradient } from 'expo-linear-gradient';
import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, PressableScale, Icon, type IconName } from '@/components/ui';
import { Colors, gutter, MaxContentWidth, Radius, Spacing } from '@/constants/theme';

/** What expo-router's Tabs hands its `tabBar`. */
type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

export type TabSpec = { name: string; label: string; icon: IconName };

export const TABS: TabSpec[] = [
  { name: 'index', label: 'Home', icon: 'lamp.floor.fill' },
  { name: 'studio', label: 'Studio', icon: 'slider.horizontal.3' },
  { name: 'ai', label: 'AI', icon: 'lightbulb.fill' },
  { name: 'library', label: 'Library', icon: 'square.stack.fill' },
  { name: 'settings', label: 'Settings', icon: 'gearshape.fill' },
];

const HEIGHT = 56;
/** The scrim under the bar, so content fades out behind it (the mockup's .fade). */
const FADE = 150;
const GLYPH = 22;

export function FloatingTabBar({ state, navigateToTab }: TabBarProps) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const g = gutter(width);
  return (
    <View pointerEvents="box-none" style={[styles.host, { paddingHorizontal: g, paddingBottom: insets.bottom + Spacing.xl }]}>
      <LinearGradient pointerEvents="none" colors={['transparent', Colors.background]} locations={[0, 0.7]} style={styles.fade} />
      <View style={styles.bar} accessibilityRole="tablist" testID="tab-bar">
        {state.routes.map((route, index) => {
          const spec = TABS.find((t) => t.name === route.name) ?? { name: route.name, label: route.name, icon: 'sparkles' as const };
          const focused = state.index === index;
          return (
            <PressableScale
              key={route.key}
              testID={`tab-${spec.name}`}
              accessibilityRole="tab"
              accessibilityLabel={spec.label}
              accessibilityState={{ selected: focused }}
              aria-selected={focused}
              haptic="selection"
              scaleTo={0.94}
              onPress={() => navigateToTab(route.key)}
              style={[styles.tab, focused && styles.tabOn]}>
              <Icon name={spec.icon} size={GLYPH} color={focused ? Colors.accent : Colors.textDim} />
              <AppText variant="tiny" color={focused ? 'accent' : 'textDim'}>
                {spec.label}
              </AppText>
            </PressableScale>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
  },
  fade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: FADE,
  },
  bar: {
    width: '100%',
    maxWidth: MaxContentWidth,
    height: HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.xs,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.glass,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.glassEdge,
    shadowColor: Colors.background,
    shadowOpacity: 0.9,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 12 },
  },
  tab: {
    flex: 1,
    height: HEIGHT - 2 * Spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
  },
  tabOn: {
    backgroundColor: Colors.accentTint,
  },
});
