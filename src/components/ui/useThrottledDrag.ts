import { useEffect, useRef, useState } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

/** A drag reports to JS at most this often (ms): the lamp takes about 20 commands a second. */
export const DRAG_REPORT_MS = 50;

export type ThrottledDrag<T> = {
  /** Worklet: the drag reached a new value. */
  change: (value: T) => void;
  /** Worklet: the drag is over (released, cancelled or a tap); `value` is its exact final value. */
  end: (value: T) => void;
};

/**
 * Carries a drag from the UI thread to JS (docs/DESIGN.md §1). `onChange` runs at most every 50 ms:
 * the first value at once, then the newest one when the window closes. `end` makes `onChangeEnd` run
 * exactly once with the exact final value, right after a last `onChange` with that value (still
 * respecting the window), so `onChange` alone also ends on the final value. Values that are `same`
 * as the last one reported are skipped. `same` must be a worklet.
 */
export function useThrottledDrag<T>(
  onChange: (value: T) => void,
  onChangeEnd: ((value: T) => void) | undefined,
  same: (a: T, b: T) => boolean,
): ThrottledDrag<T> {
  const callbacks = useRef({ onChange, onChangeEnd });
  useEffect(() => {
    callbacks.current = { onChange, onChangeEnd };
  });
  const [{ changeOnJS, endOnJS }] = useState(() => ({
    changeOnJS: (value: T) => callbacks.current.onChange(value),
    endOnJS: (value: T) => callbacks.current.onChangeEnd?.(value),
  }));

  /** When `onChange` last ran (performance.now(), the clock of the UI thread's timers). */
  const lastAt = useSharedValue(-DRAG_REPORT_MS);
  /** The value `onChange` last got in this drag (null once a drag has ended). */
  const sent = useSharedValue<{ value: T } | null>(null);
  /** The newest value, waiting for the window to close. */
  const pending = useSharedValue<{ value: T } | null>(null);
  /** The final value of a drag that is over, waiting for its last `onChange`. */
  const ending = useSharedValue<{ value: T } | null>(null);
  /** Id of the trailing timer that may flush; flushing early makes a waiting timer stale. */
  const timerId = useSharedValue(0);
  const timerSet = useSharedValue(false);

  const flush = () => {
    'worklet';
    timerSet.set(false);
    timerId.set(timerId.get() + 1);
    const next = pending.get();
    if (next) {
      pending.set(null);
      sent.set(next);
      lastAt.set(performance.now());
      scheduleOnRN(changeOnJS, next.value);
    }
    const final = ending.get();
    if (final) {
      ending.set(null);
      sent.set(null);
      scheduleOnRN(endOnJS, final.value);
    }
  };
  const flushIfCurrent = (id: number) => {
    'worklet';
    if (id === timerId.get()) flush();
  };
  /** Flushes now if the window is open, else once it closes. */
  const deliver = () => {
    'worklet';
    const wait = pending.get() ? lastAt.get() + DRAG_REPORT_MS - performance.now() : 0;
    if (wait <= 0) {
      flush();
    } else if (!timerSet.get()) {
      timerSet.set(true);
      const id = timerId.get();
      setTimeout(() => flushIfCurrent(id), wait);
    }
  };
  const queue = (value: T) => {
    'worklet';
    const last = sent.get();
    pending.set(last && same(last.value, value) ? null : { value });
  };

  return {
    change: (value: T) => {
      'worklet';
      // A new drag while the previous one still waits for its last report: send that drag's last
      // onChange and its end now (`pending` still holds its final value).
      if (ending.get()) flush();
      queue(value);
      deliver();
    },
    end: (value: T) => {
      'worklet';
      queue(value);
      ending.set({ value });
      deliver();
    },
  };
}
