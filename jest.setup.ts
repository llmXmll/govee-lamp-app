/* Global test setup (see "jest" in package.json). */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      store.delete(key);
    }),
  };
});

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
  useKeepAwake: jest.fn(),
}));

/*
 * Reanimated 4, react-native-worklets and gesture-handler 3, set up as their packages document:
 * - gesture-handler: its `jestSetup` file (mocks the native module and the native detector). Gesture
 *   callbacks then run on the JS thread, and tests drive them with `react-native-gesture-handler/jest-utils`.
 * - worklets: its JS mock (`react-native-worklets/src/mock`); `scheduleOnRN` runs on a microtask.
 * - Reanimated: the JS implementation plus `setUpTests()` (adds `toHaveAnimatedStyle`). Reanimated's
 *   jest resolver (`react-native-reanimated/jest/resolver`) makes these of its `.native` modules resolve
 *   to their web versions; that resolver belongs in the jest config, so the same swap is done here.
 */
require('react-native-gesture-handler/jestSetup');
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
{
  const path = require('path');
  const reanimated = path.dirname(require.resolve('react-native-reanimated'));
  const webInJest = [
    'initializers',
    'mutables',
    'mappers',
    'ConfigHelper',
    'UpdateLayoutAnimations',
    'hook/useAnimatedRef',
    'hook/useAnimatedStyle',
    'WorkletEventHandler',
    'createAnimatedComponent/JSPropsUpdater',
    'updateProps/updateProps',
    'animation/util',
    'css/component/AnimatedComponent',
  ];
  for (const file of webInJest) {
    jest.doMock(path.join(reanimated, `${file}.native.js`), () => jest.requireActual(path.join(reanimated, `${file}.js`)));
  }
}
require('react-native-reanimated').setUpTests();

/*
 * Skia, as its jest docs describe: the library's own mock (Canvas is a View) over `global.CanvasKit`.
 * jest.skia-env.js provides a real CanvasKit to tests that declare it with a `@jest-environment`
 * docblock (RoomLamp.test compiles the SkSL that way). Under the default environment there is no
 * CanvasKit: `Skia.RuntimeEffect.Make` then returns a stub effect, so any screen that shows the lamp
 * renders in a plain test file.
 */
jest.mock('@shopify/react-native-skia', () => {
  jest.mock('@shopify/react-native-skia/lib/commonjs/Platform', () => {
    const Noop = () => undefined;
    return { OS: 'web', PixelRatio: 1, requireNativeComponent: Noop, resolveAsset: Noop, findNodeHandle: Noop, NativeModules: Noop, View: Noop };
  });
  jest.mock('@shopify/react-native-skia/lib/commonjs/skia/core/Font', () => ({
    useFont: () => null,
    matchFont: () => null,
    listFontFamilies: () => [],
    useFonts: () => null,
  }));
  const CanvasKit = (global as { CanvasKit?: unknown }).CanvasKit;
  // Skia's jestSetup.js, but from the CommonJS build (its ESM mock cannot be required here).
  const mock = require('@shopify/react-native-skia/lib/commonjs/mock').Mock(CanvasKit);
  if (!CanvasKit) {
    const stubEffect = {
      getUniformCount: () => 0,
      getUniformFloatCount: () => 0,
      getUniformName: () => '',
      getUniform: () => ({ columns: 0, rows: 0, slot: 0, isInteger: false }),
      source: () => '',
    };
    mock.Skia = { ...mock.Skia, RuntimeEffect: { Make: () => stubEffect } };
  }
  return mock;
});
