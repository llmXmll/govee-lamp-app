import type { SFSymbol } from 'expo-symbols';
import type { ReactNode } from 'react';
import { StyleSheet, Switch, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { AppText, Glyph, Icon, PressableScale, type IconName } from '@/components/ui';
import { Colors, Radius, ReducedMotionFadeMs, Spacing, type ColorToken } from '@/constants/theme';
import { haptic } from '@/lib/haptics';

/** `icon` (an Icon shape, drawn on web too) wins over the SF Symbol and its text fallback. */
export type TileIcon = { symbol: SFSymbol; fallback: string; tint: ColorToken; fg?: ColorToken; icon?: IconName };

/** Inset-grouped list: an uppercase caption, then rows on one card (`plain`: the children bring their own card). */
export function SettingsGroup({ title, children, plain, testID }: { title: string; children: ReactNode; plain?: boolean; testID?: string }) {
  return (
    <View testID={testID} style={styles.group}>
      <AppText variant="caption" color="textDim" style={styles.heading}>
        {title.toUpperCase()}
      </AppText>
      {plain ? children : <View style={styles.list}>{children}</View>}
    </View>
  );
}

const TILE = 30;
const TILE_ICON = 15;
/** Icon shapes sit in a 24-unit box with air around them: 18 pt reads like the 15 pt symbols. */
const TILE_GLYPH = 18;
const ROW = 52;
const CHEVRON = 14;
const DOT = 8;

export type SettingsRowProps = {
  icon: TileIcon;
  title: string;
  subtitle?: string;
  /** Shown dim at the right, in tabular numerals (`${testID}-value`). */
  value?: string;
  valueMono?: boolean;
  /** A coloured dot before the value (connection state). */
  dot?: ColorToken;
  /** Accent-coloured title: an action row. */
  accent?: boolean;
  /** Replaces the value and chevron (a switch). */
  right?: ReactNode;
  onPress?: () => void;
  /** Editor shown under the row when it is expanded. */
  expanded?: boolean;
  children?: ReactNode;
  /** Draws no separator above (first row). */
  first?: boolean;
  testID?: string;
};

/** One row: icon tile, title and subtitle, value, chevron; optionally an inline editor below. */
export function SettingsRow({ icon, title, subtitle, value, valueMono, dot, accent, right, onPress, expanded, children, first, testID }: SettingsRowProps) {
  const content = (
    <>
      <View style={[styles.tile, { backgroundColor: Colors[icon.tint] }]}>
        {icon.icon ? <Icon name={icon.icon} size={TILE_GLYPH} color={Colors[icon.fg ?? 'accentText']} /> : <Glyph symbol={icon.symbol} fallback={icon.fallback} size={TILE_ICON} color={icon.fg ?? 'accentText'} />}
      </View>
      <View style={styles.text}>
        <AppText color={accent ? 'accent' : 'text'} numberOfLines={1} style={accent ? styles.accentTitle : null}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" color="textDim" numberOfLines={1}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {right ?? (
        <>
          {dot ? <View style={[styles.dot, { backgroundColor: Colors[dot] }]} /> : null}
          {value ? (
            <AppText testID={testID ? `${testID}-value` : undefined} color="textDim" mono={valueMono} numberOfLines={1} style={[styles.value, valueMono ? styles.mono : null]}>
              {value}
            </AppText>
          ) : null}
          {onPress ? <Glyph symbol={expanded ? 'chevron.down' : 'chevron.right'} fallback={expanded ? '⌄' : '›'} size={CHEVRON} color="textFaint" /> : null}
        </>
      )}
    </>
  );
  return (
    <View style={first ? null : styles.separated}>
      {onPress ? (
        <PressableScale testID={testID} accessibilityLabel={title} accessibilityValue={value ? { text: value } : undefined} aria-expanded={children ? !!expanded : undefined} scaleTo={0.98} onPress={onPress} style={styles.row}>
          {content}
        </PressableScale>
      ) : (
        <View testID={testID} style={styles.row}>
          {content}
        </View>
      )}
      {expanded && children ? (
        <Animated.View entering={FadeIn.duration(ReducedMotionFadeMs)} style={styles.editor}>
          {children}
        </Animated.View>
      ) : null}
    </View>
  );
}

/** A row whose right side is a switch (found by role "switch" and its title). */
export function SettingsSwitchRow({ icon, title, subtitle, value, onValueChange, first, testID }: { icon: TileIcon; title: string; subtitle?: string; value: boolean; onValueChange: (v: boolean) => void; first?: boolean; testID?: string }) {
  const change = (next: boolean) => {
    haptic('selection');
    onValueChange(next);
  };
  return (
    <SettingsRow
      icon={icon}
      title={title}
      subtitle={subtitle}
      first={first}
      right={
        <Switch
          testID={testID}
          accessibilityLabel={title}
          value={value}
          onValueChange={change}
          trackColor={{ false: Colors.surfacePressed, true: Colors.success }}
          ios_backgroundColor={Colors.surfacePressed}
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  group: {
    gap: Spacing.sm,
  },
  heading: {
    fontWeight: '600',
    letterSpacing: 0.5,
    paddingHorizontal: Spacing.lg,
  },
  list: {
    backgroundColor: Colors.surface,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    overflow: 'hidden',
  },
  separated: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    minHeight: ROW,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  tile: {
    width: TILE,
    height: TILE,
    borderRadius: Radius.xs,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    flex: 1,
    justifyContent: 'center',
  },
  accentTitle: {
    fontWeight: '600',
  },
  value: {
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  mono: {
    fontSize: 15,
  },
  dot: {
    width: DOT,
    height: DOT,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
  },
  editor: {
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.lg,
    gap: Spacing.md,
  },
});
