import { EFFECT_TYPES, ProgramSpecSchema, type ProgramSpec } from './program';

describe('ProgramSpecSchema', () => {
  it.each(EFFECT_TYPES.map((e) => [e] as const))('parses a program using the %s effect', (effect) => {
    const spec: ProgramSpec = {
      name: effect,
      kind: 'animated',
      layers: [
        {
          effect,
          colors: ['#ff0000', 'kelvin:2700'],
          speed: 50,
          keyframes:
            effect === 'keyframes'
              ? [
                  { at: 0, colors: ['#000000'] },
                  { at: 1, colors: ['#ffffff'], brightness: 80, easing: 'linear' },
                ]
              : undefined,
        },
      ],
    };
    expect(ProgramSpecSchema.safeParse(spec).success).toBe(true);
  });

  it('parses a native scene program', () => {
    const spec = { name: 'Sunset', kind: 'native', layers: [], native: { kind: 'scene', code: 5 } };
    expect(ProgramSpecSchema.safeParse(spec).success).toBe(true);
  });

  it('parses a native music program', () => {
    const spec = {
      name: 'Party',
      kind: 'native',
      layers: [],
      native: { kind: 'music', mode: 1, sensitivity: 80, autoColor: false, color: '#ff00ff' },
    };
    expect(ProgramSpecSchema.safeParse(spec).success).toBe(true);
  });

  it('rejects an unknown effect', () => {
    const spec = { name: 'x', kind: 'animated', layers: [{ effect: 'lasers', colors: [] }] };
    expect(ProgramSpecSchema.safeParse(spec).success).toBe(false);
  });
});
