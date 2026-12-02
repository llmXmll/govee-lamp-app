import { act, renderHook } from '@testing-library/react-native';

import { findBuiltin } from '@/lib/engine/builtins';
import { monotonicNow } from '@/lib/engine/flash';

import { useLoopProgress } from './useLoopProgress';

const rainbow = findBuiltin('builtin-rainbow-flow')!;

describe('useLoopProgress', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('is null until a start, then moves along the 10 s loop as time passes', async () => {
    const idle = await renderHook(() => useLoopProgress(rainbow, null));
    expect(idle.result.current).toBeNull();
    const startedAt = monotonicNow();
    const { result } = await renderHook(() => useLoopProgress(rainbow, startedAt));
    const first = result.current!;
    await act(async () => {
      jest.advanceTimersByTime(2500);
    });
    expect(result.current! - first).toBeCloseTo(0.25, 1);
  });
});
