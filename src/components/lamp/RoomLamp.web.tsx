/**
 * RoomLamp (web): the Red collection preview page's renderer, ported. The room is precomputed once
 * per picture size and segment count (roomLight.lightMatrix, cached across lamps like the page's
 * per-size scenes), every frame is one weighted sum (shadeRoom) into a small buffer that is
 * upscaled, and the lamp is drawn over it with canvas 2D (the page's drawLamp). Playwright e2e and
 * the web demo show the same look as the native Skia shader (RoomLamp.tsx), which shares the
 * camera, geometry, lights and exposure from roomLight.ts.
 *
 * Painting is the web app's main cost (canvas 2D, in software on many phones), so a lamp paints
 * only while it can be seen: its canvas intersects the viewport (IntersectionObserver: offscreen
 * cards in rows and grids) and its screen is focused (visited tab screens stay mounted and laid
 * out under the active one). The newest frame is kept meanwhile and painted when it shows again.
 * Cards (thumbnail exposure) paint at one device pixel per CSS pixel.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useAnimatedReaction, useReducedMotion, type SharedValue } from 'react-native-reanimated';

import { Colors, RoomLampArt } from '@/constants/theme';
import { useScreenFocused } from '@/hooks/useScreenFocused';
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
  const focused = useScreenFocused();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<Stage | null>(null);
  /** The newest light: what the canvas shows, or will show once it can be seen. */
  const lastRef = useRef<Float32Array | null>(null);
  /** The newest player frame, kept raw while the lamp cannot be seen (turned into light when it shows). */
  const rawRef = useRef<RGB[] | null>(null);
  /** The canvas is behind the newest light (it came while the lamp could not be seen). */
  const staleRef = useRef(true);
  /** The current breathe factor: every paint, from props or a player, is scaled by it (no flicker). */
  const breatheRef = useRef(1);
  /** When the last paint went out (performance.now()): the breathe does not paint on top of frames. */
  const paintedAtRef = useRef(-Infinity);
  /** The canvas intersects the viewport. */
  const inViewRef = useRef(true);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;

  const mode = exposure ?? (size === 'lg' || size === 'stage' ? 'stage' : 'thumb');
  // Thumbnail exposure scales the lamp's light itself (the page's addLight); the room's exposure is the stage's.
  const gain = mode === 'thumb' ? thumbExposure(colors, brightness) : 1;
  const lights = useMemo(() => linearLights(colors, brightness, on, gain), [colors, brightness, on, gain]);
  const lightOf = useRef((frame: RGB[]) => linearLights(frame, brightness, on, gain));
  lightOf.current = (frame: RGB[]) => linearLights(frame, brightness, on, gain);

  /** Paints the newest light if the lamp can be seen and the canvas is behind it. */
  const refresh = () => {
    const s = stageRef.current;
    if (!s || !staleRef.current || !inViewRef.current || !focusedRef.current) return;
    if (rawRef.current) {
      lastRef.current = lightOf.current(rawRef.current);
      rawRef.current = null;
    }
    const l = lastRef.current;
    if (!l) return;
    staleRef.current = false;
    paintedAtRef.current = performance.now();
    paint(s, l, breatheRef.current);
  };
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  // The stage follows the size and the segment count; the room matrix is shared and cached. Cards
  // (thumbnail exposure) paint at one device pixel per CSS pixel; the hero, Studio's preview and the
  // stage at up to 2.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = mode === 'thumb' ? 1 : Math.min(2, window.devicePixelRatio || 1);
    stageRef.current = makeStage(canvas, width, height, n, PALETTE, dpr);
    if (!lastRef.current) lastRef.current = lights;
    staleRef.current = true; // a new stage is blank
    refreshRef.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height, n, mode]);

  // Offscreen (scrolled away in a row or grid): no paints until it scrolls back in.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      inViewRef.current = entries[entries.length - 1].isIntersecting;
      refreshRef.current();
    });
    io.observe(canvas);
    return () => io.disconnect();
  }, []);

  // Back on a focused screen: paint what came meanwhile.
  useEffect(() => {
    if (focused) refreshRef.current();
  }, [focused]);

  // A new frame from props.
  useEffect(() => {
    lastRef.current = lights;
    rawRef.current = null;
    staleRef.current = true;
    refreshRef.current();
  }, [lights]);

  // Frames from a player (Reanimated runs on the JS thread on web): kept raw, painted if seen.
  useAnimatedReaction(
    () => animatedFrame?.value,
    (frame) => {
      if (!frame) return;
      rawRef.current = frame;
      staleRef.current = true;
      refreshRef.current();
    },
    [animatedFrame],
  );
  // A brightness, power or exposure change repaints the player's last frame at the new values.
  useEffect(() => {
    if (!animatedFrame) return;
    const frame = animatedFrame.get();
    if (!frame) return;
    rawRef.current = frame;
    staleRef.current = true;
    refreshRef.current();
  }, [animatedFrame, brightness, on, gain]);

  // The mockup's slow breathe (0.86 + 0.14 sin over 4.2 s, 1/40 steps) at 12 fps, only while lit,
  // motion is allowed and the screen is focused. Player frames and prop frames are scaled by the
  // same factor, so they never flicker; while frames arrive they carry the breathe, so a tick only
  // paints when no frame was painted within the last tick.
  const lit = on && brightness > 0;
  const breathing = !reducedMotion && lit && focused;
  useEffect(() => {
    if (!breathing) {
      if (breatheRef.current !== 1) {
        breatheRef.current = 1;
        staleRef.current = true;
        refreshRef.current();
      }
      return;
    }
    let raf = 0;
    let last = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 1000 / BREATHE_FPS || document.visibilityState === 'hidden' || !inViewRef.current) return;
      last = now;
      const k = breatheAt(now - t0);
      if (k === breatheRef.current) return;
      breatheRef.current = k;
      if (now - paintedAtRef.current < 1000 / BREATHE_FPS) return; // the next frame paints it
      staleRef.current = true;
      refreshRef.current();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [breathing]);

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
