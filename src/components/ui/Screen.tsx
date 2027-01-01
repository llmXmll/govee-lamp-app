import { useEffect, type ReactNode } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { HubBanner } from '@/components/hub/HubBanner';
import { Colors, gutter, MaxContentWidth, Motion, Spacing, TabBarInset } from '@/constants/theme';
import { hubLost, useHubInfo } from '@/hooks/useHubInfo';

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
 * While the Mac hub is lost (hub mode only), every screen shows the reconnect banner under its
 * header. On tab screens everything below (`${testID}-body`) dims and takes no touches until the
 * hub answers; the header stays in reach. Pushed pages carry their close control in the body, so
 * theirs stays as it is: the banner says why nothing answers, and the way back works.
 */
export function Screen({ children, title, subtitle, headerRight, scroll = true, tabBar = true, contentStyle, testID }: ScreenProps) {
  const { width } = useWindowDimensions();
  const lost = hubLost(useHubInfo());
  const off = lost && tabBar;
  const dim = useSharedValue(off ? LOST_OPACITY : 1);
  useEffect(() => {
    dim.set(withSpring(off ? LOST_OPACITY : 1, Motion.gentle));
  }, [off, dim]);
  const dimmed = useAnimatedStyle(() => ({ opacity: dim.get() }));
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

  const body = (
    <>
      {header}
      <HubBanner visible={lost} gap={Spacing.lg} />
      <Animated.View testID={testID ? `${testID}-body` : undefined} pointerEvents={off ? 'none' : 'auto'} style={[styles.body, scroll ? null : styles.fill, dimmed]}>
        {children}
      </Animated.View>
    </>
  );

  return (
    <SafeAreaView testID={testID} style={styles.root} edges={['top', 'left', 'right']}>
      {scroll ? (
        <ScrollView onScroll={scrollPulse.emit} onMomentumScrollEnd={scrollPulse.emit} scrollEventThrottle={100} contentContainerStyle={inner} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {body}
        </ScrollView>
      ) : (
        <View style={[inner, styles.fill]}>{body}</View>
      )}
    </SafeAreaView>
  );
}

/** What is under the banner while the hub is lost (the mockup's .lost .off). */
const LOST_OPACITY = 0.36;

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
  /** The children: the same gap as between the header and them. */
  body: {
    gap: Spacing.lg,
  },
  fill: {
    flex: 1,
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
