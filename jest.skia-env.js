/**
 * Jest environment for tests that render Skia (RoomLamp): jest-expo's native environment plus a
 * real CanvasKit (Skia's WebAssembly build) on `global.CanvasKit`, as @shopify/react-native-skia's
 * jest docs describe. The Skia mock in jest.setup.ts hands that CanvasKit to the Skia API, so
 * `Skia.RuntimeEffect.Make` really compiles the SkSL. Use with a `@jest-environment` docblock.
 */
const NativeEnvironment = require('jest-expo/src/preset/nativeEnvironment');
const CanvasKitInit = require('canvaskit-wasm/bin/full/canvaskit');

class SkiaEnvironment extends NativeEnvironment {
  async setup() {
    await super.setup();
    this.global.CanvasKit = await CanvasKitInit({});
  }
}

module.exports = SkiaEnvironment;
module.exports.TestEnvironment = SkiaEnvironment;
