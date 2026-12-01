import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { parseHex } from '@/lib/color';

import { KELVIN_TRACK, QUICK_COLORS, WHITE_PRESETS } from './palettes';
import { Swatches } from './Swatches';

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

  it('KELVIN_TRACK runs from warm (2000 K) to cool (9000 K)', () => {
    expect(KELVIN_TRACK.length).toBeGreaterThanOrEqual(2);
    for (const hex of KELVIN_TRACK) expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    const warm = parseHex(KELVIN_TRACK[0])!;
    const cool = parseHex(KELVIN_TRACK[KELVIN_TRACK.length - 1])!;
    expect(warm.r).toBeGreaterThan(warm.b);
    expect(cool.b).toBeGreaterThan(cool.r);
  });
});
