import type { RGB } from '../color';
import { lampLevels, maxSwingsInWindow } from '../engine/flash';
import { createFrameEaser, lerpFrame } from './easing';
import type { Frame } from './types';

const SEGMENTS = 7;

function solid(c: RGB, brightness = 100, kelvin?: number | null): Frame {
  return { colors: Array.from({ length: SEGMENTS }, () => ({ ...c })), brightness, kelvin };
}

const BLACK = solid({ r: 0, g: 0, b: 0 });
const WHITE = solid({ r: 255, g: 255, b: 255 });
const RED = solid({ r: 255, g: 0, b: 0 }, 50);

/** Deterministic PRNG (mulberry32) so the random pairs are the same on every run. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomFrame(rand: () => number, segments = SEGMENTS): Frame {
  const byte = () => Math.floor(rand() * 256);
  return {
    colors: Array.from({ length: segments }, () => ({ r: byte(), g: byte(), b: byte() })),
    brightness: 1 + Math.floor(rand() * 100),
  };
}

type Channel = 'r' | 'g' | 'b';
const CHANNELS: Channel[] = ['r', 'g', 'b'];

/** Every eased frame from `from` at t0 until the target arrives, stepping `stepMs`. */
function easedSeries(from: Frame, to: Frame, intervalMs: number, stepMs: number): Frame[] {
  const easer = createFrameEaser();
  easer.setTarget(from, 0);
  easer.next(0);
  easer.setTarget(from, intervalMs); // sets the interval
  easer.next(intervalMs);
  easer.setTarget(to, 2 * intervalMs);
  const out: Frame[] = [];
  for (let t = 2 * intervalMs + stepMs; t <= 3 * intervalMs + stepMs; t += stepMs) {
    const f = easer.next(t);
    if (f) out.push(f);
  }
  return out;
}

describe('createFrameEaser', () => {
  test('first setTarget then next() returns the target itself', () => {
    const easer = createFrameEaser();
    expect(easer.shown()).toBeNull();
    expect(easer.next(0)).toBeNull();
    easer.setTarget(RED, 1000);
    expect(easer.shown()).toEqual(RED);
    expect(easer.next(1000)).toEqual(RED);
    expect(easer.next(1033)).toBeNull();
    expect(easer.shown()).toEqual(RED);
  });

  test('targets 100 ms apart, next() every 50 ms: shown moves half way, then arrives; next() after arrival is null', () => {
    const easer = createFrameEaser();
    easer.setTarget(BLACK, 0);
    easer.next(0);
    easer.setTarget(BLACK, 100);
    easer.setTarget(WHITE, 200);
    const half = easer.next(250);
    expect(half).toEqual(solid({ r: 128, g: 128, b: 128 }));
    expect(easer.shown()).toEqual(half);
    expect(easer.next(300)).toEqual(WHITE);
    expect(easer.next(350)).toBeNull();
    expect(easer.next(400)).toBeNull();
    expect(easer.shown()).toEqual(WHITE);
  });

  test('a new target before arrival restarts from the current shown frame (no jump back)', () => {
    const easer = createFrameEaser();
    easer.setTarget(BLACK, 0);
    easer.next(0);
    easer.setTarget(BLACK, 100);
    easer.setTarget(WHITE, 200);
    const quarter = easer.next(225);
    expect(quarter?.colors[0].r).toBe(64);
    // the player's next frame comes early, before WHITE arrived
    easer.setTarget(RED, 250);
    expect(easer.shown()).toEqual(quarter);
    // the interval is now 50 ms: half way from quarter (64 grey, 100%) to RED (255/0/0, 50%)
    const mid = easer.next(275);
    expect(mid?.colors[0]).toEqual({ r: 160, g: 32, b: 32 });
    expect(mid?.brightness).toBe(75);
    expect(easer.next(300)).toEqual(RED);
    expect(easer.next(350)).toBeNull();
  });

  test('a lost send step never costs more than one eased step', () => {
    const easer = createFrameEaser();
    easer.setTarget(BLACK, 0);
    easer.next(0);
    easer.setTarget(BLACK, 100);
    easer.setTarget(WHITE, 200);
    const a = easer.next(220); // 20%
    const b = easer.next(260); // 60%: the 40% send was lost
    expect(a?.colors[0].r).toBe(51);
    expect(b?.colors[0].r).toBe(153);
  });

  test('brightness and every channel move monotonically; values stay integers 0-255 / 1-100', () => {
    const rand = prng(8);
    for (let n = 0; n < 50; n++) {
      const from = randomFrame(rand);
      const to = randomFrame(rand);
      const series = [from, ...easedSeries(from, to, 100, 7), to];
      for (let i = 1; i < series.length; i++) {
        const prev = series[i - 1];
        const cur = series[i];
        const dir = (a: number, b: number, c: number) => (c >= a ? b >= a && b <= c : b <= a && b >= c);
        expect(Number.isInteger(cur.brightness)).toBe(true);
        expect(cur.brightness).toBeGreaterThanOrEqual(1);
        expect(cur.brightness).toBeLessThanOrEqual(100);
        expect(dir(prev.brightness, cur.brightness, to.brightness)).toBe(true);
        cur.colors.forEach((c, s) => {
          for (const ch of CHANNELS) {
            expect(Number.isInteger(c[ch])).toBe(true);
            expect(c[ch]).toBeGreaterThanOrEqual(0);
            expect(c[ch]).toBeLessThanOrEqual(255);
            expect(dir(prev.colors[s][ch], c[ch], to.colors[s][ch])).toBe(true);
          }
        });
      }
    }
  });

  test('eased series adds no swing: for 200 random frame pairs, maxSwingsInWindow over [from, eased..., to] equals maxSwingsInWindow over [from, to]', () => {
    const rand = prng(2026);
    for (let n = 0; n < 200; n++) {
      const from = randomFrame(rand);
      const to = randomFrame(rand);
      const eased = easedSeries(from, to, 100, 33);
      expect(eased.length).toBeGreaterThan(1);
      const frames = [from, ...eased, to];
      for (const ch of CHANNELS) {
        const full = frames.map((f, i) => ({ t: i * 33, v: lampLevels(f)[ch] }));
        const ends = [
          { t: 0, v: lampLevels(from)[ch] },
          { t: (frames.length - 1) * 33, v: lampLevels(to)[ch] },
        ];
        expect(maxSwingsInWindow(full)).toBe(maxSwingsInWindow(ends));
      }
    }
  });

  test('a target equal to shown is not re-sent: next() is null', () => {
    const easer = createFrameEaser();
    easer.setTarget(RED, 0);
    easer.next(0);
    easer.setTarget(solid({ r: 255, g: 0, b: 0 }, 50), 100);
    expect(easer.next(100)).toBeNull();
    expect(easer.next(150)).toBeNull();
  });

  test('a target with a different colors.length replaces shown at once', () => {
    const easer = createFrameEaser();
    easer.setTarget(BLACK, 0);
    easer.next(0);
    easer.setTarget(BLACK, 100);
    const wide: Frame = { colors: Array.from({ length: 14 }, () => ({ r: 255, g: 255, b: 255 })), brightness: 100 };
    easer.setTarget(wide, 200);
    expect(easer.shown()).toEqual(wide);
    expect(easer.next(210)).toEqual(wide);
    expect(easer.next(260)).toBeNull();
  });

  test('the interval is clamped to 16-2000 ms', () => {
    const fast = createFrameEaser();
    fast.setTarget(BLACK, 0);
    fast.next(0);
    fast.setTarget(BLACK, 100);
    fast.setTarget(WHITE, 101); // 1 ms apart -> 16 ms
    expect(fast.next(109)?.colors[0].r).toBe(128);
    expect(fast.next(117)).toEqual(WHITE);

    const slow = createFrameEaser();
    slow.setTarget(BLACK, 0);
    slow.next(0);
    slow.setTarget(BLACK, 100);
    slow.setTarget(WHITE, 10100); // 10 s apart -> 2000 ms
    expect(slow.next(11100)?.colors[0].r).toBe(128);
    expect(slow.next(12100)).toEqual(WHITE);
  });

  test('the second target eases over the measured gap, not defaultIntervalMs', () => {
    const easer = createFrameEaser({ defaultIntervalMs: 200 });
    easer.setTarget(BLACK, 0);
    easer.next(0);
    easer.setTarget(WHITE, 50);
    expect(easer.next(75)?.colors[0].r).toBe(128);
    expect(easer.next(100)).toEqual(WHITE);
  });

  test('reset() forgets everything: the next target is shown at once', () => {
    const easer = createFrameEaser();
    easer.setTarget(BLACK, 0);
    easer.next(0);
    easer.setTarget(WHITE, 100);
    easer.reset();
    expect(easer.shown()).toBeNull();
    expect(easer.next(150)).toBeNull();
    easer.setTarget(RED, 200);
    expect(easer.next(200)).toEqual(RED);
  });
});

describe('lerpFrame', () => {
  test('lerpFrame(a, b, 1) keeps b.kelvin; lerpFrame(a, b, 0.5).kelvin is undefined', () => {
    const a = solid({ r: 0, g: 0, b: 0 }, 20, 2700);
    const b = solid({ r: 255, g: 255, b: 255 }, 100, 6500);
    expect(lerpFrame(a, b, 1)).toEqual(b);
    const mid = lerpFrame(a, b, 0.5);
    expect(mid.kelvin).toBeUndefined();
    expect(mid.brightness).toBe(60);
    expect(mid.colors[3]).toEqual({ r: 128, g: 128, b: 128 });
    expect(lerpFrame(a, b, 0)).toEqual({ colors: a.colors, brightness: a.brightness, kelvin: undefined });
  });

  test('t is clamped to 0..1', () => {
    expect(lerpFrame(BLACK, WHITE, 2)).toEqual(WHITE);
    expect(lerpFrame(BLACK, WHITE, -1).colors[0]).toEqual({ r: 0, g: 0, b: 0 });
  });
});
