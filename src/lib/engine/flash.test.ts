/**
 * Flash measurement: whole-lamp light per channel, and swings (big changes between reversals).
 */
import type { RGB } from '../color';
import type { Frame } from '../govee/types';
import { BUILTIN_PROGRAMS } from './builtins';
import { kelvinToRgb } from '../color';
import { INITIAL_LAMP_STATE } from '../lamp/service';
import { FLASH_RULE, countSwings, createFlashLimiter, lampLevels, lampLevelsOfState, maxSwingsInWindow } from './flash';
import type { FlashLimiter, Levels } from './flash';
import { defaultParamValues } from './normalize';
import type { ProgramSpec } from './program';
import { renderFrame } from './render';

const RED: RGB = { r: 255, g: 0, b: 0 };
const BLACK: RGB = { r: 0, g: 0, b: 0 };

const frame = (colors: RGB[], brightness = 100): Frame => ({ colors, brightness, kelvin: null });

test('FLASH_RULE is WCAG 2.3.1: at most 3 flashes (6 swings of 0.25 or more) in any second', () => {
  expect(FLASH_RULE).toEqual({ windowMs: 1000, maxSwings: 6, threshold: 0.25 });
});

test('lampLevels: each channel averaged over the lamp (0..1), times brightness', () => {
  const half = lampLevels(frame([...Array(5).fill(RED), ...Array(5).fill(BLACK)], 50));
  expect(half.r).toBeCloseTo(0.25, 10);
  expect([half.g, half.b]).toEqual([0, 0]);
  const orange = lampLevels(frame([{ r: 255, g: 51, b: 0 }]));
  expect(orange.r).toBeCloseTo(1, 10);
  expect(orange.g).toBeCloseTo(0.2, 10);
  expect(lampLevels(frame([]))).toEqual({ r: 0, g: 0, b: 0 });
});

test('a 4 Hz red/black square wave is 8 swings per second', () => {
  const samples: { t: number; v: number }[] = [];
  for (let t = 0; t <= 2000; t += 25) {
    const on = Math.floor(t / 125) % 2 === 0;
    samples.push({ t, v: lampLevels(frame(Array(15).fill(on ? RED : BLACK))).r });
  }
  expect(countSwings(samples.map((s) => s.v))).toBe(16);
  expect(maxSwingsInWindow(samples)).toBe(8);
});

test('changes below the threshold never count, however often they happen', () => {
  const noise = Array.from({ length: 400 }, (_, i) => ((i * 7919) % 101) / 500); // jumps around in 0..0.2
  expect(countSwings(noise)).toBe(0);
  expect(maxSwingsInWindow(noise.map((v, i) => ({ t: i * 10, v })))).toBe(0);
});

test('a slow sine is 2 swings per period; a small dip inside a rise does not split it', () => {
  const period = 4000;
  const values: number[] = [];
  for (let t = 0; t <= 3 * period; t += 50) values.push(0.5 - 0.5 * Math.cos((2 * Math.PI * t) / period));
  expect(countSwings(values)).toBe(6);
  // 0 -> 0.15, dip to 0.1, on to 0.3: one rise of 0.3
  expect(countSwings([0, 0.15, 0.1, 0.3])).toBe(1);
  expect(countSwings([0, 0.3, 0.1, 0.4], 0.25)).toBe(1);
  expect(countSwings([0, 0.3, 0.02, 0.4], 0.25)).toBe(3);
});

test('maxSwingsInWindow: the most swings completing inside any windowMs', () => {
  // swings complete at 100, 400, 700, 1000 and 1300 ms
  const samples = [0, 100, 400, 700, 1000, 1300].map((t, i) => ({ t, v: i % 2 }));
  expect(maxSwingsInWindow(samples, 1000)).toBe(4);
  expect(maxSwingsInWindow(samples, 1201)).toBe(5);
  expect(maxSwingsInWindow([])).toBe(0);
});

describe('non-finite numbers never switch the count off', () => {
  const series = [0, 1, 0, 1, 0, 1];
  // a 10 Hz square wave sampled every 10 ms for 2 s: 20 swings in any second
  const wave = Array.from({ length: 201 }, (_, i) => ({ t: i * 10, v: Math.floor(i / 5) % 2 }));

  test.each([NaN, Infinity, -Infinity])('countSwings skips %p values, first or anywhere else', (bad) => {
    expect(countSwings(series)).toBe(5);
    expect(countSwings([bad, ...series])).toBe(countSwings(series));
    expect(countSwings([0, bad, 1, 0, bad, 1, 0, 1, bad])).toBe(countSwings(series));
  });

  test.each([NaN, Infinity, -Infinity])('maxSwingsInWindow skips samples with a %p level or time', (bad) => {
    expect(maxSwingsInWindow(wave)).toBe(20);
    expect(maxSwingsInWindow([{ t: -10, v: bad }, ...wave])).toBe(maxSwingsInWindow(wave));
    expect(maxSwingsInWindow([...wave.slice(0, 100), { t: 995, v: bad }, ...wave.slice(100)])).toBe(20);
    expect(maxSwingsInWindow([...wave.slice(0, 100), { t: bad, v: 0.5 }, ...wave.slice(100)])).toBe(20);
  });

  test('lampLevels reads each number as the lamp shows it: channels 0-255 and brightness 0-100, NaN as 0', () => {
    const odd = lampLevels(frame([{ r: NaN, g: Infinity, b: -Infinity }, RED]));
    expect(odd.r).toBeCloseTo(0.5, 10); // NaN -> 0, next to 255
    expect(odd.g).toBeCloseTo(0.5, 10); // Infinity -> 255
    expect(odd.b).toBeCloseTo(0, 10); // -Infinity -> 0
    const outOfRange = lampLevels(frame([{ r: 510, g: -255, b: 0 }]));
    expect(outOfRange.r).toBeCloseTo(1, 10);
    expect(outOfRange.g).toBeCloseTo(0, 10);
    for (const brightness of [NaN, Infinity, -Infinity, 250, -5]) {
      const levels = lampLevels(frame([RED, { r: NaN, g: NaN, b: NaN }], brightness));
      expect([levels.r, levels.g, levels.b].every(Number.isFinite)).toBe(true);
    }
    expect(lampLevels(frame([RED], NaN)).r).toBeCloseTo(0, 10);
    expect(lampLevels(frame([RED], Infinity)).r).toBeCloseTo(1, 10);
    expect(lampLevels(frame([RED], 250)).r).toBeCloseTo(1, 10);
    expect(lampLevels(frame([RED], -5)).r).toBeCloseTo(0, 10);
  });
});

describe('createFlashLimiter', () => {
  const RED_FRAME = frame(Array(15).fill(RED));
  const BLACK_FRAME = frame(Array(15).fill(BLACK));
  /** A red/black square wave at `hz`, sampled every `stepMs` from 0 to `untilMs`. */
  const square = (hz: number, stepMs: number, untilMs: number) =>
    Array.from({ length: Math.floor(untilMs / stepMs) + 1 }, (_, i) => {
      const t = i * stepMs;
      return { t, frame: Math.floor((t * hz * 2) / 1000) % 2 === 0 ? RED_FRAME : BLACK_FRAME };
    });
  const redLevels = (samples: { t: number; frame: Frame }[]) =>
    samples.map((s) => ({ t: s.t, v: lampLevels(s.frame).r }));

  test('admits a 2 Hz red/black square wave and rejects the frame that would make a 4th flash within 1 s', () => {
    const limiter = createFlashLimiter();
    for (const { t, frame: f } of square(2, 50, 3000)) {
      expect([t, limiter.admit(f, t)]).toEqual([t, true]);
    }

    const fast = createFlashLimiter();
    // 5 Hz: the frames at 100..600 ms each complete a swing (3 flashes); 700 ms would be the 4th flash.
    const admitted = square(5, 100, 700).map(({ t, frame: f }) => fast.admit(f, t));
    expect(admitted).toEqual([true, true, true, true, true, true, true, false]);
  });

  test('a rejected frame does not count; frames are admitted again once the window slides', () => {
    const limiter = createFlashLimiter();
    for (const { t, frame: f } of square(5, 100, 600)) limiter.admit(f, t); // red at 600, 6 swings so far
    expect(limiter.admit(BLACK_FRAME, 700)).toBe(false);
    // 700 left no trace: black at 800 is still the same 7th swing, not "no change since 700".
    expect(limiter.admit(BLACK_FRAME, 800)).toBe(false);
    // A frame that completes no swing always goes through.
    expect(limiter.admit(RED_FRAME, 1000)).toBe(true);
    // The swing at 100 ms has left the 1 s window: a change is allowed again.
    expect(limiter.admit(BLACK_FRAME, 1100)).toBe(true);
    expect(limiter.admit(RED_FRAME, 1200)).toBe(true);
  });

  test('what it admits never exceeds FLASH_RULE, and a long rejected run cannot freeze the lamp', () => {
    const limiter = createFlashLimiter();
    const shown = square(10, 50, 5000).filter(({ t, frame: f }) => limiter.admit(f, t));
    const levels = redLevels(shown);
    expect(maxSwingsInWindow(redLevels(square(10, 50, 5000)))).toBe(20);
    expect(maxSwingsInWindow(levels)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
    // Steady state: the lamp keeps flashing at the allowed rate instead of sticking on one frame.
    expect(countSwings(levels.map((s) => s.v))).toBeGreaterThanOrEqual(5 * FLASH_RULE.maxSwings - 2);
    expect(shown.filter((s) => s.t > 4000).map((s) => s.frame)).toContain(BLACK_FRAME);
  });

  test('a custom rule and reset(): a new play starts with a clean window', () => {
    const limiter = createFlashLimiter({ windowMs: 1000, maxSwings: 2, threshold: 0.25 });
    const admitted = square(5, 100, 300).map(({ t, frame: f }) => limiter.admit(f, t));
    expect(admitted).toEqual([true, true, true, false]);
    limiter.reset();
    expect(square(5, 100, 300).map(({ t, frame: f }) => limiter.admit(f, t))).toEqual([true, true, true, false]);
  });

  test('judges every channel: a green/black wave on top of a red/black one is limited on its own', () => {
    const limiter = createFlashLimiter();
    const GREEN: RGB = { r: 0, g: 255, b: 0 };
    // red/black at 2 Hz (fine on its own) while green flashes at 5 Hz
    const samples = Array.from({ length: 31 }, (_, i) => {
      const t = i * 100;
      const red = Math.floor(t / 250) % 2 === 0;
      const green = i % 2 === 0;
      return { t, frame: frame(Array(15).fill({ r: red ? 255 : 0, g: green ? 255 : 0, b: 0 })) };
    });
    const shown = samples.filter(({ t, frame: f }) => limiter.admit(f, t));
    const g = shown.map((s) => ({ t: s.t, v: lampLevels(s.frame).g }));
    expect(maxSwingsInWindow(samples.map((s) => ({ t: s.t, v: lampLevels(s.frame).g })))).toBe(10);
    expect(maxSwingsInWindow(g)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
    expect(maxSwingsInWindow(redLevels(shown))).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
  });

  test('small wiggles under the threshold are never limited', () => {
    const limiter = createFlashLimiter();
    for (let i = 0; i < 200; i++) {
      const v = i % 2 === 0 ? 200 : 255 - 60; // 0.78 vs 0.76 of the lamp
      expect(limiter.admit(frame(Array(15).fill({ r: v, g: v, b: v })), i * 10)).toBe(true);
    }
  });
});

describe('composition from the Task 5 re-review (a still mask over a fast gradient)', () => {
  const alternating = (n: number) => Array.from({ length: n }, (_, i) => (i % 2 === 0 ? '#ffffff' : '#000000'));
  const everyOther = (n: number, from: 0 | 1) => Array.from({ length: n }, (_, i) => i).filter((i) => i % 2 === from);
  /** The three compositions, with as many gradient colors as the lamp has segments. */
  const variants = (n: number): [string, ProgramSpec][] => [
    [
      'odd-segment black mask over a spread gradient at speed 100',
      {
        name: 'Mask',
        kind: 'animated',
        layers: [
          { effect: 'gradient', colors: alternating(n), speed: 100 },
          { effect: 'solid', colors: ['#000000'], segments: everyOther(n, 1) },
        ],
      },
    ],
    [
      'the same with blend multiply',
      {
        name: 'Mask multiply',
        kind: 'animated',
        layers: [
          { effect: 'gradient', colors: alternating(n), speed: 100 },
          { effect: 'solid', colors: ['#000000'], segments: everyOther(n, 1), blend: 'multiply' },
        ],
      },
    ],
    [
      'an even-segment mask over a bouncing gradient',
      {
        name: 'Mask bounce',
        kind: 'animated',
        layers: [
          { effect: 'gradient', colors: alternating(n), speed: 100, direction: 'bounce' },
          { effect: 'solid', colors: ['#000000'], segments: everyOther(n, 0) },
        ],
      },
    ],
  ];
  const FPS = 10;
  const SECONDS = 4;
  const sample = (spec: ProgramSpec, segments: number) =>
    Array.from({ length: FPS * SECONDS + 1 }, (_, i) => {
      const t = Math.round((i * 1000) / FPS);
      return { t, frame: renderFrame(spec, t, {}, segments) };
    });
  const channel = (samples: { t: number; frame: Frame }[], ch: 'r' | 'g' | 'b') =>
    samples.map((s) => ({ t: s.t, v: lampLevels(s.frame)[ch] }));
  const worstChannel = (samples: { t: number; frame: Frame }[]) =>
    Math.max(...(['r', 'g', 'b'] as const).map((ch) => maxSwingsInWindow(channel(samples, ch))));

  test('the exact program from the re-review flashes 10 times a second on the 15-segment lamp', () => {
    for (const [, spec] of variants(15)) expect(worstChannel(sample(spec, 15))).toBe(10);
  });

  describe.each([7, 14, 15])('at %i segments', (segments) => {
    test.each(variants(segments))('%s: at or over FLASH_RULE unlimited; what the limiter admits keeps it', (_name, spec) => {
      const samples = sample(spec, segments);
      expect(worstChannel(samples)).toBeGreaterThanOrEqual(FLASH_RULE.maxSwings);

      const limiter = createFlashLimiter();
      const shown = samples.filter(({ t, frame: f }) => limiter.admit(f, t));
      for (const ch of ['r', 'g', 'b'] as const) {
        expect([ch, maxSwingsInWindow(channel(shown, ch))]).toEqual([ch, expect.any(Number)]);
        expect(maxSwingsInWindow(channel(shown, ch))).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
      }
      // the lamp still moves: at least a flash a second is let through
      expect(countSwings(channel(shown, 'r').map((s) => s.v))).toBeGreaterThanOrEqual(2 * SECONDS);
    });
  });

  test('a calm program is never touched: the 15-color mask on 7 or 14 segments goes through in full', () => {
    for (const segments of [7, 14]) {
      for (const [, spec] of variants(15)) {
        const limiter = createFlashLimiter();
        const samples = sample(spec, segments);
        expect(worstChannel(samples)).toBe(0);
        expect(samples.every(({ t, frame: f }) => limiter.admit(f, t))).toBe(true);
      }
    }
  });
});

describe('built-in programs never trip the limiter', () => {
  const animated = BUILTIN_PROGRAMS.filter((p) => p.kind === 'animated');
  const SECONDS = 60;

  test.each([7, 14, 15])('every animated built-in at default params, 60 s at its fps on %i segments: no frame rejected', (segments) => {
    expect(animated.length).toBeGreaterThan(0);
    for (const program of animated) {
      const fps = program.fps ?? 10;
      const params = defaultParamValues(program);
      const limiter = createFlashLimiter();
      let rejected = 0;
      for (let i = 0; i <= fps * SECONDS; i++) {
        const t = Math.round((i * 1000) / fps);
        if (!limiter.admit(renderFrame(program, t, params, segments), t)) rejected++;
      }
      expect([program.id, rejected]).toEqual([program.id, 0]);
    }
  });

  test.each([7, 14, 15])('every animated built-in at a 60 Hz send cadence (settings.maxFps 60), 30 s on %i segments: no frame rejected', (segments) => {
    const CADENCE = 60;
    for (const program of animated) {
      const params = defaultParamValues(program);
      const limiter = createFlashLimiter();
      let rejected = 0;
      for (let i = 0; i <= CADENCE * 30; i++) {
        const t = Math.round((i * 1000) / CADENCE);
        if (!limiter.admit(renderFrame(program, t, params, segments), t)) rejected++;
      }
      expect([program.id, rejected]).toEqual([program.id, 0]);
    }
  });
});

describe('lampLevelsOfState: the whole-lamp level the lamp state shows', () => {
  const base = { ...INITIAL_LAMP_STATE, on: true, brightness: 80, color: RED, kelvin: null, segments: null, scene: null, music: null };

  test('off is dark; segments ?? fill(color) scaled by brightness', () => {
    expect(lampLevelsOfState({ ...base, on: false }, 15)).toEqual({ r: 0, g: 0, b: 0 });
    expect(lampLevelsOfState(base, 15).r).toBeCloseTo(0.8, 10);
    const half = lampLevelsOfState({ ...base, segments: [...Array(5).fill(RED), ...Array(5).fill(BLACK)] }, 10);
    expect(half.r).toBeCloseTo(0.4, 10);
    expect(lampLevelsOfState({ ...base, color: null, segments: null }, 15)).toEqual({ r: 0, g: 0, b: 0 });
  });

  test('per-segment brightness scales each segment', () => {
    const dim = Array(15).fill(0);
    expect(lampLevelsOfState(base, 15, dim)).toEqual({ r: 0, g: 0, b: 0 });
    const halfDim = Array.from({ length: 15 }, (_, i) => (i < 5 ? 0 : 100));
    expect(lampLevelsOfState(base, 15, halfDim).r).toBeCloseTo((0.8 * 10) / 15, 10);
  });

  test('white is its kelvin RGB approximation when no segments are known', () => {
    const white = lampLevelsOfState({ ...base, color: null, kelvin: 4000, segments: null }, 15);
    const rgb = kelvinToRgb(4000);
    expect(white.r).toBeCloseTo((rgb.r / 255) * 0.8, 10);
    expect(white.b).toBeCloseTo((rgb.b / 255) * 0.8, 10);
  });

  test('a scene or music on the lamp is an opaque lit lamp: brightness/100 on every channel, dark when off', () => {
    expect(lampLevelsOfState({ ...base, color: null, segments: null, scene: { code: 22 } }, 15)).toEqual({ r: 0.8, g: 0.8, b: 0.8 });
    expect(lampLevelsOfState({ ...base, music: { mode: 1, sensitivity: 50 }, brightness: 30 }, 15)).toEqual({ r: 0.3, g: 0.3, b: 0.3 });
    expect(lampLevelsOfState({ ...base, on: false, scene: { code: 22 } }, 15)).toEqual({ r: 0, g: 0, b: 0 });
  });
});

describe('createFlashLimiter: levels, opaque looks and forced records', () => {
  test('admitLevels judges raw levels like admit judges frames; force records a blocked change', () => {
    const limiter = createFlashLimiter();
    for (let i = 0; i <= 6; i++) expect(limiter.admitLevels({ r: i % 2, g: 0, b: 0 }, i * 10)).toBe(true);
    expect(limiter.admitLevels({ r: 1, g: 0, b: 0 }, 70)).toBe(false); // a 7th swing
    expect(limiter.admitLevels({ r: 1, g: 0, b: 0 }, 70, true)).toBe(false); // forced: goes out, recorded, still over the rule
    expect(limiter.admitLevels({ r: 1, g: 0, b: 0 }, 80)).toBe(true); // no change since the forced one
    expect(limiter.admitLevels({ r: 0, g: 0, b: 0 }, 1015)).toBe(false); // 20..70 are still in the window: 6
    expect(limiter.admitLevels({ r: 0, g: 0, b: 0 }, 1025)).toBe(true);
  });

  test('admitOpaque: a change into or out of a scene is a swing (the entry, and one exit on the first value after it), on top of the physical run the look is a sample of', () => {
    const limiter = createFlashLimiter();
    expect(limiter.admitLevels({ r: 0.8, g: 0, b: 0 }, 0)).toBe(true);
    expect(limiter.admitOpaque(1, 10)).toBe(true); // the entry swing (1); 0.8 -> 1 is no move
    expect(limiter.wouldSwing({ r: 0.8, g: 1, b: 1 })).toBe(true); // out of a scene: a swing, whatever the level
    expect(limiter.admitLevels({ r: 0.8, g: 0, b: 0 }, 20)).toBe(true); // the exit (2), at nearly the same level
    for (let i = 0; i < 4; i++) expect(limiter.admitLevels({ r: i % 2 ? 0.8 : 0, g: 0, b: 0 }, 30 + i * 10)).toBe(true);
    // swings on red so far: entry (10), exit (20), 30, 40, 50, 60 = 6, the lamp at 0.8
    expect(limiter.admitOpaque(0.5, 70)).toBe(false);
    expect(limiter.admitLevels({ r: 0.8, g: 0, b: 0 }, 70)).toBe(true); // the level it already shows: no change
    expect(limiter.admitLevels({ r: 0, g: 0, b: 0 }, 70)).toBe(false); // a 7th swing
    expect(limiter.admitOpaque(0, 70, true)).toBe(false); // forced: the entry, and the 0.8 -> 0 swing it completes
    expect(limiter.admitLevels({ r: 0, g: 0, b: 0 }, 1015)).toBe(false); // the exit: 20..70 still inside (7)
    expect(limiter.admitLevels({ r: 0, g: 0, b: 0 }, 1075)).toBe(true); // the exit, once the window slid
    // a scene entered at the lamp's level is the entry swing; one entered at another level completes that move too
    const l2 = createFlashLimiter();
    expect(l2.admitLevels({ r: 1, g: 1, b: 1 }, 0)).toBe(true);
    for (let i = 1; i <= 5; i++) expect(l2.admitLevels({ r: 1 - (i % 2), g: 1 - (i % 2), b: 1 - (i % 2) }, i * 10)).toBe(true); // 5 swings, ending dark
    expect(l2.admitOpaque(0, 60)).toBe(true); // 6: the entry
    expect(l2.admitLevels({ r: 0, g: 0, b: 0 }, 70)).toBe(false); // the exit would be a 7th, even back at the same level
    const l3 = createFlashLimiter();
    expect(l3.admitLevels({ r: 1, g: 1, b: 1 }, 0)).toBe(true);
    for (let i = 1; i <= 3; i++) expect(l3.admitLevels({ r: 1 - (i % 2), g: 1 - (i % 2), b: 1 - (i % 2) }, i * 10)).toBe(true); // 3 swings, ending dark
    expect(l3.admitOpaque(1, 40)).toBe(true); // the entry (4) and the 0 -> 1 swing it completes (5)
    expect(l3.admitLevels({ r: 1, g: 1, b: 1 }, 50)).toBe(true); // the exit (6)
    expect(l3.admitLevels({ r: 0, g: 0, b: 0 }, 60)).toBe(false); // the 7th
    // two scenes in a row: one exit, after the last
    const l4 = createFlashLimiter();
    expect(l4.admitLevels({ r: 1, g: 1, b: 1 }, 0)).toBe(true);
    expect(l4.admitOpaque(1, 10)).toBe(true);
    expect(l4.admitOpaque(1, 20)).toBe(true);
    expect(l4.recorded(20)).toEqual({ r: 2, g: 2, b: 2 });
    expect(l4.admitLevels({ r: 1, g: 1, b: 1 }, 30)).toBe(true);
    expect(l4.recorded(30)).toEqual({ r: 3, g: 3, b: 3 });
  });

  test('wouldSwing tells whether levels would complete a swing on some channel, recording nothing', () => {
    const limiter = createFlashLimiter();
    expect(limiter.wouldSwing({ r: 0.8, g: 0, b: 0 })).toBe(false); // a first value is no swing
    expect(limiter.admitLevels({ r: 0.8, g: 0, b: 0 }, 0)).toBe(true);
    expect(limiter.wouldSwing({ r: 0, g: 0, b: 0 })).toBe(true);
    expect(limiter.wouldSwing({ r: 0.7, g: 0, b: 0 })).toBe(false); // under the threshold
    expect(limiter.wouldSwing({ r: 0.8, g: 0.3, b: 0 })).toBe(true); // on another channel
    expect(limiter.wouldSwing({ r: 0, g: 0, b: 0 })).toBe(true); // asking recorded nothing
    expect(limiter.admitOpaque(1, 10)).toBe(true);
    expect(limiter.wouldSwing({ r: 0.8, g: 1, b: 1 })).toBe(true); // anything out of a scene is a swing, even at its level
    expect(limiter.admitLevels({ r: 0.8, g: 1, b: 1 }, 20)).toBe(true); // the exit
    expect(limiter.wouldSwing({ r: 0.8, g: 1, b: 1 })).toBe(false); // and now the run goes on as the physical one
  });

  test('after an opaque look at full brightness a dark value is a swing (1 -> 0) and a rise after it another: nothing of the run is lost', () => {
    const limiter = createFlashLimiter();
    const L = (v: number) => ({ r: v, g: v, b: v });
    expect(limiter.admitLevels(L(1), 0)).toBe(true);
    expect(limiter.admitOpaque(1, 100)).toBe(true); // 1
    expect(limiter.wouldSwing(L(0))).toBe(true);
    expect(limiter.admitLevels(L(0), 200)).toBe(true); // 2 and 3: the exit, and 1 -> 0 across the look
    expect(limiter.wouldSwing(L(0.6))).toBe(true); // 0 -> 0.6 is a reversal of 0.6
    expect(limiter.wouldSwing(L(0.2))).toBe(false);
    const tail: boolean[] = [];
    for (const [v, t] of [
      [0.6, 300], // 4
      [0, 400], // 5
      [0.6, 500], // 6
      [0, 600], // a 7th: rejected
      [0.2, 700], // still a 7th (0.6 -> 0.2)
    ] as const) {
      tail.push(limiter.admitLevels(L(v), t));
    }
    expect(tail).toEqual([true, true, true, false, false]);
  });

  test('the run restarted after an opaque look keeps the opaque level: a small move out of it is not a swing until it reaches the threshold', () => {
    const limiter = createFlashLimiter();
    const L = (v: number) => ({ r: v, g: v, b: v });
    expect(limiter.admitLevels(L(0.3), 0)).toBe(true);
    expect(limiter.admitOpaque(0.3, 10)).toBe(true); // the scene at brightness 30: swing 1
    const admitted = (
      [
        [0.5, 100], // out of the scene: the exit swing (2); 0.3 -> 0.5 is no physical move of 0.25 yet
        [0.7, 1150], // 0.3 -> 0.7 completes here: swing 3 (an old limiter counted it at 100 and lost it)
        [0, 1250], // 4
        [0.7, 1350], // 5
        [0, 1450], // 6 (10 and 100 have left the window)
        [0.7, 1550], // 1150..1550: 5
        [0, 1650], // 6
        [0.7, 1750], // a 7th in (750, 1750]: rejected
      ] as const
    ).map(([v, t]) => limiter.admitLevels(L(v), t));
    expect(admitted).toEqual([true, true, true, true, true, true, true, false]);
    // the restarted run has the direction of the move out of the opaque level when that move is big enough
    const l2 = createFlashLimiter();
    expect(l2.admitOpaque(1, 0)).toBe(true); // the first sample
    expect(l2.admitLevels(L(0.5), 10)).toBe(true); // the exit; 1 -> 0.5: falling
    expect(l2.wouldSwing(L(0.3))).toBe(false); // still falling
    expect(l2.wouldSwing(L(0.74))).toBe(false); // a reversal under the threshold
    expect(l2.wouldSwing(L(0.75))).toBe(true);
  });

  test('an opaque look is a sample of the physical run, not a new run: a swing that spans the look is counted when it completes', () => {
    const limiter = createFlashLimiter();
    const L = (v: number) => ({ r: v, g: v, b: v });
    const admitted = (
      [
        [0, 0],
        ['opaque', 100], // the scene at brightness 20: the entry swing (1); 0 -> 0.2 is no move yet
        [0.2, 150], // the exit swing (2); no physical move either
        [0.44, 1200], // 0 -> 0.44 completes here (3): the run from 0 carried across the look
        [0, 1300], // 4
        [0.44, 1400], // 5
        [0, 1500], // 6 (100 and 150 have left the window)
        [0.44, 1600], // 1200..1600: 5
        [0, 1700], // 6
        [0.44, 1800], // a physical 7th in (800, 1800]: rejected
      ] as const
    ).map(([v, t]) => (v === 'opaque' ? limiter.admitOpaque(0.2, t) : limiter.admitLevels(L(v), t)));
    expect(admitted).toEqual([true, true, true, true, true, true, true, true, true, false]);
  });

  test('property (20 000 random sequences, opaque looks at 0 / 0.3 / 0.6 / 1): the history is the brute-force count and never short of a physical swing in any window; what is admitted never flashes more than the rule, physically', () => {
    const THRESHOLD = FLASH_RULE.threshold;
    /** An independent zigzag counter: the times at which a run of >= threshold between reversals completes. */
    const swingTimes = (vals: { t: number; v: number }[]): number[] => {
      const out: number[] = [];
      let started = false;
      let lo = 0;
      let hi = 0;
      let dir = 0;
      let ext = 0;
      const size = THRESHOLD - 1e-9;
      for (const { t, v } of vals) {
        if (!started) {
          started = true;
          lo = hi = ext = v;
          continue;
        }
        if (dir === 0) {
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
          if (v - lo >= size) {
            dir = 1;
            ext = v;
            out.push(t);
          } else if (hi - v >= size) {
            dir = -1;
            ext = v;
            out.push(t);
          }
          continue;
        }
        if (dir > 0 ? v >= ext : v <= ext) {
          ext = v;
          continue;
        }
        if (Math.abs(ext - v) >= size) {
          dir = -dir;
          ext = v;
          out.push(t);
        }
      }
      return out;
    };
    const inWindow = (times: number[], end: number) => times.filter((x) => x > end - FLASH_RULE.windowMs && x <= end).length;
    let seed = 11;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
    const OPAQUE_LEVELS = [0, 0.3, 0.6, 1] as const;
    let opaqueSequences = 0;
    for (let k = 0; k < 20_000; k++) {
      const kind = k % 4;
      const n = 30 + Math.floor(rnd() * 40);
      let t = 0;
      const events: { t: number; v: number; opaque: boolean }[] = [];
      for (let i = 0; i < n; i++) {
        t += pick([0, 20, 33, 50, 83, 100, 166, 167, 400, 1050]);
        const opaque = rnd() < (kind === 3 ? 0.4 : 0.15);
        const v =
          kind === 2 ? pick([0, 0.1, 0.2, 0.24, 0.3, 0.5, 0.55, 0.6, 0.7, 1]) : kind === 1 ? pick([0, 0.3, 0.5, 0.6, 0.7, 1]) : Math.round(rnd() * 20) / 20;
        events.push({ t, v: opaque ? pick(OPAQUE_LEVELS) : v, opaque });
        if (kind === 3 && opaque && rnd() < 0.3) {
          t += 10;
          events.push({ t, v: pick(OPAQUE_LEVELS), opaque: true });
        }
      }
      if (events.some((e) => e.opaque)) opaqueSequences++;
      // Counting only (a rule that never blocks): the history equals the brute force on the physical
      // levels plus one entry swing per opaque look, and is never short of a physical swing in any window.
      const counter = createFlashLimiter({ windowMs: 1e9, maxSwings: 1e9, threshold: THRESHOLD });
      const history: number[] = [];
      let before = 0;
      for (const e of events) {
        const levels = { r: e.v, g: e.v, b: e.v }; // one physical level: an opaque look sets every channel
        if (e.opaque) counter.admitOpaque(e.v, e.t);
        else counter.admitLevels(levels, e.t);
        const total = counter.recorded(e.t).r;
        for (let i = before; i < total; i++) history.push(e.t);
        before = total;
      }
      const physical = swingTimes(events);
      const exits: number[] = [];
      let pending = false;
      for (const e of events) {
        if (e.opaque) pending = true;
        else if (pending) {
          exits.push(e.t);
          pending = false;
        }
      }
      const expected = [...physical, ...events.filter((e) => e.opaque).map((e) => e.t), ...exits].sort((a, b) => a - b);
      expect(history).toEqual(expected);
      for (const end of physical) expect(inWindow(history, end)).toBeGreaterThanOrEqual(inWindow(physical, end));
      // Under the real rule: what the limiter admits never has more than maxSwings physical swings in any window.
      const judge = createFlashLimiter();
      const shown: { t: number; v: number }[] = [];
      for (const e of events) {
        const ok = e.opaque ? judge.admitOpaque(e.v, e.t) : judge.admitLevels({ r: e.v, g: e.v, b: e.v }, e.t);
        if (ok) shown.push(e);
      }
      const shownSwings = swingTimes(shown);
      for (const end of shownSwings) expect(inWindow(shownSwings, end)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
    }
    expect(opaqueSequences).toBeGreaterThan(15_000);
  });

  test('a brightness change inside a scene keeps the exit pending: leaving the look is counted exactly once, whatever happened inside it (round 10)', () => {
    // L = 1, the scene physically dark: [scene, brightness 95, brightness 100] x 4 at 100 ms. Each
    // brightness change stays in the scene (stillOpaque), so the exit is still owed when the look is left.
    const limiter = createFlashLimiter();
    const U = (v: number) => ({ r: v, g: v, b: v });
    expect(limiter.admitLevels(U(1), 0)).toBe(true);
    const physical: { t: number; v: number }[] = [{ t: 0, v: 1 }];
    const results: boolean[] = [];
    let t = 0;
    for (let c = 0; c < 4; c++) {
      t += 100;
      const inScene = limiter.admitOpaque(1, t);
      results.push(inScene);
      if (inScene) physical.push({ t, v: 0 });
      t += 100;
      // the brightness change: inside the scene when the lamp shows it (the service holds a scene step
      // that is not admitted, so the brightness step is then a plain change of a lit lamp)
      if (inScene) {
        expect(limiter.admitLevels(U(0.95), t, false, { stillOpaque: true })).toBe(true);
        physical.push({ t, v: 0 });
        expect(limiter.wouldSwing(U(1))).toBe(true); // the exit is still pending
      } else {
        expect(limiter.admitLevels(U(0.95), t)).toBe(true);
        physical.push({ t, v: 0.95 });
      }
      t += 100;
      expect(limiter.admitLevels(U(1), t)).toBe(true); // out of the scene: the exit (or nothing, when not in it)
      physical.push({ t, v: 1 });
      if (inScene) expect(limiter.recorded(t).r).toBe(2 * (c + 1)); // entry + exit per cycle, nothing for the change inside
    }
    expect(results).toEqual([true, true, true, false]); // 4 x (entry + exit) = 8 > 6: the 4th entry is held
    expect(maxSwingsInWindow(physical)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
  });

  test('a look left at a value that completes no swing: the exit stands for the real move out of the scene, which completes at the next value that differs, so it is counted with that value (round 10, brute-force sequence 21, channel b)', () => {
    // Fed levels (what the limiter judges) and real levels (what the lamp shows): V a value, O a scene at its
    // brightness L (real level unrelated), I a brightness change inside the dark scene (the lamp stays dark).
    const trace: [number, 'V' | 'O' | 'I', number, number][] = [
      [33, 'V', 0, 0], [66, 'V', 0.24, 0.24], [149, 'V', 0, 0], [169, 'V', 0.6, 0.6], [189, 'V', 0.5, 0.5],
      [355, 'V', 0.3, 0.3], [455, 'V', 0.3, 0.3], [488, 'V', 0, 0], [538, 'V', 0.5, 0.5],
      [638, 'O', 0, 0], [854, 'I', 0, 0], [1060, 'I', 0, 0], [1160, 'I', 1, 0], [1193, 'I', 1, 0],
      [1376, 'O', 0.3, 0], [1626, 'O', 0.3, 0.3], [1659, 'V', 0.24, 0.24], [1909, 'V', 0, 0],
      [2315, 'V', 1, 1], [2335, 'V', 0.24, 0.24], [2451, 'V', 0, 0], [2701, 'V', 1, 1], [2784, 'V', 0, 0],
      [2867, 'V', 1, 1], [2900, 'V', 0, 0],
    ];
    const limiter = createFlashLimiter();
    const U = (v: number) => ({ r: v, g: v, b: v });
    const physical: { t: number; v: number }[] = [];
    const admitted = trace.map(([t, kind, fed, real]) => {
      const ok = kind === 'O' ? limiter.admitOpaque(fed, t) : limiter.admitLevels(U(fed), t, false, kind === 'I' ? { stillOpaque: true } : undefined);
      if (ok) physical.push({ t, v: real });
      return ok;
    });
    // the real move out of the scene left at 1659 (0.3 -> 0.24, no swing) completes at 1909 (-> 0); six real
    // swings follow inside the same second: the last one must be held
    expect(admitted.slice(0, -1).every(Boolean)).toBe(true);
    expect(admitted[admitted.length - 1]).toBe(false);
    expect(maxSwingsInWindow(physical)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
  });

  test('property (20 000 sequences, >= 3 opaque looks per second, brightness changes inside them): what the limiter admits never has more than the rule allows physically, whether a scene shows its brightness or anything else; the history is never short of a physical swing', () => {
    const THRESHOLD = FLASH_RULE.threshold;
    const swingTimes = (vals: { t: number; v: number }[]): number[] => {
      const out: number[] = [];
      let started = false;
      let lo = 0;
      let hi = 0;
      let dir = 0;
      let ext = 0;
      const size = THRESHOLD - 1e-9;
      for (const { t, v } of vals) {
        if (!started) {
          started = true;
          lo = hi = ext = v;
          continue;
        }
        if (dir === 0) {
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
          if (v - lo >= size) {
            dir = 1;
            ext = v;
            out.push(t);
          } else if (hi - v >= size) {
            dir = -1;
            ext = v;
            out.push(t);
          }
          continue;
        }
        if (dir > 0 ? v >= ext : v <= ext) {
          ext = v;
          continue;
        }
        if (Math.abs(ext - v) >= size) {
          dir = -dir;
          ext = v;
          out.push(t);
        }
      }
      return out;
    };
    const inWindow = (times: number[], end: number) => times.filter((x) => x > end - FLASH_RULE.windowMs && x <= end).length;
    let seed = 99;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
    const LEVELS = [0, 0.3, 0.6, 1] as const;
    const CH = ['r', 'g', 'b'] as const;
    type Channel = (typeof CH)[number];
    /** opaque: a new scene; inside: a brightness change in the scene the lamp is showing (round 10). */
    type Event = { t: number; levels: Levels; opaque: boolean; inside: boolean; L: number };
    for (const model of ['brightness', 'unknown'] as const) {
      for (let k = 0; k < 10_000; k++) {
        let t = 0;
        const events: Event[] = [];
        const n = 30 + Math.floor(rnd() * 30);
        for (let i = 0; i < n; i++) {
          t += pick([20, 33, 50, 83, 100, 166, 250]);
          const inside = rnd() < 0.3; // a brightness step (inside the scene when the lamp shows one)
          const opaque = !inside && rnd() < 0.45; // >= 3 opaque looks per second on average
          const L = pick(LEVELS);
          // what the lamp really shows: the scene at its brightness, or (unknown model) anything per channel;
          // a brightness step's level is settled when it is admitted (it depends on the look the lamp shows then)
          const real = () => pick(LEVELS.filter((v) => v <= L)); // a scene is never brighter than its brightness
          const levels: Levels = opaque
            ? model === 'brightness'
              ? { r: L, g: L, b: L }
              : { r: real(), g: real(), b: real() }
            : inside
              ? { r: L, g: L, b: L }
              : { r: pick([0, 0.2, 0.3, 0.44, 0.5, 0.7, 1]), g: pick([0, 0.3, 0.6, 1]), b: pick([0, 0.24, 0.5, 1]) };
          events.push({ t, levels, opaque, inside, L });
        }
        const limiter = createFlashLimiter();
        // the same history without a window or a cap: the swings recorded so far, in all
        const total = createFlashLimiter({ ...FLASH_RULE, windowMs: Number.MAX_SAFE_INTEGER, maxSwings: Number.MAX_SAFE_INTEGER });
        const admitted: Event[] = [];
        /** The scene the lamp shows (the last admitted look), at its brightness and real levels. */
        let look: { L: number; levels: Levels } | null = null;
        const feed = (l: FlashLimiter, e: Event, stillOpaque: boolean) =>
          e.opaque ? l.admitOpaque(e.L, e.t) : l.admitLevels(e.inside ? { r: e.L, g: e.L, b: e.L } : e.levels, e.t, false, stillOpaque ? { stillOpaque } : undefined);
        for (const e of events) {
          const stillOpaque = e.inside && look !== null;
          if (feed(limiter, e, stillOpaque)) {
            if (e.inside && look) {
              // the scene at its new brightness: the brightness scales it (a scene is never brighter than its
              // brightness, so a part that was above it in the unknown model stays as it was)
              const was = look;
              const scale = (ch: Channel) => {
                const real = was.levels[ch];
                if (model === 'brightness') return e.L;
                return real <= was.L ? (was.L > 0 ? Math.min(1, (real / was.L) * e.L) : real) : real;
              };
              e.levels = { r: scale('r'), g: scale('g'), b: scale('b') };
            }
            look = e.opaque || (e.inside && look) ? { L: e.L, levels: e.levels } : null;
            admitted.push(e);
            feed(total, e, stillOpaque);
            // the history is never short of what the lamp physically showed so far, on any channel:
            // in every window when the scene shows its brightness; in all when it shows anything else
            // (the exit is recorded when the look is left, the physical swing completes at the next
            // value, so inside one window the two can be one apart)
            const recorded = limiter.recorded(e.t);
            const soFar = total.recorded(e.t);
            for (const ch of CH) {
              const physical = swingTimes(admitted.map((x) => ({ t: x.t, v: x.levels[ch] })));
              expect([model, k, ch, recorded[ch]]).toEqual([model, k, ch, expect.any(Number)]);
              if (model === 'brightness') expect(recorded[ch]).toBeGreaterThanOrEqual(inWindow(physical, e.t));
              expect(soFar[ch]).toBeGreaterThanOrEqual(physical.length);
            }
          }
        }
        for (const ch of CH) {
          const physical = swingTimes(admitted.map((x) => ({ t: x.t, v: x.levels[ch] })));
          for (const end of physical) expect([model, k, ch, inWindow(physical, end)]).toEqual([model, k, ch, expect.any(Number)]);
          for (const end of physical) expect(inWindow(physical, end)).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
        }
      }
    }
  }, 300_000);
});
