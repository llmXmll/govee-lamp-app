import {
  ActionSchema,
  FavoriteSchema,
  describeAction,
  type Action,
  type PrimitiveAction,
} from './actions';

const PRIMITIVES: PrimitiveAction[] = [
  { kind: 'power', on: true },
  { kind: 'brightness', value: 40 },
  { kind: 'color', color: '#ff0000' },
  { kind: 'white', kelvin: 2700 },
  { kind: 'segments', colors: ['#ff0000', '', 'off'] },
  { kind: 'segmentBrightness', segments: [0, 1], value: 30 },
  { kind: 'scene', code: 12, name: 'Sunset' },
  { kind: 'music', mode: 2, sensitivity: 70, autoColor: true },
  { kind: 'gradient', on: false },
  { kind: 'runProgram', programId: 'p1', params: [{ key: 'speed', value: 3 }] },
  { kind: 'stopProgram' },
  { kind: 'wait', ms: 500 },
];

const SEQUENCE: Action = {
  kind: 'sequence',
  repeat: 2,
  steps: [{ kind: 'power', on: true }, { kind: 'wait', ms: 100 }, { kind: 'color', color: 'blue' }],
};

describe('ActionSchema', () => {
  it.each(PRIMITIVES.map((a) => [a.kind, a] as const))('parses a %s action', (_kind, action) => {
    expect(ActionSchema.safeParse(action).success).toBe(true);
  });

  it('parses a sequence of primitives', () => {
    expect(ActionSchema.safeParse(SEQUENCE).success).toBe(true);
  });

  it('rejects an unknown kind and a nested sequence', () => {
    expect(ActionSchema.safeParse({ kind: 'explode' }).success).toBe(false);
    expect(ActionSchema.safeParse({ kind: 'sequence', steps: [SEQUENCE] }).success).toBe(false);
  });
});

describe('describeAction', () => {
  it.each([...PRIMITIVES, SEQUENCE].map((a) => [a.kind, a] as const))(
    'describes a %s action',
    (_kind, action) => {
      expect(describeAction(action).length).toBeGreaterThan(0);
    },
  );
});

describe('FavoriteSchema', () => {
  it('parses a favorite and rejects a missing action', () => {
    const fav = { id: 'f1', name: 'Movie time', action: SEQUENCE };
    expect(FavoriteSchema.safeParse(fav).success).toBe(true);
    expect(FavoriteSchema.safeParse({ id: 'f1', name: 'Movie time' }).success).toBe(false);
  });
});
