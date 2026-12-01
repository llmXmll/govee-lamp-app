import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Colors, MaxContentWidth, Spacing, TabBarInset } from '@/constants/theme';

import { AppText } from './AppText';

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

/** Standard screen frame: dark background, safe areas, optional large title, centered max width. */
export function Screen({ children, title, subtitle, headerRight, scroll = true, tabBar = true, contentStyle, testID }: ScreenProps) {
  const header = title ? (
    <View style={styles.header}>
      <View style={{ flex: 1 }}>
        <AppText variant="title">{title}</AppText>
        {subtitle ? (
          <AppText variant="caption" color="textDim" style={{ marginTop: 2 }}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {headerRight}
    </View>
  ) : null;

  const inner = [styles.content, { paddingBottom: tabBar ? TabBarInset : Spacing.xl }, contentStyle];

  return (
    <SafeAreaView testID={testID} style={styles.root} edges={['top', 'left', 'right']}>
      {scroll ? (
        <ScrollView contentContainerStyle={inner} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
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
    paddingHorizontal: Spacing.lg,
    gap: Spacing.lg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingTop: Spacing.sm,
    gap: Spacing.md,
  },
});
