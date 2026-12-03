import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text, View } from 'react-native';

import { scrollPulse } from '@/lib/viewport';

import { useInViewport } from './useInViewport';

let rect = { x: 0, y: 0, width: 100, height: 100 };

function Probe() {
  const { ref, inView, onLayout } = useInViewport();
  return (
    <View
      testID="probe"
      ref={(node) => {
        if (node) (node as unknown as { measureInWindow: unknown }).measureInWindow = (cb: (x: number, y: number, w: number, h: number) => void) => cb(rect.x, rect.y, rect.width, rect.height);
        ref.current = node;
      }}
      onLayout={onLayout}>
      <Text>{inView ? 'in' : 'out'}</Text>
    </View>
  );
}

describe('useInViewport', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('starts on screen, follows layout and scroll pulses, and ignores unmeasured rects', async () => {
    await render(<Probe />);
    expect(screen.getByText('in')).toBeOnTheScreen();

    rect = { x: 0, y: 5000, width: 100, height: 100 };
    await act(async () => fireEvent(screen.getByTestId('probe'), 'layout', { nativeEvent: { layout: {} } }));
    expect(screen.getByText('out')).toBeOnTheScreen();

    rect = { x: 0, y: 0, width: 0, height: 0 };
    await act(async () => {
      jest.advanceTimersByTime(1000);
      scrollPulse.emit();
    });
    expect(screen.getByText('out')).toBeOnTheScreen();

    rect = { x: 0, y: 200, width: 100, height: 100 };
    await act(async () => {
      jest.advanceTimersByTime(1000);
      scrollPulse.emit();
    });
    expect(screen.getByText('in')).toBeOnTheScreen();
  });
});
