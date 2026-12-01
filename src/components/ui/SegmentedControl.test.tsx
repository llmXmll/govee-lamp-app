import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import { haptic } from '@/lib/haptics';

import { SegmentedControl } from './SegmentedControl';

jest.mock('@/lib/haptics', () => ({ haptic: jest.fn() }));

/**
 * Reanimated's current animated style of an element. Jest runs Reanimated's native test helper;
 * TypeScript resolves the web stub (which takes no argument), hence the cast.
 */
const getAnimatedStyle = Reanimated.getAnimatedStyle as unknown as (element: { props: Record<string, unknown> }) => {
  transform?: Record<string, number>[];
};

const translateXOf = (element: { props: Record<string, unknown> }) => {
  const transform = getAnimatedStyle(element).transform ?? [];
  return transform.find((t) => 'translateX' in t)?.translateX;
};

type Tab = 'segments' | 'effects' | 'scenes';

const options: { value: Tab; label: string; icon?: string }[] = [
  { value: 'segments', label: 'Segments' },
  { value: 'effects', label: 'Effects', icon: '✨' },
  { value: 'scenes', label: 'Scenes' },
];

describe('SegmentedControl', () => {
  it('pressing an option calls onChange with its value', async () => {
    const onChange = jest.fn();
    await render(<SegmentedControl testID="tab" options={options} value="segments" onChange={onChange} />);
    await fireEvent.press(screen.getByTestId('tab-effects'));
    expect(onChange).toHaveBeenCalledWith('effects');
  });

  it('marks only the selected option as selected', async () => {
    await render(<SegmentedControl testID="tab" options={options} value="scenes" onChange={jest.fn()} />);
    expect(screen.getByTestId('tab-scenes')).toBeSelected();
    expect(screen.getByTestId('tab-segments')).not.toBeSelected();
    expect(screen.getByTestId('tab-effects')).not.toBeSelected();
  });

  it('shows each label as a button, with its icon', async () => {
    await render(<SegmentedControl options={options} value="segments" onChange={jest.fn()} />);
    expect(screen.getAllByRole('button')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Effects' })).toBeOnTheScreen();
    expect(screen.getByText('✨')).toBeOnTheScreen();
  });

  it('ticks (selection haptic) only when the choice changes', async () => {
    jest.mocked(haptic).mockClear();
    await render(<SegmentedControl testID="tab" options={options} value="segments" onChange={jest.fn()} />);
    await fireEvent.press(screen.getByTestId('tab-segments'));
    expect(haptic).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('tab-effects'));
    expect(jest.mocked(haptic).mock.calls).toEqual([['selection']]);
  });

  it('on web is a tablist of tabs, the selected one marked', async () => {
    const os = jest.replaceProperty(Platform, 'OS', 'web');
    try {
      await render(<SegmentedControl testID="tab" options={options} value="effects" onChange={jest.fn()} />);
      expect(screen.getByTestId('tab')).toHaveProp('role', 'tablist');
      expect(screen.getAllByRole('tab')).toHaveLength(3);
      expect(screen.getByRole('tab', { name: 'Effects' })).toBeSelected();
      expect(screen.getByRole('tab', { name: 'Scenes' })).not.toBeSelected();
    } finally {
      os.restore();
    }
  });

  it('slides one thumb under the selected option (equal widths, 4 pt inset and gaps)', async () => {
    jest.useFakeTimers();
    try {
      await render(<SegmentedControl testID="tab" options={options} value="scenes" onChange={jest.fn()} />);
      await fireEvent.layout(screen.getByTestId('tab'), { width: 320, height: 52 });
      // (320 - 2 hairline borders - 2 * 4 inset - 2 * 4 gap) / 3 per option; "scenes" is the third.
      const width = (320 - 2 * StyleSheet.hairlineWidth - 16) / 3;
      await act(async () => {
        jest.advanceTimersByTime(16); // one frame: the first placement does not animate
      });
      const thumb = screen.getByTestId('tab-thumb');
      expect(thumb).toHaveStyle({ width });
      expect(translateXOf(thumb)).toBeCloseTo(2 * (width + 4));

      await screen.rerender(<SegmentedControl testID="tab" options={options} value="segments" onChange={jest.fn()} />);
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      expect(translateXOf(screen.getByTestId('tab-thumb'))).toBeCloseTo(0);
    } finally {
      jest.useRealTimers();
    }
  });
});
