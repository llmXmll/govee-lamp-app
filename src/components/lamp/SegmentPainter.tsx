import { useEffect, useRef, useState } from 'react';
import { PanResponder, Platform, Pressable, StyleSheet, View } from 'react-native';

import { segmentAt, segmentsBetween } from '@/components/color/geometry';
import { AppText } from '@/components/ui/AppText';
import { tapHaptic } from '@/components/ui/Button';
import { Colors, Spacing } from '@/constants/theme';
import { toHex, type RGB } from '@/lib/color';

export type SegmentPainterProps = {
  /** Current colors, index 0 = bottom. */
  value: RGB[];
  /** Color painted onto every touched segment. */
  brush: RGB;
  /** Fires with the whole new array each time a segment gets painted. */
  onChange: (next: RGB[]) => void;
  /** Fires once per tap or drag, when the finger lifts. */
  onChangeEnd?: (next: RGB[]) => void;
  /** Height of the paintable column in points (default 420). */
  height?: number;
  testID?: string;
};

const GAP = 3;
const CANVAS_WIDTH = 96;
/** Movement (points) before a touch that began on a segment becomes a paint stroke. */
const DRAG_SLOP = 4;

/** One touch, from finger down to finger up. */
type Stroke = {
  /** Segment whose onPressIn began the touch (null when it began in a gap). */
  startIndex: number | null;
  /** The canvas took the touch over from that segment. */
  captured: boolean;
  /** How far the finger had moved down when the canvas took the touch over. */
  startDy: number;
  /** Canvas top to the view that locationY is measured from. */
  offsetY: number;
  /** Last segment painted by the drag. */
  last: number | null;
  /** Colors painted so far (null before the first paint). */
  colors: RGB[] | null;
  /** The touch turned into a drag: ignore the click that web sends after it. */
  dragged: boolean;
};

const newStroke = (): Stroke => ({
  startIndex: null,
  captured: false,
  startDy: 0,
  offsetY: 0,
  last: null,
  colors: null,
  dragged: false,
});

const segmentHeightFor = (height: number, count: number) => (count > 0 ? (height - GAP * (count - 1)) / count : 0);

/**
 * Tall column of the lamp's segments (0 at the bottom). Tap a segment, or drag across several,
 * to paint them with the brush; painted segments change color under the finger right away.
 */
export function SegmentPainter({ value, brush, onChange, onChangeEnd, height = 420, testID }: SegmentPainterProps) {
  const prefix = testID ?? 'painter';
  const count = value.length;
  const segmentHeight = segmentHeightFor(height, count);
  /** Colors shown while a stroke is in progress, so painting never waits for the parent. */
  const [draft, setDraft] = useState<RGB[] | null>(null);
  const shown = draft ?? value;

  // Created once; the callbacks read the latest props from this ref.
  const latest = useRef({ value, brush, height, onChange, onChangeEnd });
  useEffect(() => {
    latest.current = { value, brush, height, onChange, onChangeEnd };
  });
  const stroke = useRef<Stroke>(newStroke());

  const [painter] = useState(() => {
    const paint = (indexes: number[]) => {
      const { value: current, brush: color, onChange: report } = latest.current;
      const s = stroke.current;
      const next = [...(s.colors ?? current)];
      for (const i of indexes) if (i >= 0 && i < next.length) next[i] = color;
      s.colors = next;
      setDraft(next);
      report(next);
    };
    const end = () => {
      const s = stroke.current;
      if (s.colors) latest.current.onChangeEnd?.(s.colors);
      s.colors = null;
      s.last = null;
      setDraft(null);
    };
    const indexAt = (locationY: number) => {
      const { value: current, height: h } = latest.current;
      return segmentAt(stroke.current.offsetY + locationY, h, current.length);
    };
    /** Paints every segment from the last painted one (or `from`, on the first paint) to `index`. */
    const strokeTo = (index: number, from = index) => {
      const s = stroke.current;
      if (index === s.last) return;
      const start = s.last ?? from;
      s.last = index;
      tapHaptic();
      paint(segmentsBetween(start, index));
    };
    const topOf = (i: number) => {
      const { value: current, height: h } = latest.current;
      return (current.length - 1 - i) * (segmentHeightFor(h, current.length) + GAP);
    };
    const pan = PanResponder.create({
      // Runs first on every new touch inside the painter.
      onStartShouldSetPanResponderCapture: () => {
        stroke.current = newStroke();
        return false;
      },
      // Touches that begin in the gaps between segments.
      onStartShouldSetPanResponder: () => true,
      // A touch that began on a segment and then moves is a paint stroke: take it over.
      onMoveShouldSetPanResponderCapture: (_, g) => {
        const moved = Math.abs(g.dx) > DRAG_SLOP || Math.abs(g.dy) > DRAG_SLOP;
        if (moved) {
          stroke.current.captured = true;
          stroke.current.startDy = g.dy;
        }
        return moved;
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        const s = stroke.current;
        // Web measures locationY from the responder (this canvas). iOS measures it from the view the
        // touch began on, which is a segment when the canvas captured the touch from one.
        s.offsetY = Platform.OS !== 'web' && s.captured && s.startIndex !== null ? topOf(s.startIndex) : 0;
        s.dragged = true;
        // Paint from where the finger went down: a fast first move can already be a segment further.
        const { locationY } = e.nativeEvent;
        strokeTo(indexAt(locationY), indexAt(locationY - s.startDy));
      },
      onPanResponderMove: (e) => strokeTo(indexAt(e.nativeEvent.locationY)),
      onPanResponderRelease: end,
      onPanResponderTerminate: end,
    });
    const pressIn = (i: number) => {
      stroke.current.startIndex = i;
      stroke.current.dragged = false;
    };
    const tap = (i: number) => {
      const s = stroke.current;
      if (s.dragged) {
        s.dragged = false;
        return;
      }
      tapHaptic();
      s.colors = null;
      paint([i]);
      end();
    };
    return { pan, pressIn, tap };
  });

  // Top segment first, so segment 0 ends up at the bottom.
  const order = value.map((_, k) => count - 1 - k);

  return (
    <View style={styles.root}>
      <View aria-hidden style={[styles.numbers, { height, gap: GAP }]}>
        {order.map((i) => (
          <View key={i} style={[styles.number, { height: segmentHeight }]}>
            <AppText variant="tiny" color="textFaint">
              {i + 1}
            </AppText>
          </View>
        ))}
      </View>
      <View testID={`${prefix}-canvas`} style={[styles.canvas, { height, gap: GAP }]} {...painter.pan.panHandlers}>
        {order.map((i) => {
          const hex = toHex(shown[i]);
          return (
            <Pressable
              key={i}
              testID={`${prefix}-seg-${i}`}
              accessibilityRole="button"
              accessibilityLabel={`Segment ${i + 1}, ${hex}`}
              onPressIn={() => painter.pressIn(i)}
              onPress={() => painter.tap(i)}
              style={[styles.segment, { height: segmentHeight, backgroundColor: hex }]}
            />
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    alignSelf: 'center',
    gap: Spacing.sm,
  },
  numbers: {
    width: 20,
  },
  number: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  canvas: {
    width: CANVAS_WIDTH,
  },
  segment: {
    width: '100%',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.borderStrong,
  },
});
