import { act, renderHook } from '@testing-library/react-native';

import { RED, TOUR_STEP_MS } from '@/lib/collections';

import { useTour, type TourDeps } from './useTour';

function deps() {
  let finish: () => void = () => {};
  const d: TourDeps & { finish: () => void } = {
    run: jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    ),
    cancel: jest.fn(),
    stopPlayer: jest.fn(),
    finish: () => finish(),
  };
  return d;
}

describe('useTour', () => {
  it('starts idle; start runs the tour sequence and sets running', async () => {
    const d = deps();
    const { result } = await renderHook(() => useTour(RED, d));
    expect(result.current.running).toBe(false);
    await act(async () => result.current.start());
    expect(result.current.running).toBe(true);
    expect(d.run).toHaveBeenCalledTimes(1);
    const action = (d.run as jest.Mock).mock.calls[0][0];
    expect(action.kind).toBe('sequence');
    expect(action.steps).toHaveLength(RED.programs.length * 2);
    expect(action.steps[0]).toEqual({ kind: 'runProgram', programId: RED.programs[0].id });
    expect(action.steps[1]).toEqual({ kind: 'wait', ms: TOUR_STEP_MS });
  });

  it('a second start while running does not restart the tour', async () => {
    const d = deps();
    const { result } = await renderHook(() => useTour(RED, d));
    await act(async () => result.current.start());
    await act(async () => result.current.start());
    expect(d.run).toHaveBeenCalledTimes(1);
    expect(result.current.running).toBe(true);
  });

  it('stop cancels the sequence, stops the player and clears running', async () => {
    const d = deps();
    const { result } = await renderHook(() => useTour(RED, d));
    await act(async () => result.current.start());
    await act(async () => result.current.stop());
    expect(d.cancel).toHaveBeenCalledTimes(1);
    expect(d.stopPlayer).toHaveBeenCalledTimes(1);
    expect(result.current.running).toBe(false);
  });

  it('running clears by itself when the sequence ends (cancelled elsewhere), and start works again', async () => {
    const d = deps();
    const { result } = await renderHook(() => useTour(RED, d));
    await act(async () => result.current.start());
    await act(async () => d.finish());
    expect(result.current.running).toBe(false);
    await act(async () => result.current.start());
    expect(d.run).toHaveBeenCalledTimes(2);
    expect(result.current.running).toBe(true);
  });

  it('a sequence ending after unmount does not set state', async () => {
    const d = deps();
    const { result, unmount } = await renderHook(() => useTour(RED, d));
    await act(async () => result.current.start());
    await unmount();
    await act(async () => d.finish());
  });
});
