import { createScrollPulse, inWindow } from './viewport';

describe('inWindow', () => {
  const win = { width: 400, height: 800 };
  it('is true for a rect on screen', () => {
    expect(inWindow({ x: 10, y: 100, width: 100, height: 100 }, win)).toBe(true);
  });
  it('is false for a rect far below or to the right', () => {
    expect(inWindow({ x: 10, y: 2000, width: 100, height: 100 }, win)).toBe(false);
    expect(inWindow({ x: 900, y: 100, width: 100, height: 100 }, win)).toBe(false);
  });
  it('counts a rect just outside the margin as on screen', () => {
    expect(inWindow({ x: 10, y: 850, width: 100, height: 100 }, win, 60)).toBe(true);
    expect(inWindow({ x: 10, y: -150, width: 100, height: 100 }, win, 60)).toBe(true);
  });
  it('is false for an unmeasured (zero-size) rect', () => {
    expect(inWindow({ x: 0, y: 0, width: 0, height: 0 }, win)).toBe(false);
  });
});

describe('createScrollPulse', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('notifies at once, then at most once per interval, with a trailing call', () => {
    const pulse = createScrollPulse(100);
    const cb = jest.fn();
    pulse.subscribe(cb);
    pulse.emit();
    expect(cb).toHaveBeenCalledTimes(1);
    pulse.emit();
    pulse.emit();
    expect(cb).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(100);
    expect(cb).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(500);
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it('stops notifying after unsubscribe, and a throwing listener does not stop the others', () => {
    const pulse = createScrollPulse(100);
    const bad = jest.fn(() => {
      throw new Error('boom');
    });
    const good = jest.fn();
    const off = pulse.subscribe(bad);
    pulse.subscribe(good);
    pulse.emit();
    expect(good).toHaveBeenCalledTimes(1);
    off();
    jest.advanceTimersByTime(100);
    pulse.emit();
    expect(bad).toHaveBeenCalledTimes(1);
    expect(good).toHaveBeenCalledTimes(2);
  });
});
