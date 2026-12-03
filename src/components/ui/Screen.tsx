import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Colors, gutter, MaxContentWidth, Spacing, TabBarInset } from '@/constants/theme';

import { AppText } from './AppText';
import { scrollPulse } from '@/lib/viewport';

export type ScreenProps = {
  children: ReactNode;
  title?: string;
  subtitle?: string;
  /** Element shown at the right of the title (e.g. a button). */
  headerRight?: ReactNode;
  scroll?: boolean;
  /** Leave room for the bottom tab bar (true for tab screens). */
  tabBar?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
};

/**
 * Standard screen frame: dark background, safe areas, optional large title, centered max width.
 * Content starts on the screen gutter (16 pt, 20 pt from 414 pt wide), the native large title's edge.
 * The scroll view keeps iOS's rubber-band bounce.
 */
export function Screen({ children, title, subtitle, headerRight, scroll = true, tabBar = true, contentStyle, testID }: ScreenProps) {
  const { width } = useWindowDimensions();
  // headerRight shares the title's row only: the one-line description under it keeps the full width.
  const header = title ? (
    <View style={styles.header}>
      <View style={styles.titleRow} testID={testID ? `${testID}-title-row` : undefined}>
        <AppText variant="title" style={styles.title}>
          {title}
        </AppText>
        {headerRight}
      </View>
      {subtitle ? (
        <AppText variant="body" color="textDim" numberOfLines={1}>
          {subtitle}
        </AppText>
      ) : null}
    </View>
  ) : null;

  const inner = [
    styles.content,
    { paddingHorizontal: gutter(width), paddingBottom: tabBar ? TabBarInset : Spacing.xl },
    contentStyle,
  ];

  return (
    <SafeAreaView testID={testID} style={styles.root} edges={['top', 'left', 'right']}>
      {scroll ? (
        <ScrollView onScroll={scrollPulse.emit} onMomentumScrollEnd={scrollPulse.emit} scrollEventThrottle={100} contentContainerStyle={inner} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {header}
          {children}
        </ScrollView>
      ) : (
        <View style={[inner, { flex: 1 }]}>
          {header}
          {children}
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  content: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    gap: Spacing.lg,
  },
  header: {
    paddingTop: Spacing.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  title: {
    flexShrink: 1,
  },
});
