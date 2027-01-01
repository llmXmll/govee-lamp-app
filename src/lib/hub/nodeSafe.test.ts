/**
 * @jest-environment node
 *
 * The modules the Mac hub reuses must load in plain Node: none of them may reach React Native,
 * Expo or AsyncStorage at import time (Global Constraints: the hub bundle builds without them).
 */
jest.mock('react-native', () => {
  throw new Error('react-native imported');
});
jest.mock('expo-keep-awake', () => {
  throw new Error('expo-keep-awake imported');
});
jest.mock('@react-native-async-storage/async-storage', () => {
  throw new Error('async-storage imported');
});
jest.mock('expo-secure-store', () => {
  throw new Error('expo-secure-store imported');
});
jest.mock('expo-network', () => {
  throw new Error('expo-network imported');
});

const MODULES: Record<string, () => unknown> = {
  'engine/playerCore': () => require('../engine/playerCore'),
  'store/storeCore': () => require('../store/storeCore'),
  'lamp/service': () => require('../lamp/service'),
  'govee/lan': () => require('../govee/lan'),
  'govee/lanClient': () => require('../govee/lanClient'),
  'govee/discovery': () => require('../govee/discovery'),
  'govee/capabilities': () => require('../govee/capabilities'),
  'engine/render': () => require('../engine/render'),
  'engine/builtins': () => require('../engine/builtins'),
  'ai/assistant': () => require('../ai/assistant'),
  'ai/executor': () => require('../ai/executor'),
  'ai/snapshotCore': () => require('../ai/snapshotCore'),
  ip: () => require('../ip'),
  'hub/src/udpNode': () => require('../../../hub/src/udpNode'),
  'hub/src/fileStorage': () => require('../../../hub/src/fileStorage'),
  'hub/src/lampCore': () => require('../../../hub/src/lampCore'),
  'hub/src/ai': () => require('../../../hub/src/ai'),
  'hub/src/secrets': () => require('../../../hub/src/secrets'),
  'hub/src/lifecycle': () => require('../../../hub/src/lifecycle'),
  'hub/src/server': () => require('../../../hub/src/server'),
};

describe('hub modules load in plain Node', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it.each(Object.keys(MODULES))('%s', (name) => {
    expect(MODULES[name]!).not.toThrow();
  });
});
