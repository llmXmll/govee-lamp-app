/**
 * Flash measurement: whole-lamp light per channel, and swings (big changes between reversals).
 */
import type { RGB } from '../color';
import type { Frame } from '../govee/types';
import { BUILTIN_PROGRAMS } from './builtins';
import { kelvinToRgb } from '../color';
import { INITIAL_LAMP_STATE } from '../lamp/service';
import { FLASH_RULE, countSwings, createFlashLimiter, lampLevels, lampLevelsOfState, maxSwingsInWindow } from './flash';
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

  test('admitOpaque is a full swing on every channel and makes the next output a swing too', () => {
    const limiter = createFlashLimiter();
    expect(limiter.admitLevels({ r: 0.8, g: 0, b: 0 }, 0)).toBe(true);
    expect(limiter.admitOpaque(1, 10)).toBe(true);
    expect(limiter.admitLevels({ r: 0.8, g: 0, b: 0 }, 20)).toBe(true); // back from a scene: a change, whatever the level
    for (let i = 0; i < 4; i++) expect(limiter.admitLevels({ r: i % 2 ? 0.8 : 0, g: 0, b: 0 }, 30 + i * 10)).toBe(true);
    // swings so far: opaque (10), 20, 30, 40, 50, 60 = 6
    expect(limiter.admitOpaque(1, 70)).toBe(false);
    expect(limiter.admitLevels({ r: 0.8, g: 0, b: 0 }, 70)).toBe(true); // the level it already shows: no change
    expect(limiter.admitLevels({ r: 0, g: 0, b: 0 }, 70)).toBe(false); // a 7th swing
    expect(limiter.admitOpaque(1, 70, true)).toBe(false); // forced
    expect(limiter.admitLevels({ r: 0.8, g: 0, b: 0 }, 1015)).toBe(false); // 20..70 still inside
    expect(limiter.admitLevels({ r: 0.8, g: 0, b: 0 }, 1075)).toBe(true);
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
    expect(limiter.wouldSwing({ r: 0.8, g: 0, b: 0 })).toBe(true); // anything after an opaque look
  });

  test('after an opaque look the next level is a full swing and starts a fresh run there: a dark value then a rise are two swings', () => {
    const limiter = createFlashLimiter();
    const L = (v: number) => ({ r: v, g: v, b: v });
    expect(limiter.admitLevels(L(1), 0)).toBe(true);
    expect(limiter.admitOpaque(1, 100)).toBe(true); // 1
    expect(limiter.wouldSwing(L(0))).toBe(true);
    expect(limiter.admitLevels(L(0), 200)).toBe(true); // 2: dark after the opaque look
    expect(limiter.wouldSwing(L(0.6))).toBe(true); // 0 -> 0.6 is a rise of 0.6, not the tail of an infinite run
    expect(limiter.wouldSwing(L(0.2))).toBe(false);
    const tail: boolean[] = [];
    for (const [v, t] of [
      [0.6, 300], // 3
      [0, 400], // 4
      [0.6, 500], // 5
      [0, 600], // 6
      [0.6, 700], // a 7th: rejected
    ] as const) {
      tail.push(limiter.admitLevels(L(v), t));
    }
    expect(tail).toEqual([true, true, true, true, false]);
  });

  test('the run restarted after an opaque look keeps the opaque level: a small move out of it is not a swing until it reaches the threshold', () => {
    const limiter = createFlashLimiter();
    const L = (v: number) => ({ r: v, g: v, b: v });
    expect(limiter.admitLevels(L(0.3), 0)).toBe(true);
    expect(limiter.admitOpaque(0.3, 10)).toBe(true); // the scene at brightness 30: swing 1
    const admitted = (
      [
        [0.5, 100], // out of the scene: swing 2 (the entry/exit rule), but 0.3 -> 0.5 is no move of 0.25 yet
        [0.7, 1150], // 0.3 -> 0.7 completes here: swing 3 (an old limiter counted it at 100 and lost it)
        [0, 1250], // 4
        [0.7, 1350], // 5
        [0, 1450], // 6 (10 and 100 have left the window)
        [0.7, 1550], // 1150..1550: 5 in the window
        [0, 1650], // 6
        [0.7, 1750], // a 7th in (750, 1750]: rejected
      ] as const
    ).map(([v, t]) => limiter.admitLevels(L(v), t));
    expect(admitted).toEqual([true, true, true, true, true, true, true, false]);
    // the restarted run has the direction of the move out of the opaque level when that move is big enough
    const l2 = createFlashLimiter();
    expect(l2.admitOpaque(1, 0)).toBe(true);
    expect(l2.admitLevels(L(0.5), 10)).toBe(true); // 1 -> 0.5: falling
    expect(l2.wouldSwing(L(0.3))).toBe(false); // still falling
    expect(l2.wouldSwing(L(0.74))).toBe(false); // a reversal under the threshold
    expect(l2.wouldSwing(L(0.75))).toBe(true);
  });

  test('property: the limiter counts exactly the reversals a brute-force count finds, opaque looks included, and never fewer than the lamp physically shows', () => {
    const THRESHOLD = FLASH_RULE.threshold;
    type Sample = number | { opaque: number };
    /** An independent reversal counter: runs of >= threshold between reversals; an opaque look is one swing and the next value another, starting a fresh run. */
    const bruteForce = (samples: Sample[]): number => {
      let count = 0;
      let unknown = false;
      let seen = false;
      let low = 0;
      let high = 0;
      let direction = 0;
      let extreme = 0;
      for (const sample of samples) {
        if (typeof sample !== 'number') {
          count++;
          unknown = true;
          extreme = sample.opaque;
          continue;
        }
        const v = sample;
        if (unknown) {
          // the swing in and out of the opaque look; the run goes on from the opaque level
          count++;
          unknown = false;
          seen = true;
          low = Math.min(extreme, v);
          high = Math.max(extreme, v);
          direction = v - extreme >= THRESHOLD - 1e-9 ? 1 : extreme - v >= THRESHOLD - 1e-9 ? -1 : 0;
          extreme = v;
          continue;
        }
        if (!seen) {
          seen = true;
          low = high = extreme = v;
          continue;
        }
        if (direction === 0) {
          low = Math.min(low, v);
          high = Math.max(high, v);
          if (v - low >= THRESHOLD - 1e-9) direction = 1;
          else if (high - v >= THRESHOLD - 1e-9) direction = -1;
          if (direction !== 0) count++;
          extreme = v;
          continue;
        }
        if (direction > 0 ? v >= extreme : v <= extreme) {
          extreme = v;
        } else if (Math.abs(extreme - v) >= THRESHOLD - 1e-9) {
          count++;
          direction = -direction;
          extreme = v;
        }
      }
      return count;
    };
    /** The same count as the lamp physically shows it: an opaque look is a lamp at brightness/100. */
    const physical = (samples: Sample[]) => bruteForce(samples.map((x) => (typeof x === 'number' ? x : x.opaque)));
    /** The times at which the physical reversal count grows (for per-window counts). */
    const physicalTimes = (samples: Sample[], times: number[]) => {
      const out: number[] = [];
      for (let i = 1; i <= samples.length; i++) if (physical(samples.slice(0, i)) > physical(samples.slice(0, i - 1))) out.push(times[i - 1]);
      return out;
    };
    const maxInWindow = (times: number[]) => Math.max(0, ...times.map((t) => times.filter((x) => x <= t && t - x < FLASH_RULE.windowMs).length));
    const OPAQUE_LEVELS = [0, 0.3, 0.6, 1];
    let seed = 2024;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let round = 0; round < 400; round++) {
      const samples: Sample[] = [];
      const n = 5 + Math.floor(rnd() * 40);
      const times: number[] = [];
      let t = 0;
      for (let i = 0; i < n; i++) {
        samples.push(rnd() < 0.15 ? { opaque: OPAQUE_LEVELS[Math.floor(rnd() * OPAQUE_LEVELS.length)] } : Math.round(rnd() * 10) / 10);
        t += [0, 20, 50, 100, 167, 250][Math.floor(rnd() * 6)];
        times.push(t);
      }
      const limiter = createFlashLimiter({ windowMs: 1e9, maxSwings: 1e9, threshold: THRESHOLD }); // a rule that never blocks: counting only
      let counted = 0;
      const history: number[] = []; // the times of the swings the limiter believes in
      samples.forEach((sample, i) => {
        if (typeof sample !== 'number') {
          limiter.admitOpaque(sample.opaque, times[i]);
          counted++;
          history.push(times[i]);
          return;
        }
        const levels = { r: sample, g: sample, b: sample };
        if (limiter.wouldSwing(levels)) {
          counted++;
          history.push(times[i]);
        }
        limiter.admitLevels(levels, times[i]);
      });
      expect([round, counted]).toEqual([round, bruteForce(samples)]);
      if (samples.every((x) => typeof x === 'number')) expect(counted).toBe(countSwings(samples as number[]));
      // Against the lamp as it physically is (an opaque look at brightness/100): the history is never
      // short of a swing, in any window (a swing is never counted before it completes); over the whole
      // sequence the surplus is at most the entry and the exit counted for each opaque look.
      const real = physicalTimes(samples, times);
      for (const tEnd of times) {
        const inWindow = (list: number[]) => list.filter((x) => x <= tEnd && tEnd - x < FLASH_RULE.windowMs).length;
        expect(inWindow(history)).toBeGreaterThanOrEqual(inWindow(real));
      }
      const opaques = samples.filter((x) => typeof x !== 'number').length;
      expect(counted).toBeLessThanOrEqual(real.length + 2 * opaques);
      // And under the real rule, what the limiter admits never flashes more than the rule allows, physically.
      const judge = createFlashLimiter();
      const shown: Sample[] = [];
      const shownAt: number[] = [];
      samples.forEach((sample, i) => {
        const ok = typeof sample !== 'number' ? judge.admitOpaque(sample.opaque, times[i]) : judge.admitLevels({ r: sample, g: sample, b: sample }, times[i]);
        if (ok) {
          shown.push(sample);
          shownAt.push(times[i]);
        }
      });
      expect(maxInWindow(physicalTimes(shown, shownAt))).toBeLessThanOrEqual(FLASH_RULE.maxSwings);
    }
  });
});
