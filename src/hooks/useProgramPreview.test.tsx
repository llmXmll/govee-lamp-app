import { act, renderHook } from '@testing-library/react-native';

import { RED_COLLECTION } from '@/lib/engine/redCollection';
import { BUILTIN_PROGRAMS } from '@/lib/engine/builtins';
import { toHex } from '@/lib/color';

import { useProgramPreview } from './useProgramPreview';

const stackedReds = RED_COLLECTION.find((p) => p.id === 'builtin-red-stacked-reds')!;
const plasma = RED_COLLECTION.find((p) => p.id === 'builtin-red-plasma-blade')!;

describe('useProgramPreview', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('renders one colour per segment at the lamp count, bottom first', async () => {
    const { result } = await renderHook(() => useProgramPreview(stackedReds, 7));
    expect(result.current.colors).toHaveLength(7);
    expect(result.current.frame.get()).toHaveLength(7);
    const { result: fifteen } = await renderHook(() => useProgramPreview(stackedReds, 15));
    expect(fifteen.current.colors).toHaveLength(15);
    expect(toHex(fifteen.current.colors[0])).not.toBe(toHex(fifteen.current.colors[14]));
  });

  it('animated programs tick the shared value at the preview rate', async () => {
    const setSpy = jest.spyOn(global, 'setInterval');
    const clearSpy = jest.spyOn(global, 'clearInterval');
    const { result, unmount } = await renderHook(() => useProgramPreview(plasma, 15, 10));
    expect(setSpy).toHaveBeenCalledWith(expect.any(Function), 100);
    const first = result.current.frame.get().map(toHex).join();
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(result.current.frame.get().map(toHex).join()).not.toBe(first);
    await act(async () => unmount());
    expect(clearSpy).toHaveBeenCalled();
  });

  it('static programs do not tick', async () => {
    const warm = BUILTIN_PROGRAMS.find((p) => p.kind === 'static')!;
    const setSpy = jest.spyOn(global, 'setInterval');
    await renderHook(() => useProgramPreview(warm, 15));
    expect(setSpy).not.toHaveBeenCalledWith(expect.any(Function), 1000 / 12);
  });
});
