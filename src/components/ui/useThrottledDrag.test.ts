import { act, renderHook } from '@testing-library/react-native';

import { useThrottledDrag } from './useThrottledDrag';

const same = (a: number, b: number) => a === b;

describe('useThrottledDrag', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const advance = async (ms: number) => {
    await act(async () => {
      jest.advanceTimersByTime(ms);
    });
  };
  const setup = async () => {
    const onChange = jest.fn();
    const onChangeEnd = jest.fn();
    const { result } = await renderHook(() => useThrottledDrag<number>(onChange, onChangeEnd, same));
    return { onChange, onChangeEnd, drag: result.current };
  };

  it('reports the first value at once, then at most one per 50 ms, and ends once with the final value', async () => {
    const { onChange, onChangeEnd, drag } = await setup();
    drag.change(1);
    await advance(0);
    expect(onChange.mock.calls).toEqual([[1]]);
    await advance(10);
    drag.change(2);
    drag.change(3);
    drag.end(4);
    await advance(30);
    expect(onChange.mock.calls).toEqual([[1]]);
    await advance(20);
    expect(onChange.mock.calls).toEqual([[1], [4]]);
    expect(onChangeEnd.mock.calls).toEqual([[4]]);
  });

  it('new drag while the previous end is pending: the previous drag still gets its last onChange, then its end', async () => {
    const { onChange, onChangeEnd, drag } = await setup();
    drag.change(1); // drag A starts: reported at once
    await advance(10);
    drag.end(2); // drag A lifts inside the window: 2 waits for it
    await advance(10);
    drag.change(5); // drag B starts before A's end went out
    await advance(100);
    expect(onChange.mock.calls).toEqual([[1], [2], [5]]);
    expect(onChangeEnd.mock.calls).toEqual([[2]]);
  });
});
