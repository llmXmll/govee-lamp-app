import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { createGestureController } from 'react-native-gesture-handler/jest-utils';
import * as Reanimated from 'react-native-reanimated';

import { haptic } from '@/lib/haptics';
import type { RGB } from '@/lib/color';

import { SegmentPainter } from './SegmentPainter';

jest.mock('@/lib/haptics', () => ({ haptic: jest.fn() }));

const base: RGB[] = Array.from({ length: 15 }, (_, i) => ({ r: 0, g: i * 10, b: 50 }));
const brush: RGB = { r: 255, g: 0, b: 0 };

const painted = (colors: RGB[]) => colors.flatMap((c, i) => (c.r === brush.r && c.g === brush.g && c.b === brush.b ? [i] : []));
/** Reanimated's current animated style of an element (TypeScript sees the web stub, hence the cast). */
const getAnimatedStyle = Reanimated.getAnimatedStyle as unknown as (element: { props: Record<string, unknown> }) => {
  opacity?: number;
};
/** Opacity of the brush overlay drawn over segment `i` (1 while the current stroke has painted it). */
const brushOn = (i: number, prefix = 'p') => getAnimatedStyle(screen.getByTestId(`${prefix}-seg-${i}-paint`)).opacity;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, k) => from + k);

describe('SegmentPainter', () => {
  it('renders segment 0 at the bottom, labelled with its color', async () => {
    await render(<SegmentPainter value={base} brush={brush} onChange={jest.fn()} />);
    const segs = screen.getAllByTestId(/^painter-seg-\d+$/);
    expect(segs).toHaveLength(15);
    expect(segs[0]).toBe(screen.getByTestId('painter-seg-14'));
    expect(segs[14]).toBe(screen.getByTestId('painter-seg-0'));
    expect(screen.getByRole('button', { name: 'Segment 1, #000032' })).toBe(segs[14]);
    expect(segs[14]).toHaveStyle({ backgroundColor: '#000032' });
  });

  it('uses the testID for the root view and as the segment prefix', async () => {
    await render(<SegmentPainter testID="studio-painter" value={base} brush={brush} onChange={jest.fn()} />);
    expect(screen.getByTestId('studio-painter')).toBeOnTheScreen();
    expect(screen.getByTestId('studio-painter-seg-0')).toBeOnTheScreen();
  });

  it('fits the segments into the given height', async () => {
    await render(<SegmentPainter testID="p" value={base} brush={brush} onChange={jest.fn()} height={300} />);
    expect(screen.getByTestId('p-canvas')).toHaveStyle({ height: 300 });
  });

  it('the accessibility activate action paints that segment: onChange and onChangeEnd once', async () => {
    const onChange = jest.fn();
    const onChangeEnd = jest.fn();
    await render(<SegmentPainter value={base} brush={brush} onChange={onChange} onChangeEnd={onChangeEnd} />);
    await fireEvent(screen.getByTestId('painter-seg-3'), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });

    expect(onChange).toHaveBeenCalledTimes(1);
    const next: RGB[] = onChange.mock.calls[0][0];
    expect(next).toHaveLength(15);
    expect(painted(next)).toEqual([3]);
    next.forEach((color, i) => {
      if (i !== 3) expect(color).toEqual(base[i]);
    });
    expect(onChangeEnd.mock.calls).toEqual([[next]]);
    expect(base[3]).toEqual({ r: 0, g: 30, b: 50 });
  });

  describe('touch (height 300: one segment per 20 pt, segment 14 at the top)', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      jest.mocked(haptic).mockClear();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    const advance = async (ms: number) => {
      await act(async () => {
        jest.advanceTimersByTime(ms);
      });
    };
    const renderPainter = async () => {
      const onChange = jest.fn();
      const onChangeEnd = jest.fn();
      await render(<SegmentPainter testID="p" value={base} brush={brush} onChange={onChange} onChangeEnd={onChangeEnd} height={300} />);
      return { onChange, onChangeEnd, pan: createGestureController('p-pan') };
    };

    it('a tap paints the segment under the finger and the rest stays unchanged', async () => {
      const { onChange, onChangeEnd, pan } = await renderPainter();
      pan.begin({ x: 48, y: 230 }); // segment 3
      pan.fail(); // lifted without moving
      await advance(60);

      expect(onChange).toHaveBeenCalledTimes(1);
      const next: RGB[] = onChange.mock.calls[0][0];
      expect(painted(next)).toEqual([3]);
      expect(next[4]).toEqual(base[4]);
      expect(onChangeEnd.mock.calls).toEqual([[next]]);
      expect(jest.mocked(haptic)).toHaveBeenCalledWith('selection');
    });

    it('a 1 s drag calls onChange at most once per 50 ms and onChangeEnd once with the final value', async () => {
      const { onChange, onChangeEnd, pan } = await renderPainter();
      const times: number[] = [];
      onChange.mockImplementation(() => times.push(Date.now()));

      pan.begin({ x: 48, y: 2 });
      pan.activate({ x: 48, y: 3 });
      for (let t = 8; t <= 1000; t += 8) {
        await advance(8);
        pan.update({ x: 48, y: 2 + t * 0.29 }); // top to bottom over the second
      }
      pan.end({ x: 48, y: 299 });
      await advance(100);

      const gaps = times.slice(1).map((t, i) => t - times[i]);
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(50);
      expect(times.length).toBeGreaterThanOrEqual(10);
      expect(onChangeEnd).toHaveBeenCalledTimes(1);
      expect(painted(onChangeEnd.mock.calls[0][0])).toEqual(range(0, 14));
      expect(onChange).toHaveBeenLastCalledWith(onChangeEnd.mock.calls[0][0]);
    });

    it('paints every segment the finger crosses, even in one fast move', async () => {
      const { onChange, onChangeEnd, pan } = await renderPainter();
      pan.begin({ x: 48, y: 5 }); // segment 14
      pan.activate({ x: 48, y: 6 });
      pan.update({ x: 48, y: 75 }); // segment 11
      pan.end({ x: 48, y: 75 });
      await advance(60);

      expect(onChange).toHaveBeenCalledTimes(2);
      expect(painted(onChange.mock.calls[0][0])).toEqual([14]);
      expect(onChangeEnd).toHaveBeenCalledTimes(1);
      const final: RGB[] = onChangeEnd.mock.calls[0][0];
      expect(painted(final)).toEqual([11, 12, 13, 14]);
      expect(final[10]).toEqual(base[10]);
    });

    it('a release below the column paints down to segment 0', async () => {
      const { onChangeEnd, pan } = await renderPainter();
      pan.begin({ x: 48, y: 250 }); // segment 2
      pan.activate({ x: 48, y: 251 });
      pan.end({ x: 60, y: 420 });
      await advance(60);
      expect(painted(onChangeEnd.mock.calls[0][0])).toEqual([0, 1, 2]);
    });

    it('a cancelled stroke ends once with what it painted', async () => {
      const { onChangeEnd, pan } = await renderPainter();
      pan.begin({ x: 48, y: 5 });
      pan.activate({ x: 48, y: 6 });
      await advance(10);
      pan.update({ x: 48, y: 45 }); // segment 12
      pan.cancel();
      await advance(60);
      expect(onChangeEnd).toHaveBeenCalledTimes(1);
      expect(painted(onChangeEnd.mock.calls[0][0])).toEqual([12, 13, 14]);
    });

    it('ticks once per newly painted segment, not per frame', async () => {
      const { pan } = await renderPainter();
      pan.begin({ x: 48, y: 5 });
      pan.activate({ x: 48, y: 6 });
      for (let y = 7; y < 20; y++) pan.update({ x: 48, y }); // still segment 14
      pan.update({ x: 48, y: 25 }); // segment 13
      pan.end({ x: 48, y: 25 });
      await advance(60);
      expect(jest.mocked(haptic)).toHaveBeenCalledTimes(2);
    });

    it('a fast sweep (the whole column in 200 ms) still reports at most every 50 ms and ends with every segment', async () => {
      const { onChange, onChangeEnd, pan } = await renderPainter();
      const times: number[] = [];
      onChange.mockImplementation(() => times.push(Date.now()));

      pan.begin({ x: 48, y: 2 });
      pan.activate({ x: 48, y: 3 });
      for (let t = 8; t <= 200; t += 8) {
        await advance(8);
        pan.update({ x: 48, y: 2 + t * 1.485 }); // top to bottom in 200 ms: a new segment every 13 ms
      }
      pan.end({ x: 48, y: 299 });
      await advance(100);

      const gaps = times.slice(1).map((t, i) => t - times[i]);
      expect(times.length).toBeLessThanOrEqual(6);
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(50);
      expect(onChangeEnd).toHaveBeenCalledTimes(1);
      expect(painted(onChangeEnd.mock.calls[0][0])).toEqual(range(0, 14));
      expect(onChange).toHaveBeenLastCalledWith(onChangeEnd.mock.calls[0][0]);
    });

    it('the brush shows on the painted segments on the UI thread, and goes once the parent has the colors', async () => {
      function Controlled() {
        const [colors, setColors] = useState(base);
        return <SegmentPainter testID="p" value={colors} brush={brush} onChange={() => undefined} onChangeEnd={setColors} height={300} />;
      }
      await render(<Controlled />);
      const pan = createGestureController('p-pan');
      pan.begin({ x: 48, y: 5 }); // segment 14
      pan.activate({ x: 48, y: 6 });
      pan.update({ x: 48, y: 45 }); // segment 12
      await advance(16);
      expect([14, 13, 12].map((i) => brushOn(i))).toEqual([1, 1, 1]);
      expect([11, 0].map((i) => brushOn(i))).toEqual([0, 0]);
      expect(screen.getByTestId('p-seg-12')).toHaveStyle({ backgroundColor: '#007832' }); // not yet in `value`

      pan.end({ x: 48, y: 45 });
      await advance(100);
      expect(screen.getByTestId('p-seg-12')).toHaveStyle({ backgroundColor: '#ff0000' });
      await advance(32); // the UI thread clears the overlay a frame after the re-render
      expect([14, 13, 12, 11].map((i) => brushOn(i))).toEqual([0, 0, 0, 0]);
    });

    it('a new stroke right after the last one re-rendered keeps its first segment', async () => {
      function Controlled() {
        const [colors, setColors] = useState(base);
        return <SegmentPainter testID="p" value={colors} brush={brush} onChange={() => undefined} onChangeEnd={setColors} height={300} />;
      }
      await render(<Controlled />);
      const pan = createGestureController('p-pan');
      await act(async () => {
        pan.begin({ x: 48, y: 230 }); // tap segment 3
        pan.fail();
      });
      // The parent has re-rendered with segment 3; a new tap lands before the UI thread runs again.
      pan.begin({ x: 48, y: 170 }); // segment 6
      await advance(16);
      expect(brushOn(6)).toBe(1);
      pan.fail();
      await advance(100);
      expect(screen.getByTestId('p-seg-6')).toHaveStyle({ backgroundColor: '#ff0000' });
      expect(screen.getByTestId('p-seg-3')).toHaveStyle({ backgroundColor: '#ff0000' });
    });
  });
});

describe.each([7, 15])('SegmentPainter with %i segments (the count comes from `value`)', (count) => {
  const colors: RGB[] = Array.from({ length: count }, (_, i) => ({ r: 0, g: i * 10, b: 50 }));
  const height = 280;
  /** The y (from the top) of the middle of segment `i`. */
  const yOf = (i: number) => ((count - 1 - i + 0.5) / count) * height;

  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });
  const advance = async (ms: number) => {
    await act(async () => {
      jest.advanceTimersByTime(ms);
    });
  };

  it('draws one segment per color, the last one at the top', async () => {
    await render(<SegmentPainter testID="p" value={colors} brush={brush} onChange={jest.fn()} height={height} />);
    const segs = screen.getAllByTestId(/^p-seg-\d+$/);
    expect(segs).toHaveLength(count);
    expect(segs[0]).toBe(screen.getByTestId(`p-seg-${count - 1}`));
    expect(segs[count - 1]).toBe(screen.getByTestId('p-seg-0'));
  });

  it('a tap paints the segment under the finger; a sweep paints them all', async () => {
    const onChangeEnd = jest.fn();
    await render(<SegmentPainter testID="p" value={colors} brush={brush} onChange={jest.fn()} onChangeEnd={onChangeEnd} height={height} />);
    const pan = createGestureController('p-pan');
    for (const i of [0, Math.floor(count / 2), count - 1]) {
      onChangeEnd.mockClear();
      pan.begin({ x: 48, y: yOf(i) });
      pan.fail();
      await advance(60);
      expect(painted(onChangeEnd.mock.calls[0][0])).toEqual([i]);
    }
    onChangeEnd.mockClear();
    pan.begin({ x: 48, y: 1 });
    pan.activate({ x: 48, y: 2 });
    pan.update({ x: 48, y: height - 1 });
    pan.end({ x: 48, y: height - 1 });
    await advance(60);
    expect(painted(onChangeEnd.mock.calls[0][0])).toEqual(range(0, count - 1));
  });
});
