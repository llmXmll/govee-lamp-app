import { act, renderHook } from '@testing-library/react-native';

import type { HubClient, HubInfo } from '@/lib/hub/client';
import { enterHub, leaveHub, setHubSessionDeps } from '@/lib/hub/session';
import { createFakeHubClient } from '@/lib/hub/testing/fakeHubClient';

import { useHubInfo } from './useHubInfo';

test('useHubInfo follows the mode and the hub connection', async () => {
  let info: HubInfo = { connected: false, everConnected: false, owner: false, people: 0, names: [], hubName: null };
  const subs = new Set<(i: HubInfo) => void>();
  const setInfo = (patch: Partial<HubInfo>) => {
    info = { ...info, ...patch };
    subs.forEach((fn) => fn(info));
  };
  setHubSessionDeps({
    createClient: (): HubClient => ({
      ...createFakeHubClient(),
      getInfo: () => info,
      subscribeInfo: (fn) => {
        subs.add(fn);
        return () => subs.delete(fn);
      },
    }),
  });

  const { result } = await renderHook(() => useHubInfo());
  expect(result.current).toEqual({ mode: 'direct', connected: false, everConnected: false, owner: false, people: 0, names: [], hubName: null });
  const first = result.current;

  await act(async () => {
    await enterHub('ws://192.168.1.40:8080/ws');
  });
  expect(result.current.mode).toBe('hub');

  await act(async () => setInfo({ connected: true, everConnected: true, people: 3, hubName: 'mac' }));
  expect(result.current).toEqual({ mode: 'hub', connected: true, everConnected: true, owner: false, people: 3, names: [], hubName: 'mac' });

  await act(async () => leaveHub());
  expect(result.current).toEqual(first);
});
