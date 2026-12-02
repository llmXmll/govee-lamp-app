import { INITIAL_LAMP_STATE } from '@/lib/lamp/service';

import { describeColor, describeLampState } from './describeLamp';

const state = (patch: Partial<typeof INITIAL_LAMP_STATE>) => ({ ...INITIAL_LAMP_STATE, on: true, ...patch });

describe('describeColor', () => {
  it('names the nearest quick swatch', () => {
    expect(describeColor({ r: 255, g: 0, b: 0 })).toBe('Red');
    expect(describeColor({ r: 230, g: 20, b: 30 })).toBe('Red');
    expect(describeColor({ r: 0, g: 70, b: 255 })).toBe('Blue');
    expect(describeColor({ r: 255, g: 255, b: 255 })).toBe('White');
    expect(describeColor({ r: 255, g: 181, b: 71 })).toBe('Warm white');
  });
});

describe('describeLampState', () => {
  it('off, scene, white and colour', () => {
    expect(describeLampState(state({ on: false }))).toBe('Lamp off');
    expect(describeLampState(state({ scene: { code: 22 } }))).toBe('Rainbow');
    expect(describeLampState(state({ kelvin: 2700 }))).toBe('Warm white');
    expect(describeLampState(state({ kelvin: 6500 }))).toBe('Cool white');
    expect(describeLampState(state({ color: { r: 255, g: 0, b: 0 } }))).toBe('Red');
    expect(describeLampState(state({ color: null }))).toBe('Lamp on');
  });

  it('painted segments of different colours', () => {
    const segments = [
      { r: 255, g: 0, b: 0 },
      { r: 0, g: 0, b: 255 },
    ];
    expect(describeLampState(state({ color: { r: 255, g: 0, b: 0 }, segments }))).toBe('Painted');
  });
});
