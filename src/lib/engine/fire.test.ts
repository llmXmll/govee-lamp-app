/**
 * The flame model (fire.ts) and the fire effect on the renderer: deterministic per seed, correlated
 * along the lamp, bounded heat, reach that follows `height`, clamped params, flash-safe at any
 * speed, and cheap.
 */
import { FLASH_RULE, lampLevels, maxSwingsInWindow } from './flash';
import { FLAME_CLOCK, blackbody, flameHeat, type FlameParams } from './fire';
import { luminance, rgbToHsv } from '../color';
import { FIRE_COLLECTION } from './fireCollection';
import { defaultParamValues } from './normalize';
import type { ProgramSpec } from './program';
import { renderFrame } from './render';

/** The Ember Glow example the removed AI prompt carried: a gradient under a fire with its own palette. */
const EMBER_GLOW = {
  name: 'Ember Glow',
  description: 'Warm embers flickering up from the bottom.',
  kind: 'animated',
  layers: [
    { effect: 'gradient', colors: ['#300800', '#a02800'] },
    { effect: 'fire', colors: ['#ff3000', '#ff7a00', '#ffc040'], speed: '$speed', intensity: 60, blend: 'max' },
  ],
  params: [{ key: 'speed', label: 'Flicker', type: 'number', default: 40, min: 10, max: 80 }],
};

const base: FlameParams = { intensity: 0.6, height: 0.7, ember: 0.4, seed: 7 };

function heats(p: FlameParams, m: number, time: number): number[] {
  const out = new Float64Array(m);
  flameHeat(p, m, time, out);
  return Array.from(out);
}

function fireProgram(layer: Record<string, unknown>): ProgramSpec {
  return { name: 'f', kind: 'animated', layers: [{ effect: 'fire', colors: [], ...layer }] } as ProgramSpec;
}

describe('flameHeat', () => {
  test('is deterministic per seed, and different seeds burn differently', () => {
    for (const t of [0, 1234, 60_000]) {
      expect(heats(base, 15, t)).toEqual(heats({ ...base }, 15, t));
      expect(heats(base, 15, t)).not.toEqual(heats({ ...base, seed: 8 }, 15, t));
    }
  });

  test('heat stays within 0..1 for any params in range, at 7, 14 and 15 segments', () => {
    for (const m of [7, 14, 15]) {
      for (const intensity of [0, 0.5, 1]) {
        for (const height of [0, 0.5, 1]) {
          for (const ember of [0, 1]) {
            for (let t = 0; t < 30_000; t += 97) {
              for (const h of heats({ intensity, height, ember, seed: 3 }, m, t)) {
                expect(h).toBeGreaterThanOrEqual(0);
                expect(h).toBeLessThanOrEqual(1);
              }
            }
          }
        }
      }
    }
  });

  test('neighbouring segments flicker together: their changes correlate far above independent noise', () => {
    // correlation of frame-to-frame heat changes between segment i and i + 1, over the lively part
    const m = 15;
    const prev = heats(base, m, 0);
    const sum = { xy: 0, xx: 0, yy: 0 };
    let shuffled = { xy: 0, xx: 0, yy: 0 };
    let far = { xy: 0, xx: 0, yy: 0 };
    for (let t = 100; t < 60_000; t += 100) {
      const cur = heats(base, m, t);
      for (let i = 2; i < 8; i++) {
        const dx = cur[i] - prev[i];
        const dy = cur[i + 1] - prev[i + 1];
        sum.xy += dx * dy;
        sum.xx += dx * dx;
        sum.yy += dy * dy;
      }
      // a segment against the heat of the far end of the column (barely related)
      const dx = cur[2] - prev[2];
      const dy = cur[9] - prev[9];
      far = { xy: far.xy + dx * dy, xx: far.xx + dx * dx, yy: far.yy + dy * dy };
      shuffled = far;
      for (let i = 0; i < m; i++) prev[i] = cur[i];
    }
    const corr = (s: typeof sum) => s.xy / Math.sqrt(s.xx * s.yy);
    // independent noise would sit near 0; segments far apart share only the envelope
    expect(corr(sum)).toBeGreaterThan(0.5);
    expect(corr(sum)).toBeGreaterThan(corr(shuffled) + 0.2);
  });

  test('tips reach `height`: a taller flame lights more of the lamp, a short one never the top', () => {
    const topLit = (height: number): number => {
      let top = -1;
      for (let t = 0; t < 60_000; t += 50) {
        const h = heats({ ...base, height, ember: 0 }, 15, t);
        for (let i = 14; i > top; i--) if (h[i] > 0.02) top = Math.max(top, i);
      }
      return top;
    };
    expect(topLit(1)).toBe(14);
    expect(topLit(0.6)).toBeGreaterThan(topLit(0.2));
    expect(topLit(0.2)).toBeLessThan(10); // reach 5.4 segments, tips lick up to half a column above it
    expect(topLit(0.2)).toBeGreaterThanOrEqual(2);
  });

  test('embers keep the base lit: with ember the lowest segment never goes dark', () => {
    let min = 1;
    for (let t = 0; t < 60_000; t += 50) min = Math.min(min, heats({ ...base, ember: 1 }, 15, t)[0]);
    expect(min).toBeGreaterThan(0.3);
  });

  test('the base is hotter than the tips over time, and the flame breathes (flares and lulls)', () => {
    let bottom = 0;
    let top = 0;
    const totals: number[] = [];
    for (let t = 0; t < 60_000; t += 100) {
      const h = heats(base, 15, t);
      bottom += h[0] + h[1];
      top += h[13] + h[14];
      totals.push(h.reduce((a, b) => a + b, 0));
    }
    expect(bottom).toBeGreaterThan(top * 3);
    expect(Math.max(...totals)).toBeGreaterThan(Math.min(...totals) * 1.5);
  });

  test('params outside 0..1 are clamped (NaN counts as 0)', () => {
    expect(heats({ intensity: 5, height: 9, ember: 2, seed: 1 }, 15, 500)).toEqual(
      heats({ intensity: 1, height: 1, ember: 1, seed: 1 }, 15, 500),
    );
    expect(heats({ intensity: -1, height: NaN, ember: -3, seed: 1 }, 15, 500)).toEqual(
      heats({ intensity: 0, height: 0, ember: 0, seed: 1 }, 15, 500),
    );
  });
});

describe('blackbody', () => {
  test('runs ember red -> orange -> pale yellow, brighter with heat, hue within 0-45 degrees', () => {
    let lastSum = -1;
    for (let h = 0.02; h <= 1; h += 0.02) {
      const c = blackbody(h);
      const { h: hue } = rgbToHsv({ r: Math.round(c.r), g: Math.round(c.g), b: Math.round(c.b) });
      expect(hue).toBeGreaterThanOrEqual(0);
      expect(hue).toBeLessThanOrEqual(45);
      expect(c.r + c.g + c.b).toBeGreaterThan(lastSum);
      lastSum = c.r + c.g + c.b;
    }
    expect(blackbody(0)).toEqual({ r: 0, g: 0, b: 0 });
    const tip = blackbody(1);
    expect(tip.r).toBe(255);
    expect(tip.g).toBeGreaterThan(150);
    expect(tip.b).toBeGreaterThan(60);
    const ember = blackbody(0.15);
    expect(ember.g / ember.r).toBeLessThan(0.3);
    expect(ember.b).toBe(0);
  });
});

describe('fire effect in the renderer', () => {
  test('renders 7, 14 and 15 segments, deterministic, and height defaults to intensity', () => {
    for (const m of [7, 14, 15]) {
      const f = renderFrame(fireProgram({ seed: 4 }), 2500, {}, m);
      expect(f.colors).toHaveLength(m);
      expect(f).toEqual(renderFrame(fireProgram({ seed: 4 }), 2500, {}, m));
    }
    expect(renderFrame(fireProgram({ intensity: 90 }), 1000, {}, 15)).toEqual(
      renderFrame(fireProgram({ intensity: 90, height: 90 }), 1000, {}, 15),
    );
    expect(renderFrame(fireProgram({ intensity: 90, height: 20 }), 1000, {}, 15)).not.toEqual(
      renderFrame(fireProgram({ intensity: 90 }), 1000, {}, 15),
    );
  });

  test('speed above the flash cap burns like the cap (speed 100 = speed 70)', () => {
    for (const t of [0, 777, 4321]) {
      expect(renderFrame(fireProgram({ speed: 100 }), t, {}, 15)).toEqual(renderFrame(fireProgram({ speed: 70 }), t, {}, 15));
    }
    expect(renderFrame(fireProgram({ speed: 50 }), 4321, {}, 15)).not.toEqual(renderFrame(fireProgram({ speed: 70 }), 4321, {}, 15));
  });

  (process.env.CI ? test.skip : test)('a frame costs little: 15 segments well under 2 ms here (plain node measures about 0.01 ms; skipped on CI)', () => {
    const p = fireProgram({ seed: 9 });
    for (let t = 0; t < 500; t++) renderFrame(p, t, {}, 15); // warm up
    // the best of several batches: jest's transformed build and a loaded machine must not fail this
    let best = Infinity;
    for (let batch = 0; batch < 5; batch++) {
      const start = performance.now();
      for (let t = 0; t < 400; t++) renderFrame(p, t * 7 + batch, {}, 15);
      best = Math.min(best, (performance.now() - start) / 400);
    }
    expect(best).toBeLessThan(2);
  });

  test.each([7, 14, 15])(
    'flash safety on %i segments: at most 3 swings a second, whole lamp and per segment, sampled at 33/50/100 ms over 60 s, across the param range',
    (count) => {
      const setups = [
        { speed: 100, intensity: 100, height: 100, ember: 0, seed: 1 },
        { speed: 100, intensity: 100, height: 100, ember: 100, seed: 2 },
        { speed: 100, intensity: 100, height: 40, ember: 50, seed: 3 },
        { speed: 80, intensity: 60, height: 65, ember: 45, seed: 7 },
        { speed: 100, intensity: 0, height: 100, ember: 0, seed: 4 },
        { speed: 100, intensity: 100, height: 0, ember: 0, seed: 5 },
        { speed: 100, intensity: 100, height: 100, ember: 0, seed: 1979, colors: ['#000000', '#ffffff'] },
      ];
      const failures: string[] = [];
      for (const setup of setups) {
        const p = fireProgram(setup);
        for (const step of [33, 50, 100]) {
          const lamp: { t: number; r: number; g: number; b: number }[] = [];
          const single = Array.from({ length: count }, () => [] as typeof lamp);
          for (let t = 0; t <= 60_000; t += step) {
            const frame = renderFrame(p, t, {}, count);
            lamp.push({ t, ...lampLevels(frame) });
            frame.colors.forEach((c, i) => single[i].push({ t, ...lampLevels({ colors: [c], brightness: 100 }) }));
          }
          const worst = (samples: typeof lamp) =>
            Math.max(
              ...(['r', 'g', 'b'] as const).map((ch) =>
                maxSwingsInWindow(samples.map((s) => ({ t: s.t, v: s[ch] })), FLASH_RULE.windowMs, FLASH_RULE.threshold),
              ),
            );
          if (worst(lamp) > 3) failures.push(`${JSON.stringify(setup)} @${step}ms lamp ${worst(lamp)}`);
          single.forEach((s, i) => {
            if (worst(s) > 3) failures.push(`${JSON.stringify(setup)} @${step}ms segment ${i} ${worst(s)}`);
          });
        }
      }
      expect(failures).toEqual([]);
    },
    60_000,
  );
});

describe('fix round 1', () => {
  const sample = (p: ProgramSpec, count: number, step: number, params = {}) => {
    const frames = [];
    for (let t = 0; t <= 60_000; t += step) frames.push(renderFrame(p, t, params, count));
    return frames;
  };
  const worstSwings = (levels: { t: number; r: number; g: number; b: number }[]) =>
    Math.max(
      ...(['r', 'g', 'b'] as const).map((ch) =>
        maxSwingsInWindow(levels.map((s) => ({ t: s.t, v: s[ch] })), FLASH_RULE.windowMs, FLASH_RULE.threshold),
      ),
    );

  test.each([1, 7, 14, 15])(
    'a fire with its own palette (Ember Glow) keeps its brightness fall-off on %i segments: flame from the bottom, flash-safe at speed 100',
    (count) => {
      const p = { ...EMBER_GLOW, layers: [EMBER_GLOW.layers[1]] } as unknown as ProgramSpec;
      const fast = sample(p, count, 33, { speed: 100 });
      const lamp = fast.map((f, i) => ({ t: i * 33, ...lampLevels(f) }));
      expect(worstSwings(lamp)).toBeLessThanOrEqual(3);
      for (let i = 0; i < count; i++) {
        expect(worstSwings(fast.map((f, k) => ({ t: k * 33, ...lampLevels({ colors: [f.colors[i]], brightness: 100 }) })))).toBeLessThanOrEqual(3);
      }
      if (count < 7) return;
      const frames = sample(p, count, 100);
      let lit = 0;
      let bottom = 0;
      let top = 0;
      let gaps = 0;
      for (const f of frames) {
        const on = f.colors.map((c) => luminance(c) > 0.08);
        lit += on.filter(Boolean).length / count;
        bottom += f.colors.slice(0, 2).reduce((a, c) => a + c.r + c.g + c.b, 0);
        top += f.colors.slice(-2).reduce((a, c) => a + c.r + c.g + c.b, 0);
        for (let i = 1; i < count; i++) if (on[i] && !on[i - 1]) gaps++;
      }
      expect(lit / frames.length).toBeLessThan(0.8);
      expect(bottom).toBeGreaterThan(top * 3);
      // a tip may pinch off now and then (a detached lick), but not as a habit
      expect(gaps / frames.length).toBeLessThan(0.03);
    },
  );

  test('colour range: Campfire\'s lit segments span ember red to pale amber, and the coals are red most of the time', () => {
    const p = FIRE_COLLECTION[1];
    const frames = sample(p, 15, 100, defaultParamValues(p));
    let lo = 360;
    let hi = 0;
    let redBase = 0;
    for (const f of frames) {
      f.colors.forEach((c, i) => {
        if (luminance(c) <= 0.08) return;
        const { h } = rgbToHsv(c);
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      });
      if (rgbToHsv(f.colors[0]).h < 18 && rgbToHsv(f.colors[1]).h < 18) redBase++;
    }
    expect(lo).toBeLessThanOrEqual(12);
    expect(hi).toBeGreaterThanOrEqual(30);
    expect(redBase / frames.length).toBeGreaterThanOrEqual(0.3);
  });

  test('the coals are steadier than the tips: the base moves less than the upper column over time', () => {
    const p: FlameParams = { intensity: 1, height: 1, ember: 0, seed: 7 };
    const sd = (i: number) => {
      const v: number[] = [];
      for (let t = 0; t < 60_000; t += 100) v.push(heats(p, 15, t)[i]);
      const mean = v.reduce((a, b) => a + b, 0) / v.length;
      return Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
    };
    expect(sd(0)).toBeLessThan(sd(7) * 0.7);
  });

  test('soft knee: heat never reaches 1 and the base never sits flat through a flare', () => {
    const p: FlameParams = { intensity: 1, height: 1, ember: 0, seed: 7 };
    let max = 0;
    let run = 0;
    let longest = 0;
    let last = -1;
    for (let t = 0; t < 60_000; t += 33) {
      const h = heats(p, 15, t);
      max = Math.max(max, ...h);
      run = h[0] === last ? run + 1 : 1;
      longest = Math.max(longest, run);
      last = h[0];
    }
    expect(max).toBeLessThan(1);
    expect(longest).toBeLessThan(5);
  });

  test('the wide tongues change slower than they rise (a feature climbs before the shape moves on)', () => {
    expect(FLAME_CLOCK.shapeChangeMs).toBe(3000);
    expect(FLAME_CLOCK.shapeChangeMs).toBeGreaterThan(FLAME_CLOCK.shapeRiseMs * FLAME_CLOCK.shapeWavelength);
  });
});
