import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

import { useAppStore } from '@/lib/store/store';

import { haptic } from './haptics';

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => undefined),
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

const mocked = jest.mocked(Haptics);
const calls = () =>
  mocked.selectionAsync.mock.calls.length + mocked.impactAsync.mock.calls.length + mocked.notificationAsync.mock.calls.length;

describe('haptic', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAppStore.getState().setSettings({ haptics: true });
  });

  it('settings.haptics false -> nothing called', () => {
    useAppStore.getState().setSettings({ haptics: false });
    for (const kind of ['selection', 'light', 'medium', 'success', 'warning', 'error'] as const) haptic(kind);
    expect(calls()).toBe(0);
  });

  it('selection -> selectionAsync', () => {
    haptic('selection');
    expect(mocked.selectionAsync).toHaveBeenCalledTimes(1);
    expect(calls()).toBe(1);
  });

  it('light -> impactAsync(Light)', () => {
    haptic('light');
    expect(mocked.impactAsync).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Light);
    haptic('medium');
    expect(mocked.impactAsync).toHaveBeenLastCalledWith(Haptics.ImpactFeedbackStyle.Medium);
    expect(calls()).toBe(2);
  });

  it('success -> notificationAsync(Success)', () => {
    haptic('success');
    expect(mocked.notificationAsync).toHaveBeenCalledWith(Haptics.NotificationFeedbackType.Success);
    haptic('warning');
    expect(mocked.notificationAsync).toHaveBeenLastCalledWith(Haptics.NotificationFeedbackType.Warning);
    haptic('error');
    expect(mocked.notificationAsync).toHaveBeenLastCalledWith(Haptics.NotificationFeedbackType.Error);
    expect(calls()).toBe(3);
  });

  it('web -> nothing called', () => {
    const os = jest.replaceProperty(Platform, 'OS', 'web');
    try {
      for (const kind of ['selection', 'light', 'success'] as const) haptic(kind);
      expect(calls()).toBe(0);
    } finally {
      os.restore();
    }
  });

  it('swallows a failing native call', async () => {
    mocked.impactAsync.mockRejectedValueOnce(new Error('no haptics engine'));
    expect(() => haptic('light')).not.toThrow();
    await Promise.resolve();
  });
});
