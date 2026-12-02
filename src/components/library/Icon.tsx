import { SymbolView, type SymbolWeight } from 'expo-symbols';

import { Colors, type ColorToken } from '@/constants/theme';
import { AppText } from '@/components/ui';

/** The SF Symbols the Library screens use, each with its plain web glyph. */
export const ICONS = {
  back: { symbol: 'chevron.left', glyph: '‹' },
  play: { symbol: 'play.fill', glyph: '▶' },
  stop: { symbol: 'stop.fill', glyph: '■' },
  duplicate: { symbol: 'plus.square.on.square', glyph: '⧉' },
  edit: { symbol: 'curlybraces', glyph: '{}' },
  trash: { symbol: 'trash', glyph: '✕' },
  books: { symbol: 'books.vertical', glyph: '▤' },
  bolt: { symbol: 'bolt.heart', glyph: '♥' },
  bulb: { symbol: 'lightbulb', glyph: '○' },
  grid: { symbol: 'square.grid.2x2', glyph: '▦' },
} as const;

export type IconName = keyof typeof ICONS;

/** Monochrome, thin SF Symbol (plain glyph on web), tinted with a theme colour. */
export function Icon({ name, size, color = 'text', weight = 'regular' }: { name: IconName; size: number; color?: ColorToken; weight?: SymbolWeight }) {
  const icon = ICONS[name];
  return (
    <SymbolView
      name={icon.symbol}
      size={size}
      weight={weight}
      tintColor={Colors[color]}
      fallback={
        <AppText color={color} aria-hidden style={{ fontSize: size, lineHeight: Math.round(size * 1.25) }}>
          {icon.glyph}
        </AppText>
      }
    />
  );
}
