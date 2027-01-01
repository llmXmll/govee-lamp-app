import { act, renderHook } from '@testing-library/react-native';

import { createLampService, lamp } from '@/lib/lamp/service';

import { H8076_PROFILE } from '@/lib/govee/profile';

import { useConnectionStatus, useLampProfile, useLampState } from './useLamp';

test('useLampState re-renders on state change', async () => {
  const svc = createLampService();
  const { result } = await renderHook(() => useLampState(svc));
  expect(result.current.on).toBe(true);

  await act(async () => {
    await svc.power(false);
  });
  expect(result.current.on).toBe(false);
});

test('useConnectionStatus re-renders on status change', async () => {
  const svc = createLampService();
  const { result } = await renderHook(() => useConnectionStatus(svc));
  expect(result.current.connecting).toBe(false);

  await act(async () => {
    svc.setStatus({ connecting: true });
  });
  expect(result.current.connecting).toBe(true);
});

test('both hooks follow the app lamp by default', async () => {
  const { result } = await renderHook(() => ({ state: useLampState(), status: useConnectionStatus() }));

  await act(async () => {
    await lamp.setBrightness(33);
    lamp.setStatus({ detail: 'Kitchen lamp' });
  });
  expect(result.current.state.brightness).toBe(33);
  expect(result.current.status.detail).toBe('Kitchen lamp');
});

test('useLampProfile re-renders when the profile changes (not frozen at first render)', async () => {
  const svc = createLampService();
  const { result } = await renderHook(() => useLampProfile(svc));
  expect(result.current.segments).toBe(7);
  await act(async () => {
    svc.setProfile({ ...H8076_PROFILE, segments: 14 });
  });
  expect(result.current.segments).toBe(14);
});
