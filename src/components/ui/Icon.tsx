/**
 * One monochrome icon: an SF Symbol (expo-symbols) on iOS, the same shape as thin SVG strokes on
 * web and anywhere else SF Symbols are missing (docs/DESIGN.md §2 "Icons"). No emoji, ever.
 */
import { SymbolView, type SymbolViewProps, type SymbolWeight } from 'expo-symbols';
import { Platform, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { Colors } from '@/constants/theme';

export type IconName =
  | 'lamp.floor.fill'
  | 'slider.horizontal.3'
  | 'sparkles'
  | 'square.stack.fill'
  | 'gearshape.fill'
  | 'power'
  | 'sun.max'
  | 'play.fill'
  | 'stop.fill'
  | 'chevron.left'
  | 'chevron.right'
  | 'wifi'
  | 'cloud.fill'
  | 'key.fill'
  | 'checkmark.circle.fill'
  | 'exclamationmark.triangle.fill'
  | 'paintpalette'
  | 'plus'
  | 'xmark'
  | 'lightbulb.fill'
  | 'flame'
  | 'heart'
  | 'heart.fill'
  | 'square.and.arrow.up'
  | 'ellipsis'
  | 'backward.end.fill'
  | 'forward.end.fill'
  | 'pause.fill'
  | 'repeat'
  | 'chevron.down'
  | 'chevron.up'
  | 'person.fill'
  | 'person.2.fill'
  | 'laptopcomputer';

export type IconProps = {
  name: IconName;
  /** Point size of the glyph box (default 20). */
  size?: number;
  color?: string;
  weight?: SymbolWeight;
  testID?: string;
};

/** The web shapes, in a 24-unit box (fill = solid shapes, stroke = thin lines). */
function Shape({ name, color }: { name: IconName; color: string }) {
  const stroke = { stroke: color, strokeWidth: 1.9, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  switch (name) {
    case 'lamp.floor.fill':
      return (
        <>
          <Rect x="9" y="2.5" width="6" height="13" rx="3" fill={color} />
          <Rect x="11" y="15" width="2" height="4.5" fill={color} />
          <Rect x="6.5" y="19" width="11" height="2.5" rx="1.25" fill={color} />
        </>
      );
    case 'slider.horizontal.3':
      return (
        <>
          <Path d="M4 7h16M4 12h16M4 17h16" {...stroke} />
          <Circle cx="15" cy="7" r="2.2" fill={Colors.background} stroke={color} strokeWidth={1.9} />
          <Circle cx="9" cy="12" r="2.2" fill={Colors.background} stroke={color} strokeWidth={1.9} />
          <Circle cx="16" cy="17" r="2.2" fill={Colors.background} stroke={color} strokeWidth={1.9} />
        </>
      );
    case 'sparkles':
      return (
        <>
          <Path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z" fill={color} />
          <Path d="M19 16.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z" fill={color} />
        </>
      );
    case 'square.stack.fill':
      return (
        <>
          <Rect x="3.5" y="4.5" width="4.2" height="15" rx="1" {...stroke} />
          <Rect x="9.4" y="4.5" width="4.2" height="15" rx="1" {...stroke} />
          <Path d="M15 6.2l3.9-1 3.6 13.6-3.9 1z" {...stroke} />
        </>
      );
    case 'gearshape.fill':
      return (
        <>
          <Circle cx="12" cy="12" r="3" {...stroke} />
          <Circle cx="12" cy="12" r="6.6" {...stroke} />
          {Array.from({ length: 8 }, (_, k) => {
            const a = (k * Math.PI) / 4;
            return <Path key={k} d={`M${12 + 6.6 * Math.cos(a)} ${12 + 6.6 * Math.sin(a)}L${12 + 9.6 * Math.cos(a)} ${12 + 9.6 * Math.sin(a)}`} {...stroke} strokeWidth={2.1} />;
          })}
        </>
      );
    case 'power':
      return <Path d="M12 3v8M17.7 6.3a8 8 0 1 1-11.4 0" {...stroke} strokeWidth={2.4} />;
    case 'sun.max':
      return (
        <>
          <Circle cx="12" cy="12" r="4" {...stroke} />
          <Path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" {...stroke} />
        </>
      );
    case 'play.fill':
      return <Path d="M7 4.8v14.4a1 1 0 0 0 1.5.9l11.3-7.2a1 1 0 0 0 0-1.7L8.5 3.9A1 1 0 0 0 7 4.8z" fill={color} />;
    case 'stop.fill':
      return <Rect x="5" y="5" width="14" height="14" rx="3" fill={color} />;
    case 'chevron.left':
      return <Path d="M14.5 5.5 8 12l6.5 6.5" {...stroke} strokeWidth={2.4} />;
    case 'chevron.right':
      return <Path d="M9.5 6l6 6-6 6" {...stroke} strokeWidth={2.2} />;
    case 'wifi':
      return <Path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01" {...stroke} />;
    case 'cloud.fill':
      return <Path d="M7 18.5a4 4 0 0 1-.5-8 5.5 5.5 0 0 1 10.6-1.2A3.8 3.8 0 0 1 17.5 18.5z" fill={color} />;
    case 'person.fill':
      return (
        <>
          <Circle cx="12" cy="8" r="4" fill={color} />
          <Path d="M4.5 20.5a7.5 7.5 0 0 1 15 0z" fill={color} />
        </>
      );
    case 'person.2.fill':
      return (
        <>
          <Circle cx="8.5" cy="8.5" r="3.5" fill={color} />
          <Path d="M2 20a6.5 6.5 0 0 1 13 0z" fill={color} />
          <Circle cx="17" cy="9.5" r="2.8" fill={color} opacity={0.7} />
          <Path d="M16.6 20a8.4 8.4 0 0 0-1.9-5.3A5.2 5.2 0 0 1 22 20z" fill={color} opacity={0.7} />
        </>
      );
    case 'laptopcomputer':
      return (
        <>
          <Rect x="4.5" y="5" width="15" height="10.5" rx="2" {...stroke} />
          <Path d="M2.5 19h19" {...stroke} />
        </>
      );
    case 'key.fill':
      return (
        <>
          <Circle cx="8" cy="12" r="4.5" {...stroke} />
          <Path d="M12.5 12H21M18 12v3M15 12v2.5" {...stroke} />
        </>
      );
    case 'checkmark.circle.fill':
      return (
        <>
          <Circle cx="12" cy="12" r="9.5" fill={color} />
          <Path d="M7.5 12.5l3 3 6-6.5" stroke={Colors.background} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </>
      );
    case 'exclamationmark.triangle.fill':
      return (
        <>
          <Path d="M12 3.5 21 19.5H3z" fill={color} />
          <Path d="M12 9.5v4.5M12 16.5v.5" stroke={Colors.background} strokeWidth={2} strokeLinecap="round" />
        </>
      );
    case 'paintpalette':
      return (
        <>
          <Path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.5 0 2-1 1.5-2s0-2 1.5-2h1.5a4 4 0 0 0 4-4c0-5-4-9-8.5-9z" {...stroke} />
          <Circle cx="8" cy="11" r="1.2" fill={color} />
          <Circle cx="11" cy="7.5" r="1.2" fill={color} />
          <Circle cx="15.5" cy="8.5" r="1.2" fill={color} />
        </>
      );
    case 'plus':
      return <Path d="M12 5v14M5 12h14" {...stroke} />;
    case 'xmark':
      return <Path d="M6 6l12 12M18 6L6 18" {...stroke} strokeWidth={2.2} />;
    case 'heart':
      return <Path d="M12 20.5l-7.4-7.2A4.6 4.6 0 0 1 11 6.8l1 1 1-1a4.6 4.6 0 0 1 6.4 6.5z" {...stroke} />;
    case 'heart.fill':
      return <Path d="M12 20.5l-7.4-7.2A4.6 4.6 0 0 1 11 6.8l1 1 1-1a4.6 4.6 0 0 1 6.4 6.5z" fill={color} />;
    case 'square.and.arrow.up':
      return <Path d="M12 15V3.5M8 7.5l4-4 4 4M5.5 11.5v8h13v-8" {...stroke} />;
    case 'ellipsis':
      return (
        <>
          <Circle cx="5.5" cy="12" r="1.8" fill={color} />
          <Circle cx="12" cy="12" r="1.8" fill={color} />
          <Circle cx="18.5" cy="12" r="1.8" fill={color} />
        </>
      );
    case 'backward.end.fill':
      return (
        <>
          <Rect x="4.5" y="5" width="2.6" height="14" rx="1" fill={color} />
          <Path d="M19.5 5.8v12.4a1 1 0 0 1-1.5.9l-9.6-6.2a1 1 0 0 1 0-1.7L18 4.9a1 1 0 0 1 1.5.9z" fill={color} />
        </>
      );
    case 'forward.end.fill':
      return (
        <>
          <Rect x="16.9" y="5" width="2.6" height="14" rx="1" fill={color} />
          <Path d="M4.5 5.8v12.4a1 1 0 0 0 1.5.9l9.6-6.2a1 1 0 0 0 0-1.7L6 4.9a1 1 0 0 0-1.5.9z" fill={color} />
        </>
      );
    case 'pause.fill':
      return (
        <>
          <Rect x="5.5" y="4.5" width="4.5" height="15" rx="1.5" fill={color} />
          <Rect x="14" y="4.5" width="4.5" height="15" rx="1.5" fill={color} />
        </>
      );
    case 'repeat':
      return <Path d="M6 8.5h10.5l-2.5-2.5M18 15.5H7.5l2.5 2.5M6 8.5v3M18 15.5v-3" {...stroke} strokeWidth={2.1} />;
    case 'chevron.down':
      return <Path d="M6 9.5l6 6 6-6" {...stroke} strokeWidth={2.2} />;
    case 'chevron.up':
      return <Path d="M6 14.5l6-6 6 6" {...stroke} strokeWidth={2.2} />;
    case 'flame':
      return <Path d="M12 2.5c.6 3.2 3.2 4.6 4.6 7.2a6 6 0 1 1-10.3 4.6c0-2 .9-3.1 1.7-4.1.3 1.3 1 2 2 2.4C9.7 9 10.4 5.4 12 2.5z" {...stroke} />;
    case 'lightbulb.fill':
      return (
        <>
          <Path d="M12 2.5a6.5 6.5 0 0 0-3.8 11.8c.6.5.8 1 .8 1.7v.5h6v-.5c0-.7.2-1.2.8-1.7A6.5 6.5 0 0 0 12 2.5z" fill={color} />
          <Rect x="9" y="18" width="6" height="3.5" rx="1.5" fill={color} />
        </>
      );
  }
}

export function Icon({ name, size = 20, color = Colors.text, weight = 'regular', testID }: IconProps) {
  const fallback = (
    <View testID={testID} style={{ width: size, height: size }} aria-hidden>
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Shape name={name} color={color} />
      </Svg>
    </View>
  );
  if (Platform.OS !== 'ios') return fallback;
  return <SymbolView name={name as SymbolViewProps['name']} size={size} weight={weight} tintColor={color} fallback={fallback} />;
}
