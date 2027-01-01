/** @jest-environment node */
import { createHolds, createHoldTimer, HOLD_MS } from './hold';

describe('createHolds', () => {
  test('remaining is the time left in the hold after the call settled; 0 while pending (no polling) and when free', async () => {
    let t = 0;
    const holds = createHolds<'a'>(() => t);
    expect(holds.remaining('a')).toBe(0);
    let resolve!: () => void;
    const done = holds.track('a', new Promise<void>((r) => (resolve = r)));
    expect(holds.held('a')).toBe(true);
    expect(holds.remaining('a')).toBe(0);
    resolve();
    await done;
    t += 100;
    expect(holds.remaining('a')).toBe(HOLD_MS - 100);
    t += HOLD_MS;
    expect(holds.remaining('a')).toBe(0);
  });
});

describe('createHoldTimer', () => {
  test('a timer that fires early (still held) reschedules for the time left, then runs once', () => {
    let t = 0;
    const timers: { fn: () => void; ms: number }[] = [];
    let left = HOLD_MS;
    const fn = jest.fn();
    const timer = createHoldTimer(() => Math.max(0, left - t), fn, { setTimer: (f, ms) => timers.push({ fn: f, ms }), clearTimer: () => {} });
    timer.schedule();
    expect(timers[0].ms).toBe(HOLD_MS);
    // the platform fires 1 ms early: still held
    t = HOLD_MS - 1;
    timers[0].fn();
    expect(fn).not.toHaveBeenCalled();
    expect(timers[1].ms).toBe(1);
    t = HOLD_MS;
    timers[1].fn();
    expect(fn).toHaveBeenCalledTimes(1);
    left = 0;
  });

  test('schedule replaces the pending timer and dispose clears it', () => {
    const cleared: unknown[] = [];
    let id = 0;
    const fn = jest.fn();
    const timer = createHoldTimer(() => 0, fn, { setTimer: () => ++id, clearTimer: (h) => cleared.push(h) });
    timer.schedule();
    timer.schedule();
    expect(cleared).toEqual([1]);
    timer.dispose();
    expect(cleared).toEqual([1, 2]);
    timer.schedule();
    expect(id).toBe(2);
  });
});
