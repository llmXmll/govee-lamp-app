import { fireEvent, render, screen } from '@testing-library/react-native';

import { Colors } from '@/constants/theme';

import { ProbeRow } from './ProbeRow';

describe('ProbeRow', () => {
  it('renders title, subtitle and result', async () => {
    await render(<ProbeRow id="frameRate" title="Frame rate ceiling" subtitle="Govee app: ~15 fps" status="ok" result="42 fps · no drops" testID="lab-row-frameRate" />);
    expect(screen.getByText('Frame rate ceiling')).toBeOnTheScreen();
    expect(screen.getByText('Govee app: ~15 fps')).toBeOnTheScreen();
    expect(screen.getByText('42 fps · no drops')).toHaveStyle({ color: Colors.text });
    expect(screen.getByTestId('lab-row-frameRate-dot')).toHaveStyle({ backgroundColor: Colors.text }); // passed is white: no green dots
    expect(screen.queryByTestId('lab-row-frameRate-note')).toBeNull();
  });

  it('a waiting row shows its result dim and a faint dot', async () => {
    await render(<ProbeRow id="streaming" title="Streaming" status="wait" result="DreamView: supported" testID="lab-row-streaming" />);
    expect(screen.getByText('DreamView: supported')).toHaveStyle({ color: Colors.textDim });
    expect(screen.getByTestId('lab-row-streaming-dot')).toHaveStyle({ backgroundColor: Colors.textFaint });
  });

  it('warn is amber, fail is the red accent, each with its reason under the row; skipped is dim', async () => {
    await render(
      <>
        <ProbeRow id="scenes" title="Scenes & music" status="warn" result="9 scenes" note="Rainbow did not play." testID="a" />
        <ProbeRow id="latency" title="Latency" status="fail" result="No answer" testID="b" />
        <ProbeRow id="white" title="Warm white" status="skipped" result="Not tested" testID="c" />
      </>,
    );
    expect(screen.getByTestId('a-dot')).toHaveStyle({ backgroundColor: Colors.warning });
    expect(screen.getByTestId('a-note')).toHaveTextContent('Rainbow did not play.');
    expect(screen.queryByTestId('b-note')).toBeNull();
    expect(screen.getByTestId('b-dot')).toHaveStyle({ backgroundColor: Colors.accent });
    expect(screen.getByText('Not tested')).toHaveStyle({ color: Colors.textDim });
  });

  it('a running row shows the live step', async () => {
    await render(<ProbeRow id="frameRate" title="Frame rate ceiling" status="running" result="Streaming at 30 fps" testID="lab-row-frameRate" />);
    expect(screen.getByText('Streaming at 30 fps')).toBeOnTheScreen();
    expect(screen.getByTestId('lab-row-frameRate-dot')).toHaveStyle({ backgroundColor: Colors.accent });
  });

  it('onPress fires; without it the row is not a button', async () => {
    const onPress = jest.fn();
    await render(<ProbeRow id="latency" title="Latency" status="ok" result="18 ms" onPress={onPress} testID="lab-row-latency" />);
    await fireEvent.press(screen.getByRole('button', { name: 'Latency' }));
    expect(onPress).toHaveBeenCalledTimes(1);
    await screen.unmount();
    await render(<ProbeRow id="latency" title="Latency" status="ok" result={null} testID="lab-row-latency" />);
    expect(screen.queryByRole('button')).not.toBeOnTheScreen();
    expect(screen.getByTestId('lab-row-latency')).toBeOnTheScreen();
  });
});
