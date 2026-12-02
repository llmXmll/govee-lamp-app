/**
 * Normalizer tests: anything goes in, a program the renderer can draw comes out, with one warning
 * per change. Valid programs pass through untouched.
 */
import { H8076_PROFILE } from '../govee/profile';
import type { Frame } from '../govee/types';
import { defaultParamValues, normalizeProgram } from './normalize';
import type { LightProgram, ProgramSpec } from './program';
import { renderFrame } from './render';

const DEFAULT_PROGRAM = { name: 'Untitled', kind: 'static', layers: [{ effect: 'solid', colors: ['warmwhite'] }] };

/** A program-like object around the given (possibly invalid) layers. */
function spec(layers: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { name: 'Test', kind: 'animated', layers, ...extra };
}

function problems(frame: Frame): string[] {
  const out: string[] = [];
  if (frame.colors.length !== 15) out.push(`length ${frame.colors.length}`);
  frame.colors.forEach((c, i) => {
    for (const k of ['r', 'g', 'b'] as const) {
      if (!Number.isInteger(c[k]) || c[k] < 0 || c[k] > 255) out.push(`segment ${i} ${k}=${c[k]}`);
    }
  });
  if (!Number.isInteger(frame.brightness) || frame.brightness < 1 || frame.brightness > 100) {
    out.push(`brightness ${frame.brightness}`);
  }
  return out;
}

test('never throws for null, 42, "x", [], {} -> default program + warning', () => {
  const hostile = {
    get name(): string {
      throw new Error('boom');
    },
  };
  for (const input of [null, 42, 'x', [], {}, undefined, true, () => 1, hostile]) {
    const { program, warnings } = normalizeProgram(input);
    expect(program).toEqual(DEFAULT_PROGRAM);
    expect(warnings.length).toBeGreaterThan(0);
  }
});

test('unknown effect -> "solid" + warning', () => {
  const { program, warnings } = normalizeProgram(spec([{ effect: 'plasma', colors: ['#ff0000'] }]));
  expect(program.layers).toEqual([{ effect: 'solid', colors: ['#ff0000'] }]);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toMatch(/plasma/);
});

test('unparseable color dropped + warning; "$key" of a color param kept', () => {
  const { program, warnings } = normalizeProgram(
    spec([{ effect: 'gradient', colors: ['#ff0000', 'banana', '$tint', '$level', '$nope', 42, 'warmwhite'] }], {
      params: [
        { key: 'tint', label: 'Tint', type: 'color', default: '#00ff00' },
        { key: 'level', label: 'Level', type: 'number', default: 5 },
      ],
    }),
  );
  expect(program.layers[0].colors).toEqual(['#ff0000', '$tint', 'warmwhite']);
  expect(warnings).toHaveLength(1); // one warning for the colors field, naming the first three problems
  expect(warnings[0]).toMatch(/banana/);
  expect(warnings[0]).toMatch(/\$level/);
  expect(warnings[0]).toMatch(/\$nope/);
});

test('the same problem in the same place is reported once', () => {
  const { program, warnings } = normalizeProgram(spec([{ effect: 'solid', colors: ['banana', 'banana', '#ff0000'] }]));
  expect(program.layers[0].colors).toEqual(['#ff0000']);
  expect(warnings).toHaveLength(1);
});

test('oversized input is cut to the limits, with one warning per cut', () => {
  const many = (n: number, make: (i: number) => unknown): unknown[] => Array.from({ length: n }, (_, i) => make(i));
  const { program, warnings } = normalizeProgram(
    spec(
      [
        {
          effect: 'keyframes',
          colors: many(20, () => '#ff0000'),
          keyframes: many(40, (i) => ({ at: i / 40, colors: ['#0000ff'] })),
        },
        ...many(11, () => ({ effect: 'solid', colors: ['#00ff00'] })),
      ],
      {
        name: 'x'.repeat(70),
        description: 'y'.repeat(310),
        params: many(14, (i) => ({ key: `p${i}`, label: `P${i}`, type: 'number', default: i })),
      },
    ),
  );
  expect(program.layers).toHaveLength(8);
  expect(program.layers[0].keyframes).toHaveLength(32);
  expect(program.layers[0].colors).toHaveLength(16); // MAX_COLORS: a palette cap, not the segment count
  expect(program.params).toHaveLength(12);
  expect(program.name).toBe('x'.repeat(60));
  expect(program.description).toBe('y'.repeat(300));
  expect(warnings).toHaveLength(6);
});

test('speed/intensity/opacity clamped 0..100; brightness 1..100; fps 1..30; durationMs 500..600000', () => {
  const high = normalizeProgram(
    spec([{ effect: 'wave', colors: ['#ff0000'], speed: 150, intensity: 101, opacity: 400 }], {
      brightness: 500,
      fps: 120,
      durationMs: 9e9,
    }),
  );
  expect(high.program).toMatchObject({ brightness: 100, fps: 30, durationMs: 600000 });
  expect(high.program.layers[0]).toMatchObject({ speed: 100, intensity: 100, opacity: 100 });
  expect(high.warnings).toHaveLength(6);

  const low = normalizeProgram(
    spec([{ effect: 'wave', colors: ['#ff0000'], speed: -1, intensity: -50, opacity: -3 }], {
      brightness: 0,
      fps: 0,
      durationMs: 10,
    }),
  );
  expect(low.program).toMatchObject({ brightness: 1, fps: 1, durationMs: 500 });
  expect(low.program.layers[0]).toMatchObject({ speed: 0, intensity: 0, opacity: 0 });
  expect(low.warnings).toHaveLength(6);
});

test('numeric strings become numbers; other non-numbers fall back to the default; null means unset', () => {
  const { program, warnings } = normalizeProgram(
    spec([{ effect: 'wave', colors: ['#ff0000'], speed: '40', intensity: 'lots', opacity: null }]),
  );
  expect(program.layers[0]).toEqual({ effect: 'wave', colors: ['#ff0000'], speed: 40 });
  expect(warnings).toHaveLength(2);
});

test('layer segment indexes outside 0..profile.segments-1 (0..6) removed', () => {
  const top = H8076_PROFILE.segments - 1; // 6
  const { program, warnings } = normalizeProgram(
    spec([{ effect: 'solid', colors: ['#ff0000'], segments: [-1, 0, 3, top, top + 1, 40, 2.5, 3] }]),
  );
  expect(program.layers[0].segments).toEqual([0, 3, top]);
  expect(warnings.length).toBeGreaterThan(0);
  // a layer left with no segments is removed
  const none = normalizeProgram(
    spec([
      { effect: 'solid', colors: ['#0000ff'] },
      { effect: 'solid', colors: ['#ff0000'], segments: [top + 1, top + 2] },
    ]),
  );
  expect(none.program.layers).toEqual([{ effect: 'solid', colors: ['#0000ff'] }]);
  expect(none.warnings).toHaveLength(1);
});

test('40 segment colors are cut to the 16-entry palette cap', () => {
  const colors = Array.from({ length: 40 }, (_, i) => (i % 2 ? '#ff0000' : '#0000ff'));
  const { program, warnings } = normalizeProgram(spec([{ effect: 'segments', colors }], { kind: 'static' }));
  expect(program.layers[0].colors).toEqual(colors.slice(0, 16));
  expect(warnings).toHaveLength(1);
});

test('segments effect keeps "" and "off"; an unreadable color becomes "off" so positions stay put', () => {
  const { program, warnings } = normalizeProgram(
    spec([{ effect: 'segments', colors: ['#ff0000', '', 'off', 'banana', '#0000ff'] }], { kind: 'static' }),
  );
  expect(program.layers[0].colors).toEqual(['#ff0000', '', 'off', 'off', '#0000ff']);
  expect(warnings).toHaveLength(1);
});

test('segments effect: a removed index takes its color with it, so every color stays on its segment', () => {
  const raw = spec([{ effect: 'segments', colors: ['#ff0000', '#0000ff', '#ffffff', '#00ff00'], segments: [20, 3, 3, 4] }], {
    kind: 'static',
  });
  const { program, warnings } = normalizeProgram(raw);
  expect(program.layers).toEqual([{ effect: 'segments', colors: ['#0000ff', '#00ff00'], segments: [3, 4] }]);
  expect(warnings).toHaveLength(1);
  expect(renderFrame(program, 0, {}, 15)).toEqual(renderFrame(raw as unknown as ProgramSpec, 0, {}, 15));
  // other effects spread their colors bottom to top over whatever segments are left
  const gradient = normalizeProgram(spec([{ effect: 'gradient', colors: ['#ff0000', '#0000ff'], segments: [20, 4, 3] }]));
  expect(gradient.program.layers[0]).toEqual({ effect: 'gradient', colors: ['#ff0000', '#0000ff'], segments: [4, 3] });
});

test('kind "native" without native -> "static" + warning', () => {
  const { program, warnings } = normalizeProgram({
    name: 'P',
    kind: 'native',
    layers: [{ effect: 'solid', colors: ['#ff0000'] }],
  });
  expect(program.kind).toBe('static');
  expect(program.layers).toEqual([{ effect: 'solid', colors: ['#ff0000'] }]);
  expect(program.native).toBeUndefined();
  expect(warnings).toHaveLength(1);
});

test('a missing kind is inferred; a scene program written as static becomes native', () => {
  expect(normalizeProgram({ name: 'R', layers: [{ effect: 'rainbow', colors: [] }] }).program.kind).toBe('animated');
  expect(normalizeProgram({ name: 'S', layers: [{ effect: 'solid', colors: ['red'] }] }).program.kind).toBe('static');
  const scene = normalizeProgram({ name: 'N', kind: 'static', layers: [], native: { kind: 'scene', code: 2 } });
  expect(scene.program).toEqual({ name: 'N', kind: 'native', layers: [], native: { kind: 'scene', code: 2 } });
  expect(scene.warnings).toHaveLength(1);
});

test('native programs have no layers, and only kind "native" keeps a native setting', () => {
  const scene = { kind: 'scene', code: 2 };
  const red = [{ effect: 'solid', colors: ['red'] }];

  const native = normalizeProgram({ name: 'N', kind: 'native', layers: red, native: scene });
  expect(native.program).toEqual({ name: 'N', kind: 'native', layers: [], native: scene });
  expect(native.warnings).toHaveLength(1);

  const layered = normalizeProgram({ name: 'L', kind: 'static', layers: red, native: scene });
  expect(layered.program).toEqual({ name: 'L', kind: 'static', layers: red });
  expect(layered.warnings).toHaveLength(1);

  // no kind: the native setting decides
  const unsure = normalizeProgram({ name: 'U', layers: red, native: scene });
  expect(unsure.program).toEqual({ name: 'U', kind: 'native', layers: [], native: scene });
  expect(unsure.warnings).toHaveLength(2);
});

test('native music settings are clamped; a scene needs a numeric code', () => {
  const music = normalizeProgram({
    name: 'M',
    kind: 'native',
    layers: [],
    native: { kind: 'music', mode: 99, sensitivity: -5, color: 'kelvin:50000' },
  });
  expect(music.program.native).toEqual({ kind: 'music', mode: 6, sensitivity: 0, color: `kelvin:${H8076_PROFILE.kelvin.max}` });
  expect(music.warnings).toHaveLength(3);

  const scene = normalizeProgram({ name: 'S', kind: 'native', layers: [], native: { kind: 'scene', code: 'two' } });
  expect(scene.program).toEqual({ ...DEFAULT_PROGRAM, name: 'S' });
  expect(scene.warnings.length).toBeGreaterThan(0);
});

test('effect "keyframes" without keyframes -> "colorCycle" + warning', () => {
  const { program, warnings } = normalizeProgram(spec([{ effect: 'keyframes', colors: ['#ff0000', '#0000ff'] }]));
  expect(program.layers).toEqual([{ effect: 'colorCycle', colors: ['#ff0000', '#0000ff'] }]);
  expect(warnings).toHaveLength(1);
  // keyframes that are all unusable count as none
  const bad = normalizeProgram(
    spec([
      {
        effect: 'keyframes',
        colors: ['#ff0000'],
        keyframes: [{ at: 'x', colors: ['#00ff00'] }, { at: 0.5, colors: ['banana'] }, null],
      },
    ]),
  );
  expect(bad.program.layers).toEqual([{ effect: 'colorCycle', colors: ['#ff0000'] }]);
});

test('keyframe values are clamped and cleaned', () => {
  const { program, warnings } = normalizeProgram(
    spec([
      {
        effect: 'keyframes',
        colors: [],
        keyframes: [
          { at: -0.5, colors: ['#ff0000', 'banana'], brightness: 300, easing: 'bouncy' },
          { at: 1, colors: ['kelvin:50000'] },
        ],
      },
    ]),
  );
  expect(program.layers[0].keyframes).toEqual([
    { at: 0, colors: ['#ff0000'], brightness: 100 },
    { at: 1, colors: [`kelvin:${H8076_PROFILE.kelvin.max}`] },
  ]);
  expect(warnings).toHaveLength(5);
});

test('an effect that needs colors gets warm white when none are usable; rainbow and fire keep defaults', () => {
  const { program, warnings } = normalizeProgram(
    spec([
      { effect: 'chase', colors: ['banana'] },
      { effect: 'fire', colors: [] },
      { effect: 'rainbow', colors: [] },
    ]),
  );
  expect(program.layers.map((l) => l.colors)).toEqual([['warmwhite'], [], []]);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toMatch(/banana.*warm white/);
});

test('param default coerced to its type; min > max swapped', () => {
  const { program, warnings } = normalizeProgram(
    spec([{ effect: 'solid', colors: ['#ff0000'] }], {
      params: [
        { key: 'speed', label: 'Speed', type: 'number', default: '40', min: 100, max: 0 },
        { key: 'party', label: 'Party', type: 'boolean', default: 'true' },
        { key: 'tint', label: 'Tint', type: 'color', default: 42 },
        { key: 'level', label: 'Level', type: 'number', default: 500, min: 0, max: 100 },
      ],
    }),
  );
  expect(program.params).toEqual([
    { key: 'speed', label: 'Speed', type: 'number', default: 40, min: 0, max: 100 },
    { key: 'party', label: 'Party', type: 'boolean', default: true },
    { key: 'tint', label: 'Tint', type: 'color', default: 'warmwhite' },
    { key: 'level', label: 'Level', type: 'number', default: 100, min: 0, max: 100 },
  ]);
  expect(warnings).toHaveLength(5);
});

test('params: "$" prefix stripped from keys, duplicates and unusable entries dropped', () => {
  const { program, warnings } = normalizeProgram(
    spec([{ effect: 'solid', colors: ['$tint'] }], {
      params: [
        { key: '$tint', label: 'Tint', type: 'color', default: '#ff0000' },
        { key: 'tint', label: 'Again', type: 'color', default: '#00ff00' },
        { key: '', label: 'Nameless', type: 'number', default: 1 },
        { key: '$', label: 'Dollar', type: 'number', default: 1 },
        'speed',
      ],
    }),
  );
  expect(program.params).toEqual([{ key: 'tint', label: 'Tint', type: 'color', default: '#ff0000' }]);
  expect(program.layers[0].colors).toEqual(['$tint']);
  expect(warnings).toHaveLength(5); // one per param that changed or went
});

test('kelvin 50000 in a color "kelvin:50000" clamped to the profile max (6500)', () => {
  const { min, max } = H8076_PROFILE.kelvin;
  const { program, warnings } = normalizeProgram(spec([{ effect: 'solid', colors: ['kelvin:50000'] }]));
  expect(program.layers[0].colors).toEqual([`kelvin:${max}`]);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toMatch(new RegExp(String(max)));
  expect(renderFrame(program, 0, {}, 15).kelvin).toBe(max);
  const low = normalizeProgram(spec([{ effect: 'gradient', colors: ['kelvin:1200', 'k9500'] }]));
  expect(low.program.layers[0].colors).toEqual([`kelvin:${min}`, `kelvin:${max}`]);
});

test('unknown fields are dropped with a warning', () => {
  const { program, warnings } = normalizeProgram({
    name: 'P',
    kind: 'static',
    colour: 'red',
    layers: [{ effect: 'solid', colors: ['#ff0000'], glow: true }],
  });
  expect(program).toEqual({ name: 'P', kind: 'static', layers: [{ effect: 'solid', colors: ['#ff0000'] }] });
  expect(warnings).toHaveLength(2);
  expect(warnings.join(' ')).toMatch(/colour/);
  expect(warnings.join(' ')).toMatch(/glow/);
});

test('a valid program passes through unchanged with no warnings', () => {
  const valid: LightProgram = {
    id: 'prog-abc123',
    version: 1,
    createdBy: 'ai',
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
    name: 'Sunset Party',
    emoji: '🌅',
    description: 'Warm layers that drift and sparkle.',
    kind: 'animated',
    layers: [
      {
        effect: 'gradient',
        colors: ['#ff7a00', 'kelvin:2700', 'warmwhite', '$tint', '#F0A'],
        speed: '$pace',
        intensity: 40,
        direction: 'down',
        segments: [6, 5, 4, 3, 2, 1, 0],
        opacity: 80,
        blend: 'add',
        seed: 3,
      },
      {
        effect: 'keyframes',
        colors: [],
        keyframes: [
          { at: 0, colors: ['#ff0000'], brightness: 100, easing: 'linear' },
          { at: 0.5, colors: ['#0000ff', '#00ff00'], easing: 'step' },
        ],
        blend: 'screen',
      },
      { effect: 'segments', colors: ['#ff0000', '', 'off'], blend: 'max' },
      { effect: 'rainbow', colors: [], opacity: 30, blend: 'multiply' },
      { effect: 'sparkle', colors: ['off', '#ffffff'], intensity: 20, seed: 7, blend: 'normal' },
    ],
    durationMs: 20000,
    loop: true,
    brightness: '$b',
    fps: 20,
    params: [
      { key: 'tint', label: 'Tint', type: 'color', default: '#ff00aa' },
      { key: 'pace', label: 'Pace', type: 'number', default: 30, min: 0, max: 100, step: 5 },
      { key: 'b', label: 'Brightness', type: 'number', default: 80, min: 1, max: 100 },
      { key: 'party', label: 'Party', type: 'boolean', default: false },
    ],
    tags: ['evening', 'warm'],
  };
  const { program, warnings } = normalizeProgram(JSON.parse(JSON.stringify(valid)));
  expect(warnings).toEqual([]);
  expect(program).toEqual(valid);

  const natives: ProgramSpec[] = [
    { name: 'Night', kind: 'native', layers: [], native: { kind: 'scene', code: 2, name: 'Night Light' } },
    {
      name: 'Dance',
      kind: 'native',
      layers: [],
      native: { kind: 'music', mode: 3, sensitivity: 70, autoColor: false, color: '#ff00ff' },
    },
  ];
  for (const p of natives) expect(normalizeProgram(p)).toEqual({ program: p, warnings: [] });
});

test('does not mutate its input', () => {
  const input = spec([{ effect: 'plasma', colors: ['banana', '#ff0000'], speed: 500, segments: [99, 1] }], {
    params: [{ key: '$x', label: 'X', type: 'number', default: '3', min: 9, max: 1 }],
  });
  const before = JSON.stringify(input);
  normalizeProgram(input);
  expect(JSON.stringify(input)).toBe(before);
});

test('nonsense always normalizes to a renderable program, and normalizing again changes nothing', () => {
  const nonsense: unknown[] = [
    { name: 42, kind: 'laser', layers: 'all of them', loop: 'yes', tags: ['a', 3] },
    spec([{ effect: 'chase' }, { effect: 'meteor', colors: 'red' }]),
    spec([{ effect: 'segments', colors: Array(40).fill('kelvin:50000') }]),
    { name: 'C', kind: 'native', layers: [], native: { kind: 'music', mode: 'loud', sensitivity: 'max' } },
    { name: 'D', kind: 'native', layers: [], native: { kind: 'lasers' } },
    spec([
      {
        effect: 'keyframes',
        colors: [],
        keyframes: [{ at: 5, colors: ['red'], brightness: 900, easing: 'bouncy' }, { at: -1, colors: [] }],
      },
    ]),
    spec([{ effect: 'wave', colors: ['$x', 'red'], speed: '$x', opacity: '120', direction: 'sideways' }], {
      brightness: '$nope',
      fps: 'fast',
      durationMs: -1,
      params: [
        { key: '$x', type: 'number', default: 'abc', min: 9, max: 1, step: -2 },
        { key: '$x' },
        'p',
        { key: 'y', label: 'Y', type: 'slider', default: true },
      ],
    }),
    spec(Array.from({ length: 30 }, (_, i) => ({ effect: 'sparkle', colors: ['blue', 'white'], seed: i }))),
    spec([{ effect: 'gradient', colors: ['red', 'blue'], segments: 'top', blend: 'overlay', seed: 'abc' }]),
    spec([{ effect: 'segments', colors: ['red', 'blue', 'kelvin:1', 'green', 9], segments: [20, 3, 3, 4, 5] }], {
      emoji: '🔥'.repeat(30),
      tags: Array.from({ length: 50 }, (_, i) => `${i}`.repeat(30)),
    }),
  ];
  for (const input of nonsense) {
    const first = normalizeProgram(input);
    for (const t of [0, 999, 45678]) {
      expect(problems(renderFrame(first.program, t, defaultParamValues(first.program), 15))).toEqual([]);
    }
    const second = normalizeProgram(first.program);
    expect(second.warnings).toEqual([]);
    expect(second.program).toEqual(first.program);
  }
});

describe('bounded output: capped fields, short warnings, one warning per field', () => {
  const SOLID = [{ effect: 'solid', colors: ['#ff0000'] }];
  /** A lone half of a surrogate pair: a cut through the middle of an emoji. */
  const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

  test('a long color list is cut before it is read: 3000 unknown names give one short warning', () => {
    const colors = Array.from({ length: 3000 }, (_, i) => `name${i}`);
    const { program, warnings } = normalizeProgram(spec([{ effect: 'chase', colors }]));
    expect(program.layers[0].colors).toEqual(['warmwhite']);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].length).toBeLessThan(300);
  });

  test('a warning quotes at most 40 characters of a value, and never cuts an emoji in half', () => {
    const long = 'q'.repeat(5000);
    const layer = { effect: 'solid', colors: [long, `a${'🔥'.repeat(100)}`, '#ff0000'], speed: `$${'z'.repeat(5000)}`, [long]: 1 };
    const { warnings } = normalizeProgram(
      spec([layer], {
        brightness: long,
        params: [
          { key: `$${long}`, label: 'Long', type: 'number', default: 1 },
          { key: long, label: 'Again', type: 'number', default: 2 },
        ],
        version: BigInt(`9${'0'.repeat(99)}`),
      }),
    );
    // param key, param defined twice, unknown field, colors, speed, brightness, version
    expect(warnings).toHaveLength(7);
    for (const w of warnings) {
      expect(w).not.toMatch(/q{41}|z{41}|0{41}|(🔥){40}/u);
      expect(w).not.toMatch(LONE_SURROGATE);
      expect(w.length).toBeLessThan(300);
    }
    expect(warnings.join('\n')).toContain(`"${'q'.repeat(40)}…"`);
  });

  test('emoji: at most 16 UTF-16 units; a longer one keeps its first emoji, ZWJ sequences included', () => {
    const emojiOf = (emoji: string) => normalizeProgram(spec(SOLID, { emoji }));
    const fire = emojiOf('🔥'.repeat(2000));
    expect(fire.program.emoji).toBe('🔥');
    expect(fire.warnings).toHaveLength(1);
    expect(fire.warnings[0].length).toBeLessThan(200);
    const family = '👨‍👩‍👧‍👦';
    expect(emojiOf(family)).toEqual({ program: expect.objectContaining({ emoji: family }), warnings: [] });
    expect(emojiOf(`${family}${'🔥'.repeat(5)}`).program.emoji).toBe(family);
    expect(emojiOf('🇯🇵'.repeat(5)).program.emoji).toBe('🇯🇵');
    expect(emojiOf('1️⃣'.repeat(9)).program.emoji).toBe('1️⃣');
    expect(emojiOf('👍🏽'.repeat(9)).program.emoji).toBe('👍🏽');
  });

  test('tags: at most 10, each at most 24 characters, text only, with one warning', () => {
    const many = normalizeProgram(spec(SOLID, { tags: Array.from({ length: 5000 }, (_, i) => `tag${i}`) }));
    expect(many.program.tags).toEqual(Array.from({ length: 10 }, (_, i) => `tag${i}`));
    expect(many.warnings).toHaveLength(1);
    const odd = normalizeProgram(spec(SOLID, { tags: ['cozy', 'x'.repeat(30), 7, null, 'warm'] }));
    expect(odd.program.tags).toEqual(['cozy', 'x'.repeat(24), 'warm']);
    expect(odd.warnings).toHaveLength(1);
  });

  test('a scene name is at most 60 characters', () => {
    const { program, warnings } = normalizeProgram({
      name: 'S',
      kind: 'native',
      layers: [],
      native: { kind: 'scene', code: 2, name: 'n'.repeat(100) },
    });
    expect(program.native).toEqual({ kind: 'scene', code: 2, name: 'n'.repeat(60) });
    expect(warnings).toHaveLength(1);
  });

  test('one warning per field: numeric strings out of range, keyframe position and colors, segment indexes', () => {
    const { program, warnings } = normalizeProgram(
      spec(
        [
          {
            effect: 'keyframes',
            colors: [],
            keyframes: [
              { at: 'x', colors: ['red'] },
              { at: 0, colors: ['blue'] },
              { at: 0.5, colors: ['banana'] },
            ],
          },
          { effect: 'solid', colors: ['red'], segments: [40, 3, 3, -1] },
        ],
        { brightness: '500', params: [{ key: 'level', label: 'Level', type: 'number', default: '500', min: 0, max: 100 }] },
      ),
    );
    expect(program.brightness).toBe(100);
    expect(program.layers[0].keyframes).toEqual([{ at: 0, colors: ['blue'] }]);
    expect(program.layers[1].segments).toEqual([3]);
    expect(program.params?.[0].default).toBe(100);
    // brightness, keyframe 1 position, keyframe 3 colors, layer 2 segments, param default
    expect(warnings).toHaveLength(5);

    const scene = normalizeProgram({ name: 'S', kind: 'native', layers: [], native: { kind: 'scene', code: '2.5' } });
    expect(scene.program.native).toEqual({ kind: 'scene', code: 3 });
    expect(scene.warnings).toHaveLength(1);

    const fields = normalizeProgram({ name: 'P', kind: 'static', colour: 'red', glow: 1, mood: 'x', layers: SOLID });
    expect(fields.program).toEqual({ name: 'P', kind: 'static', layers: SOLID });
    expect(fields.warnings).toHaveLength(1);
    expect(fields.warnings[0]).toMatch(/colour.*glow.*mood/);
  });

  test('at most 20 warnings, then one line that says how many more', () => {
    const keyframes = Array.from({ length: 32 }, (_, i) => ({ at: i / 32, colors: ['banana', 'red'], brightness: 500 }));
    const layers = Array.from({ length: 8 }, () => ({ effect: 'keyframes', colors: [], keyframes }));
    const { program, warnings } = normalizeProgram(spec(layers));
    expect(program.layers).toHaveLength(8);
    expect(program.layers[7].keyframes?.[31]).toEqual({ at: 31 / 32, colors: ['red'], brightness: 100 });
    // 8 layers x 32 keyframes x 2 fields (colors, brightness) = 512 changes
    expect(warnings).toHaveLength(21);
    expect(warnings[20]).toMatch(/492 more/);
  });
});

test('defaultParamValues maps key -> default', () => {
  const p: ProgramSpec = {
    name: 'P',
    kind: 'static',
    layers: [],
    params: [
      { key: 'tint', label: 'Tint', type: 'color', default: '#ff0000' },
      { key: 'speed', label: 'Speed', type: 'number', default: 40 },
      { key: 'on', label: 'On', type: 'boolean', default: true },
    ],
  };
  expect(defaultParamValues(p)).toEqual({ tint: '#ff0000', speed: 40, on: true });
  expect(defaultParamValues({ name: 'P', kind: 'static', layers: [] })).toEqual({});
});
