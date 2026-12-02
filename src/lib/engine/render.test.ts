/**
 * Renderer tests. Expected colors are hand-derived literals; segment 0 is the bottom of the lamp.
 */
import { kelvinToRgb, type RGB } from '../color';
import { H8076_PROFILE } from '../govee/profile';
import type { Frame } from '../govee/types';
import { FLASH_RULE, lampLevels, maxSwingsInWindow } from './flash';
import { EFFECT_TYPES, type Easing, type Keyframe, type Layer, type ParamValues, type ProgramSpec } from './program';
import { renderFrame } from './render';

const N = 15;
const BLACK: RGB = { r: 0, g: 0, b: 0 };
const RED: RGB = { r: 255, g: 0, b: 0 };
const GREEN: RGB = { r: 0, g: 255, b: 0 };
const BLUE: RGB = { r: 0, g: 0, b: 255 };
const WHITE: RGB = { r: 255, g: 255, b: 255 };
const HALF_WHITE: RGB = { r: 128, g: 128, b: 128 }; // 255 * 0.5 = 127.5, rounded

function program(layers: Layer[], extra: Partial<ProgramSpec> = {}): ProgramSpec {
  return { name: 'Test', kind: 'animated', layers, ...extra };
}

function render(p: ProgramSpec, tMs = 0, params: ParamValues = {}, count = N): Frame {
  return renderFrame(p, tMs, params, count);
}

const all = (c: RGB): RGB[] => Array.from({ length: N }, () => c);
const sum = (c: RGB): number => c.r + c.g + c.b;
const isLit = (f: Frame): boolean => f.colors.some((c) => sum(c) > 0);
const brightestIndex = (f: Frame): number =>
  f.colors.reduce((best, c, i) => (sum(c) > sum(f.colors[best]) ? i : best), 0);

/** Everything that makes a frame unusable: wrong length, channels not integers 0-255, bad brightness. */
function problems(frame: Frame, count = N): string[] {
  const out: string[] = [];
  if (frame.colors.length !== count) out.push(`length ${frame.colors.length}`);
  frame.colors.forEach((c, i) => {
    for (const k of ['r', 'g', 'b'] as const) {
      const v = c[k];
      if (!Number.isInteger(v) || v < 0 || v > 255) out.push(`segment ${i} ${k}=${v}`);
    }
  });
  if (!Number.isInteger(frame.brightness) || frame.brightness < 1 || frame.brightness > 100) {
    out.push(`brightness ${frame.brightness}`);
  }
  return out;
}

describe('effects', () => {
  test.each(EFFECT_TYPES)('%s renders 15 valid colors at t=0, 777, 123456', (effect) => {
    const p = program([
      {
        effect,
        colors: ['#ff0000', 'kelvin:2700', '#0000ff'],
        speed: 60,
        intensity: 70,
        seed: 5,
        keyframes: [
          { at: 0, colors: ['#ff0000'] },
          { at: 0.5, colors: ['#0000ff', '#00ff00'], brightness: 50, easing: 'linear' },
        ],
      },
    ]);
    const frames = [0, 777, 123456].map((t) => render(p, t));
    for (const f of frames) expect(problems(f)).toEqual([]);
    expect(frames.some(isLit)).toBe(true);
  });

  test('solid fills colors[0]', () => {
    const f = render(program([{ effect: 'solid', colors: ['#123456', '#ff0000'] }], { kind: 'static' }));
    expect(f.colors).toEqual(all({ r: 0x12, g: 0x34, b: 0x56 }));
  });

  test('solid "kelvin:2700" -> every segment kelvinToRgb(2700) and frame.kelvin === 2700', () => {
    const f = render(program([{ effect: 'solid', colors: ['kelvin:2700'] }], { kind: 'static' }));
    expect(f.colors).toEqual(all(kelvinToRgb(2700)));
    expect(f.kelvin).toBe(2700);
  });

  test('frame.kelvin is null unless every segment shows exactly one white temperature', () => {
    const gradient = render(program([{ effect: 'gradient', colors: ['kelvin:2700', 'kelvin:6500'], speed: 0 }]));
    expect(gradient.kelvin).toBeNull();
    const partial = render(program([{ effect: 'solid', colors: ['kelvin:2700'], segments: [0, 1, 2] }]));
    expect(partial.kelvin).toBeNull();
    // uniform, but not a white temperature
    expect(render(program([{ effect: 'solid', colors: ['#ff0000'] }])).kelvin).toBeNull();
    // uniform, but the white is hidden under red or dimmed by opacity
    const covered = program([
      { effect: 'solid', colors: ['kelvin:2700'] },
      { effect: 'solid', colors: ['#ff0000'] },
    ]);
    expect(render(covered).kelvin).toBeNull();
    expect(render(program([{ effect: 'solid', colors: ['kelvin:2700'], opacity: 50 }])).kelvin).toBeNull();
  });

  test('frame.kelvin stays null on every frame while a layer moves, even when a breath peaks at that white', () => {
    const breathe = program([{ effect: 'breathe', colors: ['kelvin:2700'], speed: 18 }]);
    const kelvins: (number | null | undefined)[] = [];
    for (let t = 0; t <= 25000; t += 100) kelvins.push(render(breathe, t).kelvin);
    expect(kelvins.filter((k) => k !== null)).toEqual([]);
    // still layers (solid, or any effect at speed 0) keep it
    expect(render(program([{ effect: 'breathe', colors: ['kelvin:2700'], speed: 0 }]), 5000).kelvin).toBe(2700);
  });

  test('frame.kelvin is clamped to the lamp range (2200-6500 K), also for a "$param" white', () => {
    const p = program([{ effect: 'solid', colors: ['$w'] }], {
      kind: 'static',
      params: [{ key: 'w', label: 'White', type: 'color', default: 'warmwhite' }],
    });
    expect(render(p, 0, { w: 'kelvin:50000' }).kelvin).toBe(H8076_PROFILE.kelvin.max);
    expect(render(p, 0, { w: 'kelvin:1500' }).kelvin).toBe(H8076_PROFILE.kelvin.min);
    expect(render(p, 0).kelvin).toBe(2700);
  });

  test('gradient: segment 0 = first color, segment 14 = last color (speed 0)', () => {
    const f = render(program([{ effect: 'gradient', colors: ['#ff0000', '#00ff00', '#0000ff'], speed: 0 }]));
    expect(f.colors[0]).toEqual(RED);
    expect(f.colors[7]).toEqual(GREEN);
    expect(f.colors[14]).toEqual(BLUE);
    // in between it blends its neighbours
    const c = f.colors[1];
    expect(c.r).toBeGreaterThan(c.g);
    expect(c.g).toBeGreaterThan(0);
    expect(c.b).toBe(0);
  });

  test('segments effect: colors[i] -> segment i; "" and "off" -> black', () => {
    const f = render(program([{ effect: 'segments', colors: ['#ff0000', '', 'off', '#00ff00', '#0000ff'] }]));
    expect(f.colors).toEqual([RED, BLACK, BLACK, GREEN, BLUE, ...Array(10).fill(BLACK)]);
    // "" and "off" are black even over another layer; segments past the list show the layer below
    const over = render(
      program([
        { effect: 'solid', colors: ['#ffffff'] },
        { effect: 'segments', colors: ['', 'off', '#ff0000'] },
      ]),
    );
    expect(over.colors).toEqual([BLACK, BLACK, RED, ...Array(12).fill(WHITE)]);
  });

  test('colorCycle: at t=0 shows colors[0]; at durationMs/2 with 2 colors shows colors[1]', () => {
    const p = program([{ effect: 'colorCycle', colors: ['#ff0000', '#0000ff'] }]);
    expect(render(p, 0).colors).toEqual(all(RED));
    expect(render(p, 5000).colors).toEqual(all(BLUE));
    const short = program([{ effect: 'colorCycle', colors: ['#ff0000', '#0000ff'] }], { durationMs: 4000 });
    expect(render(short, 2000).colors).toEqual(all(BLUE));
    // cross-fades in between: the whole layer is one color mixed from both
    const mid = render(p, 2500).colors;
    expect(mid).toEqual(all(mid[0]));
    expect(mid[0].r).toBeGreaterThan(0);
    expect(mid[0].b).toBeGreaterThan(0);
  });

  test('breathe: full color at the start of a breath, dims by intensity, next color on the next breath', () => {
    const deep = program([{ effect: 'breathe', colors: ['#ff0000', '#0000ff'], speed: 50, intensity: 100 }]);
    expect(render(deep, 0).colors).toEqual(all(RED));
    expect(render(deep, 2000).colors).toEqual(all(BLACK));
    expect(render(deep, 4000).colors).toEqual(all(BLUE));
    const half = program([{ effect: 'breathe', colors: ['#ff0000'], speed: 50, intensity: 50 }]);
    expect(render(half, 2000).colors).toEqual(all({ r: 128, g: 0, b: 0 }));
  });

  test('wave: the crest shows colors[0] over a colors[1] background', () => {
    const f = render(program([{ effect: 'wave', colors: ['#ff0000', '#0000ff'], speed: 0, intensity: 100 }]));
    expect(f.colors[0]).toEqual(RED);
    const trough = f.colors[7];
    expect(trough.r).toBeLessThan(10);
    expect(trough.b).toBeGreaterThan(245);
  });

  test('wave: intensity is the depth (0 = flat colors[0], 100 = troughs reach colors[1])', () => {
    const wave = (intensity: number) =>
      render(program([{ effect: 'wave', colors: ['#ffffff', '#000000'], speed: 0, intensity }]));
    expect(wave(0).colors).toEqual(all(WHITE));
    expect(Math.min(...wave(100).colors.map(sum))).toBeLessThan(30);
  });

  test('chase: a longer block with more intensity, over colors[1]', () => {
    const lit = (intensity: number) =>
      render(program([{ effect: 'chase', colors: ['#ff0000', '#0000ff'], speed: 0, intensity }])).colors.filter(
        (c) => c.r > 0,
      ).length;
    expect(lit(0)).toBe(1);
    expect(lit(100)).toBeGreaterThan(lit(50));
    expect(lit(50)).toBeGreaterThan(lit(0));
    const f = render(program([{ effect: 'chase', colors: ['#ff0000', '#0000ff'], speed: 0, intensity: 0 }]));
    expect(f.colors[14]).toEqual(BLUE);
  });

  test('meteor: a bright head with a fading tail behind it and nothing ahead', () => {
    const f = render(program([{ effect: 'meteor', colors: ['#ffffff'], speed: 0 }]));
    const head = brightestIndex(f);
    expect(f.colors[head]).toEqual(WHITE);
    for (let i = head + 1; i < N; i++) expect(f.colors[i]).toEqual(BLACK);
    for (let i = head; i > head - 3; i--) expect(sum(f.colors[i - 1])).toBeLessThan(sum(f.colors[i]));
  });

  test('meteor bounce: the head runs up and back down without jumping, reaching both ends', () => {
    const p = program([{ effect: 'meteor', colors: ['#ffffff'], speed: 50, intensity: 0, direction: 'bounce' }]);
    const heads: number[] = [];
    for (let t = 0; t <= 8000; t += 100) {
      const f = render(p, t);
      if (isLit(f)) heads.push(brightestIndex(f));
    }
    const jumps = heads.slice(1).map((h, i) => Math.abs(h - heads[i]));
    expect(Math.max(...jumps)).toBeLessThanOrEqual(1);
    expect([Math.min(...heads), Math.max(...heads)]).toEqual([0, 14]);
  });

  test('meteor: more intensity means a longer tail', () => {
    const lit = (intensity: number) =>
      render(program([{ effect: 'meteor', colors: ['#ffffff'], speed: 0, intensity }])).colors.filter(
        (c) => sum(c) > 0,
      ).length;
    expect(lit(100)).toBeGreaterThan(lit(0));
  });

  test('sparkle: more intensity means more twinkling segments', () => {
    const twinkles = (intensity: number) => {
      const p = program([{ effect: 'sparkle', colors: ['#000000', '#ffffff'], intensity, seed: 1 }]);
      let count = 0;
      for (let t = 0; t < 10000; t += 250) count += render(p, t).colors.filter((c) => sum(c) > 0).length;
      return count;
    };
    expect(twinkles(90)).toBeGreaterThan(twinkles(10));
  });

  test('fire: burns from the bottom (bottom brighter than top over time)', () => {
    const p = program([{ effect: 'fire', colors: [], seed: 2 }]);
    let bottom = 0;
    let top = 0;
    for (let t = 0; t < 3000; t += 100) {
      const f = render(p, t);
      bottom += sum(f.colors[0]) + sum(f.colors[1]) + sum(f.colors[2]);
      top += sum(f.colors[12]) + sum(f.colors[13]) + sum(f.colors[14]);
    }
    expect(bottom).toBeGreaterThan(top);
  });

  test('fire: more intensity means taller flames', () => {
    const litSegments = (intensity: number) => {
      const p = program([{ effect: 'fire', colors: [], intensity, seed: 2 }]);
      let count = 0;
      for (let t = 0; t < 3000; t += 100) count += render(p, t).colors.filter((c) => sum(c) > 0).length;
      return count;
    };
    expect(litSegments(100)).toBeGreaterThan(litSegments(10));
  });

  test('fire: the hottest zone burns in the brightest palette color, whichever order the colors come in', () => {
    const order = (colors: string[]) => program([{ effect: 'fire', colors, intensity: 100, seed: 4 }]);
    const a = order(['#400000', '#ffff00']);
    const b = order(['#ffff00', '#400000']);
    for (const t of [0, 700, 1400, 2100]) {
      expect(render(a, t)).toEqual(render(b, t));
      // dark red + (yellow - dark red) * heat: the hottest segment sits well above the coals' red
      expect(Math.max(...render(a, t).colors.map((c) => c.g))).toBeGreaterThan(120);
      expect(render(a, t).colors[0].g).toBeLessThan(Math.max(...render(a, t).colors.map((c) => c.g)));
    }
  });

  test('aurora: drifts in palette colors with varying light along the lamp', () => {
    const f = render(program([{ effect: 'aurora', colors: ['#00ff00'], seed: 9 }]), 1500);
    for (const c of f.colors) expect([c.r, c.b]).toEqual([0, 0]);
    expect(new Set(f.colors.map((c) => c.g)).size).toBeGreaterThan(1);
  });

  test('strobe never flashes more than 2 times per second, even at speed 100+', () => {
    for (const speed of [100, 250]) {
      const p = program([{ effect: 'strobe', colors: ['#ffffff'], speed }]);
      const rises: number[] = [];
      let wasOn = false;
      for (let t = 0; t < 3000; t++) {
        const on = sum(render(p, t).colors[0]) > 0;
        if (on && !wasOn) rises.push(t);
        wasOn = on;
      }
      expect(rises.length).toBeGreaterThan(3);
      for (const start of rises) {
        expect(rises.filter((t) => t >= start && t < start + 1000).length).toBeLessThanOrEqual(2);
      }
    }
  });
});

describe('time', () => {
  test('deterministic: same inputs -> deep-equal frames (sparkle, fire, aurora with seed)', () => {
    for (const effect of ['sparkle', 'fire', 'aurora'] as const) {
      const make = () => program([{ effect, colors: ['#000000', '#ffffff', '#ffb000'], seed: 42, intensity: 60 }]);
      for (const t of [0, 1234, 98765]) expect(render(make(), t)).toEqual(render(make(), t));
    }
  });

  test('the seed picks the random pattern, and random effects move over time', () => {
    for (const effect of ['sparkle', 'fire', 'aurora'] as const) {
      const withSeed = (seed: number) => program([{ effect, colors: ['#000000', '#ffffff', '#ffb000'], seed }]);
      expect(render(withSeed(1), 5000)).not.toEqual(render(withSeed(2), 5000));
      expect(render(withSeed(1), 5000)).not.toEqual(render(withSeed(1), 0));
    }
  });

  test('speed 0 freezes: frame(t=0) equals frame(t=5000) for gradient, rainbow, wave, chase', () => {
    for (const effect of ['gradient', 'rainbow', 'wave', 'chase'] as const) {
      const frozen = program([{ effect, colors: ['#ff0000', '#0000ff'], speed: 0 }]);
      expect(render(frozen, 5000)).toEqual(render(frozen, 0));
      const moving = program([{ effect, colors: ['#ff0000', '#0000ff'], speed: 50 }]);
      expect(render(moving, 1000)).not.toEqual(render(moving, 0));
    }
  });

  test('speed 50 ≈ one cycle every 4 s: rainbow frame(t) equals frame(t + 4000)', () => {
    const p = program([{ effect: 'rainbow', colors: [], speed: 50 }]);
    for (const t of [0, 777, 1234, 3999]) expect(render(p, t + 4000)).toEqual(render(p, t));
    expect(render(p, 2000)).not.toEqual(render(p, 0));
    // the cycle scales with speed: 100 -> 2 s, 25 -> 8 s
    const fast = program([{ effect: 'rainbow', colors: [], speed: 100 }]);
    expect(render(fast, 2500)).toEqual(render(fast, 500));
    const slow = program([{ effect: 'rainbow', colors: [], speed: 25 }]);
    expect(render(slow, 8500)).toEqual(render(slow, 500));
  });

  test('direction: up moves bottom to top, down top to bottom, bounce goes up and back', () => {
    const at = (direction: Layer['direction'], t: number) =>
      brightestIndex(render(program([{ effect: 'chase', colors: ['#ffffff'], intensity: 0, speed: 50, direction }]), t));
    expect([at('up', 0), at('up', 1600)]).toEqual([0, 6]);
    expect([at('down', 0), at('down', 1600)]).toEqual([14, 8]);
    expect([at('bounce', 0), at('bounce', 1000), at('bounce', 2000), at('bounce', 3000)]).toEqual([0, 7, 14, 7]);
  });

  test('direction moves scrolling patterns too: the wave crest goes up, down, or up and back', () => {
    const crest = (direction: Layer['direction'], t: number) =>
      brightestIndex(
        render(program([{ effect: 'wave', colors: ['#ffffff', '#000000'], intensity: 100, speed: 50, direction }]), t),
      );
    // phase 0.4 of the 4 s cycle = 6 of 15 segments
    expect([crest('up', 0), crest('up', 1600)]).toEqual([0, 6]);
    expect([crest('down', 0), crest('down', 1600)]).toEqual([0, 9]);
    expect([crest('bounce', 800), crest('bounce', 1600), crest('bounce', 3200)]).toEqual([6, 12, 6]);
  });

  test('keyframes: at t = at * durationMs the layer shows that keyframe (durationMs default 10000)', () => {
    const keyframes: Keyframe[] = [
      { at: 0, colors: ['#ff0000'] },
      { at: 0.25, colors: ['#0000ff', '#00ff00'] },
      { at: 0.6, colors: ['#ffffff'], brightness: 50 },
    ];
    const p = program([{ effect: 'keyframes', colors: [], keyframes }]);
    expect(render(p, 0).colors).toEqual(all(RED));
    const quarter = render(p, 2500).colors;
    expect(quarter[0]).toEqual(BLUE);
    expect(quarter[14]).toEqual(GREEN);
    expect(render(p, 6000).colors).toEqual(all(HALF_WHITE));
    // halfway between two keyframes (default easing is symmetric)
    expect(render(p, 1250).colors[0]).toEqual({ r: 128, g: 0, b: 128 });
    const slow = program([{ effect: 'keyframes', colors: [], keyframes }], { durationMs: 20000 });
    expect(render(slow, 5000).colors[0]).toEqual(BLUE);
    expect(render(slow, 12000).colors).toEqual(all(HALF_WHITE));
  });

  test('keyframes and colorCycle loop by default; loop false holds the last state', () => {
    const keyframes: Keyframe[] = [
      { at: 0, colors: ['#ff0000'] },
      { at: 0.6, colors: ['#ffffff'], brightness: 50 },
    ];
    const looping = program([{ effect: 'keyframes', colors: [], keyframes }]);
    expect(render(looping, 10000).colors).toEqual(all(RED));
    const once = program([{ effect: 'keyframes', colors: [], keyframes }], { loop: false });
    expect(render(once, 10000).colors).toEqual(all(HALF_WHITE));
    expect(render(once, 30000).colors).toEqual(all(HALF_WHITE));
    const cycleOnce = program([{ effect: 'colorCycle', colors: ['#ff0000', '#00ff00', '#0000ff'] }], { loop: false });
    expect(render(cycleOnce, 9999).colors).toEqual(all(BLUE));
    expect(render(cycleOnce, 25000).colors).toEqual(all(BLUE));
  });
});

describe('params, layers and brightness', () => {
  test('"$key" color and number params resolve from params; missing param falls back to its default', () => {
    const p = program([{ effect: 'solid', colors: ['$tint'], opacity: '$fade' }], {
      params: [
        { key: 'tint', label: 'Tint', type: 'color', default: '#00ff00' },
        { key: 'fade', label: 'Fade', type: 'number', default: 100, min: 0, max: 100 },
      ],
    });
    expect(render(p, 0, { tint: '#ff0000', fade: 50 }).colors).toEqual(all({ r: 128, g: 0, b: 0 }));
    expect(render(p, 0, {}).colors).toEqual(all(GREEN));
  });

  test('layer.segments limits coverage; uncovered segments stay black (or the layer below)', () => {
    const alone = render(program([{ effect: 'solid', colors: ['#ff0000'], segments: [0, 1, 2] }]));
    expect(alone.colors).toEqual([RED, RED, RED, ...Array(12).fill(BLACK)]);
    const over = render(
      program([
        { effect: 'solid', colors: ['#0000ff'] },
        { effect: 'solid', colors: ['#ff0000'], segments: [12, 13, 14] },
      ]),
    );
    expect(over.colors).toEqual([...Array(12).fill(BLUE), RED, RED, RED]);
    // the effect spreads over the covered segments only
    const top = render(
      program([{ effect: 'gradient', colors: ['#ff0000', '#0000ff'], speed: 0, segments: [10, 11, 12, 13, 14] }]),
    );
    expect(top.colors[9]).toEqual(BLACK);
    expect(top.colors[10]).toEqual(RED);
    expect(top.colors[14]).toEqual(BLUE);
  });

  test('a layer runs bottom to top over its segments, in whatever order they are listed', () => {
    const over = (segments: number[]) =>
      render(program([{ effect: 'gradient', colors: ['#ff0000', '#0000ff'], speed: 0, segments }]));
    const listedDown = over([14, 13, 12, 11, 10]);
    expect(listedDown.colors[10]).toEqual(RED);
    expect(listedDown.colors[14]).toEqual(BLUE);
    expect(listedDown).toEqual(over([10, 11, 12, 13, 14]));
    const chase = (segments: number[]) =>
      brightestIndex(render(program([{ effect: 'chase', colors: ['#ffffff'], speed: 0, intensity: 0, segments }])));
    expect(chase([12, 3, 7])).toBe(3);
  });

  test('the segments effect keeps colors[j] on segments[j] as listed, skipping unusable and repeated indexes', () => {
    const listed = render(
      program([{ effect: 'segments', colors: ['#ff0000', '#00ff00', '#0000ff'], segments: [14, 13, 12] }]),
    );
    expect(listed.colors.slice(12)).toEqual([BLUE, GREEN, RED]);
    const skipped = render(
      program([{ effect: 'segments', colors: ['#ff0000', '#0000ff', '#00ff00'], segments: [20, 3, 4] }]),
    );
    expect([skipped.colors[3], skipped.colors[4]]).toEqual([BLUE, GREEN]);
    // a repeated index keeps its first color, like the normalizer keeps its first appearance
    const repeated = render(
      program([{ effect: 'segments', colors: ['#0000ff', '#ff0000', '#00ff00'], segments: [3, 3, 4] }]),
    );
    expect([repeated.colors[3], repeated.colors[4]]).toEqual([BLUE, GREEN]);
  });

  test('opacity 0 layer changes nothing; blend add clamps at 255; multiply by white is identity; max takes channel max', () => {
    const base: Layer = { effect: 'gradient', colors: ['#204060', '#e0a010'], speed: 0 };
    const baseFrame = render(program([base]));
    expect(render(program([base, { effect: 'solid', colors: ['#ff0000'], opacity: 0 }]))).toEqual(baseFrame);
    expect(render(program([base, { effect: 'solid', colors: ['#ffffff'], blend: 'multiply' }]))).toEqual(baseFrame);
    const under: Layer = { effect: 'solid', colors: ['#c86432'] }; // 200, 100, 50
    const add = render(program([under, { effect: 'solid', colors: ['#64c8c8'], blend: 'add' }])); // 100, 200, 200
    expect(add.colors).toEqual(all({ r: 255, g: 255, b: 250 }));
    const max = render(program([under, { effect: 'solid', colors: ['#64c828'], blend: 'max' }])); // 100, 200, 40
    expect(max.colors).toEqual(all({ r: 200, g: 200, b: 50 }));
  });

  test('brightness: program.brightness 40 -> frame.brightness 40; unset -> 100; "$b" resolves', () => {
    const layers: Layer[] = [{ effect: 'solid', colors: ['#ff0000'] }];
    expect(render(program(layers, { brightness: 40 })).brightness).toBe(40);
    expect(render(program(layers)).brightness).toBe(100);
    const withParam = program(layers, {
      brightness: '$b',
      params: [{ key: 'b', label: 'Brightness', type: 'number', default: 70 }],
    });
    expect(render(withParam, 0, { b: 25 }).brightness).toBe(25);
    expect(render(withParam, 0, {}).brightness).toBe(70);
    // the lamp applies program brightness; colors stay full strength
    expect(render(program(layers, { brightness: 40 })).colors).toEqual(all(RED));
  });
});

describe('flash safety: every single effect, and any number of strobes, stays within 2 flashes a second', () => {
  const W = '#ffffff';
  const K = '#000000';
  const R = '#ff0000';
  const alternate = (count: number, on = W, off = K): string[] =>
    Array.from({ length: count }, (_, i) => (i % 2 ? off : on));
  /** Segments 0 .. count - 1 (from the bottom). */
  const lowest = (count: number): number[] => Array.from({ length: count }, (_, i) => i);
  const speedParam: Partial<ProgramSpec> = { params: [{ key: 's', label: 'Speed', type: 'number', default: 50 }] };
  const fast: ParamValues = { s: 1000 };
  const easings: Easing[] = ['step', 'easeOut', 'easeIn', 'linear'];
  const corpus: [string, ProgramSpec, ParamValues][] = [
    [
      'colorCycle red/black, 500 ms, speed 100',
      program([{ effect: 'colorCycle', colors: [R, K], speed: 100 }], { durationMs: 500 }),
      {},
    ],
    [
      'colorCycle white/black, 500 ms, speed 100',
      program([{ effect: 'colorCycle', colors: [W, K], speed: 100 }], { durationMs: 500 }),
      {},
    ],
    [
      'colorCycle red/black, 500 ms, "$s" = 1000',
      program([{ effect: 'colorCycle', colors: [R, K], speed: '$s' }], { durationMs: 500, ...speedParam }),
      fast,
    ],
    [
      'colorCycle white/black, 500 ms, "$s" = 1000',
      program([{ effect: 'colorCycle', colors: [W, K], speed: '$s' }], { durationMs: 500, ...speedParam }),
      fast,
    ],
    [
      'colorCycle with 15 alternating colours, 500 ms, speed 100',
      program([{ effect: 'colorCycle', colors: alternate(15), speed: 100 }], { durationMs: 500 }),
      {},
    ],
    [
      'keyframes: 32 alternating stops in 500 ms',
      program([{ effect: 'keyframes', colors: [], keyframes: alternate(32).map((c, i) => ({ at: i / 32, colors: [c] })) }], {
        durationMs: 500,
      }),
      {},
    ],
    [
      'keyframes: 32 alternating stops crammed into 5 % of 500 ms, mixed easings',
      program(
        [
          {
            effect: 'keyframes',
            colors: [],
            keyframes: alternate(32).map((c, i) => ({ at: i / 640, colors: [c], easing: easings[i % 4] })),
          },
        ],
        { durationMs: 500 },
      ),
      {},
    ],
    [
      'three stacked strobes (white 100, black 85, white 70)',
      program([
        { effect: 'strobe', colors: [W], speed: 100 },
        { effect: 'strobe', colors: [K], speed: 85 },
        { effect: 'strobe', colors: [W], speed: 70 },
      ]),
      {},
    ],
    ['strobe at speed 100', program([{ effect: 'strobe', colors: [W], speed: 100 }]), {}],
    ['strobe at "$s" = 1000', program([{ effect: 'strobe', colors: [W], speed: '$s' }], speedParam), fast],
    ['breathe at speed 100', program([{ effect: 'breathe', colors: [W, R], speed: 100, intensity: 100 }]), {}],
    ['chase at speed 100', program([{ effect: 'chase', colors: [W, K], speed: 100, intensity: 30 }]), {}],
    ['meteor at speed 100', program([{ effect: 'meteor', colors: [W], speed: 100, intensity: 100 }]), {}],
    [
      'meteor bouncing at speed 100',
      program([{ effect: 'meteor', colors: [W], speed: 100, intensity: 100, direction: 'bounce' }]),
      {},
    ],
    ['wave at speed 100', program([{ effect: 'wave', colors: [W, K], speed: 100, intensity: 100 }]), {}],
    ['rainbow at speed 100', program([{ effect: 'rainbow', colors: [], speed: 100 }]), {}],
    ['sparkle at speed 100', program([{ effect: 'sparkle', colors: [K, W], speed: 100, intensity: 100, seed: 1 }]), {}],
    ['gradient at speed 100', program([{ effect: 'gradient', colors: [W, K], speed: 100 }]), {}],
    ['fire at speed 100', program([{ effect: 'fire', colors: [], speed: 100, intensity: 100 }]), {}],
    ['aurora at speed 100', program([{ effect: 'aurora', colors: [], speed: 100 }]), {}],
  ];

  interface Sampling {
    /** Sampling intervals, ms. */
    steps: number[];
    /** Start offsets per interval, spread evenly over one interval. */
    phases: number;
    durationMs: number;
  }
  const usual: Sampling = { steps: [33, 100], phases: 2, durationMs: 6000 };
  const quick: Sampling = { steps: [33, 100], phases: 1, durationMs: 6000 };
  const thorough: Sampling = { steps: [16.7, 33, 100], phases: 5, durationMs: 12_000 };

  /**
   * "ok", or where a channel made more than 4 swings (2 flashes) in one second: sampled at each
   * interval from each phase for the whole duration (by default every 33 and 100 ms, two phases, 6 s).
   */
  function flashCheck(p: ProgramSpec, params: ParamValues, sampling: Sampling = usual): string {
    for (const step of sampling.steps) {
      for (let phase = 0; phase < sampling.phases; phase++) {
        const offset = (phase * step) / sampling.phases;
        const samples: { t: number; r: number; g: number; b: number }[] = [];
        for (let t = offset; t <= offset + sampling.durationMs; t += step) {
          samples.push({ t, ...lampLevels(render(p, t, params)) });
        }
        for (const channel of ['r', 'g', 'b'] as const) {
          const swings = maxSwingsInWindow(
            samples.map((s) => ({ t: s.t, v: s[channel] })),
            FLASH_RULE.windowMs,
            FLASH_RULE.threshold,
          );
          if (swings > 4) return `${swings} swings in a second (every ${step} ms from ${offset} ms, channel ${channel})`;
        }
      }
    }
    return 'ok';
  }

  test.each(corpus)('%s', (_, p, params) => {
    expect(flashCheck(p, params)).toBe('ok');
  });

  // Many colors on few segments: neighbouring segments land on stops of the same color and switch
  // together, so the whole covered part flashes each time a stop passes.
  const gradients: [string, Layer][] = [
    ...[30, 50, 100].map((speed): [string, Layer] => [
      `15 alternating white/black colors on segments 0-7, speed ${speed}`,
      { effect: 'gradient', colors: alternate(15), speed, segments: lowest(8) },
    ]),
    [
      '15 alternating red/black colors on segments 0-7, bouncing at speed 100',
      { effect: 'gradient', colors: alternate(15, R), speed: 100, direction: 'bounce', segments: lowest(8) },
    ],
    [
      'candy cane: red/white x 15 on segments 0-7, default speed',
      { effect: 'gradient', colors: alternate(15, 'red', 'white'), segments: lowest(8) },
    ],
    ...[
      [4, 13],
      [5, 9],
      [6, 11],
      [7, 13],
    ].map(([m, count]): [string, Layer] => [
      `${count} alternating colors on ${m} segments, speed 50`,
      { effect: 'gradient', colors: alternate(count), speed: 50, segments: lowest(m) },
    ]),
    ['15 alternating colors on the whole lamp, speed 100', { effect: 'gradient', colors: alternate(15), speed: 100 }],
    [
      '11 alternating colors on 6 segments, bouncing at speed 100',
      { effect: 'gradient', colors: alternate(11), speed: 100, direction: 'bounce', segments: lowest(6) },
    ],
    [
      '15 alternating colors on 8 segments, down at speed 100',
      { effect: 'gradient', colors: alternate(15), speed: 100, direction: 'down', segments: lowest(8) },
    ],
  ];

  // Every 16.7, 33 and 100 ms from 5 phases, for 12 s; bouncing ones for 24 s, through both turnarounds.
  test.each(gradients)('gradient: %s', (_, layer) => {
    const sampling = layer.direction === 'bounce' ? { ...thorough, durationMs: 24_000 } : thorough;
    expect(flashCheck(program([layer]), {}, sampling)).toBe('ok');
  });

  // From 4 segments up: 3 of the 15 segments are 0.2 of the lamp, too little for one swing.
  test('gradient: 2-15 alternating colors on 4-15 segments, up, down and bouncing at speed 100', () => {
    const failures: string[] = [];
    for (let count = 2; count <= 15; count++) {
      for (let m = 4; m <= 15; m++) {
        for (const direction of ['up', 'down', 'bounce'] as const) {
          const layer: Layer = { effect: 'gradient', colors: alternate(count), speed: 100, direction, segments: lowest(m) };
          const result = flashCheck(program([layer]), {}, quick);
          if (result !== 'ok') failures.push(`${count} colors on ${m} segments ${direction}: ${result}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  test('gradient: colors packed on few segments pass each one no faster than the limit (speed 30 = speed 100)', () => {
    const packed = (speed: number): ProgramSpec =>
      program([{ effect: 'gradient', colors: alternate(15), speed, segments: lowest(8) }]);
    for (const t of [0, 450, 1300, 2900, 7777]) expect(render(packed(100), t)).toEqual(render(packed(30), t));
  });

  test('gradient: up to 6 colors over the whole lamp keep their speed (one cycle every 2 s at speed 100)', () => {
    for (const count of [2, 3, 4, 6]) {
      for (const direction of ['up', 'bounce'] as const) {
        const p = program([{ effect: 'gradient', colors: alternate(count, R), speed: 100, direction }]);
        expect(render(p, 300)).not.toEqual(render(p, 0));
        for (const t of [0, 300, 1100, 1750]) expect(render(p, t + 2000)).toEqual(render(p, t));
      }
    }
  });

  // Seeds 0-299 that made more than 4 swings in a second within 60 s before the twinkle limit.
  const sparkleSeeds = [
    0, 7, 14, 15, 16, 21, 24, 26, 27, 29, 43, 51, 59, 61, 72, 73, 76, 77, 81, 82, 83, 104, 124, 132, 133, 138, 139, 143,
    154, 155, 156, 159, 161, 164, 165, 170, 179, 181, 193, 198, 200, 209, 211, 219, 220, 221, 224, 225, 226, 229, 237,
    242, 246, 255, 261, 264, 265, 275, 279, 286, 296,
  ];
  const sparkleSweep = Array.from({ length: 40 }, (_, i) => 300 + i);

  test('sparkle at speed 100 / intensity 100 on the whole lamp, for many seeds, over 60 s', () => {
    const failures: string[] = [];
    for (const seed of [...sparkleSeeds, ...sparkleSweep]) {
      const p = program([{ effect: 'sparkle', colors: [K, W], speed: 100, intensity: 100, seed }]);
      const result = flashCheck(p, {}, { ...quick, durationMs: 60_000 });
      if (result !== 'ok') failures.push(`seed ${seed}: ${result}`);
    }
    expect(failures).toEqual([]);
  }, 120_000);

  test('sparkle: a twinkle never gets shorter than at speed 71 (speed 80 = speed 100)', () => {
    const twinkle = (speed: number): ProgramSpec =>
      program([{ effect: 'sparkle', colors: [K, W], speed, intensity: 100, seed: 7 }]);
    for (const t of [0, 450, 1300, 2900, 7777]) expect(render(twinkle(100), t)).toEqual(render(twinkle(80), t));
    expect(render(twinkle(60), 2900)).not.toEqual(render(twinkle(100), 2900));
  });

  test('fire at full speed, for many seeds, palettes and flame heights', () => {
    const failures: string[] = [];
    for (const colors of [[], [W], ['#ff2a00', '#ffcc00']]) {
      for (const intensity of [50, 100]) {
        for (let seed = 1; seed <= 8; seed++) {
          const result = flashCheck(program([{ effect: 'fire', colors, speed: 100, intensity, seed }]), {});
          if (result !== 'ok') failures.push(`[${colors.join(', ')}] intensity ${intensity} seed ${seed}: ${result}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });
});

describe('robustness', () => {
  test('odd input still renders a valid frame', () => {
    const odd = {
      name: 'Odd',
      kind: 'animated',
      brightness: 'loud',
      durationMs: 0,
      layers: [
        { effect: 'plasma', colors: ['banana', 42, null] },
        { effect: 'gradient', colors: 'red', speed: NaN, segments: [99, -1, 3.5, 2] },
        { effect: 'keyframes', colors: [], keyframes: [{ at: 'x' }, null, { at: 2, colors: ['nope'] }] },
        { effect: 'chase', colors: ['$missing'], intensity: Infinity, opacity: -50, blend: 'weird', direction: 'sideways' },
        null,
        'layer',
      ],
    } as unknown as ProgramSpec;
    for (const t of [0, 1234, -50, NaN, Infinity]) expect(problems(render(odd, t))).toEqual([]);
    expect(problems(render({ name: 'No layers', kind: 'static' } as unknown as ProgramSpec))).toEqual([]);
  });

  test('renders any segment count', () => {
    const p = program([{ effect: 'gradient', colors: ['#ff0000', '#0000ff'], speed: 0 }]);
    expect(problems(render(p, 0, {}, 1), 1)).toEqual([]);
    const tall = render(p, 0, {}, 30);
    expect(problems(tall, 30)).toEqual([]);
    expect(tall.colors[0]).toEqual(RED);
    expect(tall.colors[29]).toEqual(BLUE);
  });
});
