/**
 * RoomLamp (web): the Red collection preview page's renderer, ported. The room is precomputed once
 * per picture size and segment count (roomLight.lightMatrix, cached across lamps like the page's
 * per-size scenes), every frame is one weighted sum (shadeRoom) into a small buffer that is
 * upscaled, and the lamp is drawn over it with canvas 2D (the page's drawLamp). Playwright e2e and
 * the web demo show the same look as the native Skia shader (RoomLamp.tsx), which shares the
 * camera, geometry, lights and exposure from roomLight.ts.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useAnimatedReaction, useReducedMotion, type SharedValue } from 'react-native-reanimated';

import { Colors, RoomLampArt } from '@/constants/theme';
import { clamp, parseHex, toHex, type RGB } from '@/lib/color';

import { makeStage, paint, type RoomPalette, type Stage } from './roomCanvas';
import { breatheAt, linearLights, MAX_SEGMENTS, thumbExposure } from './roomLight';

export type RoomLampProps = {
  colors: RGB[];
  brightness: number;
  on: boolean;
  size?: 'sm' | 'md' | 'lg' | 'stage';
  animatedFrame?: SharedValue<RGB[]>;
  exposure?: 'thumb' | 'stage';
  testID?: string;
};

const OFF_HEX = toHex(parseHex(Colors.textFaint)!);
export { MAX_SEGMENTS };
/** Redraw rate of the breathe (the page's 12 fps). */
const BREATHE_FPS = 12;
const DEFAULT_WIDTH = 361;
const PALETTE: RoomPalette = { foot: Colors.roomFoot, pole: Colors.roomPole, cap: Colors.roomCap, rim: Colors.roomRim };

export function RoomLamp({ colors, brightness, on, size = 'md', animatedFrame, exposure, testID }: RoomLampProps) {
  const prefix = testID ?? 'lamp-preview';
  const n = Math.min(MAX_SEGMENTS, colors.length);
  const art = RoomLampArt[size];
  const fixed = 'width' in art;
  const aspect = fixed ? art.width / art.height : art.aspect;
  const [width, setWidth] = useState(fixed ? art.width : DEFAULT_WIDTH);
  const height = Math.round(width / aspect);
  const reducedMotion = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<Stage | null>(null);
  const lastRef = useRef<Float32Array | null>(null);
  /** The current breathe factor: every paint, from props or a player, is scaled by it (no flicker). */
  const breatheRef = useRef(1);

  const mode = exposure ?? (size === 'lg' || size === 'stage' ? 'stage' : 'thumb');
  // Thumbnail exposure scales the lamp's light itself (the page's addLight); the room's exposure is the stage's.
  const gain = mode === 'thumb' ? thumbExposure(colors, brightness) : 1;
  const lights = useMemo(() => linearLights(colors, brightness, on, gain), [colors, brightness, on, gain]);

  // The stage follows the size and the segment count; the room matrix is shared and cached.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    stageRef.current = makeStage(canvas, width, height, n, PALETTE, Math.min(2, window.devicePixelRatio || 1));
    if (stageRef.current) paint(stageRef.current, lastRef.current ?? lights, breatheRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height, n]);

  // A new frame from props.
  useEffect(() => {
    lastRef.current = lights;
    if (stageRef.current) paint(stageRef.current, lights, breatheRef.current);
  }, [lights]);

  // Frames from a player (Reanimated runs on the JS thread on web).
  useAnimatedReaction(
    () => animatedFrame?.value,
    (frame) => {
      if (!frame || !stageRef.current) return;
      const l = linearLights(frame, brightness, on, gain);
      lastRef.current = l;
      paint(stageRef.current, l, breatheRef.current);
    },
    [animatedFrame, brightness, on, gain],
  );

  // The mockup's slow breathe (0.86 + 0.14 sin over 4.2 s, 1/40 steps) at 12 fps, only while lit and
  // motion is allowed. Player frames and prop frames are scaled by the same factor, so they never flicker.
  const lit = on && brightness > 0;
  useEffect(() => {
    if (reducedMotion || !lit) {
      breatheRef.current = 1;
      const s = stageRef.current;
      if (s && lastRef.current) paint(s, lastRef.current, 1);
      return;
    }
    let raf = 0;
    let last = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 1000 / BREATHE_FPS || document.visibilityState === 'hidden') return;
      last = now;
      const k = breatheAt(now - t0);
      if (k === breatheRef.current) return;
      breatheRef.current = k;
      const s = stageRef.current;
      const l = lastRef.current;
      if (s && l) paint(s, l, k);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [reducedMotion, lit]);

  const onLayout = fixed
    ? undefined
    : (e: LayoutChangeEvent) => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 0 && w !== width) setWidth(w);
      };

  return (
    <View
      testID={prefix}
      accessible
      accessibilityRole="image"
      accessibilityLabel={on ? `Lamp on, ${Math.round(clamp(brightness, 0, 100))}% brightness` : 'Lamp off'}
      onLayout={onLayout}
      style={[styles.root, fixed ? { width: art.width, height: art.height } : { alignSelf: 'stretch', aspectRatio: aspect }]}>
      <canvas ref={canvasRef} data-testid={`${prefix}-canvas`} aria-hidden style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />
      {colors.slice(0, n).map((c, i) => (
        <View key={i} testID={`${prefix}-seg-${i}`} accessibilityLabel={`Segment ${i + 1}, ${on ? toHex(c) : OFF_HEX}`} style={styles.hidden} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: Colors.roomBackdrop,
    overflow: 'hidden',
  },
  hidden: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 1,
    height: 1,
    opacity: 0,
  },
});
