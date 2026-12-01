# React Native + Expo for the H8076 lamp app: platform, libraries, build and update

Status: research note (raw). Date: 2026-12-01. Area: the phone-app platform. Lamp protocol facts are in the sibling notes: [`lan.md`](lan.md), [`ble.md`](ble.md), [`packets.md`](packets.md), [`scenes.md`](scenes.md).

**Scope.** Everything needed to implement Lamp Studio as a React Native + Expo (TypeScript) app for the Govee H8076A floor lamp (cloud SKU `H8076`), with an AI that writes light programs:

- Expo SDK, React Native and expo-router versions;
- raw UDP from React Native, and the iOS/Android rules for unicast, broadcast and multicast;
- Bluetooth LE libraries and permissions;
- audio-reactive sync from the phone microphone;
- background limits, schedules, local notifications;
- secure storage of API keys, and calling the Anthropic Messages API from the app;
- building an Android APK without EAS, EAS free tier, OTA updates, Expo Go versus development builds, and the web preview;
- reusable patterns from the Node project `Fefedu973_govee-control-center`;
- a recommended package list with exact versions, and the app config.

**Project constraints this note is written against** (they decide several answers):

- iOS only, installed unsigned via Sideloadly with a free Apple ID; no paid entitlements, no multicast (`CLAUDE.md:7`; `docs/ARCHITECTURE.md:12-14`).
- Expo SDK 58 / React Native 0.88 / expo-router / TypeScript strict (`CLAUDE.md:6`; `package.json:9,21,31`).
- Discovery by unicast /24 sweep on 4001 with replies on 4002 (`src/lib/govee/discovery.ts:4-8`).

Android material is included as well, because the task asks for it and the Android APK path is the cheapest way to test on a second phone.

---

## How to read this note

**Citations.**

| Form | Meaning |
|---|---|
| `node_modules/<pkg>/<path>:<line>` | The file as installed in `/home/user/govee-lamp-app/node_modules` (the project's real versions). |
| `npm:<name>@<version>/<path>:<line>` | The file inside the published npm tarball. Downloaded to `/home/user/scratch-scripts/rn/pkgs/<name>_<version>/package/` (scoped names as `_<scope>_<name>`; the bare template `expo-template-bare-minimum@58.0.36` is in `pkgs/bare_template/package/`) and only read, never installed or run. After the first full citation, later citations in the same paragraph or table give only `path:line`. |
| `registry:<name>` | npm registry metadata fetched 2026-12-01 by our script `/home/user/scratch-scripts/rn/npm_info.py`. Saved as `/home/user/scratch-scripts/rn/npm/<name>.json`. |
| `Fefedu973_govee-control-center/<path>:<line>` | The reference repository, repo-relative. Read as data only. |
| `app.json:14`, `src/...`, `docs/...` | Files of this project. |
| URL | Vendor documentation or another web source. |

**Applicability tags.** Every item carries one of four tags. Here they mean "does this hold for Lamp Studio talking to the H8076":

| Tag | Meaning |
|---|---|
| **confirmed** | Verified in a primary source (package code, vendor documentation, the project itself), and it applies to this app as designed, whatever the lamp firmware does. |
| **likely** | Verified, but whether it matters depends on lamp behaviour that the sibling notes rate *likely* (for example BLE encryption), or the source is secondary. |
| **unknown** | Not documented and not testable without the hardware or a device run. |
| **unlikely** | An option that does not apply to this app (for example multicast on the free-Apple-ID iOS build). |

**Our scripts** (none of them imports or runs reference-repo code):

- `/home/user/scratch-scripts/rn/npm_info.py`: fetches npm registry metadata. Output summary: `/home/user/scratch-scripts/rn/npm_summary.txt`.
- `/home/user/scratch-scripts/rn/table_from_npm.py`: tabulates the saved metadata (§2).
- `/home/user/scratch-scripts/rn/worked_examples.py`: every byte count, hex dump, base64 string and audio number in this note. Run as `python3 -I worked_examples.py`. It ends with `ALL CHECKS PASSED (28)`. Output: `/home/user/scratch-scripts/rn/worked_examples.out.txt`.

---

## 0. Answers first

1. **Platform.** Expo SDK 58 is current: `expo@58.1.0`, published 2026-11-26 (`registry:expo`). It ships React Native 0.88 (`react-native@0.88.1`, 2026-10-27) and React 19.3. expo-router is `58.0.33`. The project is already on these (`package.json:9,21,29,31`). **confirmed**
2. **UDP needs native code and a development build.** Expo has no UDP module, and Expo Go cannot load one.
   - Best choice: a small **local Expo module** (`npx create-expo-module@58.0.5 --local`) with BSD sockets on iOS. Or vendor the MIT-licensed `@isvend/expo-udp@0.1.0`, which already does this with the Expo Modules API.
   - `react-native-udp@4.1.7` should still work through the New Architecture interop layer (**likely**; not built here). But it was last published 2023-01-26, moves bytes as base64 strings over the old bridge, and leaves TTL and buffer setters unimplemented (§4.2).
   - **confirmed** (native module and development build required; local module recommended)
3. **iOS multicast.** Sending to `239.255.255.250` (or to any broadcast address) requires the `com.apple.developer.networking.multicast` entitlement. **Sending and receiving UDP *unicast* do not.** Sending unicast needs only the Local Network permission (`NSLocalNetworkUsageDescription`). Receiving unicast needs nothing.
   - Source: Apple TN3179, tables "Local network operations" and "Multicast operations".
   - The entitlement is a managed capability that a free Apple ID cannot provision.
   - So the free-Apple-ID iOS build must discover by **unicast** scans to each host's port 4001, and listen on 4002. That is exactly the project's design.
   - **confirmed**
4. **Android multicast.** Receiving multicast needs a `WifiManager.MulticastLock`, which needs the normal (install-time) permission `CHANGE_WIFI_MULTICAST_STATE`. Unicast needs neither.
   - Android 17 (API 37) adds the runtime permission `ACCESS_LOCAL_NETWORK` for all LAN traffic. It is enforced only for apps that target SDK 37. Expo SDK 58 targets 36 (`node_modules/react-native/gradle/libs.versions.toml:4`), so it is not enforced yet.
   - **confirmed**
5. **BLE.** Use `react-native-ble-manager@13.0.2` (TurboModule, New Architecture only, built-in Expo config plugin, `writeWithoutResponse`, 2026-11-23). The alternative is `react-native-ble-nitro@1.16.3` (Nitro).
   - `react-native-ble-plx@3.5.1` still works but is an old-bridge module whose README is tested only up to Expo 51.
   - The lamp's Govee link encryption (AES-128-ECB plus RC4, or AES-128-GCM; `ble.md` §7-8) can be done in JS with `@noble/ciphers@2.4.0` (`ecb`, `gcm`) plus a 20-line RC4.
   - **likely** (it depends on the lamp needing BLE at all; LAN is the primary path).
6. **Music sync.** Use `expo-audio@58.0.12` `useAudioStream`: real-time microphone PCM, 48 kHz mono `float32` by default, 100 ms buffers on both platforms. Run a 2048-point FFT in JS to get bass, mid and treble energy, then send one LAN frame per buffer (10 fps).
   - Metering (`isMeteringEnabled`) only gives a loudness number, polled every 500 ms by default.
   - `react-native-audio-api@1.0.2` (Web Audio API: `AnalyserNode`, configurable buffer length) is the low-latency upgrade.
   - On the **web** build, expo-audio's `useAudioStream` is a stub that returns `stream: null` (`npm:expo-audio@58.0.12/build/AudioStream.web.js:1-6`). Use the browser's Web Audio API there.
   - **confirmed**
7. **Background.** iOS cannot run a timed automation at a set time.
   - `expo-background-task` runs at most opportunistically, minimum interval 15 minutes, and "tasks are stopped if the user kills the app".
   - Local notifications fire on time but run no JS until tapped.
   - So schedules must either live in the lamp (its own timers, unknown frames: `packets.md` §13), or run while the app is open (keep-awake), or ask the user with a notification tap.
   - **confirmed**
8. **Secrets.** `expo-secure-store@58.0.3` (Keychain on iOS, Keystore-backed on Android) is right for the Anthropic key. Its web build is an empty module, which is why `src/lib/store/secrets.ts:18-23` falls back to `localStorage` on web. **confirmed**
9. **Claude from React Native.** The official SDK `@anthropic-ai/sdk` (installed 1.15.0, latest 1.16.0 published 2026-12-01) works on native without `dangerouslyAllowBrowser`. Native React Native has no `window.document`, so the SDK's browser check is false (`node_modules/@anthropic-ai/sdk/internal/detect-platform.js:5-13`).
   - On react-native-web it is true, so `dangerouslyAllowBrowser: true` is needed there. The project passes it always (`src/lib/ai/client.ts:16`), which is harmless on native: it only adds the `anthropic-dangerous-direct-browser-access` header.
   - **Streaming** needs `fetch` from `expo/fetch`, because the default React Native fetch cannot stream (`node_modules/@anthropic-ai/sdk/core/streaming.js:202`).
   - The SDK sends `anthropic-version: 2026-10-21`, on which `temperature`, `top_p` and `top_k` are rejected.
   - **confirmed**
10. **Android APK without EAS.** Run `npx expo prebuild -p android`, then `./gradlew assembleRelease` on a GitHub `ubuntu-24.04` runner with JDK 17 and Node 22. The bare template signs `release` with the debug keystore, so the APK installs directly.
    - Watch out: R8 minification is on by default in SDK 58 release builds (`android.enableMinifyInReleaseBuilds=true`).
    - A full workflow file is in §9.3.
    - **confirmed** (the build path; not yet run in this repository).
11. **EAS free tier.**
    - Builds: up to 15 Android + 15 iOS builds a month, low-priority queue, 45-minute timeout, resets on the 1st, no overage on Free.
    - Updates: 1,000 monthly active users, unlimited updates.
    - OTA updates (expo-updates / EAS Update) can change JS, styling and images, but **not** native code, permissions or the SDK version.
    - They need no entitlement, so they work in a sideloaded build. They do not remove the 7-day re-sign.
    - **confirmed**
12. **Expo Go is not usable for this app** beyond UI work: no UDP, no BLE library.
    - Expo Go for SDK 58 was announced as "within a few weeks" of the SDK 58 release, and the App Store version was stuck at SDK 54 in May 2026.
    - Use a development build (`expo-dev-client@58.0.22`) sideloaded like the release IPA.
    - **confirmed**
13. **Web preview** (react-native-web 0.21.4) runs the UI with the demo lamp. No UDP, no raw sockets. Web Bluetooth exists in Chromium browsers but not in Safari or any iOS browser. Microphone works via `getUserMedia`. **confirmed**

---

## 1. Sources and trust

| Rank | Source | Used for | Trust |
|---|---|---|---|
| 1 | Package source in the published tarballs and in `node_modules` | What a library actually does | Highest: the code that would ship |
| 2 | Vendor docs: Apple TN3179, Android developer docs, Expo docs and changelog, React Native blog, AGP release notes, GitHub Actions READMEs | Platform rules, quotas, versions | High. Expo docs are fetched as `.md` pages; a few answers came back summarised, noted where it matters |
| 3 | npm registry metadata | Latest versions, publish dates, peer dependencies, deprecations | High for dates and versions |
| 4 | Sibling research notes (`lan.md`, `ble.md`, `packets.md`) | Lamp protocol | As rated there |
| 5 | Reference repo `Fefedu973_govee-control-center` | Reusable Node patterns | Medium: a working Node app, not React Native |
| 6 | Forums, blogs, sideloading tool FAQs | Folk knowledge, free Apple ID limits | Low; used only where nothing better exists |

When a library README and its code disagree, this note follows the code (§11 lists every case).

---

## 2. Versions on 2026-12-01

From `registry:*` (our `table_from_npm.py`). "SDK pin" is what Expo SDK 58 installs with `npx expo install` (`node_modules/expo/bundledNativeModules.json`).

### 2.1 Core

| Package | Latest | Published | Notes |
|---|---|---|---|
| `expo` | 58.1.0 | 2026-11-26 | SDK 58, released 2026-10-15 (https://expo.dev/changelog/sdk-58.md) |
| `react-native` | 0.88.1 | 2026-10-27 | next: 0.89.0-rc.4 |
| `react` / `react-dom` | 19.3.1 | 2026-10-14 | SDK pins 19.3.0 (`package.json:29-30`) |
| `expo-router` | 58.0.33 | 2026-11-26 | peers `@expo/ui ^58.0.30`, `expo-linking ^58.0.17`, `expo-symbols ^58.0.5` |
| `react-native-web` | 0.21.4 | 2026-10-08 | |
| `expo-dev-client` | 58.0.22 | 2026-11-26 | |
| `expo-updates` | 58.0.23 | 2026-11-26 | |
| `expo-build-properties` | 58.0.12 | 2026-10-31 | |
| `expo-modules-core` | 58.2.0 | 2026-11-26 | peer `react-native-worklets >=0.13.0` |
| `create-expo-module` | 58.0.5 | 2026-11-11 | |
| `eas-cli` | 27.11.0 | 2026-11-19 | |
| `@anthropic-ai/sdk` | 1.16.0 | 2026-12-01 | peer `zod ^3.25.0 \|\| ^4.0.0`; project has `^1.15.0` (`package.json:6`) |

### 2.2 Feature libraries

| Package | Latest | Published | Architecture | Status |
|---|---|---|---|---|
| `react-native-udp` | 4.1.7 | 2023-01-26 | old bridge (interop layer) | stale |
| `@isvend/expo-udp` | 0.1.0 | 2026-06-16 | Expo Modules API | single release |
| `expo-udp` (embeddedio) | 0.1.3 | 2025-03-26 | Expo module | little activity |
| `react-native-udp-turbo` | 0.1.4 | 2026-03-28 | TurboModule | "for now only supports android" |
| `react-native-nitro-udp` | 1.0.7 | 2025-09-13 | Nitro | minimal hook API |
| `react-native-tcp-socket` | 6.4.3 | 2026-09-10 | | TCP only, not useful here |
| `react-native-ble-plx` | 3.5.1 | 2026-02-18 | old bridge | maintained slowly |
| `@sfourdrinier/react-native-ble-plx` | 3.9.3 | 2026-07-28 | fork | peer `react-native >=0.86.0` |
| `react-native-ble-manager` | 13.0.2 | 2026-11-23 | TurboModule | active |
| `react-native-ble-nitro` | 1.16.3 | 2026-11-16 | Nitro | active; peer `react-native-nitro-modules >=0.35.0` (latest 0.37.2) |
| `expo-audio` | 58.0.12 | 2026-11-11 | Expo module | SDK-aligned |
| `react-native-audio-api` | 1.0.2 | 2026-11-30 | C++/JSI | active (Software Mansion) |
| `@siteed/audio-studio` | 3.2.2 | 2026-11-28 | Expo module | `@siteed/expo-audio-studio` is deprecated in its favour |
| `react-native-nitro-sound` | 0.2.24 | 2026-12-01 | Nitro | playback/recording, not analysis |
| `@noble/ciphers` | 2.4.0 | 2026-08-27 | pure JS | audited cipher library |
| `react-native-quick-crypto` | 1.1.10 | 2026-11-17 | Nitro | Node `crypto` API |
| `expo-crypto` | 58.0.9 | 2026-11-26 | Expo module | hashes, random, AES-GCM only (no ECB) |
| `expo-secure-store` | 58.0.3 | 2026-11-11 | Expo module | |
| `expo-notifications` | 58.1.10 | 2026-11-26 | Expo module | |
| `expo-background-task` | 58.0.13 | 2026-11-11 | Expo module | WorkManager / BGTaskScheduler |
| `expo-task-manager` | 58.0.14 | 2026-11-11 | Expo module | |
| `expo-background-fetch` | 58.0.13 | 2026-11-11 | Expo module | older API; Expo's newer one is expo-background-task |
| `expo-network` | 58.0.6 | 2026-11-26 | Expo module | IP address, no netmask (`lan.md` §0.1) |
| `expo-keep-awake` | 58.0.4 | 2026-11-11 | Expo module | |
| `react-native-background-actions` | 4.2.0 | 2026-12-01 | | Android foreground service; iOS limited |
| `react-native-background-fetch` | 4.5.0 | 2026-11-17 | | |
| `@notifee/react-native` | 9.1.8 | 2024-12-20 | | no release for two years |
| `@react-native-community/netinfo` | 12.0.1 | 2026-02-14 | | |
| `react-native-wifi-reborn` | 4.14.0 | 2026-11-30 | | |
| `@config-plugins/react-native-ble-plx` | 7.0.0 | 2023-07-14 | | deprecated: "react-native-ble-plx@>=3.1.1 now ships with an Expo config plugin" |

---

## 3. Expo SDK 58, React Native 0.88, expo-router

### 3.1 What SDK 58 is

All from https://expo.dev/changelog/sdk-58.md unless cited otherwise. **confirmed** for each.

| Item | Value | Source |
|---|---|---|
| React Native | 0.88 (upgrade from 0.86, includes 0.87) | changelog |
| React | 19.3.0 pinned | `package.json:29` |
| Node for tooling | 22.13+ on the 22 line, 24.3+ on the 24 line, or 26+; "Odd-numbered releases such as 23 and 25 are not supported" | changelog |
| iOS | "built for iOS 27"; the UIScene lifecycle is required, so prebuild generates a `SceneDelegate` | changelog; RN 0.88 blog: "Starting with the iOS 27 SDK, Apple requires the UIScene lifecycle" (https://reactnative.dev/blog/2026/10/19/react-native-0.88) |
| RN 0.88 SceneDelegate limit | single scene only, keep `UIApplicationSupportsMultipleScenes` false | RN 0.88 blog |
| Android levels | minSdk 24, targetSdk 36, compileSdk 37, buildTools 37.0.0, NDK 27.1.12297006 | `node_modules/react-native/gradle/libs.versions.toml:3-7`; defaults repeated in `node_modules/expo-modules-autolinking/android/expo-gradle-plugin/expo-autolinking-plugin/src/main/kotlin/expo/modules/plugin/ExpoRootProjectPlugin.kt:204-208` |
| AGP / Kotlin | AGP 9.2.1, Kotlin 2.2.0 | `node_modules/react-native/gradle/libs.versions.toml:9,33` |
| Gradle | 9.4.1 | `npm:expo-template-bare-minimum@58.0.36/android/gradle/wrapper/gradle-wrapper.properties:3` |
| AGP 9 opt-outs | the template keeps `android.builtInKotlin=false` and `android.newDsl=false` ("Starting from AGP 10.x these opt outs will be removed") | `npm:expo-template-bare-minimum@58.0.36/android/gradle.properties:73-76` |
| R8 in release | on by default: `android.enableMinifyInReleaseBuilds=true` | `npm:expo-template-bare-minimum@58.0.36/android/gradle.properties:28-32`, read at `android/app/build.gradle:69` |
| New Architecture | always on (`newArchEnabled=true`; RN 0.88 deprecates the per-fragment override "the New Architecture is unconditionally enabled") | `gradle.properties:44`; RN 0.88 blog |
| Release signing in the template | `signingConfig signingConfigs.debug` (installable as is) | `npm:expo-template-bare-minimum@58.0.36/android/app/build.gradle:112-115` |
| JDK for AGP 9.x | 17 minimum and default (AGP 9.0 and 9.5 tables) | https://developer.android.com/build/releases/agp-9-0-0-release-notes; https://developer.android.com/studio/releases/gradle-plugin |

### 3.2 expo-router 58

- Data loaders, SSR, middleware and native tabs are stable in SDK 58 (changelog). **confirmed**
- **`web.output` now defaults to `"server"` when unset.** This project sets `"single"` (`app.json:18-19`), so `expo export -p web` keeps producing a static SPA (`package.json:59`). Keep it explicit. **confirmed**
- `withLayoutContext` is deprecated in favour of `integrateWithRouter` (changelog). Relevant only for custom navigators. **confirmed**
- Typed routes and the React Compiler are on in this project (`app.json:34-37`).

### 3.3 Expo Go status

- SDK 58 changelog: "Expo Go for SDK 58 on the Apple App Store and Google Play Store will be released within a few weeks", and "The new Expo Go will support only SDK 58".
- In May 2026 the App Store Expo Go was stuck at SDK 54: "a version of Expo Go for SDK 55 is still waiting for approval on the Apple App Store". The fallback is `eas go`, which builds your own Expo Go and ships it through TestFlight. That **requires an Apple Developer Program membership** (https://expo.dev/changelog/expo-go-and-app-store-may-2026.md).
- Whether an SDK 58 Expo Go is live on the App Store today was not verified. **unknown**
- It does not matter for this app: Expo Go cannot load the UDP or BLE native code (§9.1).

---

## 4. UDP from React Native

Neither React Native nor Expo ships a UDP API. Every option is a native module, so every option needs a **development or release build** (not Expo Go). **confirmed**

### 4.1 Options compared

| | `react-native-udp@4.1.7` | `@isvend/expo-udp@0.1.0` | Own local Expo module | `react-native-udp-turbo@0.1.4` | `react-native-nitro-udp@1.0.7` |
|---|---|---|---|---|---|
| Native API style | Old bridge: `RCT_EXPORT_MODULE()` (`npm:react-native-udp@4.1.7/ios/UdpSockets.m:22`), `UdpSockets extends ReactContextBaseJavaModule` (`android/src/main/java/com/tradle/react/UdpSockets.java:31`), events via `DeviceEventEmitter` (`src/UdpSocket.js:3,42`) | Expo Modules API: `Name("ExpoUdp")`, `AsyncFunction("send")` (`npm:@isvend/expo-udp@0.1.0/ios/ExpoUdpModule.swift:50-72`) | Expo Modules API | TurboModule | Nitro |
| New Architecture | Through the interop layer only | Native | Native | Native | Native |
| iOS socket layer | CocoaAsyncSocket `GCDAsyncUdpSocket` (`ios/UdpSocketClient.m:13,95`) | Darwin BSD sockets + `DispatchSource` read source (`ios/ExpoUdpModule.swift:170,286-291,356`) | Your choice (BSD sockets recommended) | none | |
| Android socket layer | `java.net.MulticastSocket` (`UdpSocketClient.java:76`) | `MulticastSocket(null)` then options, then bind (`android/src/main/java/expo/modules/udp/ExpoUdpModule.kt:41,49`) | | | |
| Bytes across JS boundary | base64 strings, decoded with the `buffer` polyfill (`src/UdpSocket.js:170,242`; deps `buffer ^5.6.0`, `events ^3.1.0`) | `Uint8Array` in, `Uint8Array` out (`build/ExpoUdpModule.d.ts:11`; `build/ExpoUdp.types.d.ts:3,23`) | `Uint8Array` | | |
| Broadcast / multicast APIs | `setBroadcast`, `addMembership`, `dropMembership`. `setMulticastTTL`, `setMulticastLoopback`, `setMulticastInterface`, `setTTL`, `setRecvBufferSize`, `setSendBufferSize` are all "NOT IMPLEMENTED" (`lib/types/UdpSocket.d.ts:149-191`) | `setBroadcast`, `joinMulticastGroup`, `leaveMulticastGroup`, `setMulticastTTL`, `setMulticastLoopback` (`ios/ExpoUdpModule.swift:92-120`) | As needed (none on iOS) | | |
| Reuse options | `reusePort` only (`lib/types/UdpSocket.d.ts:6-15`); iOS bug below; Android always reuses the address (§4.2) | `reuseAddress`, `reusePort` (`build/ExpoUdp.types.d.ts:4-8`) | | | |
| Expo config plugin | none needed; its Android manifest merges `INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE`, `CHANGE_WIFI_MULTICAST_STATE` (`android/src/main/AndroidManifest.xml:4-7`) | yes: `localNetworkUsageDescription`, `multicast` (`app.plugin.js:31-63`) | Optional | | |
| Web | none (module missing) | rejects with "expo-udp is only available on iOS and Android." (`build/ExpoUdpModule.web.js:2-4`) | Write a web stub | | |
| Maintenance | last publish 2023-01-26 | one release, one maintainer; built against `expo ^56.0.11`, `react-native 0.82.1` (`package.json:58,62`) | You | "for now only supports android" | minimal |
| **Verdict** | Works, but legacy | **Good base to vendor** | **Recommended** | unlikely (no iOS) | unlikely |

### 4.2 `react-native-udp@4.1.7` in detail

**API** (Node `dgram`-like):
- `createSocket({ type: 'udp4', reusePort?, debug? })` (`src/index.js:19`)
- `bind(port, address?, callback?)` (`src/UdpSocket.js:79`)
- `send(msg, offset, length, port, address, callback)` (`:228`)
- `setBroadcast(flag)` (`:293`), `addMembership(group)` (`:397`), `dropMembership(group)` (`:430`), `address()` (`:276`), `close()` (`:123`)

Events: `message`, `listening`, `error`, `close`.

**Known issues found in the code:**

1. **Interface ignored.** `addMembership` ignores the interface argument: "react-native-udp: addMembership() ignores `multicastInterface` parameter" (`src/UdpSocket.js:397-402`).
2. **iOS `reusePort: false` is not reliably false.** `BOOL reusePort = options[@"reusePort"] ?: NO;` converts an object pointer to `BOOL` (`ios/UdpSocketClient.m:100-101`). Passing `reusePort: false` still yields a non-nil `NSNumber`, so the flag can come out true. Omit the key or pass `true`.
3. **Android multicast lock.** `addMembership` creates and acquires a `WifiManager.MulticastLock` named `react-native-udp` (`android/src/main/java/com/tradle/react/UdpSockets.java:136-150`). `CHANGE_WIFI_MULTICAST_STATE` is declared in the library manifest (`android/src/main/AndroidManifest.xml:7`), so manifest merging adds it to the app.
4. **Redundant reuse call.** Android binds with `new MulticastSocket(socketAddress)` and then calls `setReuseAddress(true)` (`UdpSocketClient.java:76-77`). The second call is too late to matter, but it is redundant: the Java `MulticastSocket` constructor already enables `SO_REUSEADDR` before binding. The JDK documents this for both constructors: "... method is called to enable the SO_REUSEADDR socket option" (https://cr.openjdk.org/~alanb/sc-jdk26/api/java.base/java/net/MulticastSocket.html). Android's `java.net` comes from OpenJDK, so the same holds there (**likely**). Harmless.
5. **Base64 over the old bridge.** Every datagram is base64-encoded in JS and decoded natively, and vice versa (`src/UdpSocket.js:170,242`).
   - A 57-byte scan becomes 76 base64 characters; a one-frame `ptReal` of 76 bytes becomes 104 (our script, §4.8).
   - This is fine for 10-20 datagrams per second, but it is avoidable overhead.
6. **No timeouts.** No TTL or buffer setters (item list above). Not needed for unicast.
7. **Last published 2023-01-26.** It runs under the RN 0.88 New Architecture only through the legacy-module interop layer. Interop still exists: 0.88 has "no user-facing breaking changes" (RN 0.88 blog). There is no guarantee for future versions.

**Applicability:** **likely** to work on SDK 58 (not built here), but not the recommended base.

### 4.3 `@isvend/expo-udp@0.1.0` in detail

- **JS API** (promise-based, `build/ExpoUdp.types.d.ts`):
  - `createSocket({ type: 'udp4', reuseAddress, reusePort })`, `bind({ port, address })`, `send(data: Uint8Array | ArrayBuffer | string, { host, port })`, `close()`, `address()`, `setBroadcast`, `joinMulticastGroup(group, iface?)`, `setMulticastTTL`, `setMulticastLoopback`;
  - events `message` (`{ data: Uint8Array, remoteAddress, remotePort, family }`), `error`, `listening`, `close`;
  - error codes `ERR_SOCKET_CLOSED`, `ERR_BIND_FAILED`, `ERR_SEND_FAILED`, `ERR_RECEIVE_FAILED`, `ERR_MULTICAST_UNSUPPORTED`, `ERR_INVALID_ARGUMENT` (`build/ExpoUdp.types.d.ts:28`);
  - a `useUdpSocket` hook.
- **iOS implementation.**
  - Swift with Darwin sockets: `SO_REUSEADDR` / `SO_REUSEPORT` before bind (`ios/ExpoUdpModule.swift:286-291`), `sendto` (`:356`).
  - `SO_BROADCAST` (`:401`), `IP_ADD_MEMBERSHIP` (`:413`), `IP_MULTICAST_TTL` (`:446`).
  - Reads with a `DispatchSource` (`:170`) and emits `onMessage` with `Data` (`:202-208`).
- **Android implementation.** Kotlin coroutines, `MulticastSocket(null)` (unbound), `reuseAddress` set before bind (`android/src/main/java/expo/modules/udp/ExpoUdpModule.kt:41,49`). **No `MulticastLock`**: the code never takes one (no match for `MulticastLock` in the file). So multicast *receive* on Android would need one added.
- **Config plugin.**
  - Always writes `NSLocalNetworkUsageDescription`, with its own default text unless you pass `localNetworkUsageDescription` (`app.plugin.js:11,31-34,51-54`). Pass the project's own string, or it overrides `app.json:14`.
  - With `multicast: true` it adds `CHANGE_WIFI_MULTICAST_STATE` and the iOS entitlement `com.apple.developer.networking.multicast` (`app.plugin.js:39-45,57-62`).
  - **Never set `multicast: true` in the free-Apple-ID iOS build.** The entitlement cannot be provisioned (§4.5).
- **Licence** MIT (`registry:@isvend/expo-udp`).
- **Applicability:** **likely** usable on SDK 58 as is. It was built against SDK 56, so check `expo-modules-core` API drift when compiling.

### 4.4 Recommendation: a local Expo module `modules/govee-udp`

Why our own module instead of a dependency:

- **Exact needs.** The app needs a small, exact set of things (`lan.md` §3): one socket bound to `0.0.0.0:4002` with `SO_REUSEADDR`/`SO_REUSEPORT`, unicast `sendto`, a receive event with the source address, and close/rebind after the Local Network grant.
- **Base.** `@isvend/expo-udp` is MIT and already has exactly this code, so vendoring it (or writing the same ~300 lines) gives full control without a stale dependency.
- **iOS 27 / Xcode 27 changes** land in our code, not someone else's.

Create it with `npx create-expo-module@58.0.5 --local` (it goes in `modules/`, is autolinked, and needs no npm publish).

TypeScript surface (matches the discovery contract in `src/lib/govee/discovery.ts:11-32`):

```ts
// modules/govee-udp/src/index.ts  (sketch)
export type UdpMessage = { data: Uint8Array; host: string; port: number };
export interface GoveeUdp {
  open(port?: number): Promise<{ address: string; port: number }>; // bind 0.0.0.0:4002, reuse on
  send(data: Uint8Array, host: string, port: number): Promise<void>; // unicast only on iOS
  close(): Promise<void>;
  addListener(ev: 'message', cb: (m: UdpMessage) => void): { remove(): void };
  addListener(ev: 'error', cb: (e: { code: string; message: string }) => void): { remove(): void };
}
```

Native shape, copied from the verified `@isvend/expo-udp` code:

- **iOS:** `AsyncFunction("send") { (socketId: Int, bytes: Data, remote: ...) }`, `Events("onMessage", ...)`, `sendEvent("onMessage", payload)` (`ios/ExpoUdpModule.swift:52,72,208`).
- **Android:** `AsyncFunction("send") Coroutine { socketId: Int, bytes: ByteArray, remote: ... }` (`ExpoUdpModule.kt:90`).

**Rules to build into the module:**

- Map `EHOSTUNREACH` / `EPERM` on send to a typed `LOCAL_NETWORK_DENIED` error. Expose `reopen()` so JS can close and rebind after the user grants access (`lan.md` §0.1).
- Do not expose broadcast or multicast in the iOS build at all. An accidental send to `x.x.x.255` fails without the entitlement (§4.5).
- Emit `Uint8Array` and decode JSON in JS. Drop non-JSON datagrams, as Fefedu does (`Fefedu973_govee-control-center/server/lan.js:391-397`).

**Applicability:** **confirmed** as the cleanest path; nothing in it depends on the lamp.

### 4.5 iOS rules (Apple TN3179)

Source: https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy (fetched as `.md`). Everything in this section is **confirmed**.

**Which operations need the Local Network permission** ("Local network operations" table):

| Operation | Needs Local Network permission |
|---|---|
| Sending a UDP unicast | yes |
| Sending a UDP multicast | yes |
| Sending a UDP broadcast | yes |
| Connecting a UDP socket | yes |
| Receiving an incoming UDP unicast | **no** |
| Receiving an incoming UDP multicast | yes |
| Receiving an incoming UDP broadcast | yes |
| Making an outgoing TCP connection | yes |
| Listening for and accepting incoming TCP connections | no |

**Which operations need the multicast entitlement** `com.apple.developer.networking.multicast` ("Multicast operations": "To send or receive multicast or broadcast traffic, sign your app with the ... entitlement"):

| Operation | Needs the multicast entitlement |
|---|---|
| Sending a UDP unicast | **no** |
| Sending a UDP multicast | **yes** |
| Sending a UDP broadcast | **yes** |
| Receiving an incoming UDP unicast | no |
| Receiving an incoming UDP multicast | **yes** |
| Receiving an incoming UDP broadcast | **yes** |

Definitions and behaviour:

- **Local addresses.** "all multicast addresses (224.0.0.0/4, ff00::/8) and the IPv4 broadcast address (255.255.255.255) are local network addresses". A local network is one on a "broadcast-capable network interface ... Wi-Fi and Ethernet, but not cellular (WWAN) or VPN".
- **Info.plist key.** Add `NSLocalNetworkUsageDescription` to `Info.plist`. The project has it (`app.json:14`). `NSBonjourServices` is only needed for Bonjour, which the Govee protocol does not use.
- **Provisioning.** The entitlement is enabled in Xcode's capability editor or via "Provisioning with managed capabilities" (https://developer.apple.com/help/account/reference/provisioning-with-managed-capabilities). That is a developer-account (paid) workflow; a free Apple ID provisioning profile cannot carry it (`docs/ARCHITECTURE.md:13`).
- **First use.** "it may deny the operation immediately, before the user has responded to the alert ... add appropriate retry logic". So the first sweep usually fails; retry after the grant.
- **Background.** If the app is in the background and permission is undetermined, the system "denies that operation without presenting the local network alert" and does not record a decision.
- **Triggering the alert.** "There's no API to explicitly bring up the local network alert (FB8711182) ... One approach that works well is to connect a UDP socket to a local network address. This triggers the local network alert without generating any network traffic." There is also no API to query the current state.
- **Simulator.** "The simulator doesn't support local network privacy. Test ... on a real device."
- **Interfaces.** Do not assume `en0`; "run your service discovery code on *all* broadcast-capable interfaces".
- **Reset.** Uninstall the app to see the prompt again.

**What fails without the entitlement.**

- TN3179 does not name the errno. The sources that do:
  - Apple forum threads "IPV4 broadcast message No Route to Host" (https://developer.apple.com/forums/thread/758051) and "sendto() ... Nondeterministic 'No route to host' due to local network restrictions" (https://developer.apple.com/forums/thread/776630);
  - damient's macOS app: "No route to host" (`lan.md` §2.5, citing `damient_govee-toolkit/packages/rust/src/transport/error.rs:159-169`).
- **Expect `sendto` to fail with `EHOSTUNREACH` for `239.255.255.250` and `x.x.x.255`.** One forum thread title, "iOS UDP Multicast: Receiving works but sending silently fails" (https://developer.apple.com/forums/thread/815127), suggests the failure is not always an error. Only the title was seen, so treat it as low trust.
- Either way, no scan reply comes back.
- **Unicast to `<lamp-ip>:4001` and `:4003`, and the unicast replies to our port 4002, work without the entitlement**, given Local Network permission.

### 4.6 Android rules

- **MulticastLock.** Android Wi-Fi drivers filter multicast unless an app holds a `WifiManager.MulticastLock`. Creating one requires `android.permission.CHANGE_WIFI_MULTICAST_STATE`, a normal permission granted at install. Only needed to **receive** multicast; Govee scan replies are unicast to port 4002 (`lan.md` §2.3), so the lock is optional even when scanning by multicast. Platform knowledge, consistent with react-native-udp's code (`UdpSockets.java:136-150`). **confirmed**
- **Android 17 local network permission** (https://developer.android.com/privacy-and-security/local-network-permission). Everything here is **confirmed**.
  - "Starting in Android 17 (API level 37), local network protections are enforced using the `ACCESS_LOCAL_NETWORK` runtime permission."
  - Enforced for apps that target SDK 37 or higher. Apps targeting 36 or lower get an implicit grant through `INTERNET` "for now".
  - It belongs to the `NEARBY_DEVICES` permission group. "If a user has already granted another permission in this group (such as Bluetooth permissions), they won't be re-prompted".
  - Without it, "UDP errors and general permission denials will typically result in an EPERM error code"; TCP times out.
  - The Android 16 opt-in (`RESTRICT_LOCAL_NETWORK` compat flag, `NEARBY_WIFI_DEVICES`) is deprecated.
- **Today.** SDK 58 targets 36, so nothing is enforced yet. When `targetSdkVersion` moves to 37:
  - declare `<uses-permission android:name="android.permission.ACCESS_LOCAL_NETWORK"/>`;
  - request it at runtime before the first scan;
  - treat `EPERM` like the iOS denial.

### 4.7 Permission matrix for Lamp Studio

| Operation | iOS, free Apple ID | Android (target 36) | Android (target 37+) |
|---|---|---|---|
| Bind `0.0.0.0:4002` and receive unicast replies | nothing needed | `INTERNET` | `INTERNET` + `ACCESS_LOCAL_NETWORK` |
| Unicast scan to `<ip>:4001`, commands to `<ip>:4003` | Local Network permission (prompt) | `INTERNET` | + `ACCESS_LOCAL_NETWORK` (runtime) |
| Directed broadcast `x.x.x.255:4001` or `255.255.255.255` | **impossible** (entitlement) | `INTERNET` | + `ACCESS_LOCAL_NETWORK` |
| Multicast scan to `239.255.255.250:4001` | **impossible** (entitlement) | `INTERNET` | + `ACCESS_LOCAL_NETWORK` |
| Receive multicast | **impossible** | `CHANGE_WIFI_MULTICAST_STATE` + `MulticastLock` | same + `ACCESS_LOCAL_NETWORK` |

Applicability: **confirmed** (platform rules). The H8076 replies by unicast (`lan.md` §2.3, **likely**), so the iOS column is enough to find and drive it.

### 4.8 Discovery for this app, worked

Numbers from `/home/user/scratch-scripts/rn/worked_examples.py` (output in `worked_examples.out.txt`). Datagram contents from `lan.md` §2.2 and §4.

**Scan datagram**, sent to `<host>:4001`. 57 bytes:

```
text  {"msg":{"cmd":"scan","data":{"account_topic":"reserve"}}}
hex   7b 22 6d 73 67 22 3a 7b 22 63 6d 64 22 3a 22 73 63 61 6e 22 2c 22 64 61 74 61 22 3a 7b
      22 61 63 63 6f 75 6e 74 5f 74 6f 70 69 63 22 3a 22 72 65 73 65 72 76 65 22 7d 7d 7d
b64   eyJtc2ciOnsiY21kIjoic2NhbiIsImRhdGEiOnsiYWNjb3VudF90b3BpYyI6InJlc2VydmUifX19   (76 chars; what react-native-udp would carry)
```

**Other datagrams** (to `<lamp-ip>:4003`):

| Datagram | Bytes | base64 chars |
|---|---|---|
| `{"msg":{"cmd":"turn","data":{"value":1}}}` | 41 | 56 |
| `{"msg":{"cmd":"colorwc","data":{"color":{"r":255,"g":0,"b":0},"colorTemInKelvin":0}}}` | 85 | 116 |
| `{"msg":{"cmd":"colorwc","data":{"color":{"r":0,"g":0,"b":0},"colorTemInKelvin":4000}}}` | 86 | 116 |
| `{"msg":{"cmd":"devStatus","data":{}}}` | 37 | 52 |
| `{"msg":{"cmd":"ptReal","data":{"command":["MwEBAAAAAAAAAAAAAAAAAAAAADM="]}}}` (BLE power-on frame over LAN) | 76 | 104 |

**/24 sweep budget.** 253 targets: `.1`-`.254` without the phone's own address.

| Pacing | Time to send | Payload |
|---|---|---|
| 2 ms | 506 ms | 14,421 bytes |
| 3 ms | 759 ms | 14,421 bytes |
| 4 ms | 1,012 ms | 14,421 bytes |

With the default budget of `discoverLamps({ timeoutMs: 4000 })` (`src/lib/govee/discovery.ts:12-13`) and 3 ms pacing, 3,241 ms remain to collect replies on 4002.

**Flow** (iOS; Android adds a multicast scan up front):

1. Read the phone's IPv4 with `expo-network` `getIpAddressAsync()` (`lan.md` §0.1). Assume /24, and offer manual IP entry.
2. `open(4002)`. On iOS the first `send` may trigger the Local Network alert and fail at once (§4.5). Show "Allow Local Network, then tap Retry". After a failure, `close()` and `open()` again before retrying (`lan.md` §0.1).
3. Send the cached IP's scan first (1 s window). Then sweep at 3 ms pacing, and collect until the budget ends. Keep replies whose `data.sku` starts with `H8076`. Upsert by `data.device`, using `data.ip` or the source address (pattern: `Fefedu973_govee-control-center/server/lan.js:429-451`).
4. On Android only: also send the scan to `239.255.255.250:4001` and to the directed broadcast, as Fefedu does (`server/lan.js:146-157`). It computes the broadcast as `(ip & mask) | ~mask` (`:35-44`).

**Applicability:** **likely** (the reply behaviour is lamp-side and rated *likely* in `lan.md`).

### 4.9 Other UDP notes

- **No `react-native-udp` + `expo-udp` mix.** Never run two libraries that both bind 4002. Under `SO_REUSEPORT`, unicast replies would be split between the sockets (`lan.md` §3.2). **confirmed**
- **App lifecycle.** iOS may suspend the process in the background, and sockets stop delivering. Close the socket on `AppState` `background` and reopen on `active`. This matches `docs/ARCHITECTURE.md:129` ("stop when the app goes to background"). **confirmed** (platform behaviour)
- **Wi-Fi check.** `@react-native-community/netinfo@12.0.1` (SDK pin) or `expo-network` can tell whether the phone is on Wi-Fi before a sweep. On cellular, iOS treats nothing as a local network (TN3179). **confirmed**

---

## 5. Bluetooth LE

Lamp-side facts (service `00010203-0405-0607-0809-0a0b0c0d1910`, write `…2b11` without response, notify `…2b10`, 20-byte frames, `aa 01` keep-alive, encryption) are in `ble.md` §3, §7-10. This section is about the React Native side.

### 5.1 Libraries compared

| | `react-native-ble-manager@13.0.2` | `react-native-ble-nitro@1.16.3` | `react-native-ble-plx@3.5.1` |
|---|---|---|---|
| Architecture | TurboModule (`codegenConfig` `BleManagerSpec`). README: "RN 0.76+ only the new architecture is supported" (`npm:react-native-ble-manager@13.0.2/README.md:18`) | Nitro (JSI); peers `react-native >=0.76.0`, `react-native-nitro-modules >=0.35.0` | Old bridge (`BlePlxModule extends ReactContextBaseJavaModule`), RxAndroidBle 1.17.2 |
| Minimum OS | iOS 15.1+, Android API 23+ (`README.md:26-27`) | | |
| Expo config plugin | built in (`app.plugin.js`; options `isBleRequired`, `neverForLocation`, `companionDeviceEnabled`, `bluetoothAlwaysPermission`: `plugin/build/withBLE.js:11-13`, `plugin/build/withBluetoothPermissions.js:6-11`) | built in (`isBackgroundEnabled`, `modes`, `bluetoothAlwaysPermission`) | built in (`isBackgroundEnabled`, `modes`, `bluetoothAlwaysPermission`, `neverForLocation`); README: "Tested against Expo SDK 49", compat table up to "Expo 51" (`npm:react-native-ble-plx@3.5.1/README.md:50,76`) |
| Write without response | `writeWithoutResponse(id, svc, chr, data: number[], maxByteSize = 20, queueSleepTime = 10)` (`dist/esm/index.d.ts:82`) | `writeCharacteristic(id, svc, chr, data: number[], withResponse = false)` (`lib/manager.d.ts:235`) | `writeCharacteristicWithoutResponseForDevice(id, svc, chr, base64)` (`src/index.d.ts:1345`) |
| Notifications | `startNotification(id, svc, chr)` (`:128`) + event | `subscribeToCharacteristic(...)` returns a subscription (`lib/manager.d.ts:244`) | `monitorCharacteristicForDevice(...)` (`src/index.d.ts:1367`) |
| MTU | `requestMTU(id, mtu)` (`:249`), Android only in effect | `requestMTU` returns "on iOS: current MTU size as it is handled by iOS itself" (`lib/manager.d.ts:162-167`) | `requestMTUForDevice` (`src/index.d.ts:1181`); `device.mtu` (`:788`) |
| Data format | `number[]` | `number[]` (`ByteArray`) at the API, `ArrayBuffer` natively (`lib/specs/NativeBleNitro.nitro.d.ts:2,138`) | base64 strings |
| R8 / ProGuard | | ships consumer keep rules | |
| Expo Go | no | no | no: "cannot be used in the 'Expo Go' app because it requires custom native code" (`README.md:77`) |
| Published | 2026-11-23 | 2026-11-16 | 2026-02-18 |

**Recommendation.** `react-native-ble-manager@13.0.2`: New-Architecture-native, active, has the exact `writeWithoutResponse` the lamp needs (`ble.md` §3), and a built-in plugin. `react-native-ble-nitro` is a good second if JSI speed matters (it does not at 20-30 frames per second). Avoid `@config-plugins/react-native-ble-plx` (deprecated). **likely** (depends on BLE being needed, §5.4).

### 5.2 Permissions and config

**iOS.**

- `NSBluetoothAlwaysUsageDescription` is required; the plugins write it (`withBluetoothPermissions.js:8-11`).
- No entitlement is needed, so this works with a free Apple ID. **confirmed**
- Background BLE (`UIBackgroundModes: bluetooth-central`) is an Info.plist key, not an entitlement. It is not needed: `ble.md` §10.3 releases the link in the background.

**Android 12+ (API 31+)** (from `react-native-ble-manager`'s plugin):

| Permission | Added by plugin | Notes |
|---|---|---|
| `BLUETOOTH`, `BLUETOOTH_ADMIN` | yes (`plugin/build/withBLE.js:18-19`) | legacy, effective up to API 30 |
| `BLUETOOTH_CONNECT` | yes (`withBLE.js:20`) | runtime on 31+ |
| `BLUETOOTH_SCAN` | yes; with `neverForLocation: true` it gets `android:usesPermissionFlags="neverForLocation"` (`plugin/build/withBLEAndroidManifest.js:83-94`) | runtime on 31+ |
| `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION` | yes; `maxSdkVersion 30` when `neverForLocation` (`withBLEAndroidManifest.js:31-66`) | needed for scanning only up to Android 11 |

- At runtime on Android 12+, request `BLUETOOTH_SCAN` and `BLUETOOTH_CONNECT` with `PermissionsAndroid.requestMultiple` before scanning. **confirmed**
- Use `neverForLocation: true`: the lamp is found by name and service, not used for location. If scan results ever come back empty for beacon-style advertisements, drop the flag; `neverForLocation` can filter some of them. Platform knowledge. **likely**

### 5.3 Govee link in JS

- **Frames are 20 bytes; byte 19 is the XOR of bytes 0-18.** Worked frames (our script):

  | Frame | Hex | ble-plx (base64) | ble-manager / ble-nitro (`number[]`) |
  |---|---|---|---|
  | keep-alive `aa 01` | `aa 01 00 … 00 ab` | `qgEAAAAAAAAAAAAAAAAAAAAAAKs=` | `[170,1,0,…,0,171]` |
  | power on | `33 01 01 00 … 00 33` | `MwEBAAAAAAAAAAAAAAAAAAAAADM=` | `[51,1,1,0,…,0,51]` |
  | power off | `33 01 00 00 … 00 32` | `MwEAAAAAAAAAAAAAAAAAAAAAADI=` | `[51,1,0,0,…,0,50]` |

  The power base64 strings match `lan.md` §4.6.4.
- **Encryption** (`ble.md` §0, §7, §8: the H8076 is *likely* encrypted):
  - V1 needs AES-128-ECB and RC4; V2 needs AES-128-GCM.
  - `@noble/ciphers@2.4.0` (pure JS, ESM) exports `ecb`, `gcm`, `ctr`, `cbc` from `@noble/ciphers/aes.js`. Its `gcm` uses a 16-byte tag; for the 12-byte-tag variant, compute the 16-byte tag and truncate (`ble.md` §8.6).
  - RC4 is about 20 lines of JS.
  - `expo-crypto@58.0.9` only has AES-GCM (no ECB), so it cannot do V1.
  - `react-native-quick-crypto@1.1.10` (Node `crypto` API, Nitro) can do both, but adds a native dependency for no gain.
  - **likely**
- **MTU.** V2 needs ATT MTU ≥ 53 (`ble.md` §9). iOS negotiates the MTU itself; `requestMTU` only matters on Android. Read the MTU after connecting before choosing V2. **likely**
- **Write queue.** One serial queue, ≤ 20-30 frames per second, `aa 01` every 2 s while a screen is open, release the link in the background (`ble.md` §10.3). `ble-manager`'s `writeWithoutResponse` has its own `queueSleepTime = 10` ms between chunks (`dist/esm/index.d.ts:82`); keep `maxByteSize = 20` so a frame is never split. **likely**

### 5.4 When BLE is needed at all

LAN covers power, brightness, colour, white, scenes and frame streaming for the H8076 (`lan.md` §0, §8). BLE matters only for:

- first setup without LAN Control;
- a router that isolates clients;
- features that LAN `ptReal` turns out not to carry on this firmware.

Ship LAN first; add BLE behind the same `LampTransport` interface later. **likely**

---

## 6. Audio-reactive sync from the phone microphone

### 6.1 Two different features

- **The lamp's own music mode.** The lamp has its own microphone. One frame, `33 05 0f <mode> <sensitivity> …`, picks one of six cloud music modes (`packets.md` §0 row "Music, the six cloud modes", §9.2-9.3). It needs no phone microphone, works with the app closed, and has the lowest latency. **likely**
- **Phone-driven sync** (this section). The app listens to the microphone, computes energy per band, and streams colour frames to the lamp. This allows custom effects and AI-designed palettes, but only while the app runs. **confirmed** (the phone side)
  - The Govee app's own phone-microphone mode streams 7-byte `a5 02 83 R G B <sum>` frames over BLE, or uses the LAN `razer` channel (`packets.md` §9.6; `lan.md` §4.7). Whether the H8076 accepts it is **unknown**.
  - The plan below uses LAN `ptReal` colour frames, which are rated *likely* (`lan.md` §4.6). Swap the output stage if `razer` proves to work on the hardware.

Offer both: the lamp's mode as the default, phone sync as the "Studio" option (`CLAUDE.md:11`: simple first).

### 6.2 Phone-side options

| Option | What it gives | Latency / rate | Platforms | Verdict |
|---|---|---|---|---|
| `expo-audio@58.0.12` recorder metering | `useAudioRecorder(options)` (`npm:expo-audio@58.0.12/build/ExpoAudio.d.ts:145`) with `isMeteringEnabled: true` (`build/Audio.types.d.ts:411`) gives `RecorderState.metering`, "Current audio level/volume being recorded" (`:312`), unit not documented. `useAudioRecorderState(recorder, interval = 500)` polls every 500 ms by default (`build/utils/useAudioRecorderState.js:29`) | loudness only, 2-10 Hz | iOS, Android | Fine for a "pulse with volume" effect only |
| **`expo-audio@58.0.12` `useAudioStream`** | Real-time PCM: options `sampleRate` (default 48000), `channels` (default 1), `encoding` `'float32' \| 'int16'` (default float32), `onBuffer({ data: ArrayBuffer, sampleRate, channels, timestamp })` (`build/AudioStream.types.d.ts:4-41`). `stream.start()` / `stream.stop()` (`:108,113`); needs `requestRecordingPermissionsAsync()` first (`build/AudioStream.d.ts:1-7`) | 100 ms buffers: iOS `installTap` with `bufferSize = targetSampleRate * 0.1` (`ios/AudioStream.swift:72-74`); Android `DEFAULT_BUFFER_DURATION_MS = 100` with fallback rates 48000, 44100, 16000, 22050, 8000 (`android/src/main/java/expo/modules/audio/AudioStream.kt:22-23`) | iOS, Android. **Web: stub** returning `{ stream: null, isStreaming: false }` (`build/AudioStream.web.js:1-6`) | **Recommended**: already SDK-aligned, no extra native library |
| `react-native-audio-api@1.0.2` | Web Audio API in React Native. `AudioRecorder.onAudioReady({ sampleRate, bufferLength, channelCount }, cb)`: "Smaller buffers reduce latency but increase CPU load" (`npm:react-native-audio-api@1.0.2/lib/typescript/module/types.d.ts:237-250`; `core/AudioRecorder.d.ts:80`). `recorder.connect(context, destination)` (`core/AudioRecorder.d.ts:56`) into `context.createAnalyser()` (`core/BaseAudioContext.d.ts:65`) with `fftSize`, `smoothingTimeConstant`, `getByteFrequencyData` / `getFloatFrequencyData` | Configurable buffer (for example 1024 samples ≈ 21 ms at 48 kHz) | iOS, Android, web (`lib/typescript/module/web-core/AnalyserNode.web.d.ts`) | Upgrade path for tighter beat sync. About 15 MB package; its plugin adds background audio by default (§6.4) |
| `@siteed/audio-studio@3.2.2` | Recording with feature extraction | | | Not needed |
| Browser (web build) | `navigator.mediaDevices.getUserMedia` + Web Audio `AnalyserNode` | | Web | Use on web instead of `useAudioStream` |

### 6.3 Pipeline, worked

All numbers from our script (`worked_examples.out.txt` §4-5).

1. **Capture.** `useAudioStream({ sampleRate: 48000, channels: 1, encoding: 'float32', onBuffer })`. Every 100 ms one buffer of **4,800 samples = 19,200 bytes** (int16 would be 9,600). Check `buffer.sampleRate`: "The actual rate may differ if the hardware cannot deliver it" (`build/AudioStream.types.d.ts:6-8`).
2. **Window.** Take the newest 2,048 samples (42.7 ms) and apply a Hann window.
3. **FFT.** 2,048 points gives a bin width of 23.44 Hz at 48 kHz:

   | Band | Range | Bins |
   |---|---|---|
   | bass | 20-250 Hz | 1..10 |
   | mid | 250-2,000 Hz | 11..85 |
   | treble | 2,000-8,000 Hz | 86..341 |

   A 4,096-point FFT gives 11.72 Hz bins and an 85.3 ms window.
4. **Check.** A synthetic buffer of 80 Hz at amplitude 0.6 plus 4 kHz at 0.2 gives energy shares bass 0.900, mid 0.000, treble 0.100, and RMS 0.451 (−6.9 dBFS). The script asserts all of these.
5. **Map.**
   - Brightness: map loudness from −60..0 dBFS to 1-100 % (−6.9 dBFS → 88 %).
   - Colour: bass to hue or saturation, treble to sparkle on top segments.
   - Use attack/decay smoothing and automatic gain control: track a slow running maximum so quiet rooms still move the lamp.
6. **Send** at most one LAN datagram per buffer: **10 frames per second**, which is the LAN `maxFps` for `ptReal` (`lan.md` §0.1). One datagram holds one `33 05 15 01` frame per distinct colour, at most 12-15 frames (`lan.md` §4.6.3). Over BLE, stay under 20-30 writes per second (`ble.md` §10.3).
7. **Latency.** About 100 ms buffer + FFT + UDP + lamp. Estimated 150-250 ms end to end. **unknown** until measured on the H8076.

The JS FFT is small (2,048 points, 10 times a second) and needs no native code. Run it off the UI thread if profiling shows jank. `react-native-worklets@0.13.0` is already a dependency (`package.json:38`). **confirmed** for the phone side; the effect quality on the lamp is **unknown**.

### 6.4 Permissions and plugin settings

- **expo-audio plugin options:** `microphonePermission`, `recordAudioAndroid = true`, `enableBackgroundRecording = false`, `enableBackgroundPlayback = true` (`npm:expo-audio@58.0.12/plugin/build/withAudio.js:22`).
  - Because `enableBackgroundPlayback` **defaults to true**, the plugin adds `UIBackgroundModes: audio` on iOS (`:28-34`), and `FOREGROUND_SERVICE` + `FOREGROUND_SERVICE_MEDIA_PLAYBACK` on Android (`:46-50`), even for an app that never plays audio.
  - Set `enableBackgroundPlayback: false` unless background audio is wanted.
  - `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS` are always added (`:40-41`).
  - **confirmed**
- **Background music sync with the screen locked** is possible on iOS:
  - set the plugin's `enableBackgroundRecording: true`, and `setAudioModeAsync({ allowsRecording: true, allowsBackgroundRecording: true })` (`build/Audio.types.d.ts:601,623`);
  - Expo's audio docs: "On iOS, background recording continues seamlessly when the app is in the background or the screen locks". On Android it needs a foreground service with a persistent notification (https://docs.expo.dev/versions/latest/sdk/audio.md);
  - `UIBackgroundModes` is an Info.plist key, not an entitlement, so this works with a free Apple ID;
  - it conflicts with `docs/ARCHITECTURE.md:129` (stop in background) and costs battery, so make it an explicit opt-in if at all.
  - **likely**
- **react-native-audio-api plugin defaults:** `iosBackgroundMode: true`, `androidForegroundService: true`, `androidFSTypes: ['mediaPlayback']`, permissions `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_MEDIA_PLAYBACK` (`npm:react-native-audio-api@1.0.2/lib/commonjs/plugin/withAudioAPI.js:14-17`). Turn them off if it is adopted only for analysis.
- **iOS usage string:** `NSMicrophoneUsageDescription`, written by either plugin.
- **Runtime permission:** call `requestRecordingPermissionsAsync()` before `start()`.

---

## 7. Background execution, schedules and local notifications

### 7.1 iOS: what can and cannot run

| Mechanism | What it does | Limits | Source |
|---|---|---|---|
| `expo-background-task@58.0.13` | Runs a JS task through `BGTaskScheduler` | "Defaults to once every 12 hours (The minimum interval is 15 minutes)" (`npm:expo-background-task@58.0.13/build/BackgroundTask.types.d.ts:34-41`). The system picks the time. "Background tasks are stopped if the user kills the app". "tasks can run for minutes, but the system can interrupt the process at any time". Not on the simulator. Testing: `triggerTaskWorkerForTestingAsync()`, development builds only | https://docs.expo.dev/versions/latest/sdk/background-task.md |
| Its config plugin | Adds `UIBackgroundModes: processing` and `BGTaskSchedulerPermittedIdentifiers` (`com.expo.modules.backgroundtask.processing`) | Info.plist only, no entitlement | `plugin/build/withBackgroundTask.js:21-31` |
| `beginBackgroundTask` (used by `react-native-background-actions@4.2.0` on iOS) | Finishes work after the app leaves the foreground | "won't keep your app in the background forever"; ".start() ... on the background ... will not have any effect on iOS" | `react-native-background-actions` README (https://raw.githubusercontent.com/Rapsssito/react-native-background-actions/master/README.md, lines 14, 94) |
| Background audio session | Keeps the process alive while recording or playing | Indicator shown, battery cost | §6.4 |
| Local notification (`expo-notifications`) | Fires at an exact time | Runs **no JS** when it fires; JS runs only when the user taps it (`addNotificationResponseReceivedListener`). Headless background tasks exist only for remote notifications ("When the app is terminated, only a Headless Background Notification triggers the task execution") | https://docs.expo.dev/versions/latest/sdk/notifications.md |

**Conclusion for "turn the lamp on at 07:00" on iOS.** Nothing in the app can do this reliably while the app is closed. **confirmed** Options, best first:

1. **Lamp-side timers.**
   - The lamp runs them with no phone at all; they are set in the Govee Home app today.
   - Writing them from Lamp Studio needs the timer frames. These are undocumented for H6076/H8076; only speculative H6179/H6099 layouts exist (`packets.md` §13).
   - **unknown**
2. **A local notification at the time, with an action** ("Start Sunrise"). The user's tap opens the app (`useLastNotificationResponse`), which then runs the program in the foreground. Reliable, one tap. **confirmed**
3. **App open as a "night stand"** with `expo-keep-awake`: the player runs schedules while the screen stays on. **confirmed**
4. **Shortcuts personal automation** at a time of day that opens `lampstudio://run?program=…`. The scheme is `app.json:8`. Whether it runs without unlocking and brings the app to the foreground reliably is **unknown**; test it before promising it.
5. Govee cloud API schedules: no such endpoint is known (`lan.md`, `scenes.md`). **unknown**

### 7.2 Android

- **`expo-background-task`.** WorkManager, minimum 15 minutes, OS-scheduled (docs above). Not for exact times. **confirmed**
- **Exact-time notifications.**
  - `expo-notifications` `delivery: 'alarmClock'` "uses `setAlarmClock()`. The system delivers these alarms at the requested time and does not defer them for battery optimization ... Requires the `SCHEDULE_EXACT_ALARM` or `USE_EXACT_ALARM` permission on Android 12 and higher. Without the permission, the notification is scheduled as `'bestEffort'`" (`npm:expo-notifications@58.1.10/build/Notifications.types.d.ts:132-145`).
  - The docs add that Android 14+ denies `SCHEDULE_EXACT_ALARM` by default for new installs, and Google Play restricts `USE_EXACT_ALARM` to alarm, timer and calendar apps. A sideloaded APK is not bound by Play policy.
  - Still no JS at fire time. **confirmed**
- **Foreground service.**
  - `react-native-background-actions@4.2.0` keeps JS running with a persistent notification. It must declare a `foregroundServiceType` matching the manifest, for example `dataSync` (`FOREGROUND_SERVICE_DATA_SYNC`) or `connectedDevice` (`FOREGROUND_SERVICE_CONNECTED_DEVICE`) (README lines 121, 148-167).
  - On Android 12+, starting it from the background "rejects with `E_START_NOT_ALLOWED`" (line 94). On API 34+ the OS can stop a service that exceeds its type's time limit (line 239).
  - Running a sunrise program at an exact time with the app closed therefore needs one of two things. Either a foreground service started earlier that stays alive until the time, or custom native code: an `AlarmManager` receiver that starts a headless JS task.
  - Neither is provided by Expo out of the box. **likely**

### 7.3 Local notifications: details (`expo-notifications@58.1.10`)

- **Trigger inputs** (`build/Notifications.types.d.ts:258-375`):

  | Type | Fields | Platforms |
  |---|---|---|
  | `DAILY` | `hour`, `minute`, optional `delivery` | both |
  | `WEEKLY` | `weekday` 1-7 (1 = Sunday), `hour`, `minute` | both |
  | `MONTHLY` | `day`, `hour`, `minute` | both |
  | `YEARLY` | | both |
  | `DATE` | `date` | both |
  | `TIME_INTERVAL` | `seconds`, `repeats` | both |
  | `CALENDAR` | date components | iOS only (`@platform ios`, `:273`) |

  The Expo docs page lists the *weekly* and *yearly* trigger interfaces as Android-only. That refers to the scheduled-trigger objects the API returns; the input types have no platform restriction in the code. Code wins (§11).
- **Expo Go.** "Local notifications (in-app notifications) remain available in Expo Go" (docs page). **confirmed**
- **Free Apple ID: turn off remote notifications.**
  - The plugin's iOS part defaults `enableRemoteNotifications = true`, which writes the `aps-environment` entitlement (`plugin/build/withNotificationsIOS.js:45-55`).
  - Prebuild applies the expo-notifications plugin automatically whenever the package is installed, even when `app.json` does not list it. It is one of the `versionedExpoSDKPackages` (`node_modules/@expo/prebuild-config/build/plugins/withDefaultPlugins.js:150-172`; wrapper `build/plugins/unversioned/createLegacyPlugin.js:24-48`).
  - So **list it explicitly with `"enableRemoteNotifications": false`** (§15). A free personal team cannot provision the Push Notifications capability. **confirmed** for the plugin behaviour; **likely** that Sideloadly would fail or strip the entitlement otherwise.
- **iOS pending limit.** iOS keeps only a limited number of pending local notifications per app (commonly cited as 64; not verified in this session). Schedule repeating triggers rather than one notification per day. **unknown**
- **Android 13+.** `POST_NOTIFICATIONS` is a runtime permission; `requestPermissionsAsync()` covers it. Platform knowledge. **confirmed**

---

## 8. Secure storage and the Claude API

### 8.1 `expo-secure-store@58.0.3`

- **API** (`node_modules/expo-secure-store/build/SecureStore.d.ts`): `getItemAsync(key, options?)` (`:128`), `setItemAsync(key, value, options?)` (`:142`), `deleteItemAsync` (`:110`), `isAvailableAsync` (`:101`), synchronous `getItem` / `setItem` (`:155`).
- **Options:** `keychainService` (`:46`), `requireAuthentication` (`:64`), `requireConfirmation` (`:73`, Android, new in SDK 58 per the changelog), `authenticationPrompt` (`:77`), `keychainAccessible` with default `WHEN_UNLOCKED` (`:83-86`). The constants include `AFTER_FIRST_UNLOCK` and `*_THIS_DEVICE_ONLY` (`:7-39`).
- **Web:** the web build is `export default {}` (`build/ExpoSecureStore.web.js:1`). Hence the project's `localStorage` fallback on web (`src/lib/store/secrets.ts:18-23,32-36`). On web the key is as safe as the browser profile, which is acceptable for a preview with the owner's own key.
- **Plugin:** options `faceIDPermission` and `configureAndroidBackup = true`. The latter adds backup and data-extraction rules so secure-store entries are not restored to a new device where they would be undecryptable (`plugin/build/withSecureStore.js:22-34`). It also writes a default `NSFaceIDUsageDescription` (`:24`).
- **Recommendation:**
  - `keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` if a background task ever needs the key.
  - The default `WHEN_UNLOCKED` is fine for foreground-only use.
  - Do not use `requireAuthentication` for the API key: every AI call would prompt Face ID.
  - **confirmed**
- **Sideload caveat.** Keychain items belong to the app's signing team and bundle identifier. If a 7-day refresh in Sideloadly keeps the same Apple ID and bundle ID, the key should survive. If either changes, the app starts with an empty Keychain. Sideloadly may rewrite bundle IDs for free accounts ("we are forced to set a unique bundle ID", https://sideloadly.io/faq). Keep the "paste your key" screen cheap to reach. **unknown** until tested on the phone.

### 8.2 Calling Claude from React Native

**SDK behaviour, verified in `node_modules/@anthropic-ai/sdk` (1.15.0):**

| Fact | Source |
|---|---|
| Browser detection is `typeof window !== 'undefined' && typeof window.document !== 'undefined' && typeof navigator !== 'undefined'`; false on native React Native, true on react-native-web | `internal/detect-platform.js:5-13` |
| Without `dangerouslyAllowBrowser` in a browser-like environment, the constructor throws "It looks like you're running in a browser-like environment" | `client.js:146-147` |
| `dangerouslyAllowBrowser: true` adds the header `anthropic-dangerous-direct-browser-access: true`, which the API needs for CORS | `client.js:979-980` |
| API version header `anthropic-version: 2026-10-21` | `client.js:982` |
| The API key is sent as `Authorization: Bearer <key>` (the API also accepts `x-api-key`) | `client.js:453-458`; claude-api skill `shared/admin-api.md:16` |
| Custom fetch option: `fetch?: Fetch` ("Specify a custom `fetch` function implementation") | `client.d.ts:119,255` |
| Streaming on React Native's default fetch throws "The default react-native fetch implementation does not support streaming. Please use expo/fetch" | `core/streaming.js:202`; `internal/decoders/jsonl.js:41` |
| Non-streaming guard: if no timeout is configured, a non-streaming call whose `max_tokens` implies more than 10 minutes (`60 min × max_tokens / 128000 > 10 min`, so `max_tokens` above about 21,333) throws "Streaming is required for operations that may take longer than 10 minutes". A client-level `timeout` skips the guard | `resources/messages/messages.js:252-256`; `client.js:925-933` |
| Structured output: `client.messages.parse({ ..., output_config: { format: zodOutputFormat(schema) } })` returns `message.parsed_output` | `resources/messages/messages.d.ts:218-237`; `helpers/zod.d.ts:12`; beta: `helpers/beta/zod.d.ts:14` |
| Wire format: `output_config.format = { type: 'json_schema', schema }`; `output_config.effort` in `low`, `medium`, `high`, `xhigh`, `max` | `resources/messages/messages.d.ts:3726-3734,3946-3959` |
| `expo/fetch` returns `FetchResponse` whose `body` is a `ReadableStream`; on web `expo/fetch` is `globalThis.fetch` | `node_modules/expo/build/winter/fetch/fetch.d.ts:3`; `FetchResponse.d.ts:37`; `fetch.web.d.ts:1` |

**The project's client** (`src/lib/ai/client.ts:6-17`): `new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: 300_000 })`.

- One retry at most is right for a billed generation.
- The 5-minute client timeout disables the non-streaming guard above. With `max_tokens: 16000` (`docs/ARCHITECTURE.md:162`) the guard would not fire anyway.
- Non-streaming `parse` works on the default React Native fetch.
- To stream (progress text while a long program is written), add `fetch` from `expo/fetch`. The types differ slightly from the SDK's `Fetch` type, so a cast may be needed; check with `npm run typecheck`.

```ts
import Anthropic from '@anthropic-ai/sdk';
import { fetch as expoFetch } from 'expo/fetch';
export const createStreamingClient = (apiKey: string) =>
  new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: 300_000,
                  fetch: expoFetch as unknown as typeof globalThis.fetch });
```

**API rules that matter for the app** (claude-api skill, `shared/models.md:66,83,91`; `shared/model-migration.md:418`). **confirmed**

- **API version.** On `2026-10-21`, `temperature`, `top_p` and `top_k` are rejected at any value. Steer with the prompt, never with sampling parameters.
- **`claude-opus-5-5`** (the default model):
  - $4 / $20 per million tokens, 1M context, 128K output;
  - thinking cannot be disabled; `effort` is the only control (default `medium`);
  - forced `tool_choice` returns 400;
  - refusals come back as `stop_reason: "refusal"`. The architecture already plans the server-side fallback beta (`docs/ARCHITECTURE.md:159-162`).
- **`claude-haiku-5-5`:** $0.10 / $0.50 per million tokens at ≤ 100K-token prompts, and "there is no server-side fallback for this model".

**Raw fetch fallback** (only if the SDK is ever dropped; the skill's rule is "SDK by default"). Worked request from our script:

```
POST https://api.anthropic.com/v1/messages
content-type: application/json
anthropic-version: 2026-10-21
x-api-key: <the owner's key, read from expo-secure-store>
anthropic-dangerous-direct-browser-access: true        (web only)

{"model":"claude-opus-5-5","max_tokens":4096,"system":"You write light programs for a Govee H8076 floor lamp. Reply with JSON only.","messages":[{"role":"user","content":"slow warm sunrise over 20 minutes"}],"output_config":{"format":{"type":"json_schema","schema":{"type":"object","properties":{"name":{"type":"string"},"steps":{"type":"array","items":{"type":"object"}}},"required":["name","steps"],"additionalProperties":false}}}}
```

The script uses `max_tokens: 4096` only to keep the example short. Thinking is always on for Opus 5.5 and counts against `max_tokens`, so use the architecture's 16000 (`docs/ARCHITECTURE.md:162`).

**Security notes.**

- The key is the owner's, on the owner's phone; there is no server to proxy through.
- Never log it.
- Mask it in the UI.
- Let the user delete it: `setSecret(name, null)` (`src/lib/store/secrets.ts:32-36`).
- Give the key a spend limit in the Claude Console.

**Applicability:** **confirmed** (independent of the lamp).

---

## 9. Building, installing and updating

### 9.1 Expo Go versus development build versus release build

| Capability | Expo Go | Development build (`expo-dev-client@58.0.22`) | Release build (IPA / APK) |
|---|---|---|---|
| UI, expo-router, reanimated, zustand, demo lamp | yes | yes | yes |
| `expo-secure-store`, `expo-network`, `expo-keep-awake` | yes | yes | yes |
| `expo-audio` incl. `useAudioStream` | yes (part of the SDK) | yes | yes |
| Local notifications | yes ("remain available in Expo Go") | yes | yes |
| `expo-background-task` | yes ("Included in Expo Go") | yes | yes |
| UDP (any library), BLE (any library), `react-native-audio-api` | **no** | yes | yes |
| Custom `Info.plist` strings, config plugins | Expo Go's own only | yes | yes |
| JS reload from Metro on the laptop | yes | yes | no (embedded bundle, or OTA §9.5) |
| How it gets on an iPhone with a free Apple ID | App Store version only (SDK 58 availability **unknown**, §3.3); `eas go` needs a paid account | Same unsigned IPA pipeline as release, plus `expo-dev-client`, sideloaded | Sideloadly (`docs/INSTALL.md`) |

**Practical loop.**

1. Build and sideload one development IPA whenever native code or config changes.
2. Then run `npx expo start --dev-client` on the laptop. The phone loads JS over Wi-Fi; the dev client needs the same Local Network permission.
3. Use the web build and Jest for everything else (`CLAUDE.md:8`).

**confirmed** (capabilities); **likely** (the dev-client-over-sideload loop works; not yet tried in this repository).

### 9.2 iOS: the unsigned IPA and the free Apple ID

**The existing workflow** (`.github/workflows/ios.yml:15-52`) is the right shape:

- `macos-26` runner;
- `npx expo prebuild -p ios --clean`, then `pod install`;
- `xcodebuild archive` with `CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY=""`;
- `Payload/LampStudio.app` zipped to `LampStudio.ipa`;
- upload, plus a GitHub release on `v*` tags.

Two findings. Both are **likely**; neither change was made, since app files are out of scope here.

- **Old action majors.** It uses `actions/checkout@v4`, `actions/setup-node@v4`, `actions/upload-artifact@v4` and `softprops/action-gh-release@v2` (`ios.yml:17,18,44,50`). Current majors are `actions/checkout@v7` (v5 moved to the node24 runtime), `actions/setup-node@v7` ("Upgraded action from node20 to node24"), `actions/upload-artifact@v7` and `softprops/action-gh-release@v3`. Sources: each action's README on `main`/`master`, fetched from raw.githubusercontent.com on 2026-12-01 and saved in `/home/user/scratch-scripts/rn/gha_readmes/`. Bump them before node20-based actions stop running.
- **Entitlements and the unsigned archive.** With signing disabled, Xcode embeds no entitlements, and Sideloadly signs with what the free provisioning profile allows. So multicast, push and app groups cannot work in this pipeline, whatever the config says. Keep them out of the config (§7.3, §15) so it matches reality.

**Free Apple ID limits:**

| Limit | Source | Trust |
|---|---|---|
| 3 sideloaded apps installed at the same time | https://sideloadly.io/faq | low |
| "You may create up to 10 App IDs every 7 days" | https://sideloadly.io/faq; AltStore: "each App ID expires after one week", and apps with extensions need more App IDs (https://faq.altstore.io/altstore-classic/app-ids) | low |
| Apps stop after 7 days and must be re-sideloaded | https://sideloadly.io/faq; `docs/ARCHITECTURE.md:12` | low |

An iOS widget (`expo-widgets`, in the SDK list) is an app extension, so it would need an extra App ID each week. **likely**

**What a free Apple ID can still use.** Info.plist-only features: `UIBackgroundModes` (`audio`, `processing`, `bluetooth-central`), the Local Network and Bluetooth usage strings, and local notifications. Platform knowledge, consistent with the plugins reading only `Info.plist` (§6.4, §7.1). **likely**

### 9.3 Android APK without EAS: GitHub Actions

**Facts the workflow relies on:**

- **Runner image.** The `ubuntu-24.04` runner (image 20261122) has:
  - Node.js 22.23.5;
  - JDK 17.0.21 as the default, plus 21 and 25;
  - Android build-tools 37.0.0 and platforms android-37.x;
  - NDK 27.3.13750724 as the default.

  It does **not** have NDK 27.1.12297006, which RN 0.88 pins (https://raw.githubusercontent.com/actions/runner-images/main/images/ubuntu/Ubuntu2404-Readme.md, lines 10, 25, 114-121, 236-253; `node_modules/react-native/gradle/libs.versions.toml:7`).
- **Signing.** The template signs `release` with `android/app/debug.keystore`: alias `androiddebugkey`, passwords `android` (`npm:expo-template-bare-minimum@58.0.36/android/app/build.gradle:100-115`). The template ships that file (2,257 bytes, sha256 `221e0a31…5e58`). So every CI run signs with the same key, and new APKs install over old ones. The key is public, though: anyone could sign an APK that updates yours.
- **R8.** On by default (§3.1). If a release APK crashes where debug works, set `expo-build-properties` → `android.enableMinifyInReleaseBuilds: false` (`npm:expo-build-properties@58.0.12/build/pluginConfig.d.ts:90`) or add keep rules with `extraProguardRules` (`:106`).
- **One ABI.** `-PreactNativeArchitectures=arm64-v8a` (`gradle.properties:34-37`) or `expo-build-properties` `android.buildArchs` (`pluginConfig.d.ts:251`). Builds one ABI instead of four: smaller APK, faster build.
- **Package name.** `app.json` has no `android.package` yet (`app.json:1-39`). Prebuild needs one, so add it before the first Android build (§15).

```yaml
# .github/workflows/android.yml   (sketch; not yet run in this repository)
name: Android APK

on:
  workflow_dispatch:
  push:
    tags: ['v*']

jobs:
  apk:
    runs-on: ubuntu-24.04
    timeout-minutes: 60
    permissions:
      contents: write                 # only the release step needs it
    env:
      # Secrets cannot be used directly in step `if:`; expose a boolean instead.
      HAS_SIGNING_KEY: ${{ secrets.ANDROID_KEYSTORE_BASE64 != '' }}
    steps:
      - uses: actions/checkout@v7

      - uses: actions/setup-node@v7
        with:
          node-version: 22
          cache: npm

      - uses: actions/setup-java@v6
        with:
          distribution: temurin
          java-version: '17'

      - uses: gradle/actions/setup-gradle@v6

      - run: npm ci
      - run: npm run typecheck
      - run: npm test -- --ci

      - name: Generate android/ from app.json and config plugins
        run: npx expo prebuild --platform android --clean --no-install

      - name: Install the NDK that React Native 0.88 pins
        run: yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --install "ndk;27.1.12297006" > /dev/null

      # Optional: replace the public template key with a private one. The keystore must use
      # alias androiddebugkey and passwords "android", because that is what the generated
      # build.gradle hardcodes for signingConfigs.debug.
      - name: Use the private signing key
        if: env.HAS_SIGNING_KEY == 'true'
        env:
          ANDROID_KEYSTORE_BASE64: ${{ secrets.ANDROID_KEYSTORE_BASE64 }}
        run: echo "$ANDROID_KEYSTORE_BASE64" | base64 -d > android/app/debug.keystore

      - name: Build the release APK (arm64 only)
        working-directory: android
        run: ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a

      - uses: actions/upload-artifact@v7
        with:
          path: android/app/build/outputs/apk/release/app-release.apk
          archive: false              # upload the .apk itself, not a zip

      - name: Attach to the GitHub release
        if: startsWith(github.ref, 'refs/tags/v')
        uses: softprops/action-gh-release@v3
        with:
          files: android/app/build/outputs/apk/release/app-release.apk
```

**Notes on the sketch:**

- **Making the private key** (once, on a laptop):

  ```
  keytool -genkeypair -v -keystore debug.keystore -storepass android -alias androiddebugkey -keypass android -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Lamp Studio"
  base64 -w0 debug.keystore
  ```

  Store the second command's output as the `ANDROID_KEYSTORE_BASE64` secret.
- **Proper alternative signing.** Expo's guide adds `signingConfigs.release` driven by `MYAPP_UPLOAD_STORE_FILE`, `MYAPP_UPLOAD_KEY_ALIAS`, `MYAPP_UPLOAD_STORE_PASSWORD` and `MYAPP_UPLOAD_KEY_PASSWORD` (https://docs.expo.dev/guides/local-app-production.md). With `prebuild --clean` that edit must come from a small config plugin (`withAppBuildGradle`), or it is lost on every build.
- **`archive: false`.** "If 'false', only a single file can be uploaded. The name of the file will be used as the artifact name" (upload-artifact README).
- **`npm test -- --ci`.** Matches the project rule to run typecheck and tests before shipping (`CLAUDE.md:8`).
- **Build time.** About 10-25 minutes for a first build is an estimate; **unknown** until run.
- **Install on the phone.** Download the artifact or release asset on the phone and allow "install unknown apps" for the browser, or use `adb install app-release.apk` (https://docs.expo.dev/build-reference/apk.md).

**Applicability:** **confirmed** (the toolchain facts); the workflow itself is **likely** to work first time and is not yet run.

### 9.4 EAS Build (Expo services) free tier

From https://expo.dev/pricing.md, https://docs.expo.dev/billing/faq.md and https://docs.expo.dev/billing/plans.md (updated 2026-11-02). EAS services are now branded "Expo services" ("Expo Build", "Expo Update"); the `eas` CLI and `eas.json` keep their names (SDK 58 changelog).

**Free plan:**

| Service | Free allowance |
|---|---|
| Builds | "Up to 15 Android and 15 iOS builds" a month, low-priority queue, 45-minute build timeout, 5 concurrent builds (at most 1 on macOS) |
| Updates | unlimited updates, 1,000 monthly active users (MAU), 100 GiB bandwidth, 20 GiB storage |
| Workflows | 60 CI/CD minutes |
| Hosting | 100,000 requests a month |

- **Quota.** Resets "on the first day of each calendar month". "Free plan accounts do not incur overage charges": when the builds run out, wait, upgrade, or build locally.
- **MAU.** "a unique user of your app that downloads at least one update via Expo Update". One owner is one MAU.
- **Paid plans.** Starter $19/month (3,000 MAU), Production $199/month.
- **Per-build overage on paid plans:**

  | | Medium | Large |
  |---|---|---|
  | Android | $1 | $2 |
  | iOS | $2 | $4 |

**APK through EAS** (https://docs.expo.dev/build-reference/apk.md):

- `eas.json` profile `"preview": { "distribution": "internal", "android": { "buildType": "apk" } }`, or `"gradleCommand": ":app:assembleRelease"`.
- Build with `eas build -p android --profile preview`; install from the build page URL or with `adb install`.

**iOS through EAS** needs Apple credentials (a paid account) to sign, so it does not fit the free-Apple-ID path. The unsigned `xcodebuild` workflow (§9.2) stays.

**`eas build --local`** (https://docs.expo.dev/build-reference/local-builds.md):

- needs `eas login` or `EXPO_TOKEN`;
- macOS and Linux only;
- "Caching is not supported";
- env vars `EAS_LOCAL_BUILD_SKIP_CLEANUP`, `EAS_LOCAL_BUILD_ARTIFACTS_DIR`, `EAS_LOCAL_BUILD_WORKINGDIR`;
- whether it counts against the quota is not documented. **unknown**

**Applicability:** **confirmed** (pricing as published 2026-11-02).

### 9.5 OTA updates (`expo-updates@58.0.23`, EAS Update)

From https://docs.expo.dev/eas-update/introduction.md, https://docs.expo.dev/eas-update/runtime-versions.md and https://docs.expo.dev/eas-update/standalone-service.md (all updated 2026-11-02).

- **Can change:** "non-native pieces (such as JS, styling, and images)". **confirmed**
- **Cannot change:** "Change to native code or native dependencies", "Change to app permissions", "Update the Expo SDK version". These need a new build. **confirmed**
- **Compatibility.** "Expo Update uses runtime version policies to ensure updates are only sent to builds with compatible native code":
  - `appVersion`: bumps the runtime version with the app version;
  - `fingerprint`: bumps it "whenever anything that may impact the native runtime changes";
  - or a custom string.

  If a JS update needs native code the build lacks, "expo-updates may detect an error and attempt to roll back". **confirmed**
- **Timing.** "By default, `expo-updates` checks for updates every time the app is loaded"; users see the update "on their next app launch or reload". **confirmed**
- **Runtime API:** `checkForUpdateAsync()`, `fetchUpdateAsync()`, `reloadAsync()`, constants `runtimeVersion`, `channel`, `updateId`, `isEmbeddedLaunch` (`npm:expo-updates@58.0.23/build/Updates.d.ts:20-187`). SDK 58 adds `updates.maxUpdatesToKeep` (changelog). **confirmed**
- **Without EAS Build.** "Expo Update works great as a standalone service, so you can use it with or without Expo Build". Channels are then set up by hand (request header in app config, plus `eas channel:create production`). **confirmed**
- **Fully self-hosted:** the protocol spec https://docs.expo.dev/technical-specs/expo-updates-1.md (listed in https://docs.expo.dev/llms-eas.txt). Not read in detail here. **unknown** effort.
- **Prebuild applies the plugin automatically** once `expo-updates` is installed (`withDefaultPlugins.js:150-172`). **confirmed**

**For this app:**

- OTA works in a sideloaded build: no entitlement is involved.
- It saves a CI build and re-sideload for JS-only changes, such as new effects or prompt tweaks.
- It does **not** extend the 7-day signature. The owner must still re-sideload weekly, and each re-sideload installs the newest embedded bundle anyway.
- So OTA is a nice-to-have, not a must. **likely** useful, low priority.

### 9.6 Web preview (react-native-web 0.21.4)

- **Build.** `expo export -p web --output-dir dist-web` (`package.json:59`), with `web.output: "single"` (`app.json:19`). Playwright e2e already runs against it in CI (`.github/workflows/ci.yml`). **confirmed**
- **Works on web:**
  - UI, router, demo lamp;
  - `localStorage` secrets (`src/lib/store/secrets.ts:18-23`);
  - Anthropic SDK calls, with `dangerouslyAllowBrowser` (§8.2);
  - microphone via `getUserMedia` + Web Audio.
- **Does not work on web:**
  - UDP: browsers have no raw sockets; `@isvend/expo-udp` rejects on web, §4.1;
  - `expo-secure-store` (empty module);
  - `expo-audio`'s `useAudioStream` (stub, §6.2);
  - BLE in Safari and every iOS browser.

  Web Bluetooth exists only in Chromium browsers on desktop and Android. A desktop-Chrome BLE demo is possible but off the main path. **confirmed**
- **Platform files.** Keep native-only modules behind `*.native.ts` / `*.web.ts` pairs, or `Platform.OS` checks, so the web bundle never imports them. `discovery.ts` already has `isLanAvailable()` for this (`src/lib/govee/discovery.ts:29-32`). **confirmed**

---

## 10. Reusable patterns from `Fefedu973_govee-control-center` (Node)

The project is a Node server plus a web UI, not React Native. Its `dgram` code does not run in React Native, but the logic ports directly onto the UDP module of §4.4.

| Pattern | Where | Port to Lamp Studio |
|---|---|---|
| One UDP socket, `reuseAddr: true`, bound to 4002, used for sending and receiving | `server/lan.js:53,96`; `server/env.js:9-12` (ports 4001/4002/4003, multicast `239.255.255.250`) | Same, in the native module (§4.4) |
| Broadcast + TTL 4 + join `239.255.255.250` on every local IPv4 | `server/lan.js:98-99,104-120` | Android only; never on the free-Apple-ID iOS build |
| Scan = multicast + per-interface directed broadcast + manual IPs; broadcast as `(ip & mask) \| ~mask` | `server/lan.js:35-44,146-157` | iOS: manual IP + /24 unicast sweep instead (§4.8) |
| Drop non-JSON datagrams | `server/lan.js:391-397` | Same |
| Upsert devices by `device` id using `data.ip \|\| rinfo.address` | `server/lan.js:429-451` | Same; update the IP when it moves (`lan.md` §2.5) |
| Status matched by source address | `server/lan.js:410-424` | Same: replies carry no request id (`lan.md` §3.2) |
| Commands: `turn {value}`; `brightness` clamped 1-100; `colorwc` with `colorTemInKelvin: 0` for RGB; white as `colorwc` with black RGB and Kelvin clamped 2000-9000 | `server/lan.js:209,226-231,251,255-273` | Same clamps; H8076's cloud range is 2000-9000 K (`packets.md` §1.2) |
| `queryStatus` sends both `devStatus` and `status` | `server/lan.js:276-280` | Send `devStatus`; `status` is undocumented (`lan.md` §4.5) |
| Optimistic state, then re-query status at 800 ms and 2,500 ms | `server/lan.js:309-312` | Same idea with the store; `lan.md` §5.3 says verify after about 400 ms |
| Verify-and-retry: wait 1,600 ms, read status (700 ms window), resend, at most 2 attempts, one token per `id:kind` so a newer command cancels an older retry | `server/lan.js:316-379`; `server/env.js:20-22` | Same, with shorter delays (`lan.md` §5.3) |
| Autoscan every 10 s, status poll every 30 s | `server/env.js:13-14` | Foreground only: rescan on resume and every 30-60 s on control screens (`lan.md` §2.5) |
| `bind` wrapped in a promise; pending-reply promises with timeouts | `daemon/src/govee-lan.js:40-52,96-120` | Same shape in TypeScript around the module's events |
| Discover = multicast + `255.255.255.255` + target IP | `daemon/src/govee-lan.js:89-94` | Target IP only on iOS |
| After power-on, wait 100 ms before sending brightness or colour | `daemon/src/govee-lan.js:139-165` | Adopt (cheap) |
| Smart toggle with cached state fallback; verify and retry once | `daemon/src/govee-lan.js:122-172,236-249` | Same |
| Cloud: header `Govee-API-Key`, body `{ requestId: randomUUID(), payload }`, base `https://openapi.api.govee.com/router/api/v1` | `server/cloud.js:107-119`; `server/env.js:29` | The cloud transport; `expo-crypto` `randomUUID()` replaces Node's |
| Capability helpers `capabilityOf(type, instance)`, `normalizeCloudState`, scene list from `dynamic_scene` | `server/cloud.js:6-14,30-39,41-56` | Same parsing in `src/lib/govee` |
| `hexToRgb` / `rgbToHex`; typed fetch wrapper | `src/lib/color.ts:3-14`; `src/lib/api.ts:15-25` | The project already has `src/lib/color.ts` |
| BLE: only reads H5122 button advertisements through optional `@stoprocent/noble`, with CRC16 (poly 0x1021, init 0x1d0f) and AES-128-ECB | `server/ble.js:21-43,145` | **Not lamp control.** Nothing to reuse for the H8076 link |

**Applicability:** **likely** (the patterns are sound; the lamp-side timings come from `lan.md`).

---

## 11. Disagreements

| Topic | Source A | Source B | Which to trust |
|---|---|---|---|
| Whether react-native-udp needs `CHANGE_WIFI_MULTICAST_STATE` added by the app | My first reading (earlier in this research) said the library manifest lacked it | The library manifest declares it (`npm:react-native-udp@4.1.7/android/src/main/AndroidManifest.xml:7`), and manifests merge | **The file.** No app change needed |
| react-native-udp Android reuse order | `setReuseAddress(true)` after binding looks ineffective (`UdpSocketClient.java:76-77`) | The JDK `MulticastSocket` constructor enables `SO_REUSEADDR` before binding | **The JDK docs**: not a bug, just redundant |
| Is `useAudioStream` available on web? | Expo docs list expo-audio for Android, iOS, tvOS, Web | The web build of `useAudioStream` returns `stream: null` (`npm:expo-audio@58.0.12/build/AudioStream.web.js:1-6`) | **The code**: the module supports web, the stream does not |
| Weekly / yearly notification triggers | Expo notifications page lists the weekly and yearly *trigger* interfaces as Android-only | `WeeklyTriggerInput` / `YearlyTriggerInput` carry no platform tag; only `CalendarTriggerInput` is `@platform ios` (`npm:expo-notifications@58.1.10/build/Notifications.types.d.ts:273-358`) | **The code** for inputs; the docs describe the returned trigger objects |
| Expo Go availability for SDK 58 | SDK 58 changelog: "within a few weeks" of 2026-10-15 | May 2026: App Store Expo Go stuck on SDK 54, SDK 55 "still waiting for approval" | Neither proves today's state. Irrelevant for this app (§9.1) |
| Does the multicast send fail loudly? | Forum threads and damient: `sendto` fails, "No route to host" | Forum title "Receiving works but sending silently fails" (title only) | Design for both: no reply either way. Do not rely on an error to detect it |
| Free Apple ID limits | Sideloadly FAQ: 3 apps, 10 App IDs per 7 days, 7-day expiry | A 2016 news item (https://www.iculture.nl/nieuws/apple-beperkt-sideloading-10-apps/) describes the 10-per-week limit's introduction | **Sideloadly FAQ** (current), low trust; Apple publishes no official numbers |
| `react-native-ble-plx` + Expo | README compat table stops at "Expo 51" and says "Tested against Expo SDK 49" | Plugin code still matches the current config-plugin API | Treat as untested on SDK 58: one more reason to prefer `react-native-ble-manager` |

---

## 12. Applicability matrix (H8076, Lamp Studio)

| # | Item | Tag | Confidence |
|---|---|---|---|
| 1 | Expo SDK 58 / RN 0.88 / expo-router 58.0.33 are current; project already on them | confirmed | high |
| 2 | UDP needs a native module and a dev/release build; Expo Go cannot | confirmed | high |
| 3 | iOS: unicast send needs only Local Network permission; multicast/broadcast need the entitlement a free Apple ID lacks | confirmed | high |
| 4 | iOS: receiving unicast replies on 4002 needs no permission | confirmed | high |
| 5 | Discovery by /24 unicast sweep finds the H8076 (lamp replies unicast) | likely | medium |
| 6 | Recommended UDP: own local Expo module (or vendored `@isvend/expo-udp`) | confirmed | high |
| 7 | `react-native-udp@4.1.7` works on RN 0.88 via interop | likely | medium |
| 8 | Android: `MulticastLock` + `CHANGE_WIFI_MULTICAST_STATE` only for multicast receive; Android 17 `ACCESS_LOCAL_NETWORK` only when targeting 37 | confirmed | high |
| 9 | BLE library: `react-native-ble-manager@13.0.2` | likely | medium |
| 10 | Govee BLE encryption doable in JS with `@noble/ciphers` + RC4 | likely | medium |
| 11 | Music sync via `expo-audio` `useAudioStream` + JS FFT at 10 fps | confirmed (phone side) | high |
| 12 | Lamp-side music mode as the simple default | likely | medium |
| 13 | No reliable timed automation on iOS with the app closed | confirmed | high |
| 14 | Lamp on-device timers writable from the app | unknown | low |
| 15 | `expo-notifications` must be listed with `enableRemoteNotifications: false` for the free-Apple-ID build | confirmed | high |
| 16 | `expo-secure-store` for keys; web falls back to `localStorage` | confirmed | high |
| 17 | API key survives the 7-day Sideloadly refresh | unknown | low |
| 18 | Anthropic SDK on native needs no browser flag; streaming needs `expo/fetch` | confirmed | high |
| 19 | No sampling params on API version 2026-10-21 | confirmed | high |
| 20 | Android APK via prebuild + Gradle on GitHub Actions (JDK 17, NDK 27.1) | confirmed (toolchain) / likely (workflow) | high / medium |
| 21 | EAS free tier: 15+15 builds, 1,000 MAU | confirmed | high |
| 22 | OTA can change JS/assets only; works in sideloaded builds | confirmed | high |
| 23 | Web preview: no UDP/BLE/secure-store/`useAudioStream` | confirmed | high |
| 24 | Multicast on the iOS build | unlikely | high |

---

## 13. Open questions and device tests

1. **First sweep.** Does the first unicast sweep on the iPhone trigger the Local Network alert and fail? How long after "Allow" does a rebind plus sweep succeed? (TN3179 says the first operation may be denied at once.)
2. **Multicast failure mode.** On iOS without the entitlement, what does `sendto(239.255.255.250)` return: `EHOSTUNREACH`, `EPERM`, or success with nothing sent? This only matters for error messages.
3. **Keychain after refresh.** Does the Keychain entry (the Anthropic key) survive a 7-day Sideloadly refresh with the same Apple ID? Does Sideloadly keep `com.llmxmll.lampstudio` or rewrite it?
4. **Audio buffer sizes.** Real `useAudioStream` buffer sizes on the owner's iPhone. Apple may round the requested `installTap` size.
5. **Music-sync latency.** End-to-end latency from a hand clap to the H8076 changing colour over LAN `ptReal` at 10 fps.
6. **Shortcuts.** Can a Shortcuts time-of-day automation open `lampstudio://` and run a program without unlocking?
7. **Lamp timers.** The H8076 timer frames (`aa 11`, `aa 12`, `aa 23 ff` captures, `packets.md` §13). They are the only path to app-set schedules that run with the phone asleep.
8. **First Android build.** Does the first `assembleRelease` with R8 on keep every native module working (UDP module, BLE manager)? If not, which keep rules are needed?
9. **Expo Go.** Is Expo Go for SDK 58 on the App Store now? Only matters for quick UI demos.
10. **Node 20 actions.** Exact cut-off date after which `actions/*@v4` (node20) stops running on GitHub-hosted runners.

---

## 14. Recommended packages (exact versions, 2026-12-01)

Install Expo packages with `npx expo install <name>` (in the cloud sandbox: `EXPO_OFFLINE=1 npx expo install <name>`, `CLAUDE.md:9`). This resolves the SDK pin; the versions below equal the pins in `node_modules/expo/bundledNativeModules.json`.

**Already in the project (keep):**

| Package | Version | Why |
|---|---|---|
| `expo` | 58.1.0 | SDK |
| `react-native` | 0.88.1 | |
| `react` / `react-dom` | 19.3.0 | SDK pin (19.3.1 exists; let the SDK decide) |
| `expo-router` | 58.0.33 | |
| `react-native-web` | 0.21.4 | web preview |
| `expo-secure-store` | 58.0.3 | API keys |
| `expo-network` | 58.0.6 | phone IP for the /24 sweep; `getNetworkStateAsync()` for the Wi-Fi check (`node_modules/expo-network/build/Network.d.ts:22,37`) |
| `expo-keep-awake` | 58.0.4 | player screens |
| `react-native-reanimated` / `react-native-worklets` | 4.7.1 / 0.13.0 | UI, off-thread FFT if needed |
| `@anthropic-ai/sdk` | **1.16.0** (upgrade from 1.15.0) | Claude |

**Add now (LAN phase):**

| Package | Version | Why |
|---|---|---|
| local module `modules/govee-udp` | scaffold with `create-expo-module@58.0.5 --local` | UDP (§4.4); or vendor `@isvend/expo-udp@0.1.0` (MIT) |
| `expo-dev-client` | 58.0.22 | development build loop (§9.1) |
| `expo-build-properties` | 58.0.12 | Android R8 / ABI switches (§9.3) |

**Add with the features that need them:**

| Package | Version | Why |
|---|---|---|
| `expo-audio` | 58.0.12 | music sync (`useAudioStream`) |
| `expo-notifications` | 58.1.10 | schedule reminders (local only) |
| `react-native-ble-manager` | 13.0.2 | BLE transport (phase 2) |
| `@noble/ciphers` | 2.4.0 | Govee BLE V1/V2 encryption (phase 2) |
| `expo-updates` | 58.0.23 | optional OTA (§9.5) |
| `react-native-audio-api` | 1.0.2 | optional low-latency analysis (§6.2) |

**Tooling, not app dependencies:** `eas-cli@27.11.0` (only if EAS is used); `create-expo-module@58.0.5`.

**Not recommended:**

- `react-native-udp@4.1.7`: fallback only.
- `react-native-ble-plx@3.5.1` and `@config-plugins/react-native-ble-plx@7.0.0` (deprecated).
- `@notifee/react-native@9.1.8`: no release since 2024-12-20.
- `expo-background-fetch@58.0.13`: use `expo-background-task` if periodic work is ever needed.
- `react-native-background-actions@4.2.0`: Android-only value.
- `expo-av`: no longer in the SDK 58 module list.
- `@react-native-community/netinfo`: `expo-network` already covers the Wi-Fi check.

---

## 15. App config (`app.json`) for this app

A proposed target; **not applied** (app files are owned by another workstream).

- Existing keys are kept as they are (`app.json:1-39`).
- **Added:**
  - `android.package`, required for Android prebuild;
  - plugin entries with options that keep the free-Apple-ID build entitlement-free and the Android build lean.
- **iOS needs nothing beyond `NSLocalNetworkUsageDescription`** for LAN control. Unicast needs no `NSBonjourServices` and no multicast entitlement (§4.5).

```json
{
  "expo": {
    "name": "Lamp Studio",
    "slug": "lamp-studio",
    "version": "1.0.0",
    "orientation": "portrait",
    "icon": "./assets/images/icon.png",
    "scheme": "lampstudio",
    "userInterfaceStyle": "dark",
    "ios": {
      "bundleIdentifier": "com.llmxmll.lampstudio",
      "supportsTablet": false,
      "infoPlist": {
        "NSLocalNetworkUsageDescription": "Lamp Studio talks to your Govee lamp on your home Wi-Fi.",
        "ITSAppUsesNonExemptEncryption": false
      }
    },
    "android": {
      "package": "com.llmxmll.lampstudio",
      "permissions": ["android.permission.INTERNET"]
    },
    "web": { "output": "single", "favicon": "./assets/images/favicon.png" },
    "plugins": [
      "expo-router",
      ["expo-splash-screen", { "backgroundColor": "#07070B", "image": "./assets/images/splash-icon.png", "imageWidth": 76 }],
      "expo-secure-store",
      ["expo-build-properties", { "android": { "buildArchs": ["arm64-v8a"], "enableMinifyInReleaseBuilds": true } }],
      ["expo-audio", {
        "microphonePermission": "Lamp Studio listens to music so your lamp can move with it. Audio never leaves your phone.",
        "enableBackgroundPlayback": false,
        "enableBackgroundRecording": false
      }],
      ["expo-notifications", { "enableRemoteNotifications": false }],
      ["react-native-ble-manager", {
        "isBleRequired": false,
        "neverForLocation": true,
        "bluetoothAlwaysPermission": "Lamp Studio uses Bluetooth to reach your Govee lamp when Wi-Fi control is off."
      }]
    ],
    "experiments": { "typedRoutes": true, "reactCompiler": true }
  }
}
```

**Per-entry notes:**

| Entry | Note |
|---|---|
| `expo-audio` | Writes `NSMicrophoneUsageDescription`. On Android it adds `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS`. Turning both background flags off keeps `UIBackgroundModes: audio` and the media foreground-service permissions out (§6.4). |
| `expo-notifications` | `enableRemoteNotifications: false` keeps `aps-environment` out. Listing it explicitly matters, because prebuild applies it with defaults otherwise (§7.3). |
| `react-native-ble-manager` | Add only when BLE ships. On Android it adds `BLUETOOTH_SCAN` (with `neverForLocation`), `BLUETOOTH_CONNECT`, legacy `BLUETOOTH`/`BLUETOOTH_ADMIN`, and location permissions capped at `maxSdkVersion 30`. On iOS it writes `NSBluetoothAlwaysUsageDescription` (§5.2). |
| UDP module plugin | If `@isvend/expo-udp` is vendored, add `["<path>/app.plugin.js", { "localNetworkUsageDescription": "Lamp Studio talks to your Govee lamp on your home Wi-Fi.", "multicast": false }]`. Pass the same string, or it overwrites the one above (§4.3). For an **Android-only** build that wants multicast discovery, `multicast: true` adds `CHANGE_WIFI_MULTICAST_STATE`, but it also adds the iOS entitlement. So use it only in an Android-specific config, or add the permission via `android.permissions` instead. |
| Android 17 | When the SDK moves `targetSdkVersion` to 37, add `"android.permission.ACCESS_LOCAL_NETWORK"` to `android.permissions` and request it at runtime (§4.6). |
| Permissions in general | **Never add** `com.apple.developer.networking.multicast`, push, app groups or iCloud to the iOS config (`docs/ARCHITECTURE.md:13-14`). |

---

## Appendix A: our scripts and their output

| Script | Run | Output |
|---|---|---|
| `/home/user/scratch-scripts/rn/npm_info.py` | `python3 -I npm_info.py <outdir> <pkg>...` | `/home/user/scratch-scripts/rn/npm/*.json`, `/home/user/scratch-scripts/rn/npm_summary.txt` |
| `/home/user/scratch-scripts/rn/table_from_npm.py` | `python3 -I table_from_npm.py /home/user/scratch-scripts/rn/npm` | the tables of §2 |
| `/home/user/scratch-scripts/rn/worked_examples.py` | `python3 -I worked_examples.py` | `/home/user/scratch-scripts/rn/worked_examples.out.txt`, ending `ALL CHECKS PASSED (28)` |

**Downloaded files** (read only, never run). Each is in its own directory:

- npm tarballs under `/home/user/scratch-scripts/rn/pkgs/`;
- GitHub Action READMEs under `/home/user/scratch-scripts/rn/gha_readmes/`;
- the runner image README under `/home/user/scratch-scripts/rn/runner_images/`;
- the react-native-background-actions README under `/home/user/scratch-scripts/rn/readmes/bgactions/`.

**Key excerpt of `worked_examples.out.txt`:**

```
-- scan: to port 4001, 57 bytes, base64 76 chars
   hex : 7b 22 6d 73 67 22 3a 7b 22 63 6d 64 22 3a 22 73 63 61 6e 22 2c 22 64 61 74 61 22 3a 7b 22 61 63 63 6f 75 6e 74 5f 74 6f 70 69 63 22 3a 22 72 65 73 65 72 76 65 22 7d 7d 7d
   253 scans x 3 ms = 759 ms to send; 14421 UDP payload bytes
-- keep-alive aa 01
   hex                          : aa 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 ab
   react-native-ble-plx (base64): qgEAAAAAAAAAAAAAAAAAAAAAAKs=
   48000 Hz: 4800 samples per 100 ms buffer; float32 19200 B, int16 9600 B (mono)
   FFT 2048 at 48 kHz: bin width 23.44 Hz, window 42.7 ms
   bass   share 0.900 / mid share 0.000 / treble share 0.100; RMS 0.451 = -6.9 dBFS -> 88 %
ALL CHECKS PASSED (28)
```
