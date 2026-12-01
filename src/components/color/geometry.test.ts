import {
  clampToWheel,
  colorToPoint,
  fractionOf,
  pointToColor,
  segmentAt,
  segmentsBetween,
  snapToStep,
  valueAt,
} from './geometry';

const size = 300;

describe('pointToColor', () => {
  it('is white at the center', () => {
    expect(pointToColor(size / 2, size / 2, size)).toEqual({ r: 255, g: 255, b: 255 });
  });

  it('is red at 0° on the right edge', () => {
    expect(pointToColor(size, size / 2, size)).toEqual({ r: 255, g: 0, b: 0 });
  });

  it('turns counter-clockwise: 90° at the top, 180° (cyan) on the left', () => {
    expect(pointToColor(size / 2, 0, size)).toEqual({ r: 128, g: 255, b: 0 });
    expect(pointToColor(0, size / 2, size)).toEqual({ r: 0, g: 255, b: 255 });
  });

  it('maps the radius to saturation', () => {
    expect(pointToColor(size * 0.75, size / 2, size)).toEqual({ r: 255, g: 128, b: 128 });
  });

  it('returns null outside the wheel', () => {
    expect(pointToColor(0, 0, size)).toBeNull();
    expect(pointToColor(size + 1, size / 2, size)).toBeNull();
  });
});

describe('colorToPoint', () => {
  it('puts white in the center and full red on the right edge', () => {
    expect(colorToPoint({ r: 255, g: 255, b: 255 }, size)).toEqual({ x: size / 2, y: size / 2 });
    const red = colorToPoint({ r: 255, g: 0, b: 0 }, size);
    expect(red.x).toBeCloseTo(size);
    expect(red.y).toBeCloseTo(size / 2);
  });

  it('ignores the value: dark red sits on the red edge too', () => {
    const p = colorToPoint({ r: 120, g: 0, b: 0 }, size);
    expect(p.x).toBeCloseTo(size);
    expect(p.y).toBeCloseTo(size / 2);
  });

  it('inverts pointToColor (within a pixel) for points inside the wheel', () => {
    const points = [
      [200, 150],
      [150, 60],
      [90, 200],
      [250, 180],
      [100, 100],
      [210, 90],
      [60, 150],
      [150, 270],
      [180, 240],
      [295, 150],
    ];
    for (const [x, y] of points) {
      const rgb = pointToColor(x, y, size);
      expect(rgb).not.toBeNull();
      const q = colorToPoint(rgb!, size);
      expect(Math.hypot(q.x - x, q.y - y)).toBeLessThan(1);
    }
  });
});

describe('clampToWheel', () => {
  it('keeps points inside the wheel', () => {
    expect(clampToWheel(120, 170, size)).toEqual({ x: 120, y: 170 });
  });

  it('pulls points outside onto the rim', () => {
    const p = clampToWheel(400, 150, size);
    expect(p.x).toBeCloseTo(300);
    expect(p.y).toBeCloseTo(150);
    const corner = clampToWheel(0, 0, size);
    expect(pointToColor(corner.x, corner.y, size)).not.toBeNull();
  });
});

describe('segmentAt', () => {
  const height = 300;

  it('returns 0 for the bottom segment and 14 for the top one', () => {
    expect(segmentAt(height - 1, height, 15)).toBe(0);
    expect(segmentAt(0, height, 15)).toBe(14);
  });

  it('splits the height into equal slices', () => {
    expect(segmentAt(150, height, 15)).toBe(7);
    expect(segmentAt(19, height, 15)).toBe(14);
    expect(segmentAt(20, height, 15)).toBe(13);
  });

  it('clamps positions above and below the painter', () => {
    expect(segmentAt(-40, height, 15)).toBe(14);
    expect(segmentAt(height + 40, height, 15)).toBe(0);
  });
});

describe('segmentsBetween', () => {
  it('lists every segment a drag passed over, in drag order', () => {
    expect(segmentsBetween(3, 6)).toEqual([3, 4, 5, 6]);
    expect(segmentsBetween(6, 3)).toEqual([6, 5, 4, 3]);
    expect(segmentsBetween(2, 2)).toEqual([2]);
  });
});

describe('slider math', () => {
  it('snapToStep rounds to the step and clamps', () => {
    expect(snapToStep(42.4, 0, 100)).toBe(42);
    expect(snapToStep(2349, 2000, 9000, 100)).toBe(2300);
    expect(snapToStep(0.1 + 0.2, 0, 1, 0.1)).toBe(0.3);
    expect(snapToStep(150, 0, 100)).toBe(100);
    expect(snapToStep(-5, 1, 100)).toBe(1);
  });

  it('valueAt maps a position on the track to a value', () => {
    expect(valueAt(0, 200, 0, 100)).toBe(0);
    expect(valueAt(50, 200, 0, 100)).toBe(25);
    expect(valueAt(200, 200, 0, 100)).toBe(100);
    expect(valueAt(100, 200, 2000, 9000, 100)).toBe(5500);
    expect(valueAt(-30, 200, 0, 100)).toBe(0);
    expect(valueAt(260, 200, 0, 100)).toBe(100);
    expect(valueAt(10, 0, 1, 100)).toBe(1);
  });

  it('fractionOf gives the 0-1 position of a value', () => {
    expect(fractionOf(25, 0, 100)).toBe(0.25);
    expect(fractionOf(5500, 2000, 9000)).toBe(0.5);
    expect(fractionOf(150, 0, 100)).toBe(1);
    expect(fractionOf(-3, 0, 100)).toBe(0);
    expect(fractionOf(5, 5, 5)).toBe(0);
  });
});
