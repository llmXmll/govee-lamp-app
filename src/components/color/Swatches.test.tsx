import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import { parseHex } from '@/lib/color';

import { KELVIN_TRACK, QUICK_COLORS, WHITE_PRESETS } from './palettes';
import { Swatches } from './Swatches';

// The real Reanimated, with useReducedMotion switchable per test.
jest.mock('react-native-reanimated', () => {
  const actual = jest.requireActual<typeof import('react-native-reanimated')>('react-native-reanimated');
  return { __esModule: true, ...actual, default: actual.default, useReducedMotion: jest.fn(actual.useReducedMotion) };
});

/** Reanimated's current animated style of an element (TypeScript sees the web stub, hence the cast). */
const getAnimatedStyle = Reanimated.getAnimatedStyle as unknown as (element: { props: Record<string, unknown> }) => {
  opacity?: number;
  transform?: Record<string, number>[];
};

const colors = ['#ffb547', '#ff0000', '#0047ff'];

describe('Swatches', () => {
  it('renders one swatch per color with a testID per hex', async () => {
    await render(<Swatches colors={colors} onSelect={jest.fn()} />);
    for (const hex of colors) {
      expect(screen.getByTestId(`swatch-${hex}`)).toBeOnTheScreen();
    }
    expect(screen.getAllByRole('button')).toHaveLength(3);
  });

  it('calls onSelect with the hex of the pressed swatch', async () => {
    const onSelect = jest.fn();
    await render(<Swatches colors={colors} onSelect={onSelect} />);
    await fireEvent.press(screen.getByTestId('swatch-#ff0000'));
    expect(onSelect).toHaveBeenCalledWith('#ff0000');
  });

  it('marks only the selected swatch as selected (case-insensitive)', async () => {
    await render(<Swatches colors={colors} selected="#FF0000" onSelect={jest.fn()} />);
    expect(screen.getByTestId('swatch-#ff0000')).toBeSelected();
    expect(screen.getByTestId('swatch-#ffb547')).not.toBeSelected();
    expect(screen.getByTestId('swatch-#0047ff')).not.toBeSelected();
  });

  it('uses the testID as the swatch prefix', async () => {
    await render(<Swatches testID="home-color" colors={colors} onSelect={jest.fn()} />);
    expect(screen.getByTestId('home-color-#0047ff')).toBeOnTheScreen();
  });

  it('gives each swatch a readable label and a 44 pt default size', async () => {
    await render(<Swatches colors={colors} onSelect={jest.fn()} />);
    const swatch = screen.getByRole('button', { name: 'Color #ffb547' });
    expect(swatch).toHaveStyle({ width: 44, height: 44 });
  });

  it('puts the testID on the root view too', async () => {
    await render(<Swatches testID="home-color" colors={colors} onSelect={jest.fn()} />);
    expect(screen.getByTestId('home-color')).toContainElement(screen.getByTestId('home-color-#ff0000'));
  });

  it('lays the swatches out in equal-width cells measured from the container (6 columns by default)', async () => {
    await render(<Swatches testID="grid" colors={colors} onSelect={jest.fn()} />);
    await fireEvent.layout(screen.getByTestId('grid'), { width: 358, height: 60 });
    // (358 - 5 gaps of 8) / 6 = 53
    for (const hex of colors) expect(screen.getByTestId(`grid-${hex}`)).toHaveStyle({ width: 53, height: 53 });

    await screen.rerender(<Swatches testID="grid" columns={4} colors={colors} onSelect={jest.fn()} />);
    // (358 - 3 gaps of 8) / 4 = 83.5
    expect(screen.getByTestId('grid-#ff0000')).toHaveStyle({ width: 83.5, height: 83.5 });
  });

  it.each([320, 358])('never makes a swatch smaller than 44 pt: 8 columns in %i pt become fewer, equal cells', async (width) => {
    const twelve = QUICK_COLORS;
    await render(<Swatches testID="grid" columns={8} colors={twelve} onSelect={jest.fn()} />);
    await fireEvent.layout(screen.getByTestId('grid'), { width, height: 200 });
    const sizes = twelve.map((hex) => StyleSheet.flatten(screen.getByTestId(`grid-${hex}`).props.style).width as number);
    expect(new Set(sizes).size).toBe(1);
    const [cell] = sizes;
    expect(cell).toBeGreaterThanOrEqual(44);
    // As many columns as fit with 8 pt gaps: 6 in 320 pt (46.5 pt cells), 7 in 358 pt (44 pt cells).
    const columns = Math.floor((width + 8) / (cell + 8));
    expect(columns).toBe(width === 320 ? 6 : 7);
    expect(columns * cell + (columns - 1) * 8).toBeLessThanOrEqual(width);
  });

  it('with Reduce Motion on, the selection ring fades in over 150 ms instead of springing', async () => {
    jest.useFakeTimers();
    jest.mocked(Reanimated.useReducedMotion).mockReturnValue(true);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined); // ReducedMotionConfig says it overrides
    try {
      const view = (selected: string | null) => (
        <>
          <Reanimated.ReducedMotionConfig mode={Reanimated.ReduceMotion.Always} />
          <Swatches testID="grid" colors={colors} selected={selected} onSelect={jest.fn()} />
        </>
      );
      await render(view(null));
      await screen.rerender(view('#ff0000'));
      const ring = screen.getByTestId('grid-#ff0000-ring');
      await act(async () => {
        jest.advanceTimersByTime(75);
      });
      const midway = getAnimatedStyle(ring).opacity ?? 0;
      expect(midway).toBeGreaterThan(0);
      expect(midway).toBeLessThan(1);
      expect(getAnimatedStyle(ring).transform?.find((t) => 'scale' in t)?.scale ?? 1).toBe(1);
      await act(async () => {
        jest.advanceTimersByTime(200);
      });
      expect(getAnimatedStyle(ring).opacity).toBeCloseTo(1, 3);
    } finally {
      jest
        .mocked(Reanimated.useReducedMotion)
        .mockImplementation(jest.requireActual<typeof import('react-native-reanimated')>('react-native-reanimated').useReducedMotion);
      warn.mockRestore();
      jest.useRealTimers();
    }
  });

  it('on web is a radio group, the selected swatch checked', async () => {
    const os = jest.replaceProperty(Platform, 'OS', 'web');
    try {
      await render(<Swatches testID="grid" colors={colors} selected="#ff0000" onSelect={jest.fn()} />);
      expect(screen.getByTestId('grid')).toHaveProp('role', 'radiogroup');
      expect(screen.getAllByRole('radio')).toHaveLength(3);
      expect(screen.getByRole('radio', { name: 'Color #ff0000' })).toBeChecked();
      expect(screen.getByRole('radio', { name: 'Color #0047ff' })).not.toBeChecked();
    } finally {
      os.restore();
    }
  });
});

describe('palettes', () => {
  it('QUICK_COLORS has 12 distinct lowercase hex colors including warm white', () => {
    expect(QUICK_COLORS).toHaveLength(12);
    expect(new Set(QUICK_COLORS).size).toBe(12);
    for (const hex of QUICK_COLORS) expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    expect(QUICK_COLORS).toContain('#ffb547');
    expect(QUICK_COLORS).toContain('#ff0000');
  });

  it('WHITE_PRESETS are the common white temperatures', () => {
    expect(WHITE_PRESETS).toEqual([2200, 2700, 4000, 5500, 6500]);
  });

  it('KELVIN_TRACK runs from warm (2200 K, amber) to cool (6500 K, near-neutral daylight)', () => {
    expect(KELVIN_TRACK).toHaveLength(6);
    for (const hex of KELVIN_TRACK) expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    const warm = parseHex(KELVIN_TRACK[0])!;
    const cool = parseHex(KELVIN_TRACK[KELVIN_TRACK.length - 1])!;
    expect(warm.r).toBeGreaterThan(warm.b);
    expect(cool.b).toBeGreaterThanOrEqual(240);
    expect(cool.b - cool.r).toBeGreaterThan(warm.b - warm.r);
  });
});
