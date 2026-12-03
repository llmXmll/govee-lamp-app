import { renderHook } from '@testing-library/react-native';

const mockFocused = jest.fn<boolean, []>();
jest.mock('expo-router', () => ({ useIsFocused: () => mockFocused() }));

import { useScreenFocused } from './useScreenFocused';

describe('useScreenFocused', () => {
  it('follows the route tree focus', async () => {
    mockFocused.mockReturnValue(false);
    const { result, rerender } = await renderHook(() => useScreenFocused());
    expect(result.current).toBe(false);
    mockFocused.mockReturnValue(true);
    await rerender({});
    expect(result.current).toBe(true);
  });

  it('is true outside the route tree (no focus context)', async () => {
    mockFocused.mockImplementation(() => {
      throw new Error("Couldn't find a focus context.");
    });
    const { result } = await renderHook(() => useScreenFocused());
    expect(result.current).toBe(true);
  });
});
