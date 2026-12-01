/**
 * Design tokens for Lamp Studio. Dark-first (it's a lamp app, used in dim rooms).
 * Import from '@/constants/theme'. Do not hardcode colors in screens; add a token instead.
 */
import { Platform } from 'react-native';

export const Colors = {
  background: '#07070B',
  surface: '#111118',
  surfaceRaised: '#1A1A24',
  surfacePressed: '#232331',
  border: 'rgba(255,255,255,0.08)',
  borderStrong: 'rgba(255,255,255,0.16)',
  text: '#F5F5F7',
  textDim: '#A1A1AA',
  textFaint: '#6B6B76',
  /** Warm lamp glow: primary accent. */
  accent: '#FFB547',
  accentText: '#1A1206',
  /** AI / magic accent. */
  magic: '#8B6CFF',
  magicText: '#FFFFFF',
  success: '#34C759',
  warning: '#FFCC00',
  danger: '#FF453A',
  overlay: 'rgba(0,0,0,0.55)',
} as const;

export type ColorToken = keyof typeof Colors;

export const Spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

export const Radius = {
  sm: 10,
  md: 14,
  lg: 20,
  xl: 28,
  pill: 999,
} as const;

export const Fonts = Platform.select({
  ios: { sans: 'System', rounded: 'ui-rounded', mono: 'Menlo' },
  web: {
    sans: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    rounded: '"SF Pro Rounded", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  },
  default: { sans: 'System', rounded: 'System', mono: 'monospace' },
})!;

export const Type = {
  title: { fontSize: 32, lineHeight: 38, fontWeight: '800' as const, letterSpacing: -0.5 },
  h2: { fontSize: 22, lineHeight: 28, fontWeight: '700' as const, letterSpacing: -0.2 },
  h3: { fontSize: 17, lineHeight: 22, fontWeight: '700' as const },
  body: { fontSize: 16, lineHeight: 22, fontWeight: '500' as const },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '500' as const },
  tiny: { fontSize: 11, lineHeight: 14, fontWeight: '600' as const, letterSpacing: 0.4 },
} as const;

export type TypeVariant = keyof typeof Type;

/** Space to leave at the bottom of scroll views so content clears the tab bar. */
export const TabBarInset = Platform.select({ ios: 96, web: 88, default: 88 })!;

export const MaxContentWidth = 720;
