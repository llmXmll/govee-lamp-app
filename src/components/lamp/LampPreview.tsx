import { LinearGradient } from 'expo-linear-gradient';
import { useId } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Defs, Ellipse, RadialGradient, Stop } from 'react-native-svg';

import { Colors, Radius } from '@/constants/theme';
import { BLACK, clamp, rgb, toHex, type RGB } from '@/lib/color';

export type LampPreviewProps = {
  /** One color per segment, index 0 = bottom (H8076: 15 segments). */
  colors: RGB[];
  /** 0-100 */
  brightness: number;
  on: boolean;
  /** sm: list thumbnails, md: cards (default), lg: the Home hero. */
  size?: 'sm' | 'md' | 'lg';
  /** Makes every segment a button, e.g. to pick segments in Studio. */
  onSegmentPress?: (i: number) => void;
  /** Segments drawn with a selection ring. */
  selected?: number[];
  testID?: string;
};

const SIZES = {
  sm: { bar: 8, segment: 6, gap: 1, width: 72 },
  md: { bar: 18, segment: 12, gap: 2, width: 150 },
  lg: { bar: 26, segment: 20, gap: 2, width: 230 },
} as const;

/** Minimum touch width of a pressable segment. */
const HIT_WIDTH = 44;
/** An unlit lamp: every segment the same dim gray. */
const OFF_COLOR = Colors.textFaint;
const OFF_OPACITY = 0.2;
/** Shading across the bar (dark edges, bright middle) that makes it read as a glowing tube. */
const GLOSS = ['rgba(0,0,0,0.22)', 'rgba(255,255,255,0.24)', 'rgba(0,0,0,0.22)'] as const;

/**
 * The glow color: the average of the segment colors, rescaled so its strongest channel matches
 * the segments' average strongest channel (red + blue glows magenta, not a dim muddy purple).
 */
export function glowColor(colors: RGB[]): RGB {
  const n = colors.length;
  if (n === 0) return { ...BLACK };
  let r = 0;
  let g = 0;
  let b = 0;
  let peak = 0;
  for (const c of colors) {
    r += c.r;
    g += c.g;
    b += c.b;
    peak += Math.max(c.r, c.g, c.b);
  }
  const strongest = Math.max(r, g, b);
  if (strongest === 0) return { ...BLACK };
  const k = peak / strongest;
  return rgb((r / n) * k, (g / n) * k, (b / n) * k);
}

/**
 * The floor lamp: a slim vertical light bar of stacked segments (segment 0 at the bottom) on a
 * small base, with a soft glow in the lamp's average color that grows with brightness.
 * Off: every segment is dim gray and there is no glow.
 */
export function LampPreview({ colors, brightness, on, size = 'md', onSegmentPress, selected, testID }: LampPreviewProps) {
  const prefix = testID ?? 'lamp-preview';
  // SVG ids are global on web: make the gradient id unique per lamp (useId may contain ':' or '«»').
  const glowId = `glow${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;
  const s = SIZES[size];
  const count = colors.length;
  const level = clamp(brightness, 0, 100) / 100;
  const barHeight = count * s.segment + Math.max(0, count - 1) * s.gap;
  const glowPad = Math.round(barHeight * 0.12);
  const glowHeight = barHeight + glowPad * 2;
  const columnWidth = onSegmentPress ? Math.max(s.bar, HIT_WIDTH) : s.bar;
  const slop = (columnWidth - s.bar) / 2;
  const glow = on ? toHex(glowColor(colors)) : null;
  const radius = s.bar / 2;

  const segment = (i: number) => {
    const hex = toHex(colors[i]);
    const isSelected = selected?.includes(i) ?? false;
    const common = {
      testID: `${prefix}-seg-${i}`,
      accessibilityLabel: `Segment ${i + 1}, ${hex}`,
      'aria-selected': isSelected,
    };
    const style = [
      { width: s.bar, height: s.segment },
      on ? { backgroundColor: hex, opacity: 0.4 + 0.6 * level } : { backgroundColor: OFF_COLOR, opacity: OFF_OPACITY },
      i === count - 1 ? { borderTopLeftRadius: radius, borderTopRightRadius: radius } : null,
      i === 0 ? { borderBottomLeftRadius: radius, borderBottomRightRadius: radius } : null,
      isSelected ? styles.selected : null,
    ];
    return onSegmentPress ? (
      <Pressable
        key={i}
        {...common}
        accessibilityRole="button"
        hitSlop={{ left: slop, right: slop }}
        onPress={() => onSegmentPress(i)}
        style={style}
      />
    ) : (
      <View key={i} {...common} style={style} />
    );
  };

  return (
    <View
      testID={prefix}
      // A plain preview is one image for screen readers; a pressable one exposes each segment.
      accessible={!onSegmentPress}
      accessibilityRole={onSegmentPress ? undefined : 'image'}
      accessibilityLabel={onSegmentPress ? undefined : on ? `Lamp on, ${Math.round(brightness)}% brightness` : 'Lamp off'}
      style={[styles.root, { width: s.width, paddingTop: glowPad }]}>
      {glow ? (
        <View
          testID={`${prefix}-glow`}
          pointerEvents="none"
          style={[styles.glow, { width: s.width, height: glowHeight, opacity: 0.25 + 0.75 * level }]}>
          <Svg width={s.width} height={glowHeight}>
            <Defs>
              <RadialGradient id={glowId} cx="50%" cy="50%" r="50%">
                <Stop offset="0" stopColor={glow} stopOpacity={0.85} />
                <Stop offset="0.45" stopColor={glow} stopOpacity={0.3} />
                <Stop offset="1" stopColor={glow} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Ellipse cx={s.width / 2} cy={glowHeight / 2} rx={s.width / 2} ry={glowHeight / 2} fill={`url(#${glowId})`} />
          </Svg>
        </View>
      ) : null}
      <View style={[styles.column, { width: columnWidth, gap: s.gap }]}>
        {colors.map((_, k) => segment(count - 1 - k))}
        <LinearGradient
          pointerEvents="none"
          colors={GLOSS}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={[styles.gloss, { left: slop, width: s.bar, height: barHeight, borderRadius: radius }]}
        />
      </View>
      <View style={[styles.neck, { width: Math.max(2, s.bar * 0.35), height: Math.max(4, s.segment * 0.6) }]} />
      <View style={[styles.base, { width: s.bar * 3 + 8, height: Math.max(3, Math.round(s.bar * 0.3)) }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    alignItems: 'center',
  },
  glow: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  column: {
    alignItems: 'center',
  },
  selected: {
    borderWidth: 2,
    borderColor: Colors.text,
    transform: [{ scaleX: 1.35 }],
  },
  gloss: {
    position: 'absolute',
    top: 0,
  },
  neck: {
    backgroundColor: Colors.surfacePressed,
  },
  base: {
    borderRadius: Radius.pill,
    backgroundColor: Colors.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.borderStrong,
  },
});
