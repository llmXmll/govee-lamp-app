import { act, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { HubActivity } from '@/lib/hub/session';

import { ActivityToast, TOAST_EXIT_MS, TOAST_MS } from './ActivityToast';

const METRICS = { frame: { x: 0, y: 0, width: 393, height: 852 }, insets: { top: 59, left: 0, right: 0, bottom: 34 } };
const inApp = (node: ReactElement) => <SafeAreaProvider initialMetrics={METRICS}>{node}</SafeAreaProvider>;

let emit: (a: HubActivity) => void = () => undefined;
const subscribe = (fn: (a: HubActivity) => void) => {
  emit = fn;
  return () => {
    emit = () => undefined;
  };
};

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('ActivityToast', () => {
  it('shows "<who> <what>" for 3 seconds, then leaves', async () => {
    await render(inApp(<ActivityToast subscribe={subscribe} names={['Apurv', 'Rahul']} />));
    expect(screen.queryByTestId('activity-toast')).toBeNull();

    await act(async () => emit({ who: 'Rahul', what: 'played Blood Moon', at: 1 }));
    expect(screen.getByTestId('activity-toast')).toHaveTextContent('RRahul played Blood Moon');
    expect(screen.getByTestId('activity-toast').props.accessibilityLabel).toBe('Rahul played Blood Moon');

    await act(async () => jest.advanceTimersByTime(TOAST_MS - 1));
    expect(screen.getByTestId('activity-toast')).toBeOnTheScreen();
    await act(async () => jest.advanceTimersByTime(1 + TOAST_EXIT_MS));
    expect(screen.queryByTestId('activity-toast')).toBeNull();
  });

  it('a newer line replaces the one showing and gets its own 3 seconds', async () => {
    await render(inApp(<ActivityToast subscribe={subscribe} names={[]} />));
    await act(async () => emit({ who: 'Rahul', what: 'played Blood Moon', at: 1 }));
    await act(async () => jest.advanceTimersByTime(2000));
    await act(async () => emit({ who: 'Maya', what: 'turned the lamp off', at: 2 }));
    expect(screen.getByTestId('activity-toast').props.accessibilityLabel).toBe('Maya turned the lamp off');
    await act(async () => jest.advanceTimersByTime(2000));
    expect(screen.getByTestId('activity-toast')).toBeOnTheScreen();
    await act(async () => jest.advanceTimersByTime(1000 + TOAST_EXIT_MS));
    expect(screen.queryByTestId('activity-toast')).toBeNull();
  });
});
