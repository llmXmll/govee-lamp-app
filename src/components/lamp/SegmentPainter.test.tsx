import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import type { RGB } from '@/lib/color';

import { SegmentPainter } from './SegmentPainter';

const base: RGB[] = Array.from({ length: 15 }, (_, i) => ({ r: 0, g: i * 10, b: 50 }));
const brush: RGB = { r: 255, g: 0, b: 0 };

let now = 0;
/**
 * A responder event as the canvas's PanResponder receives it: one touch moving vertically
 * from `fromY` to `y` (page coordinates), with `locationY` measured from the touched view.
 */
const touch = (locationY: number, y = locationY, fromY = y) => {
  now += 16;
  const active = {
    touchActive: true,
    startPageX: 0,
    startPageY: fromY,
    startTimeStamp: now - 16,
    currentPageX: 0,
    currentPageY: y,
    currentTimeStamp: now,
    previousPageX: 0,
    previousPageY: fromY,
    previousTimeStamp: now - 16,
  };
  return {
    nativeEvent: { locationX: 10, locationY, pageX: 10, pageY: y, touches: [{}], changedTouches: [{}] },
    touchHistory: { numberActiveTouches: 1, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: now, touchBank: [active] },
  };
};
const painted = (colors: RGB[]) => colors.flatMap((c, i) => (c.r === brush.r && c.g === brush.g && c.b === brush.b ? [i] : []));

describe('SegmentPainter', () => {
  it('pressing segment 3 calls onChange with segment 3 = brush and the rest unchanged', async () => {
    const onChange = jest.fn();
    const onChangeEnd = jest.fn();
    await render(<SegmentPainter value={base} brush={brush} onChange={onChange} onChangeEnd={onChangeEnd} />);
    await fireEvent.press(screen.getByTestId('painter-seg-3'));

    expect(onChange).toHaveBeenCalledTimes(1);
    const next: RGB[] = onChange.mock.calls[0][0];
    expect(next).toHaveLength(15);
    expect(next[3]).toEqual(brush);
    next.forEach((color, i) => {
      if (i !== 3) expect(color).toEqual(base[i]);
    });
    expect(onChangeEnd).toHaveBeenCalledWith(next);
    expect(base[3]).toEqual({ r: 0, g: 30, b: 50 });
  });

  it('renders segment 0 at the bottom, labelled with its color', async () => {
    await render(<SegmentPainter value={base} brush={brush} onChange={jest.fn()} />);
    const segs = screen.getAllByTestId(/^painter-seg-\d+$/);
    expect(segs).toHaveLength(15);
    expect(segs[0]).toBe(screen.getByTestId('painter-seg-14'));
    expect(segs[14]).toBe(screen.getByTestId('painter-seg-0'));
    expect(screen.getByRole('button', { name: 'Segment 1, #000032' })).toBe(segs[14]);
    expect(segs[14]).toHaveStyle({ backgroundColor: '#000032' });
  });

  it('uses the testID as the segment prefix', async () => {
    await render(<SegmentPainter testID="studio-painter" value={base} brush={brush} onChange={jest.fn()} />);
    expect(screen.getByTestId('studio-painter-seg-0')).toBeOnTheScreen();
  });

  it('fits the segments into the given height', async () => {
    await render(<SegmentPainter testID="p" value={base} brush={brush} onChange={jest.fn()} height={300} />);
    expect(screen.getByTestId('p-canvas')).toHaveStyle({ height: 300 });
  });

  describe('dragging (height 300: 20 pt per segment)', () => {
    it('paints every segment the finger crosses and reports the end once', async () => {
      const onChange = jest.fn();
      const onChangeEnd = jest.fn();
      await render(<SegmentPainter testID="p" value={base} brush={brush} onChange={onChange} onChangeEnd={onChangeEnd} height={300} />);
      const canvas = screen.getByTestId('p-canvas');

      await fireEvent(canvas, 'responderGrant', touch(5)); // top segment (14)
      await fireEvent(canvas, 'responderMove', touch(75)); // a fast move down to segment 11
      await fireEvent(canvas, 'responderRelease', touch(75));

      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onChangeEnd).toHaveBeenCalledTimes(1);
      const final: RGB[] = onChangeEnd.mock.calls[0][0];
      expect(painted(final)).toEqual([11, 12, 13, 14]);
      expect(final[10]).toEqual(base[10]);
    });

    it('measures from the segment a drag began on (iOS reports locationY relative to it)', async () => {
      const onChangeEnd = jest.fn();
      await render(<SegmentPainter testID="p" value={base} brush={brush} onChange={jest.fn()} onChangeEnd={onChangeEnd} height={300} />);
      const canvas = screen.getByTestId('p-canvas');

      // Finger down 10 pt into segment 12 (its top is 2 segments from the canvas top), then it moves.
      canvas.props.onStartShouldSetResponderCapture(touch(10, 50));
      await fireEvent(screen.getByTestId('p-seg-12'), 'pressIn');
      expect(canvas.props.onMoveShouldSetResponderCapture(touch(20, 60, 50))).toBe(true);
      await fireEvent(canvas, 'responderGrant', touch(20, 60));
      await fireEvent(canvas, 'responderMove', touch(50, 90, 60)); // 40 pt further down: segment 10
      await fireEvent(canvas, 'responderRelease', touch(50, 90));

      expect(painted(onChangeEnd.mock.calls[0][0])).toEqual([10, 11, 12]);
    });

    it('starts at the segment the finger went down on, even before its press-in fired (web delays it)', async () => {
      const os = jest.replaceProperty(Platform, 'OS', 'web');
      try {
        const onChangeEnd = jest.fn();
        await render(<SegmentPainter testID="p" value={base} brush={brush} onChange={jest.fn()} onChangeEnd={onChangeEnd} height={300} />);
        const canvas = screen.getByTestId('p-canvas');

        // Down 18 pt from the top (segment 14); the first move event is already 12 pt down, in segment 13.
        canvas.props.onStartShouldSetResponderCapture(touch(18));
        expect(canvas.props.onMoveShouldSetResponderCapture(touch(30, 30, 18))).toBe(true);
        await fireEvent(canvas, 'responderGrant', touch(30, 30, 18));
        await fireEvent(canvas, 'responderRelease', touch(30, 30));

        expect(painted(onChangeEnd.mock.calls[0][0])).toEqual([13, 14]);
      } finally {
        os.restore();
      }
    });

    it('ignores the click that web sends after a drag, but not the next tap', async () => {
      const onChange = jest.fn();
      await render(<SegmentPainter testID="p" value={base} brush={brush} onChange={onChange} height={300} />);
      const canvas = screen.getByTestId('p-canvas');

      await fireEvent(canvas, 'responderGrant', touch(5));
      await fireEvent(canvas, 'responderRelease', touch(5));
      await fireEvent.press(screen.getByTestId('p-seg-14'));
      expect(onChange).toHaveBeenCalledTimes(1);

      await fireEvent.press(screen.getByTestId('p-seg-3'));
      expect(onChange).toHaveBeenCalledTimes(2);
    });
  });
});
