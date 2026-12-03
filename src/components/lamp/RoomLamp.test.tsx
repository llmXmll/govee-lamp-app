/**
 * @jest-environment ./jest.skia-env.js
 */
import { render, screen } from '@testing-library/react-native';
import { Skia } from '@shopify/react-native-skia';

import { Colors } from '@/constants/theme';
import { parseHex, toHex, type RGB } from '@/lib/color';

import { ROOM_SKSL, RoomLamp } from './RoomLamp';

const ramp = (n: number): RGB[] => Array.from({ length: n }, (_, i) => ({ r: 102 + Math.round((153 * i) / (n - 1)), g: 0, b: 31 - Math.round((31 * i) / (n - 1)) }));
const segments = (prefix = 'lamp-preview') => screen.getAllByTestId(new RegExp(`^${prefix}-seg-\\d+$`));

describe('RoomLamp', () => {
  it.each([7, 14, 15])('labels every one of %i segments with its hex colour, segment 0 first', async (n) => {
    const colors = ramp(n);
    await render(<RoomLamp colors={colors} brightness={80} on />);
    const segs = segments();
    expect(segs).toHaveLength(n);
    for (let i = 0; i < n; i++) {
      expect(screen.getByTestId(`lamp-preview-seg-${i}`)).toHaveAccessibleName(`Segment ${i + 1}, ${toHex(colors[i])}`);
    }
  });

  it('labels the segments with the off colour when the lamp is off', async () => {
    await render(<RoomLamp colors={ramp(15)} brightness={80} on={false} />);
    const off = toHex(parseHex(Colors.textFaint)!);
    for (const seg of segments()) expect(seg.props.accessibilityLabel).toMatch(new RegExp(`, ${off}$`));
    expect(screen.getByTestId('lamp-preview')).toHaveAccessibleName('Lamp off');
  });

  it('describes the lit lamp as one image', async () => {
    await render(<RoomLamp colors={ramp(15)} brightness={64} on />);
    const root = screen.getByTestId('lamp-preview');
    expect(root).toHaveAccessibleName('Lamp on, 64% brightness');
    expect(root.props.accessibilityRole).toBe('image');
  });

  it('uses the testID as the segment prefix', async () => {
    await render(<RoomLamp testID="home-lamp" colors={ramp(15)} brightness={80} on />);
    expect(screen.getByTestId('home-lamp')).toBeOnTheScreen();
    expect(segments('home-lamp')).toHaveLength(15);
  });

  it.each(['sm', 'md', 'lg'] as const)('mounts at size %s', async (size) => {
    await render(<RoomLamp colors={ramp(15)} brightness={80} on size={size} exposure={size === 'lg' ? 'stage' : 'thumb'} />);
    expect(screen.getByTestId('lamp-preview')).toBeOnTheScreen();
  });

  it('breathes only while lit (a big lamp): an off lamp schedules no animation, a lit one ticks at 12 fps and stops on unmount', async () => {
    jest.useFakeTimers();
    const setInterval = jest.spyOn(global, 'setInterval');
    const clearInterval = jest.spyOn(global, 'clearInterval');
    const off = await render(<RoomLamp colors={ramp(15)} brightness={80} on={false} />);
    const dark = await render(<RoomLamp colors={ramp(15)} brightness={0} on />);
    expect(setInterval).not.toHaveBeenCalled();
    await off.unmount();
    await dark.unmount();
    const lit = await render(<RoomLamp colors={ramp(15)} brightness={80} on size="lg" />);
    expect(setInterval).toHaveBeenCalledTimes(1);
    expect(setInterval.mock.calls[0][1]).toBe(1000 / 12);
    await lit.unmount();
    expect(clearInterval).toHaveBeenCalled();
    setInterval.mockRestore();
    clearInterval.mockRestore();
    jest.useRealTimers();
  });

  it('a card (md, sm) never breathes: only the big lamps tick', async () => {
    jest.useFakeTimers();
    const setInterval = jest.spyOn(global, 'setInterval');
    const md = await render(<RoomLamp colors={ramp(15)} brightness={80} on size="md" />);
    const sm = await render(<RoomLamp colors={ramp(15)} brightness={80} on size="sm" />);
    expect(setInterval).not.toHaveBeenCalled();
    await md.unmount();
    await sm.unmount();
    setInterval.mockRestore();
    jest.useRealTimers();
  });

  it('ships a shader that Skia compiles, with the lights as 15 RGB triples', () => {
    const effect = Skia.RuntimeEffect.Make(ROOM_SKSL);
    expect(effect).not.toBeNull();
    const names = Array.from({ length: effect!.getUniformCount() }, (_, i) => effect!.getUniformName(i));
    expect(names).toEqual(
      expect.arrayContaining(['res', 'F', 'R', 'U', 'C', 'tanH', 'aspect', 'n', 'dpr', 'expo', 'L', 'lampY', 'lampW', 'bloom', 'haze', 'edge', 'core', 'back', 'segY', 'streak', 'rim']),
    );
    // camera + scalars + L + lamp geometry + five toned terms + 16 boundaries + streak + rim
    expect(effect!.getUniformFloatCount()).toBe(2 + 3 * 4 + 5 + 45 + 4 + 4 + 5 * 45 + 16 + 3 + 3);
  });
});
