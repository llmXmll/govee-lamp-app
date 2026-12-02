/**
 * The Effects tab must never change what the lamp plays by itself: mounting over a draft that is
 * already on the lamp seeds the screen from it (no re-send); only a change the user makes replays.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';

import type { PlayerState } from '@/lib/engine/player';

import { draftProgram } from './studioLogic';
import { useStudioStore } from './studioStore';

jest.mock('@/lib/haptics', () => ({ haptic: jest.fn() }));
// The 20 fps preview loop must not tick inside the renderer's act() scopes.
jest.useFakeTimers();
jest.mock('./PreviewCard', () => ({ PreviewCard: () => null }));

const playing: PlayerState = {
  programId: 'studio-draft',
  program: { ...draftProgram({ effect: 'fire', colors: [], speed: 20, intensity: 30, direction: 'down' }), id: 'studio-draft', createdBy: 'user' },
  playing: true,
  params: { speed: 90, intensity: 30 },
  startedAt: 1,
  fps: 20,
};
/** Like the real player: play() makes the new program the playing one. */
const mockPlayer = {
  play: jest.fn(async (program: PlayerState['program'], params?: PlayerState['params']) => {
    playing.program = program;
    playing.params = params ?? {};
  }),
  stop: jest.fn(),
  setParam: jest.fn(),
  getState: jest.fn((): PlayerState => playing),
  subscribe: jest.fn(() => () => {}),
  onFrame: jest.fn(() => () => {}),
};
jest.mock('@/lib/engine/player', () => ({ player: mockPlayer }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { EffectsTab } = require('./EffectsTab') as typeof import('./EffectsTab');

const fire = draftProgram({ effect: 'fire', colors: [], speed: 20, intensity: 30, direction: 'down' });
beforeEach(() => {
  useStudioStore.getState().reset();
  playing.program = { ...fire, id: 'studio-draft', createdBy: 'user' };
  playing.params = { speed: 90, intensity: 30 };
  mockPlayer.play.mockClear();
  mockPlayer.setParam.mockClear();
});

it('seeds the draft from the playing program on mount and does not replay', async () => {
  await render(<EffectsTab />);
  expect(mockPlayer.play).not.toHaveBeenCalled();
  const { effects } = useStudioStore.getState();
  expect(effects.effect).toBe('fire');
  expect(effects.speed).toBe(90);
  expect(effects.direction).toBe('down');
  expect(screen.getByTestId('studio-effect-fire').props.accessibilityState?.selected).toBe(true);
});

it('replays only when the user changes the structure, and keeps the draft across a remount', async () => {
  const first = await render(<EffectsTab />);
  await fireEvent.press(first.getByTestId('studio-effect-wave'));
  expect(mockPlayer.play).toHaveBeenCalledTimes(1);
  expect((mockPlayer.play.mock.calls as unknown as unknown[][])[0]![0]).toMatchObject({ id: 'studio-draft', layers: [{ effect: 'wave' }] });
  await first.unmount();

  mockPlayer.play.mockClear();
  const second = await render(<EffectsTab />);
  expect(mockPlayer.play).not.toHaveBeenCalled();
  expect(useStudioStore.getState().effects.effect).toBe('wave');
  expect(screen.getByTestId('studio-effect-wave').props.accessibilityState?.selected).toBe(true);
});

it('seeding from a palette-free draft (Fire) keeps the palette the user had, and Wave then uses it', async () => {
  const palette = ['#00e5ff', '#0047ff'];
  useStudioStore.getState().setEffects({ colors: palette, selected: 1 });
  const first = await render(<EffectsTab />);
  expect(mockPlayer.play).not.toHaveBeenCalled();
  expect(useStudioStore.getState().effects).toMatchObject({ effect: 'fire', colors: palette, speed: 90 });

  await fireEvent.press(first.getByTestId('studio-effect-wave'));
  expect(mockPlayer.play).toHaveBeenCalledTimes(1);
  expect((mockPlayer.play.mock.calls as unknown as unknown[][])[0]![0]).toMatchObject({ layers: [{ effect: 'wave', colors: palette }] });
});
