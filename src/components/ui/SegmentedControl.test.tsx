import { fireEvent, render, screen } from '@testing-library/react-native';

import { SegmentedControl } from './SegmentedControl';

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
});
