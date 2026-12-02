import { findBuiltin } from './builtins';
import { loopLengthMs } from './loopLength';
import { defaultParamValues } from './normalize';
import type { ProgramSpec } from './program';

const animated = (layers: ProgramSpec['layers'], extra: Partial<ProgramSpec> = {}): ProgramSpec => ({
  name: 'Test',
  description: '',
  kind: 'animated',
  layers,
  ...extra,
});

describe('loopLengthMs', () => {
  it('is null for native and still programs', () => {
    expect(loopLengthMs(findBuiltin('builtin-night-light')!, {})).toBeNull();
    expect(loopLengthMs({ name: 'Warm', description: '', kind: 'static', layers: [{ effect: 'solid', colors: ['#ff8800'] }] }, {})).toBeNull();
  });

  it('a speed-based effect cycles every 4000 * 50 / speed ms, whatever durationMs says', () => {
    expect(loopLengthMs(animated([{ effect: 'wave', colors: ['#f00', '#00f'], speed: 50 }], { durationMs: 30_000 }), {})).toBe(4000);
    expect(loopLengthMs(animated([{ effect: 'rainbow', colors: [], speed: 20 }]), {})).toBe(10_000);
    expect(loopLengthMs(animated([{ effect: 'breathe', colors: ['#f00'] }]), {})).toBe(4000); // default speed 50
  });

  it('Rainbow Flow follows its pace param: the default, then the player param', () => {
    const rainbow = findBuiltin('builtin-rainbow-flow')!;
    expect(loopLengthMs(rainbow, defaultParamValues(rainbow))).toBe(10_000);
    expect(loopLengthMs(rainbow, { pace: 50 })).toBe(4000);
    expect(loopLengthMs(rainbow, { pace: 100 })).toBe(2000);
  });

  it('colorCycle makes one pass over durationMs at speed 50, scaled by speed', () => {
    expect(loopLengthMs(animated([{ effect: 'colorCycle', colors: ['#f00', '#0f0'], speed: 50 }], { durationMs: 6000 }), {})).toBe(6000);
    expect(loopLengthMs(animated([{ effect: 'colorCycle', colors: ['#f00', '#0f0'], speed: 100 }], { durationMs: 6000 }), {})).toBe(3000);
    expect(loopLengthMs(animated([{ effect: 'colorCycle', colors: ['#f00', '#0f0'] }]), {})).toBe(10_000); // default durationMs
  });

  it('keyframes follow durationMs as written', () => {
    const kf = animated([{ effect: 'keyframes', colors: [], speed: 100, keyframes: [{ at: 0, colors: ['#f00'] }, { at: 0.5, colors: ['#00f'] }] }], { durationMs: 16_000 });
    expect(loopLengthMs(kf, {})).toBe(16_000);
    expect(loopLengthMs(findBuiltin('builtin-red-plasma-blade')!, {})).toBe(16_000);
  });

  it('with several layers the durationMs layer sets the loop, else the slowest cycle; a frozen program has none', () => {
    const mixed = animated([{ effect: 'wave', colors: ['#f00', '#00f'], speed: 100 }, { effect: 'colorCycle', colors: ['#f00', '#0f0'] }], { durationMs: 7000 });
    expect(loopLengthMs(mixed, {})).toBe(7000);
    const two = animated([{ effect: 'wave', colors: ['#f00', '#00f'], speed: 100 }, { effect: 'breathe', colors: ['#f00'], speed: 25 }]);
    expect(loopLengthMs(two, {})).toBe(8000);
    expect(loopLengthMs(animated([{ effect: 'wave', colors: ['#f00', '#00f'], speed: 0 }]), {})).toBeNull();
  });
});
