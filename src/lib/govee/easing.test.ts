import type { RGB } from '../color';
import { createFlashLimiter, lampLevels, maxSwingsInWindow } from '../engine/flash';
import { createFrameEaser, lerpFrame, type FrameEaser } from './easing';
import type { Frame } from './types';

const SEGMENTS = 7;

function solid(c: RGB, brightness = 100, kelvin?: number | null): Frame {
  return { colors: Array.from({ length: SEGMENTS }, () => ({ ...c })), brightness, kelvin };
}
const grey = (v: number, brightness = 100) => solid({ r: v, g: v, b: v }, brightness);

const BLACK = solid({ r: 0, g: 0, b: 0 });
const WHITE = solid({ r: 255, g: 255, b: 255 });
const RED = solid({ r: 255, g: 0, b: 0 }, 50);

/** Deterministic PRNG (mulberry32) so random sequences are the same on every run. */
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

type Sent = { t: number; frame: Frame };

/** Calls next() every `stepMs` from `fromMs` to `toMs` inclusive; the frames it returned. */
function ticks(easer: FrameEaser, fromMs: number, toMs: number, stepMs: number): Sent[] {
  const out: Sent[] = [];
  for (let t = fromMs; t <= toMs + 1e-9; t += stepMs) {
    const frame = easer.next(t);
    if (frame) out.push({ t, frame });
  }
  return out;
}

/** The player hands over `from` at 0 and `intervalMs`, then `to`; the transport ticks every `stepMs` from 0. */
function easedSeries(from: Frame, to: Frame, intervalMs: number, stepMs: number): Frame[] {
  const easer = createFrameEaser();
  easer.setTarget(from, 0);
  ticks(easer, 0, intervalMs - stepMs, stepMs);
  easer.setTarget(from, intervalMs);
  ticks(easer, intervalMs, 2 * intervalMs - stepMs, stepMs);
  easer.setTarget(to, 2 * intervalMs);
  return ticks(easer, 2 * intervalMs, 3 * intervalMs + stepMs, stepMs).map((s) => s.frame);
}

const reds = (sent: Sent[]) => sent.map((s) => s.frame.colors[0].r);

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
    ticks(easer, 0, 50, 50);
    easer.setTarget(BLACK, 100);
    ticks(easer, 100, 150, 50);
    easer.setTarget(WHITE, 200);
    expect(easer.next(200)).toBeNull(); // nothing new yet: the lamp shows the line's start
    const half = easer.next(250);
    expect(half).toEqual(grey(128));
    expect(easer.shown()).toEqual(half);
    expect(easer.next(300)).toEqual(WHITE);
    expect(easer.next(350)).toBeNull();
    expect(easer.next(400)).toBeNull();
    expect(easer.shown()).toEqual(WHITE);
  });

  test('a new target before arrival restarts from the current shown frame (no jump back)', () => {
    const easer = createFrameEaser();
    easer.setTarget(BLACK, 0);
    ticks(easer, 0, 80, 20);
    easer.setTarget(BLACK, 100);
    ticks(easer, 100, 180, 20);
    easer.setTarget(WHITE, 200);
    expect(reds(ticks(easer, 200, 240, 20))).toEqual([51, 102]);
    // the player's next frame comes early, before WHITE arrived
    easer.setTarget(RED, 250);
    expect(easer.shown()).toEqual(grey(102));
    // the interval is now 50 ms: 20% of the way from (102 grey, 100%) to RED (255/0/0, 50%)
    const step = easer.next(260);
    expect(step?.colors[0]).toEqual({ r: 133, g: 82, b: 82 });
    expect(step?.brightness).toBe(90);
    expect(easer.next(280)?.colors[0]).toEqual({ r: 194, g: 41, b: 41 });
    expect(easer.next(300)).toEqual(RED);
    expect(easer.next(320)).toBeNull();
  });

  test('a lost send step never costs more than one eased step', () => {
    const easer = createFrameEaser();
    easer.setTarget(BLACK, 0);
    ticks(easer, 0, 80, 20);
    easer.setTarget(BLACK, 100);
    ticks(easer, 100, 180, 20);
    easer.setTarget(WHITE, 200);
    expect(easer.next(220)?.colors[0].r).toBe(51); // 20%
    expect(easer.next(260)?.colors[0].r).toBe(153); // 60%: the 40% send was lost
  });

  test('a late target never jumps: the lamp stays on the line and continues from where it is', () => {
    const easer = createFrameEaser();
    easer.setTarget(BLACK, 0);
    ticks(easer, 0, 80, 20);
    easer.setTarget(BLACK, 100);
    ticks(easer, 100, 180, 20);
    easer.setTarget(WHITE, 200);
    expect(reds(ticks(easer, 200, 340, 20))).toEqual([51, 102, 153, 204, 255]); // arrived at 300, then held
    easer.setTarget(grey(55), 350); // the player's frame came 50 ms late (interval 150 ms)
    expect(reds(ticks(easer, 360, 520, 20))).toEqual([242, 215, 188, 162, 135, 108, 82, 55]);
  });

  test('brightness and every channel move monotonically; values stay integers 0-255 / 1-100', () => {
    const rand = prng(8);
    for (let n = 0; n < 50; n++) {
      const from = randomFrame(rand);
      const to = randomFrame(rand);
      const eased = easedSeries(from, to, 100, 7);
      expect(eased.length).toBeGreaterThan(10);
      const series = [from, ...eased, to];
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

  describe('the sent stream obeys the flash rule when `admit` is a limiter on what is sent', () => {
    /**
     * A 0/255 strobe at 10 Hz saturates the player's limiter (it admits exactly 6 swings per second);
     * the transport ticks at 30 Hz with 0-25 ms jitter and sends what next() returns.
     */
    function strobe(seed: number, admit?: (frame: Frame, tMs: number) => boolean) {
      const rand = prng(seed);
      const playerLimiter = createFlashLimiter();
      const easer = createFrameEaser(admit ? { admit } : {});
      const events: { t: number; kind: 'player' | 'send'; i: number }[] = [];
      for (let i = 0; i < 100; i++) events.push({ t: i * 100, kind: 'player', i });
      for (let k = 0; k < 300; k++) events.push({ t: 1 + (k * 1000) / 30 + rand() * 25, kind: 'send', i: k });
      events.sort((a, b) => a.t - b.t);
      const admitted: Sent[] = [];
      const sent: Sent[] = [];
      for (const e of events) {
        if (e.kind === 'player') {
          const frame = grey(e.i % 2 ? 255 : 0);
          if (playerLimiter.admit(frame, e.t)) {
            admitted.push({ t: e.t, frame });
            easer.setTarget(frame, e.t);
          }
        } else {
          const frame = easer.next(e.t);
          if (frame) sent.push({ t: e.t, frame });
        }
      }
      const swings = (s: Sent[]) =>
        Math.max(...CHANNELS.map((ch) => maxSwingsInWindow(s.map((x) => ({ t: x.t, v: lampLevels(x.frame)[ch] })))));
      return { admitted: swings(admitted), sent: swings(sent), sentFrames: sent };
    }

    test('without the predicate the eased stream can exceed the 6 swings the player admitted', () => {
      const worst = Math.max(...Array.from({ length: 20 }, (_, s) => strobe(s + 1).sent));
      expect(worst).toBeGreaterThan(6);
    });

    test('a saturating strobe, eased at the send cadence with jitter, sends at most 6 swings per second', () => {
      for (let seed = 1; seed <= 20; seed++) {
        const sentLimiter = createFlashLimiter();
        const { admitted, sent, sentFrames } = strobe(seed, (frame, t) => sentLimiter.admit(frame, t));
        expect(admitted).toBe(6);
        expect(sent).toBeLessThanOrEqual(6);
        expect(sent).toBeGreaterThanOrEqual(5); // still flashing near the rule's rate, not jammed
        // with ~3 jittered sends per 100 ms target a glide reaches u 0.67-0.92 before the next target
        const levels = sentFrames.map((s) => s.frame.colors[0].r);
        expect(Math.max(...levels) - Math.min(...levels)).toBeGreaterThanOrEqual(128);
      }
    });

    test('a held frame leaves shown() as it is and the line goes on at the next tick', () => {
      let allow = true;
      const easer = createFrameEaser({ admit: () => allow });
      easer.setTarget(BLACK, 0);
      ticks(easer, 0, 80, 20);
      easer.setTarget(BLACK, 100);
      ticks(easer, 100, 180, 20);
      easer.setTarget(WHITE, 200);
      expect(easer.next(220)?.colors[0].r).toBe(51);
      allow = false;
      expect(easer.next(240)).toBeNull();
      expect(easer.shown()).toEqual(grey(51));
      allow = true;
      expect(easer.next(260)?.colors[0].r).toBe(153);
      expect(easer.next(300)).toEqual(WHITE);
    });
  });

  test('a target equal to shown is not re-sent: next() is null', () => {
    const easer = createFrameEaser();
    easer.setTarget(RED, 0);
    easer.next(0);
    easer.setTarget(solid({ r: 255, g: 0, b: 0 }, 50), 100);
    expect(easer.next(100)).toBeNull();
    expect(easer.next(150)).toBeNull();
  });

  test('identical targets every tick keep the line: next() at a 5 ms phase arrives within one interval', () => {
    const I = 1000 / 30;
    const easer = createFrameEaser();
    easer.setTarget(grey(0, 20), 0);
    expect(easer.next(5)).toEqual(grey(0, 20));
    const sent: Sent[] = [];
    for (let i = 1; i <= 90; i++) {
      easer.setTarget(grey(255, 100), i * I); // the player re-sends the same frame every tick
      const frame = easer.next(i * I + 5);
      if (frame) sent.push({ t: i * I + 5, frame });
    }
    expect(sent).toHaveLength(1);
    expect(sent[0].t).toBeLessThanOrEqual(2 * I);
    expect(sent[0].frame).toEqual(grey(255, 100));
    expect(easer.shown()).toEqual(grey(255, 100));
  });

  test('a repeated target does not restart a glide in progress', () => {
    const easer = createFrameEaser();
    easer.setTarget(BLACK, 0);
    ticks(easer, 0, 80, 20);
    easer.setTarget(BLACK, 100);
    ticks(easer, 100, 180, 20);
    easer.setTarget(WHITE, 200);
    expect(easer.next(220)?.colors[0].r).toBe(51);
    easer.setTarget(solid({ r: 255, g: 255, b: 255 }), 230); // the same target again
    expect(reds(ticks(easer, 240, 320, 20))).toEqual([102, 153, 204, 255]);
  });

  test('targets not more than 1.5 send periods apart pass through: nothing to smooth at equal cadence', () => {
    const I = 1000 / 30;
    const easer = createFrameEaser();
    const rand = prng(3);
    easer.setTarget(grey(0), 0);
    easer.next(5);
    const targets: Frame[] = [];
    for (let i = 1; i <= 30; i++) {
      const target = grey(Math.floor(rand() * 256));
      targets.push(target);
      easer.setTarget(target, i * I);
      expect(easer.next(i * I + 5)).toEqual(target);
    }
    // ... and a slower player (3 send periods) is eased again
    easer.setTarget(grey(0), 31 * I);
    ticks(easer, 31 * I + 5, 33 * I + 5, I);
    easer.setTarget(grey(255), 34 * I);
    expect(reds(ticks(easer, 34 * I + 5, 37 * I + 5, I))).toEqual([13, 98, 183, 255]);
  });

  describe('sendIntervalMs replaces the inferred send period', () => {
    test('with sendIntervalMs 50 and targets every 100 ms, easing engages (an intermediate frame)', () => {
      const easer = createFrameEaser({ sendIntervalMs: 50 });
      easer.setTarget(BLACK, 0);
      easer.next(0);
      easer.setTarget(BLACK, 100);
      easer.setTarget(WHITE, 200);
      // no steady ticks happened: inference alone would see a 250 ms period and pass the target through
      expect(easer.next(250)).toEqual(grey(128));
      expect(easer.next(300)).toEqual(WHITE);
    });

    test('with sendIntervalMs 50 and targets every 50 ms, the target passes through', () => {
      const easer = createFrameEaser({ sendIntervalMs: 50 });
      easer.setTarget(BLACK, 0);
      easer.next(0);
      easer.setTarget(BLACK, 50);
      easer.setTarget(WHITE, 100);
      // the first tick after the target: inference knows no period yet and would ease (u 0.1)
      expect(easer.next(105)).toEqual(WHITE);
      expect(easer.next(150)).toBeNull();
    });

    test('a fresh look does not disturb a given send interval', () => {
      const easer = createFrameEaser({ sendIntervalMs: 50 });
      easer.setTarget(BLACK, 0);
      easer.next(0);
      easer.setTarget(RED, 5000); // fresh
      expect(easer.next(5000)).toEqual(RED);
      easer.setTarget(WHITE, 5050); // 50 ms interval at a 50 ms send period: pass-through at once
      expect(easer.next(5055)).toEqual(WHITE);
    });
  });

  test('a target with a different colors.length replaces shown at once', () => {
    const easer = createFrameEaser();
    easer.setTarget(BLACK, 0);
    ticks(easer, 0, 80, 20);
    easer.setTarget(BLACK, 100);
    const wide: Frame = { colors: Array.from({ length: 14 }, () => ({ r: 255, g: 255, b: 255 })), brightness: 100 };
    easer.setTarget(wide, 120);
    expect(easer.shown()).toEqual(BLACK); // until it is sent
    expect(easer.next(130)).toEqual(wide);
    expect(easer.shown()).toEqual(wide);
    expect(easer.next(150)).toBeNull();
  });

  describe('a target after a gap above max(4 x defaultIntervalMs, 250 ms) is fresh: shown at once', () => {
    test('a static look tapped 1.5 s after the last one does not glide in', () => {
      const easer = createFrameEaser();
      easer.setTarget(BLACK, 0);
      ticks(easer, 0, 1480, 20);
      easer.setTarget(RED, 1500);
      expect(easer.shown()).toEqual(BLACK); // until it is sent
      expect(easer.next(1500)).toEqual(RED);
      expect(easer.shown()).toEqual(RED);
      expect(easer.next(1520)).toBeNull();
    });

    test('Play after a 5 s pause shows the first frame at once and eases from there', () => {
      const I = 1000 / 30;
      const easer = createFrameEaser();
      easer.setTarget(WHITE, 0);
      ticks(easer, 0, 60, 20);
      easer.setTarget(grey(0), 5000);
      expect(easer.next(5005)).toEqual(grey(0));
      ticks(easer, 5005 + I, 5005 + 2 * I, I);
      easer.setTarget(grey(90), 5000 + 3 * I); // a 10 Hz program
      expect(reds(ticks(easer, 5005 + 3 * I, 5005 + 6 * I, I))).toEqual([5, 34, 64, 90]);
    });

    test('a fresh target that admit refuses was never sent: shown() stays, the next target eases from it', () => {
      let allow = true;
      const easer = createFrameEaser({ admit: () => allow, sendIntervalMs: 10 });
      easer.setTarget(BLACK, 0);
      expect(easer.next(0)).toEqual(BLACK);
      allow = false;
      easer.setTarget(WHITE, 5000); // fresh, refused
      expect(easer.next(5000)).toBeNull();
      expect(easer.shown()).toEqual(BLACK);
      allow = true;
      easer.setTarget(grey(99), 5033); // eases from black over 33 ms, not from the unsent white
      expect(easer.next(5044)).toEqual(grey(33));
      expect(easer.next(5055)).toEqual(grey(66));
      expect(easer.next(5066)).toEqual(grey(99));
    });

    test('a gap just under the bound still eases over it (clamped to 2000 ms with a 600 ms default)', () => {
      const easer = createFrameEaser({ defaultIntervalMs: 600 }); // bound 2400 ms
      easer.setTarget(BLACK, 0);
      ticks(easer, 0, 2000, 100);
      easer.setTarget(WHITE, 2200);
      expect(reds(ticks(easer, 2300, 4300, 100))).toEqual([13, 26, 38, 51, 64, 77, 89, 102, 115, 128, 140, 153, 166, 179, 191, 204, 217, 230, 242, 255]);
      easer.setTarget(BLACK, 4700); // 2500 ms later: fresh
      expect(easer.next(4700)).toEqual(BLACK);
    });
  });

  test('the interval is clamped to at least 16 ms', () => {
    const easer = createFrameEaser();
    easer.setTarget(BLACK, 0);
    ticks(easer, 0, 96, 8);
    easer.setTarget(BLACK, 100);
    easer.setTarget(WHITE, 101); // 1 ms apart -> 16 ms
    expect(reds(ticks(easer, 104, 128, 8))).toEqual([48, 175, 255]);
  });

  test('the second target eases over the measured gap, not defaultIntervalMs', () => {
    const easer = createFrameEaser({ defaultIntervalMs: 200 });
    easer.setTarget(BLACK, 0);
    ticks(easer, 0, 50, 25);
    easer.setTarget(WHITE, 50);
    expect(easer.next(75)?.colors[0].r).toBe(128);
    expect(easer.next(100)).toEqual(WHITE);
  });

  test('next() before the target time sends nothing (the start is already shown)', () => {
    const easer = createFrameEaser();
    easer.setTarget(BLACK, 0);
    ticks(easer, 0, 80, 20);
    easer.setTarget(BLACK, 100);
    ticks(easer, 100, 180, 20);
    easer.setTarget(WHITE, 200);
    expect(easer.next(190)).toBeNull();
    expect(easer.next(200)).toBeNull();
    expect(easer.next(220)?.colors[0].r).toBe(51);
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
