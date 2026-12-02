import { SymbolView, type SFSymbol } from 'expo-symbols';

import { AppText } from '@/components/ui';
import type { ColorToken } from '@/constants/theme';
import { Colors } from '@/constants/theme';

export type GlyphProps = {
  /** SF Symbol on iOS. */
  symbol: SFSymbol;
  /** Plain text glyph on web (no emoji). */
  fallback: string;
  size: number;
  color: ColorToken;
  weight?: 'regular' | 'semibold' | 'bold';
};

/** A monochrome icon: SF Symbol on iOS, a text glyph on web. */
export function Glyph({ symbol, fallback, size, color, weight = 'semibold' }: GlyphProps) {
  return (
    <SymbolView
      name={symbol}
      size={size}
      weight={weight}
      tintColor={Colors[color]}
      fallback={
        <AppText aria-hidden color={color} style={{ fontSize: size, lineHeight: size + 2, fontWeight: '600' }}>
          {fallback}
        </AppText>
      }
    />
  );
}
