import { fireEvent, render, screen } from '@testing-library/react-native';

import { findBuiltin } from '@/lib/engine/builtins';

import { HowItsMade } from './HowItsMade';
import { PlayerHeader, type PlayerHeaderProps } from './PlayerHeader';
import { SetlistCard } from './SetlistCard';

jest.mock('@/lib/haptics', () => ({ haptic: jest.fn() }));

const rainbow = findBuiltin('builtin-rainbow-flow')!;
const night = findBuiltin('builtin-night-light')!;
const colors = Array.from({ length: 15 }, () => ({ r: 255, g: 0, b: 0 }));

function header(over: Partial<PlayerHeaderProps> = {}) {
  const handlers = {
    onPlayPause: jest.fn(),
    onPrevious: jest.fn(),
    onNext: jest.fn(),
    onToggleLoop: jest.fn(),
    onClose: jest.fn(),
    onFavorite: jest.fn(),
    onShare: jest.fn(),
    onMore: jest.fn(),
  };
  const props: PlayerHeaderProps = { program: rainbow, preview: { colors, brightness: 100 }, playing: false, fraction: null, loop: false, favorite: false, testID: 'p', ...handlers, ...over };
  return { handlers, props };
}

describe('PlayerHeader', () => {
  it('shows the title and description, play when idle, pause when playing, and wires every control', async () => {
    const { handlers, props } = header();
    const { rerender } = await render(<PlayerHeader {...props} />);
    expect(screen.getByTestId('p-title')).toHaveTextContent('Rainbow Flow');
    expect(screen.getByText(rainbow.description!)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('p-play'));
    await fireEvent.press(screen.getByTestId('p-previous'));
    await fireEvent.press(screen.getByTestId('p-next'));
    await fireEvent.press(screen.getByTestId('p-loop'));
    await fireEvent.press(screen.getByTestId('p-close'));
    await fireEvent.press(screen.getByTestId('p-favorite'));
    await fireEvent.press(screen.getByTestId('p-share'));
    await fireEvent.press(screen.getByTestId('p-more'));
    for (const fn of Object.values(handlers)) expect(fn).toHaveBeenCalledTimes(1);
    await rerender(<PlayerHeader {...props} playing loop favorite />);
    expect(screen.getByTestId('p-stop')).toBeOnTheScreen();
    expect(screen.queryByTestId('p-play')).not.toBeOnTheScreen();
    expect(screen.getByTestId('p-loop-on')).toBeOnTheScreen();
    expect(screen.getByLabelText('Remove favourite')).toBeOnTheScreen();
  });

  it('the loop bar lights every dash for null and the elapsed part otherwise', async () => {
    const { props } = header({ fraction: 0.5 });
    const { rerender } = await render(<PlayerHeader {...props} />);
    expect(screen.getByTestId('p-progress').props.accessibilityValue).toEqual({ min: 0, max: 12, now: 6 });
    await rerender(<PlayerHeader {...props} fraction={null} />);
    expect(screen.getByTestId('p-progress').props.accessibilityValue).toEqual({ min: 0, max: 12, now: 12 });
  });
});

describe('SetlistCard', () => {
  it('shows the kind as subtitle, and Playing (selected) when on the lamp; the compact pill plays or stops', async () => {
    const onPill = jest.fn();
    const onPress = jest.fn();
    const { rerender } = await render(<SetlistCard program={night} width={170} segments={15} playing={false} active onPress={onPress} onPill={onPill} testID="c" pillTestID="c-play" />);
    expect(screen.getByText('Lamp scene')).toBeOnTheScreen();
    expect(screen.getByTestId('c-play')).toHaveTextContent('Play');
    await fireEvent.press(screen.getByTestId('c-play'));
    expect(onPill).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('c'));
    expect(onPress).toHaveBeenCalledTimes(1);
    await rerender(<SetlistCard program={night} width={170} segments={15} playing active onPress={onPress} onPill={onPill} testID="c" pillTestID="c-play" />);
    expect(screen.getByTestId('c').props.accessibilityState).toEqual({ selected: true });
    expect(screen.getByText('Playing')).toBeOnTheScreen(); // the subtitle
    expect(screen.getByTestId('c-play')).toHaveTextContent('Stop');
  });
});

describe('HowItsMade', () => {
  it('is collapsed, then opens to the layer lines and its extra rows', async () => {
    await render(
      <HowItsMade program={rainbow} testID="h">
        <></>
      </HowItsMade>,
    );
    expect(screen.queryByTestId('h-body')).not.toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('h-toggle'));
    expect(screen.getByTestId('h-body')).toBeOnTheScreen();
    expect(screen.getByText(/^1\. Rainbow/)).toBeOnTheScreen();
  });
});
