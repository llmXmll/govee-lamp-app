import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { TestInstance } from 'test-renderer';

import type { RGB } from '@/lib/color';
import { H8076_PROFILE } from '@/lib/govee/profile';

import { glowColor, LampPreview } from './LampPreview';

const N = H8076_PROFILE.segments; // 7
const TOP = N - 1;
const lampColors: RGB[] = Array.from({ length: N }, (_, i) => ({ r: i * 17, g: 100, b: 200 }));
const red: RGB = { r: 255, g: 0, b: 0 };
const blue: RGB = { r: 0, g: 0, b: 255 };
const black: RGB = { r: 0, g: 0, b: 0 };

const styleOf = (el: TestInstance) => StyleSheet.flatten(el.props.style) ?? {};
const opacityOf = (el: TestInstance) => styleOf(el).opacity ?? 1;
const segments = () => screen.getAllByTestId(/^lamp-preview-seg-\d+$/);

describe('LampPreview', () => {
  it('renders the profile segments (7) top first, so segment 0 is last in render order (bottom)', async () => {
    await render(<LampPreview colors={lampColors} brightness={80} on />);
    const segs = segments();
    expect(segs).toHaveLength(N);
    expect(segs[0]).toBe(screen.getByTestId(`lamp-preview-seg-${TOP}`));
    expect(segs[TOP]).toBe(screen.getByTestId('lamp-preview-seg-0'));
  });

  it('labels each segment "Segment i+1, #rrggbb" and paints it in its color', async () => {
    await render(<LampPreview colors={lampColors} brightness={80} on />);
    const bottom = screen.getByTestId('lamp-preview-seg-0');
    expect(bottom).toHaveAccessibleName('Segment 1, #0064c8');
    expect(bottom).toHaveStyle({ backgroundColor: '#0064c8' });
    expect(screen.getByTestId(`lamp-preview-seg-${TOP}`)).toHaveAccessibleName(`Segment ${N}, #6664c8`);
  });

  it('uses the testID as the segment prefix', async () => {
    await render(<LampPreview testID="home-lamp" colors={lampColors} brightness={80} on />);
    expect(screen.getByTestId('home-lamp')).toBeOnTheScreen();
    expect(screen.getByTestId('home-lamp-seg-3')).toBeOnTheScreen();
  });

  it('calls onSegmentPress with the pressed segment index', async () => {
    const onSegmentPress = jest.fn();
    await render(<LampPreview colors={lampColors} brightness={80} on onSegmentPress={onSegmentPress} />);
    await fireEvent.press(screen.getByTestId('lamp-preview-seg-3'));
    expect(onSegmentPress).toHaveBeenCalledWith(3);
  });

  it('makes the column one tap target: each segment reaches 44 pt wide and halfway into the gaps', async () => {
    await render(<LampPreview colors={lampColors} brightness={80} on onSegmentPress={jest.fn()} />);
    // md: 18 pt bar, 2 pt gaps
    expect(screen.getByTestId('lamp-preview-seg-3').props.hitSlop).toEqual({ left: 13, right: 13, top: 1, bottom: 1 });
  });

  it('is not pressable without onSegmentPress', async () => {
    await render(<LampPreview colors={lampColors} brightness={80} on />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('marks the selected segments', async () => {
    await render(<LampPreview colors={lampColors} brightness={80} on selected={[3, 4]} onSegmentPress={jest.fn()} />);
    expect(screen.getByTestId('lamp-preview-seg-3')).toBeSelected();
    expect(screen.getByTestId('lamp-preview-seg-4')).toBeSelected();
    expect(screen.getByTestId('lamp-preview-seg-5')).not.toBeSelected();
  });

  it('when off, dims every segment (opacity < 0.3) to the same gray', async () => {
    await render(<LampPreview colors={lampColors} brightness={80} on={false} />);
    const segs = segments();
    for (const seg of segs) expect(opacityOf(seg)).toBeLessThan(0.3);
    expect(new Set(segs.map((s) => styleOf(s).backgroundColor)).size).toBe(1);
  });

  it('when on, segments are clearly lit and brighter at higher brightness', async () => {
    await render(<LampPreview colors={lampColors} brightness={100} on />);
    const full = opacityOf(screen.getByTestId('lamp-preview-seg-3'));
    await screen.rerender(<LampPreview colors={lampColors} brightness={1} on />);
    const dim = opacityOf(screen.getByTestId('lamp-preview-seg-3'));
    expect(full).toBe(1);
    expect(dim).toBeGreaterThanOrEqual(0.3);
    expect(dim).toBeLessThan(full);
  });

  it('glows in proportion to brightness, and not at all when off', async () => {
    await render(<LampPreview colors={lampColors} brightness={100} on />);
    const bright = opacityOf(screen.getByTestId('lamp-preview-glow'));
    await screen.rerender(<LampPreview colors={lampColors} brightness={20} on />);
    const dim = opacityOf(screen.getByTestId('lamp-preview-glow'));
    expect(dim).toBeGreaterThan(0);
    expect(dim).toBeLessThan(bright);
    await screen.rerender(<LampPreview colors={lampColors} brightness={100} on={false} />);
    expect(screen.queryByTestId('lamp-preview-glow')).not.toBeOnTheScreen();
  });

  it('draws bigger segments for bigger sizes', async () => {
    await render(<LampPreview colors={lampColors} brightness={80} on size="sm" />);
    const small = styleOf(screen.getByTestId('lamp-preview-seg-0')).height as number;
    await screen.rerender(<LampPreview colors={lampColors} brightness={80} on size="lg" />);
    const large = styleOf(screen.getByTestId('lamp-preview-seg-0')).height as number;
    expect(large).toBeGreaterThan(small);
  });
});

describe('glowColor', () => {
  it('is the lamp color when all segments match', () => {
    expect(glowColor(Array.from({ length: 15 }, () => red))).toEqual(red);
  });

  it('averages the segment colors at the light level of the segments', () => {
    expect(glowColor([red, blue])).toEqual({ r: 255, g: 0, b: 255 });
    const dimRed = { r: 128, g: 0, b: 0 };
    expect(glowColor([dimRed, dimRed])).toEqual(dimRed);
    expect(glowColor([{ r: 200, g: 0, b: 0 }, { r: 0, g: 0, b: 100 }])).toEqual({ r: 150, g: 0, b: 75 });
  });

  it('is black for a dark or empty lamp', () => {
    expect(glowColor([black, black])).toEqual(black);
    expect(glowColor([])).toEqual(black);
  });
});

describe.each([7, 14, 15])('LampPreview with %i segments (the count comes from `colors`)', (count) => {
  const colors: RGB[] = Array.from({ length: count }, (_, i) => ({ r: i * 17, g: 100, b: 200 }));

  it('draws one segment per color, segment 0 at the bottom, each one pressable', async () => {
    const onSegmentPress = jest.fn();
    await render(<LampPreview colors={colors} brightness={80} on onSegmentPress={onSegmentPress} />);
    const segs = segments();
    expect(segs).toHaveLength(count);
    expect(segs[0]).toBe(screen.getByTestId(`lamp-preview-seg-${count - 1}`));
    expect(segs[count - 1]).toBe(screen.getByTestId('lamp-preview-seg-0'));
    expect(segs[0]).toHaveAccessibleName(`Segment ${count}, #${((count - 1) * 17).toString(16).padStart(2, '0')}64c8`);
    await fireEvent.press(segs[0]);
    expect(onSegmentPress).toHaveBeenCalledWith(count - 1);
  });
});
