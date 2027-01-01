/**
 * Design tokens for Lamp Studio (docs/DESIGN.md). Dark-first (it's a lamp app, used in dim rooms).
 * Import from '@/constants/theme'. This is the only file with colour literals: add a token instead.
 */
import { Platform } from 'react-native';

export const Colors = {
  background: '#050507',
  surface: '#111118',
  surfaceRaised: '#1A1A24',
  surfacePressed: '#232331',
  border: 'rgba(255,255,255,0.08)',
  borderStrong: 'rgba(255,255,255,0.16)',
  text: '#F5F5F7',
  textDim: '#A1A1AA',
  textFaint: '#6B6B76',
  /** The owner's red: primary accent (primary buttons, selection, sliders). */
  accent: '#FF3040',
  accentText: '#FFFFFF',
  /** AI / magic accent: a warm coral in the accent's family. */
  magic: '#FF7A5C',
  magicText: '#1A0A06',
  success: '#34C759',
  warning: '#FFCC00',
  /** iOS system red. It is close to the accent: always pair it with an icon and words. */
  danger: '#FF453A',
  overlay: 'rgba(0,0,0,0.55)',
  /** Translucent fills and edges (explicit tokens: never append alpha to a colour string). */
  accentTint: 'rgba(255,48,64,0.16)',
  dangerTint: 'rgba(255,69,58,0.16)',
  dangerEdge: 'rgba(255,69,58,0.5)',
  /** Neutral info tone (demo lamp, hints): unlike the red accent, it never reads as an error. */
  neutralTint: 'rgba(255,255,255,0.06)',
  /** The AI accent's tint (Ask AI pill, magic chips). */
  magicTint: 'rgba(255,122,92,0.16)',
  /** Glass surfaces (the floating tab bar, pills over the hero) and their edge. */
  glass: 'rgba(26,26,36,0.72)',
  glassEdge: 'rgba(255,255,255,0.12)',
  /** Glass pills and tags floating over a room render (the hero, the Studio preview): darker, so the light shows through. */
  heroGlass: 'rgba(10,5,6,0.55)',
  /** The playing program's outline (cards, tiles) and the accent's soft shadow. */
  accentEdge: 'rgba(255,48,64,0.6)',
  accentGlow: 'rgba(255,48,64,0.45)',
  /** Shading across the lamp bar: dark edges and a bright middle, so it reads as a glowing tube. */
  glossEdge: 'rgba(0,0,0,0.22)',
  glossShine: 'rgba(255,255,255,0.24)',
  /**
   * The corner-room render (RoomLamp): the backdrop behind the canvas and the lamp's dark body parts.
   * scripts/make-icon.mjs reads background, roomFoot, roomPole, roomCap and roomRim by name: keep the names.
   */
  roomBackdrop: '#050203',
  roomFoot: '#0d0b0c',
  roomPole: '#0e0c0d',
  roomCap: '#121012',
  /** The dimmest the foot's rim gets, so an unlit lamp still shows its foot. */
  roomRim: '#1e1a1c',
  /** Settings icon tiles (the mockup's iOS system tints); the red, coral and green tiles use accent, magic and success. */
  tileIndigo: '#5E5CE6',
  tileOrange: '#FF9F0A',
  tileTeal: '#32ADE6',
  tileGray: '#8E8E93',
  tileGrayDark: '#636366',
  /** The Studio preview card: a scrim over the room's bottom edge (text sits on it); its tag is heroGlass. */
  scrimTop: 'rgba(5,2,3,0)',
  scrimBottom: 'rgba(5,2,3,0.85)',
  /** The filled part of a knob card (Speed, Intensity): a faint red wash. */
  knobFill: 'rgba(255,48,64,0.26)',
  /** The activity toast (hub): dark glass over whatever is behind it, its edge and its dimmer words. */
  toastGlass: 'rgba(14,9,11,0.74)',
  toastEdge: 'rgba(255,255,255,0.14)',
  toastText: 'rgba(255,255,255,0.82)',
  /** The reconnect banner's spinner track. */
  spinnerTrack: 'rgba(255,255,255,0.18)',
  /** The invite QR code's ink, on white paper (accentText): a camera needs the contrast. */
  qrInk: '#0B0B10',
  /** The name prompt's scrim starts clear over the room and ends in the background. */
  backgroundClear: 'rgba(5,5,7,0)',
} as const;

export type ColorToken = keyof typeof Colors;

/**
 * Colours sent to the lamp by the one-tap swatches (content, not UI colours): lowercase "#rrggbb",
 * because swatch testIDs are built from them. Warm white and white first, then a rainbow.
 */
export const LampSwatchColors = {
  warmWhite: '#ffb547',
  white: '#ffffff',
  red: '#ff0000',
  orange: '#ff7a00',
  yellow: '#ffe600',
  green: '#00ff3c',
  teal: '#00ffc8',
  cyan: '#00e5ff',
  blue: '#0047ff',
  purple: '#8a00ff',
  magenta: '#ff00d4',
  pink: '#ff4fa3',
} as const;

/** The 4-pt grid: every margin, padding and gap comes from here (or is 0). */
export const Spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

/** Corner radii; rounded views also set `borderCurve: 'continuous'`. Nested radius = outer - inset. */
export const Radius = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 20,
  xl: 28,
  /** Capsules and circles. */
  pill: 999,
} as const;

/** Smallest comfortable touch target (points). */
export const HitTarget = 44;

/** The screen gutter, which is also the native large title's leading edge: 16 pt, 20 pt from 414 pt wide. */
export function gutter(windowWidth: number): 16 | 20 {
  return windowWidth >= 414 ? 20 : 16;
}

/**
 * Width of one of `columns` equal items with `gap` between them in `containerWidth`
 * (w = (W - (n - 1) * gap) / n), floored to the half point so the row never overflows.
 */
export function gridItemWidth(containerWidth: number, columns: number, gap: number): number {
  if (columns < 1 || !(containerWidth > 0)) return 0;
  return Math.max(0, Math.floor(((containerWidth - (columns - 1) * gap) / columns) * 2) / 2);
}

/**
 * Springs (Reanimated duration-based configs). Reanimated's default `ReduceMotion.System` makes them
 * jump to the end when iOS Reduce Motion is on.
 */
export const Motion = {
  /** Scale to 0.96 on press-in, back to 1 on release. */
  press: { duration: 250, dampingRatio: 0.7 },
  /** Toggles, the segmented-control thumb, selection rings. */
  snappy: { duration: 350, dampingRatio: 0.85 },
  /** Things appearing (cards, chips, toasts), a slider thumb's release. */
  bouncy: { duration: 500, dampingRatio: 0.6 },
  /** Colour changes, layout changes, the preview glow. */
  gentle: { duration: 450, dampingRatio: 1 },
} as const;

/** Reduce Motion replaces springs with fades this long (ms). */
export const ReducedMotionFadeMs = 150;

export const Fonts = Platform.select({
  ios: { sans: 'System', rounded: 'ui-rounded', mono: 'Menlo' },
  web: {
    sans: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    rounded: '"SF Pro Rounded", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  },
  default: { sans: 'System', rounded: 'System', mono: 'monospace' },
})!;

/**
 * Apple text styles: Large Title 34, Title 2 22, Headline 17 semibold, Body 17, Callout 16,
 * Footnote 13, Caption 2 11 (labels only). SF Pro applies its own tracking on iOS.
 */
export const Type = {
  title: { fontSize: 34, lineHeight: 41, fontWeight: '700' as const },
  h2: { fontSize: 22, lineHeight: 28, fontWeight: '700' as const },
  h3: { fontSize: 17, lineHeight: 22, fontWeight: '600' as const },
  body: { fontSize: 17, lineHeight: 22, fontWeight: '400' as const },
  callout: { fontSize: 16, lineHeight: 21, fontWeight: '400' as const },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '400' as const },
  tiny: { fontSize: 11, lineHeight: 13, fontWeight: '600' as const },
} as const;

export type TypeVariant = keyof typeof Type;

/**
 * The lamp drawing (LampPreview) per size: bar width, segment height, the gap between segments
 * and the width of the drawing. Illustration geometry at the lamp's own scale, not layout spacing.
 */
export const LampArt = {
  sm: { bar: 8, segment: 6, gap: 1, width: 72 },
  md: { bar: 18, segment: 12, gap: 2, width: 150 },
  lg: { bar: 26, segment: 20, gap: 2, width: 230 },
} as const;

/**
 * The corner-room render (RoomLamp) per size, from the approved mockup: sm is the fixed AI-card
 * chip (72 x 92 pt); md (program cards, 174 x 128), lg (the Home hero, 361 x 432) and stage (the
 * player page) fill their width at the mockup's aspect (width / height). Picture geometry, not layout spacing.
 */
export const RoomLampArt = {
  sm: { width: 72, height: 92 },
  md: { aspect: 174 / 128 },
  lg: { aspect: 361 / 432 },
  /** The player page's edge-to-edge render (the reference screenshot: 393 x 320). */
  stage: { aspect: 393 / 320 },
} as const;

/** Space to leave at the bottom of scroll views so content clears the tab bar. */
export const TabBarInset = Platform.select({ ios: 96, web: 88, default: 88 })!;

export const MaxContentWidth = 720;
