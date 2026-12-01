# Lamp Studio Plan 2: the real lamp over Wi-Fi (protocol, LAN transport, discovery, cloud) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lamp Studio drives the owner's real Govee H8076 floor lamp over home Wi-Fi (LAN UDP, unicast only), falls back to the Govee cloud when he stores an API key, plays the lamp's full scene catalog, and ships a 5-minute guided "Check my lamp" flow that settles the facts no source could confirm.

**Architecture:** Pure byte/JSON builders (`packets.ts`) and pure clients with injected I/O (`lanClient.ts` over a `UdpSocket`, `cloudClient.ts` over `fetch`) carry all protocol logic and are tested against `docs/research/test_vectors.json`. Thin `LampTransport`s (`lan.ts`, `cloud.ts`) map the existing contract onto them; `register.ts` plugs them into `connection.ts`; `src/lib/lamp/setup.ts` is the only thing the connect wizard calls. The UDP socket is a small local Expo module (`modules/govee-udp`, iOS only); on web and in jest it is absent and the demo lamp runs.

**Tech Stack:** Expo SDK 58, React Native 0.88, TypeScript strict, Expo Modules API (Swift, BSD sockets), expo-network, jest-expo 58 with fake timers, Playwright web e2e (plan 1 Task 10 harness).

**Spec:** `docs/ARCHITECTURE.md` (transport interface, lamp service rules) and `docs/research/PROTOCOL.md` §1-§10 with `docs/research/h8076_profile.json`, `h8076_scenes.json`, `test_vectors.json` and `raw/*.md`. Where this plan and PROTOCOL.md disagree, PROTOCOL.md wins on lamp facts and this plan wins on app design (the 5 s rule and call ordering below). Plan 1 (`2026-12-01-lamp-studio-v1.md`) Global Constraints still apply, except its H8076 line, which Task 1 replaces.

## Global Constraints

- **Research first.** Task 0 commits the finished research. No task starts before it: tests read `docs/research/*.json` from the branch.
- **iOS, free Apple ID: unicast only.** Never send to `239.255.255.250`, `255.255.255.255`, an address ending `.255` or `.0`, or any 224.0.0.0/4 address; never join a group; never set `SO_BROADCAST`. No multicast entitlement, no new Info.plist keys (`NSLocalNetworkUsageDescription` is already in `app.json`).
- **Web and jest:** no UDP. `isLanAvailable()` is false, the native module resolves to `null` via `requireOptionalNativeModule`, the demo lamp runs. No `.web.ts` files are needed.
- **No new npm dependencies.** UDP comes from the local module `modules/govee-udp`; the phone IP from `expo-network` `getIpAddressAsync()` (installed).
- **Pure modules** (no `react-native`, no `expo-*` imports): `govee/packets.ts`, `govee/lanClient.ts`, `govee/cloudClient.ts`, `govee/scenes.ts`, `govee/lampChecks.ts`. Their I/O is injected.
- **One UDP socket per app**, bound to `0.0.0.0:4002` with `SO_REUSEADDR` and `SO_REUSEPORT`. Scans go to `<ip>:4001`, commands to `<ip>:4003`, every reply arrives on 4002 from the lamp's address. Replies carry no id: match by source address and `cmd`.
- **Datagram encoding:** one UTF-8 compact-JSON object `{"msg":{"cmd":"<cmd>","data":{...}}}`, keys in the order of the `lan.datagram.*` vectors. `ptReal` items are standard base64 with `=` padding, 28 characters per 20-byte frame.
- **Pacing per lamp:** one FIFO queue per lamp IP, in call order; at least **20 ms** between datagrams, **50 ms** between consecutive `ptReal` datagrams, **100 ms** after `turn` value 1. At most **12 frames** per `ptReal` datagram for app content; an A3 upload plus its play frame always goes in **one** datagram (New Years 13545 is 13 frames).
- **Every transport call settles or rejects within 5000 ms.** Calls to one lamp leave in call order; calls of different kinds may be in flight together (one call never waits for another call's verification or reply).
- **The LAN transport owns its streaming mode.** `razer` is [unknown] (L14): LAN leaves `frame`, `startStreaming`, `stopStreaming` undefined and sets `frameStreaming: false`. Nothing outside a transport calls `startStreaming`/`stopStreaming`.
- **Transports tolerate a second instance** for the same lamp (they share the socket and the per-lamp queue) and an **idempotent `disconnect()`** (second call resolves, does nothing).
- **H8076 numbers (Task 1):** 7 segments, index 0 = bottom, whole-lamp mask `7f 00`, send mask bits 0-6 only; master brightness 1-100; segment level sent 1-100 (never 0: paint black instead); Kelvin sent **2200-6500** (cloud declares 2000-9000, never sent); music modes id→`packetCode`: 1 Energic `0x00`, 2 Rhythm `0x04`, 3 Bounce `0x08`, 4 Hopping `0x02`, 5 Strike `0x06`, 6 Vibrate `0x07`; music sensitivity byte = `min(round(s), 99)`.
- **Discovery is unicast.** Probe: scan to `<ip>:4001`, resend once at 500 ms, give up at 1500 ms. Sweep: phone IPv4 from `getIpAddressAsync()`, assume /24, targets `.1`-`.254` minus the phone's own address (253 datagrams), **3 ms** apart, total budget **4000 ms**. Plus manual IP.
- **devStatus:** read **400 ms** after the last documented write (`turn`, `brightness`, `colorwc`), reply timeout **500 ms**, resend once, then give up (unconfirmed, not failed).
- **Cloud:** base `https://openapi.api.govee.com/router/api/v1`, headers `Govee-API-Key: <key>` and `Content-Type: application/json`, `sku` `H8076`; **one request per 6000 ms per device** (state reads count), newest value per instance wins, a value waiting more than **15000 ms** is dropped; on HTTP 429 pause for `Retry-After` (at most 3600 s) or 60 s. The key comes only from `getSecret('goveeApiKey')` (the `TransportFactory` ctx); it is never logged, never put in an error message, never stored elsewhere.
- **Scenes** come from `docs/research/h8076_profile.json` `sceneCodes` and `h8076_scenes.json` (imported directly, no copies). Play frame `33 05 04 <code u16 LE> 00`; library scenes upload `a3Upload(sceneType, param)` then the play frame, one datagram. Hide `legacy` codes (34, 10231, 10232).
- **Unverified lamp facts are marked in code** with a `// DEVICE-CHECK Lnn` comment naming the PROTOCOL.md §10 step, so the follow-up after the owner's check finds every default to change.
- Timing tests use `jest.useFakeTimers()` and `await jest.advanceTimersByTimeAsync(ms)`; no real sleeps in tests.
- Each task works in its own worktree/branch, touches only its **Files**, commits only those, and runs `npm run typecheck` and `npm test` before committing.

## Review Focus

1. **The lamp's IP changes** (router restart, DHCP renewal): the app finds it again by `device` id with a sweep and updates the stored IP, instead of reporting "No lamp found". Pinned in Task 10.
2. **Local Network permission refused or not yet answered** (first send fails before "Allow", or the user tapped "Don't Allow"): one clear sentence telling him what to allow, no crash, and the next try after allowing works because the socket is rebuilt. Pinned in Tasks 7 and 10.
3. **App backgrounded and reopened** (socket closed by the app, phone locked, lamp idle 10+ minutes): the first command after returning works: the socket reopens and the lamp gets a scan before it. Pinned in Task 7.
4. **Fast slider drags with the cloud transport** (dozens of brightness values per second): no burst of HTTP requests and no 429 storm, the lamp ends on the last value, every call settles within 5 s. Pinned in Task 5.
5. **Other devices answer on the Wi-Fi** (a Govee strip of another SKU replies to the sweep, junk or non-JSON datagrams arrive on 4002): they are ignored without errors; only H8076/H8076A lamps are offered, and a manual IP that is another Govee model gets a plain "not supported" message. Pinned in Tasks 2, 9 and 10.

---

## Task 0: Land the research (controller, before dispatch)

- [ ] Wait until the research run has finished writing `docs/research/PROTOCOL.md` (its §10.5 table ends at question 35).
- [ ] Run `python3 -I /home/user/scratch-scripts/synth/synth_vectors.py` → reports all checks passing; then `python3 -I /home/user/scratch-scripts/synth/render_protocol.py` → exit 0.
- [ ] Commit `docs/research/` (PROTOCOL.md, the three JSON files, `raw/*.md`) on `v1-app`: `docs(research): final H8076 protocol, profile, scenes and vectors`.
- [ ] Plan 1 Tasks 5 and 16 are merged into `v1-app` before Task 1 is dispatched (Task 1 updates their segment-count tests).

## Wave 1: Tasks 1-6 run in parallel (merge Task 1 first: Tasks 1 and 6 both edit `service.test.ts`, in different places)

### Task 1: H8076 numbers from the research (7 segments, 2200-6500 K, music packet codes)

**Files:**
- Modify: `src/lib/govee/profile.ts`, `src/lib/govee/types.ts:15-25,149-160`, `src/lib/lamp/actions.ts:22-31`, `src/lib/engine/program.ts:15,25`, `src/lib/ai/prompt.ts:4`, `src/components/color/palettes.ts:26-27`, `src/components/lamp/LampPreview.tsx:10`, `docs/ARCHITECTURE.md` (lines listed in PROTOCOL.md §8.6.3)
- Modify (tests that hard-code 15 segments or 2000/9000 K): `src/lib/ai/prompt.test.ts`, `src/lib/engine/player.test.ts`, `src/lib/lamp/service.test.ts`, `src/lib/lamp/preview.test.ts`, `src/lib/govee/demo.test.ts`, `src/hooks/usePlayer.test.tsx`, `src/components/lamp/LampPreview.test.tsx`, `src/components/lamp/SegmentPainter.test.tsx`, plus any test from plan 1 Tasks 5/16 that fails for the same reason
- Create: `src/lib/govee/profile.test.ts`

**Interfaces:**
- Produces: `H8076_PROFILE` = PROTOCOL.md §8.6.4 exactly (segments 7, kelvin `{min: 2200, max: 6500}`, `musicModes[].packetCode`); `MusicModeInfo.packetCode?: number` (the `33 05 0f` mode byte; absent = cloud only); `LampError` code union gains `'permission_denied'`; `KELVIN_TRACK` = 6 evenly spaced stops from `H8076_PROFILE.kelvin.min` to `.max`.

- [ ] **Step 1: Write the failing test** `profile.test.ts`

```ts
import research from '../../../docs/research/h8076_profile.json';
expect(H8076_PROFILE.segments).toBe(research.segments);              // 7
expect(H8076_PROFILE.kelvin).toEqual(research.kelvin);               // {min:2200,max:6500}
expect(H8076_PROFILE.brightness).toEqual(research.brightness);
expect(H8076_PROFILE.musicModes.map(({ id, name, packetCode }) => ({ name, id, packetCode })))
  .toEqual(research.musicModes);                                      // packetCodes 0,4,8,2,6,7
expect(new LampError('x', 'permission_denied').code).toBe('permission_denied');
expect(KELVIN_TRACK).toHaveLength(6); expect(KELVIN_TRACK[0]).toBe(toHex(kelvinToRgb(2200)));
```

- [ ] **Step 2: Run** `npx jest src/lib/govee/profile.test.ts` → FAIL (segments 15).
- [ ] **Step 3: Implement** the values; the doc comment cites PROTOCOL.md §8 and marks `segmentOrder` (`DEVICE-CHECK L9`) and `kelvin` (`DEVICE-CHECK L5`). Schema descriptions read the profile: white `` `${min} (warm) - ${max} (cool)` ``, segments "Up to 7 entries", indexes "0-6" (built from `H8076_PROFILE`, not literals). Comments in program.ts, prompt.ts, LampPreview.tsx say 7 segments / 2200-6500 K.
- [ ] **Step 4: Run** `npm test`. Fix every failure that asserts 15 segments or 2000/9000 K by deriving the number from `H8076_PROFILE` (tests that pass an explicit count to generic code, like `geometry.test.ts`, stay). Expected: PASS; `npm run typecheck` exit 0.
- [ ] **Step 5: Commit** `feat(profile): H8076 is 7 segments and 2200-6500 K; music packet codes; permission_denied`

### Task 2: Packets and golden vectors

**Files:**
- Create: `src/lib/govee/packets.ts`, `src/lib/govee/packets.test.ts`, `src/lib/govee/vectors.testutil.ts`

**Interfaces:**
- Consumes: `RGB` (`../color`), `DiscoveredLamp` (`./types`), `isSupportedSku` is NOT used here (filtering belongs to callers).
- Produces (all pure):
  - Bytes: `toBase64(b: Uint8Array): string`, `fromBase64(s: string): Uint8Array`, `toHex(b: Uint8Array): string` (lowercase, contiguous), `utf8Encode(s: string): Uint8Array`, `utf8Decode(b: Uint8Array): string` (own code, no `TextEncoder`/`Buffer`).
  - Frames (20 bytes, byte 19 = XOR of 0-18): `frame(...body: number[]): Uint8Array` (throws `RangeError` above 19 body bytes), `segMask(segments: number[]): [number, number]`, `power(on: boolean)`, `brightness(percent: number)` (clamp 1-100), `segColor(rgb: RGB, segments: number[])`, `white(kelvin: number, segments: number[])`, `WHITE_COMPANION: ReadonlyMap<number, RGB>`, `segLevel(percent: number, segments: number[])` (clamp 0-100), `gradient(on: boolean)`, `scene(code: number)`, `a3Upload(type: number, param: Uint8Array): Uint8Array[]`, `sceneFrames(code: number, param?: Uint8Array | null, sceneType?: number): Uint8Array[]`, `music(o: { packetCode: number; sensitivity: number; rgb?: RGB | null; calm?: boolean }): Uint8Array`.
  - LAN JSON: `type LanCmd = 'scan' | 'turn' | 'brightness' | 'colorwc' | 'devStatus' | 'status' | 'ptReal'`; `interface LanDatagram { cmd: LanCmd; data: Record<string, unknown> }`; `lan = { scan(), turn(on: boolean), brightness(percent: number), color(rgb: RGB), white(kelvin: number), devStatus(), status(), ptReal(frames: Uint8Array[]) }` each returning `LanDatagram`; `encodeLan(d: LanDatagram): Uint8Array`; `decodeLan(b: Uint8Array): LanDatagram | null` (null for non-JSON, missing `msg.cmd`, or non-object `data`); `parseScanReply(d: LanDatagram, sourceIp: string): DiscoveredLamp | null` (needs string `device` and `sku`; `ip` = `sourceIp`; copies the four version fields when strings); `interface DevStatus { on: boolean; brightness: number; color: RGB; kelvin: number }`; `parseDevStatus(d: LanDatagram): DevStatus | null` (`onOff` 0/1 or boolean; `brightness` read as signed byte, e.g. 200 → -56).
  - Test helper `vectors.testutil.ts`: `vecHex(name: string): string`, `vecBytes(name: string): Uint8Array`, `ALL_VECTORS` (throws on an unknown name).

- [ ] **Step 1: Write the failing tests** (`packets.test.ts`; expectations are vector names, compared by `toHex`)

```ts
test.each(ALL_VECTORS)('$name is self-consistent', v => { /* fromBase64(v.base64) hex === v.hex; 20-byte frame.|a3.|seq. vectors pass the XOR */ });
expect(toHex(power(true))).toBe(vecHex('frame.power.on'));          // and frame.power.off
expect(toHex(brightness(50))).toBe(vecHex('frame.brightness.pct50')); // pct100, pct1; brightness(0) === pct1
expect(toHex(segColor(red, [0,1,2,3,4,5,6]))).toBe(vecHex('frame.color.red.all7'));
expect(toHex(segColor({r:0x8b,g:0,b:0xff}, [3,4,5,6]))).toBe(vecHex('frame.color.purple.seg3-6'));
// white: k2200/k2700/k3000/k4000/k5000/k6500/k2000/k9000 .all7 and k4000.seg0-2;
// white(2649, all7) equals white(2600, all7), whose bytes 7-11 are 0a 28 ff aa 4d (round to 100); white(1500, all7) equals k2200
// segLevel: pct100.all7, pct50.seg0, pct20.seg4-6, pct30.seg4-6, pct0.seg3
// gradient on/off; scene(22) rainbow, scene(402) layered, scene(10191) lasswellt (u16 LE)
// sceneFrames(2461, studyParam, 2) === a3.scene.study_2461.1of3..3of3 (param from h8076_scenes.json paramBase64)
// same for forest_2156 (7), movie_2143 (6), new_years_13545 (13); a3Upload(2, 14 bytes 01..0e) === a3.edge.param14.1of2,2of2
// music: every frame.music.* vector except *.selector.* and frame.musicv3.*: e.g.
expect(toHex(music({ packetCode: 0x02, sensitivity: 75, rgb: { r: 255, g: 0x8c, b: 0 } }))).toBe(vecHex('frame.music.hopping.ff8c00.s75'));
expect(toHex(music({ packetCode: 0x04, sensitivity: 100, calm: true }))).toBe(vecHex('frame.music.rhythm_calm.auto.s99'));
// LAN JSON: encodeLan(lan.scan()) === lan.datagram.scan; turn.on/off; brightness.50; colorwc.red; colorwc.white4000;
// devStatus; status; ptReal.poweron; ptReal.rainbow7 (seq.rainbow7 frames); ptReal.study_2461
expect(decodeLan(utf8Encode('not json'))).toBeNull(); expect(decodeLan(utf8Encode('{"msg":{}}'))).toBeNull();
expect(parseScanReply(decodeLan(utf8Encode(SCAN_REPLY_H6008))!, '192.0.2.99')).toEqual({ ip: '192.0.2.99', device: 'AA:BB:CC:DD:EE:FF', sku: 'H6008', bleVersionHard: '1.07.03', /* ... */ });
expect(parseScanReply({ cmd: 'scan', data: { sku: 'H8076' } }, '1.2.3.4')).toBeNull();   // no device
expect(parseDevStatus(decodeLan(utf8Encode(DEV_STATUS_REPLY))!)).toEqual({ on: true, brightness: 100, color: { r: 255, g: 0, b: 0 }, kelvin: 0 });
```

(`SCAN_REPLY_H6008` and `DEV_STATUS_REPLY` are the JSON strings of PROTOCOL.md §2.3.2 and §2.4.4, copied into the test.)

- [ ] **Step 2: Run** `npx jest src/lib/govee/packets.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** `packets.ts`. `frame`, `segMask` and `a3Upload` are the reference TypeScript of PROTOCOL.md §3.1 and §3.5.10. `white`: Kelvin rounded to the nearest 100; if the result is not a `WHITE_COMPANION` key, clamp to 2200-6500 first; bytes `33 05 15 01 ff ff ff <K hi> <K lo> <Rw Gw Bw> <mask lo> <mask hi>`. `WHITE_COMPANION` keys and values (hex RGB), copied from §3.5.4:

```
2000:ff8d0b 2200:ff9829 2300:ff9d33 2400:ffa23c 2500:ffa645 2600:ffaa4d 2700:ffae54 2800:ffb25b 2900:ffb662
3000:ffb969 3100:ffbd6f 3200:ffc076 3300:ffc37c 3400:ffc682 3500:ffc987 3600:ffcb8d 3700:ffce92 3800:ffd097
3900:ffd39c 4000:ffd5a1 4100:ffd7a6 4200:ffd9ab 4300:ffdbaf 4400:ffddb4 4500:ffdfb8 4600:ffe1bc 4700:ffe2c0
4800:ffe4c4 4900:ffe5c8 5000:ffe7cc 5100:ffe8d0 5200:ffead3 5300:ffebd7 5400:ffedda 5500:ffeede 5600:ffefe1
5700:fff0e4 5800:fff1e7 5900:fff3ea 6000:fff4ed 6100:fff5f0 6200:fff6f3 6300:fff7f7 6400:fff8f8 6500:fff9fb 9000:d9e1ff
```

`music`: `33 05 0f <packetCode> <min(round(sensitivity),99)>`, then for `packetCode === 0x04` one byte `calm ? 00 : 01`, then `00` (auto colour) or `01 R G B` when `rgb` is given. `sceneFrames`: `param` empty or absent → `[scene(code)]`; else `[...a3Upload(sceneType ?? 2, param), scene(code)]`. JSON keys exactly as in §2: scan `{"account_topic":"reserve"}`, turn/brightness `{"value":n}`, colorwc `{"color":{"r","g","b"},"colorTemInKelvin":k}` (colour `0,0,0` for white, Kelvin `0` for colour), devStatus/status `{}`, ptReal `{"command":[base64...]}`.
- [ ] **Step 4: Run** the Step 2 command → PASS. `npm run typecheck` → exit 0.
- [ ] **Step 5: Commit** `feat(govee): packet and LAN datagram builders with golden vectors`

### Task 3: UDP socket (local Expo module + JS glue)

**Files:**
- Create: `modules/govee-udp/expo-module.config.json`, `modules/govee-udp/index.ts`, `modules/govee-udp/ios/GoveeUdp.podspec`, `modules/govee-udp/ios/GoveeUdpModule.swift`, `src/lib/govee/udp.ts`, `src/lib/govee/udp.test.ts`

**Interfaces:**
- Produces (`src/lib/govee/udp.ts`):
  - `type UdpErrorCode = 'LOCAL_NETWORK_DENIED' | 'BIND_FAILED' | 'SEND_FAILED' | 'CLOSED'`; `class UdpError extends Error { readonly code: UdpErrorCode }`; `interface UdpMessage { data: Uint8Array; host: string; port: number }`.
  - `interface UdpSocket { open(): Promise<void>; send(data: Uint8Array, host: string, port: number): Promise<void>; close(): Promise<void>; onMessage(fn: (m: UdpMessage) => void): () => void }` — `open` binds `0.0.0.0:4002` and is idempotent; `close` is idempotent; `send` rejects `UdpError`.
  - `isUdpAvailable(): boolean` (`Platform.OS === 'ios'` and the native module exists), `createNativeUdpSocket(): UdpSocket | null`, `isUnicastTarget(host: string): boolean`, `onAppBackground(fn: () => void): () => void` (AppState `'background'`).
- Native module `GoveeUdp`: `open(port: number)`, `send(data: Uint8Array, host: string, port: number)`, `close()`; events `onMessage {data, host, port}`, `onError {code, message}`; rejection codes as `UdpErrorCode`.

- [ ] **Step 1: Write the failing test** `udp.test.ts` (mock `../../../modules/govee-udp` with a fake native module)

```ts
'isUdpAvailable is false when the native module is null'          // and createNativeUdpSocket() === null
'isUnicastTarget: 192.168.1.42 true; 192.168.1.255, 192.168.1.0, 255.255.255.255, 239.255.255.250, 224.0.0.1, "lamp", "" false'
'send to a non-unicast target rejects UdpError SEND_FAILED without calling native send'
'native rejection with code LOCAL_NETWORK_DENIED becomes UdpError with that code'
'open() twice calls native open(4002) once; close() twice calls native close once'
'onMessage delivers {data, host, port} and the returned function unsubscribes'
```

- [ ] **Step 2: Run** `npx jest src/lib/govee/udp.test.ts` → FAIL.
- [ ] **Step 3: Implement.** `modules/govee-udp/index.ts`: `export const GoveeUdp = requireOptionalNativeModule<...>('GoveeUdp')` (from `expo-modules-core`), plus the types. `expo-module.config.json`: `{"platforms":["apple"],"apple":{"modules":["GoveeUdpModule"]}}`. Podspec: copy the shape and the `platforms` line of `node_modules/expo-network/ios/*.podspec`. Swift (`Name("GoveeUdp")`, `Events("onMessage","onError")`, `AsyncFunction`s): `socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)`, `setsockopt` `SO_REUSEADDR` and `SO_REUSEPORT` before `bind(INADDR_ANY:port)`, non-blocking, a `DispatchSource.makeReadSource` that `recvfrom`s up to 4096 bytes and emits `onMessage` with `Data` and the dotted source address; `send` uses `sendto` and maps `errno` `EHOSTUNREACH`/`EPERM` to an `Exception` with code `LOCAL_NETWORK_DENIED`, any other errno to `SEND_FAILED`; bind failure → `BIND_FAILED`; send while closed → `CLOSED`. No `SO_BROADCAST`, no `IP_ADD_MEMBERSHIP`, no Android folder. `udp.ts` wraps it and re-checks `isUnicastTarget` before every send.
- [ ] **Step 4: Run** the Step 2 command → PASS; `npm run typecheck` → exit 0; `npx expo-modules-autolinking search` lists `govee-udp` (if it does not, add `modules/govee-udp/package.json` `{"name":"govee-udp","version":"1.0.0","main":"index.ts"}` and re-run); `npx expo export -p web --output-dir /tmp/web-check` → exit 0.
- [ ] **Step 5: Commit** `feat(govee): govee-udp local module and unicast socket glue`. Swift compiles only on the macOS runner: the controller runs `.github/workflows/ios.yml` on the merged branch (expected: green).

### Task 4: Scene catalog from the research data

**Files:**
- Modify: `src/lib/govee/scenes.ts`
- Create: `src/lib/govee/scenes.test.ts`

**Interfaces:**
- Consumes: `docs/research/h8076_profile.json` (`sceneCodes`: code, name, kind, sceneType, h8076, cloud) and `docs/research/h8076_scenes.json` (code, category, paramBase64), imported as JSON.
- Produces: `SceneInfo` gains optional `group?: string` (Govee category: Life, Funny, Natural, Emotion, Festival, Art Styles), `kind?: 'firmware' | 'library' | 'legacy'`, `status?: 'confirmed' | 'likely' | 'unknown'`, `sceneType?: number`; `SCENE_CATALOG: SceneInfo[]` (with `param` and `cloud` filled from the data); `findScene(code)` unchanged; new `ALL_SCENE_DATA: SceneInfo[]` (all 113, legacy included, for Task 8 and the lamp check).

- [ ] **Step 1: Write the failing test**

```ts
'SCENE_CATALOG has 110 scenes: 9 firmware, then 101 library'
'firmware first, codes [2, 22, 35, 36, 38, 40, 41, 50, 99], keeping the current emoji and category'
'legacy codes 34, 10231, 10232 are not in SCENE_CATALOG but are in ALL_SCENE_DATA'
'every library scene has sceneType 2 and a param; fromBase64(findScene(2461).param).length === 28'
'every catalog scene has cloud {id, paramId}; findScene(2).cloud === {id:1245, paramId:1320}'
'names are unique; "Rainbow" is 22 and "Rainbow B" is 10188'
'category: Natural -> nature, Festival/Funny -> party, Life/Emotion -> calm, Art Styles -> other; 99 -> white'
```

- [ ] **Step 2: Run** `npx jest src/lib/govee/scenes.test.ts` → FAIL.
- [ ] **Step 3: Implement**: join the two files by `code`; library order = group order above, then name. The file stays pure (`fromBase64` is only used in the test).
- [ ] **Step 4: Run** the Step 2 command and `npx jest src/lib/ai` (the prompt lists every catalog scene) → PASS; `npm run typecheck` → exit 0.
- [ ] **Step 5: Commit** `feat(govee): full H8076 scene catalog from the research data`

### Task 5: Cloud client and cloud transport

**Files:**
- Create: `src/lib/govee/cloudClient.ts`, `src/lib/govee/cloudClient.test.ts`, `src/lib/govee/cloud.ts`, `src/lib/govee/cloud.test.ts`

**Interfaces:**
- Consumes: `LampTransport`, `LampError`, `SceneRef`, `TransportCapabilities` (`./types`), `H8076_PROFILE`, `isSupportedSku` (`./profile`), `findScene` (`./scenes`), `newId` (`../ids`).
- Produces:
  - `cloudClient.ts` (pure, `fetch` injected): `CLOUD_BASE_URL`; `CLOUD_TIMING = { minIntervalMs: 6000, maxWaitMs: 15000, settleMs: 4500, requestTimeoutMs: 4500, retryAfterMaxS: 3600, retryAfterDefaultS: 60 }`; `interface CloudDevice { sku: string; device: string; deviceName: string }`; `interface CloudCapability { type: string; instance: string; value: unknown }`; `interface CloudClient { listDevices(): Promise<CloudDevice[]>; control(sku: string, device: string, cap: CloudCapability, key?: string): Promise<void>; state(sku: string, device: string): Promise<Record<string, unknown> | null>; scenes(sku: string, device: string): Promise<{ name: string; value: { id: number; paramId: number } }[]>; close(): void }`; `createCloudClient(o: { apiKey: string; fetch?: typeof fetch; newRequestId?: () => string }): CloudClient`; `cloudError(httpStatus: number, body: unknown): LampError`.
  - `cloud.ts`: `CLOUD_CAPABILITIES` (all `true` except `frameStreaming: false`, `rawPackets: false`; `readState: true`; `maxFps: 0.1`); `createCloudTransport(o: { apiKey: string; device?: string | null; client?: CloudClient }): LampTransport & { readonly device: string | null }`.

- [ ] **Step 1: Write the failing tests** (fake `fetch` recording requests; fake timers)

```ts
// cloudClient.test.ts
'control POSTs {requestId, payload:{sku, device, capability}} to /device/control with both headers'
'two writes to one device are at least 6000 ms apart'                           // Review Focus 4
'50 brightness writes in 1 s -> at most 2 requests, the last one carries the last value'  // coalesced per key
'every control() settles within 4500 ms even while its value waits for a slot'
'a failure of a value whose caller already resolved rejects the next call once'
'a value still unsent after 15000 ms is dropped and the next call rejects rate_limited'
'429 with Retry-After: 20 pauses the device 20 s; without the header 60 s; Retry-After 99999 -> 3600 s'
'cloudError: 401 -> auth; 429 -> rate_limited; 400 "devices not support this instance" -> unsupported;
 400 "... not exist" -> not_configured; message containing "offline" -> unreachable; 200 with code 400 -> unsupported'
'no error message or console output contains the API key'
'state() maps capabilities to {instance: state.value}; it returns null if no slot opens within 4500 ms'
'a request with no answer after 4500 ms rejects timeout'
// cloud.test.ts
'connect picks the H8076 from listDevices (opts.device first); none -> not_configured "No Govee floor lamp in this Govee account."'
'color({r:255,g:0,b:0}) sends colorRgb 16711680'; 'white(9000) sends colorTemperatureK = H8076_PROFILE.kelvin.max'
'segmentColors sends one segmentedColorRgb per group, indexes outside 0..segments-1 dropped'
'scene uses the id from /device/scenes by name, else SceneRef.cloud, else findScene(code).cloud (jest.mock("./scenes")); none -> unsupported "This scene is not available over the Govee cloud."'
'music -> musicMode {musicMode, sensitivity, autoColor: 1|0, rgb when fixed}'
'queryState -> {on, brightness, color | kelvin}; online false -> rejects unreachable'
'disconnect() twice resolves; queued writes are dropped'
```

- [ ] **Step 2: Run** `npx jest src/lib/govee/cloud` → FAIL.
- [ ] **Step 3: Implement.** Bodies, instances and values exactly as PROTOCOL.md §7.3; error mapping as §7.2 (read `msg` and `message`). Queue per device: entries keep call order; a new value for a key already waiting replaces that entry's value in place; one request in flight per device; slot = 6000 ms after the previous request started. A caller's promise resolves on success, rejects on the mapped error, or resolves at 4500 ms while the value stays queued (the 5 s rule). `scenes()` is fetched on the first `scene()` call and cached for the transport's life. `segmentedBrightness` and `brightness` clamp 1-100, `colorTemperatureK` clamps to `H8076_PROFILE.kelvin`.
- [ ] **Step 4: Run** the Step 2 command → PASS; `npm run typecheck` → exit 0.
- [ ] **Step 5: Commit** `feat(govee): Govee cloud client with a 6 s per-device throttle, and the cloud transport`

### Task 6: Lamp service: turning off holds a waiting look

DEVICE-CHECK L3 asks whether a colour or scene write wakes an off lamp. The service must be right either way: a look still waiting when the lamp is turned off is held, not sent, and goes out after the next power on.

**Files:**
- Modify: `src/lib/lamp/service.ts` (also its comment at line 69: "Clamped to profile.kelvin"), `src/lib/lamp/service.test.ts`

**Interfaces:**
- Consumes/Produces: no public change. Private `heldLook: { look: PendingLook | null; painted: number[] } | null`.

- [ ] **Step 1: Write the failing tests** (slow fake transport, latency 30 ms, logging calls in order)

```ts
'power(false) holds a look still waiting: the log after drain is [color red, power false], no blue'
  // setColor(red) in flight, setColor(blue) waiting, then power(false)
'power(true) then sends the held look after power: log ends [power true, color blue]; state.color is blue'
'a new color while off replaces the held look: power(true) path sends green, never blue'
'a segment paint while off sends the held look first, then the paint'
'sendFrame or a new transport drops the held look'
```

- [ ] **Step 2: Run** `npx jest src/lib/lamp/service.test.ts` → FAIL (blue is sent after power false).
- [ ] **Step 3: Implement.** `power(false)`: after `takeOver()`, move `pendingLook` and `unsentSegments` into `heldLook` and clear them without bumping `lookVersion`. `power(true)`: restore `heldLook` and enqueue a look round (the transport keeps call order, so `power` leaves first). `show()` with a whole look clears `heldLook`; `show()` with a paint restores it first. `sendFrame` and `setTransport` (new transport) clear it.
- [ ] **Step 4: Run** `npx jest src/lib/lamp` → PASS; `npm run typecheck` → exit 0.
- [ ] **Step 5: Commit** `fix(lamp): a look waiting when the lamp turns off is held until it turns on`

## Wave 2: Task 7 (after Tasks 1-3 are merged)

### Task 7: LAN client: one paced queue per lamp over the shared socket

**Files:**
- Create: `src/lib/govee/lanClient.ts`, `src/lib/govee/lanClient.test.ts`, `src/lib/govee/lanShared.ts`

**Interfaces:**
- Consumes: `UdpSocket`, `UdpError`, `createNativeUdpSocket`, `onAppBackground` (Task 3, type-only import in `lanClient.ts`); `LanDatagram`, `lan`, `encodeLan`, `decodeLan`, `parseScanReply` (Task 2); `LampError` with `'permission_denied'` (Task 1).
- Produces:
  - `LAN_PORTS = { scan: 4001, listen: 4002, command: 4003 }`; `LAN_TIMING = { gapMs: 20, ptRealGapMs: 50, afterTurnOnMs: 100, callTimeoutMs: 5000, probeResendMs: 500, probeTimeoutMs: 1500 }`.
  - `interface LanClient { send(ip: string, d: LanDatagram, o?: { port?: number; owner?: object }): Promise<void>; request(ip: string, d: LanDatagram, timeoutMs: number): Promise<LanDatagram | null>; probe(ip: string, timeoutMs?: number): Promise<DiscoveredLamp | null>; listen(fn: (d: LanDatagram, from: string) => void): () => void; cancel(owner: object): void; suspend(): Promise<void> }`.
  - `createLanClient(makeSocket: () => UdpSocket | null): LanClient`.
  - `lanShared.ts` (not pure): `getLanClient(): LanClient` — one app-wide client over `createNativeUdpSocket`, suspended on `onAppBackground`.

- [ ] **Step 1: Write the failing tests** (fake `UdpSocket` recording `{bytes, host, port, at}`; fake timers; datagrams compared to vectors)

```ts
'opens the socket on first send; send resolves when the datagram is handed to the socket'
'datagrams to one ip leave in call order, >= 20 ms apart; ptReal after ptReal >= 50 ms; after turn on >= 100 ms'
'calls to two ips are not paced against each other'
'after (re)open, the first datagram to an ip on 4003 is preceded by lan.scan() to ip:4001'   // DEVICE-CHECK L4, Review Focus 3
'a socket send that never settles rejects LampError timeout at 5000 ms and the queue moves on'
'a queued datagram not sent within 5000 ms of its call rejects timeout and is never sent'
'LOCAL_NETWORK_DENIED -> rejects LampError permission_denied; the socket is closed and the next send reopens it' // Review Focus 2
'makeSocket() returning null -> rejects native_module_missing "Wi-Fi control needs the iPhone app."'
'request resolves the first reply from that ip with the same cmd; null after timeoutMs; replies from other ips ignored'
'two concurrent requests for (ip, devStatus) share one datagram and one reply'
'probe sends the scan, resends at 500 ms, resolves the parsed reply, null at 1500 ms'
'non-JSON and unknown datagrams on 4002 are dropped without errors'                         // Review Focus 5
'cancel(owner) rejects only that owner's queued datagrams with unreachable "Disconnected."'
'suspend() closes the socket and rejects queued datagrams; the next send reopens'
```

- [ ] **Step 2: Run** `npx jest src/lib/govee/lanClient.test.ts` → FAIL.
- [ ] **Step 3: Implement** with `setTimeout`/`Date.now` (faked in tests). Per-ip queue entries hold `{ bytes, port, isPtReal, isTurnOn, owner, deadline, resolve, reject }`; the gap is measured from when the previous datagram to that ip was handed to the socket. One listener on the socket decodes every message and fans it out to `request`/`probe` waiters and `listen` subscribers.
- [ ] **Step 4: Run** the Step 2 command → PASS; `npm run typecheck` → exit 0.
- [ ] **Step 5: Commit** `feat(govee): paced per-lamp LAN client over one shared UDP socket`

## Wave 3: Tasks 8 and 9 run in parallel (after Tasks 4 and 7 are merged)

### Task 8: LAN transport

**Files:**
- Create: `src/lib/govee/lan.ts`, `src/lib/govee/lan.test.ts`

**Interfaces:**
- Consumes: `LanClient`, `LAN_TIMING` (Task 7); `getLanClient` (default only); `packets` builders and `lan.*` (Task 2); `H8076_PROFILE` with `packetCode`, `isSupportedSku` (Task 1); `findScene` (Task 4).
- Produces: `LAN_CAPABILITIES` (power, brightness, color, white, segmentColors, segmentBrightness, scenes, music, gradient, rawPackets, readState all `true`; `frameStreaming: false`; `maxFps: 10`); `createLanTransport(o: { ip: string; device?: string | null; client?: LanClient; profile?: LampProfile }): LampTransport & { readonly ip: string; readonly found: DiscoveredLamp | null }`. No `frame`, `startStreaming`, `stopStreaming` (DEVICE-CHECK L14).

- [ ] **Step 1: Write the failing tests** (a fake `LanClient` that records `send`s and answers `request`/`probe` from a script; fake timers)

```ts
'connect: probe answers H8076 -> connected, found set; no answer -> unreachable "Nothing answered at 192.168.1.42. Check the address and that LAN Control is on."'
'connect: an H6199 answers -> unsupported "That is a Govee H6199. Lamp Studio supports the H8076 floor lamp."'
'connect: o.device given and another device answers -> unreachable'
'power(true) -> lan.datagram.turn.on; brightness(50) -> brightness.50; color(red) -> colorwc.red; white(4000) -> colorwc.white4000'
'white(9000) sends colorTemInKelvin H8076_PROFILE.kelvin.max'
'segmentColors: one segColor frame per group, all in one ptReal (7 groups -> 7 frames); indexes >= 7 dropped; an empty group sends nothing'
'scene({code: 22}) -> ptReal [frame.scene.rainbow.22]; scene({code: 2461}) -> lan.datagram.ptReal.study_2461 (param from findScene)'
'music({mode: 4, sensitivity: 75, autoColor: false, rgb: ff8c00}) -> ptReal [frame.music.hopping.ff8c00.s75]; unknown mode -> unsupported'
'segmentBrightness([4,5,6], 30) -> [frame.segbright.pct30.seg4-6]; percent 0 is sent as 1'
'raw(13 frames) -> unsupported "At most 12 frames per send."; a 19-byte frame -> unsupported'
'power(true) and color(red) called together: both resolve; turn leaves before colorwc'
'400 ms after the last documented write, devStatus is read; a stale reply re-sends the mismatched write once, then reads once more and stops'
'no devStatus reply: asked twice, nothing re-sent, no error'
'brightness() resolves while a devStatus read is still outstanding'
'queryState: devStatus -> {on, brightness, color} (or kelvin when non-zero); after a ptReal look only {on, brightness}; no reply -> null'
'two transports for one ip: disconnecting the first leaves the second sending; disconnect() twice resolves'
'calls after disconnect reject unreachable at once; the second instance's verification timer is its own'
```

- [ ] **Step 2: Run** `npx jest src/lib/govee/lan.test.ts` → FAIL.
- [ ] **Step 3: Implement** per PROTOCOL.md §9.3. `color` uses `colorwc` (`const USE_COLORWC = true; // DEVICE-CHECK L10: false if colorwc locks out ptReal`, false → `segColor` on all 7 via ptReal). Verification state: the last documented values sent (`on`, `brightness`, `color` or `kelvin`) and a single 400 ms debounce timer; compare Kelvin only when the reply's `colorTemInKelvin` is non-zero (`// DEVICE-CHECK L5`), colour only when no ptReal look was sent since; one repair round at most. Library scenes: `sceneFrames(code, fromBase64(param), findScene(code)?.sceneType ?? 2)` with `param = scene.param ?? findScene(code)?.param`. Every `send` passes `owner: this`; `disconnect()` = `client.cancel(this)` + clear the timer + `connected = false`.
- [ ] **Step 4: Run** the Step 2 command → PASS; `npm run typecheck` → exit 0.
- [ ] **Step 5: Commit** `feat(govee): LAN transport (documented JSON + ptReal, verify after write)`

### Task 9: Discovery (unicast sweep and manual IP)

**Files:**
- Modify: `src/lib/govee/discovery.ts`
- Create: `src/lib/govee/discovery.test.ts`

**Interfaces:**
- Consumes: `LanClient`, `LAN_PORTS` (Task 7), `getLanClient` (default), `isUdpAvailable` (Task 3), `lan.scan`, `parseScanReply` (Task 2), `isSupportedSku`, `getIpAddressAsync` from `expo-network` (default only).
- Produces (contract names unchanged): `discoverLamps(options?: DiscoverOptions & { deps?: DiscoveryDeps }): Promise<DiscoveredLamp[]>`, `probeLamp(ip: string, timeoutMs = 1500, deps?: DiscoveryDeps): Promise<DiscoveredLamp | null>` (any Govee SKU), `isLanAvailable(): boolean`; new `interface DiscoveryDeps { client: LanClient; getPhoneIp(): Promise<string | null> }`, `sweepTargets(phoneIp: string): string[]`, `isValidIpv4(ip: string): boolean`.

- [ ] **Step 1: Write the failing tests** (fake client; fake timers; `jest.mock('expo-network')`)

```ts
'sweepTargets("192.168.1.42") -> 253 addresses .1-.254 without .42'; 'isValidIpv4: "192.168.1.300", "1.2.3", "" false'
'discoverLamps sends lan.scan() to each target on port 4001, 3 ms apart, and resolves at 4000 ms'
'onFound fires once per device as replies arrive; duplicate replies ignored; an H6199 reply is not returned'  // Review Focus 5
'abort signal: stops sending and resolves with what was found so far'
'no phone IPv4 (null or 0.0.0.0) -> rejects unreachable "Connect your phone to your home Wi-Fi first."'
'first send rejects permission_denied -> stops and rejects permission_denied'
'isLanAvailable false -> discoverLamps resolves [] and sends nothing'
'probeLamp delegates to client.probe and returns any Govee SKU; invalid IP -> null without sending'
```

- [ ] **Step 2: Run** `npx jest src/lib/govee/discovery.test.ts` → FAIL.
- [ ] **Step 3: Implement** per the Global Constraints sweep values; listen through `client.listen` for `cmd === 'scan'`, route by source address (`// DEVICE-CHECK L1`: the reply's `ip` may be missing).
- [ ] **Step 4: Run** the Step 2 command → PASS; `npm run typecheck` → exit 0.
- [ ] **Step 5: Commit** `feat(govee): unicast /24 sweep and manual-IP probe`

## Wave 4: Task 10 (after Tasks 5, 8 and 9 are merged)

### Task 10: Register the transports; connect-wizard integration points

**Files:**
- Create: `src/lib/govee/register.ts`, `src/lib/govee/register.test.ts`, `src/lib/lamp/setup.ts`, `src/lib/lamp/setup.test.ts`

**Interfaces:**
- Consumes: `registerTransportFactory`, `connectLamp`, `TransportFactory` (`lamp/connection`); `lamp` (service); `useAppStore` (`setConnection`, `setSettings`); `getSecret`/`setSecret`; Tasks 5, 8, 9.
- Produces:
  - `register.ts`: `lanFactory(deps?: Partial<LanFactoryDeps>): TransportFactory`, `cloudFactory(deps?: Partial<CloudFactoryDeps>): TransportFactory`, `registerGoveeTransports(): void` (idempotent; also called once at module load), and on AppState `'active'` → `void lamp.refresh()`.
  - `setup.ts` (what `src/app/connect.tsx` calls; no UI): `type SetupOutcome = { ok: true; status: ConnectionStatus; lamp: DiscoveredLamp | null } | { ok: false; message: string }`; `scanForLamps(o?: { onFound?: (l: DiscoveredLamp) => void; signal?: AbortSignal }): Promise<{ lamps: DiscoveredLamp[]; message: string | null }>`; `connectByIp(ip: string): Promise<SetupOutcome>`; `connectToLamp(l: DiscoveredLamp): Promise<SetupOutcome>`; `saveCloudKey(key: string): Promise<SetupOutcome>`; `setupMessage(e: unknown): string`; `SETUP_COPY` (below).

`SETUP_COPY` (exact strings):

```ts
web: 'Scanning works in the iPhone app.',
noWifi: 'Connect your phone to your home Wi-Fi first.',
permission: 'Allow Local Network for Lamp Studio in iPhone Settings, then tap Retry.',
noneFound: 'No lamp answered. Turn on LAN Control for the lamp in the Govee Home app, and check that your phone is on the same Wi-Fi.',
badIp: 'That is not an IP address. It looks like 192.168.1.42.',
noAnswer: (ip: string) => `Nothing answered at ${ip}. Check the address and that LAN Control is on.`,
otherSku: (sku: string) => `That is a Govee ${sku}. Lamp Studio supports the H8076 floor lamp.`,
emptyKey: 'Paste your Govee API key first.',
badKey: 'Govee did not accept that API key.',
noCloudLamp: 'No Govee floor lamp in this Govee account.',
busy: 'Govee cloud is busy. Try again in a minute.',
```

- [ ] **Step 1: Write the failing tests** (fakes for every dep; the store reset between tests)

```ts
// register.test.ts
'lan: no IP or LAN unavailable -> null'
'lan: probe answers at the stored IP -> a LAN transport for that IP'
'lan: no answer, device known, sweep finds the same device at .77 -> setConnection({ip: ".77", lastSeenAt}) and a transport for .77'  // Review Focus 1
'lan: no answer and not found -> rejects unreachable with SETUP_COPY.noAnswer(ip)'
'lan: probe + sweep fit inside CONNECT_TIMEOUT_MS (8000)'
'cloud: no key -> null; key -> cloud transport with ctx.secrets.goveeApiKey and connection.device'
'registerGoveeTransports twice registers once; hasTransportFactory("lan") and ("cloud") true'
// setup.test.ts
'connectByIp("192.168.1.300") -> {ok:false, message: badIp} and nothing sent'
'connectByIp: probe null -> noAnswer(ip); H6199 -> otherSku("H6199")'                      // Review Focus 5
'connectByIp: H8076 -> setConnection({ip, device, sku, lastSeenAt}); preference "demo" becomes "auto"; returns connectLamp() status'
'scanForLamps: web -> {lamps: [], message: web}; permission_denied -> permission; none -> noneFound'  // Review Focus 2
'saveCloudKey(" ") -> emptyKey; 401 -> badKey; no H8076 -> noCloudLamp; ok -> setSecret("goveeApiKey", trimmed), device stored if none, connectLamp()'
'setupMessage maps every LampError code to one sentence; unknown errors -> their message'
```

- [ ] **Step 2: Run** `npx jest src/lib/govee/register.test.ts src/lib/lamp/setup.test.ts` → FAIL.
- [ ] **Step 3: Implement.** LAN factory: `probeLamp(ip, 1500)`; on `null` with `connection.device` set, `discoverLamps({ timeoutMs: 4000 })` and match `device` after normalising hex (uppercase, colons). `saveCloudKey` validates with `createCloudClient({ apiKey }).listDevices()` before storing.
- [ ] **Step 4: Run** the Step 2 command and `npx jest src/lib/lamp` → PASS; `npm run typecheck` → exit 0.
- [ ] **Step 5: Commit** `feat(lamp): register LAN and cloud transports; setup helpers for the connect wizard`

## Wave 5: Tasks 11 and 12 run in parallel (after Task 10, and after plan 1 Tasks 11 and 13 are merged)

### Task 11: Connect wizard and root layout use the real lamp

**Files:**
- Modify: `src/app/_layout.tsx` (one import), `src/app/connect.tsx`, `e2e/connect.e2e.mjs`

**Interfaces:**
- Consumes: `setup.ts` (Task 10); `import '@/lib/govee/register'` in the root layout before the first `connectLamp()`.

- [ ] **Step 1: e2e first** (web build, so the LAN paths show their web copy): `/connect` → `connect-scan` shows "Scanning works in the iPhone app."; `connect-ip` = `192.168.1.300` + `connect-ip-go` shows `SETUP_COPY.badIp`; `connect-cloud-key` empty + `connect-cloud-go` shows `SETUP_COPY.emptyKey`; `connect-demo` returns home; no page errors.
- [ ] **Step 2: Run** `npm run e2e` → FAIL on the new expectations.
- [ ] **Step 3: Implement.** Scan button → `scanForLamps` with a progress state and one row per lamp found (`connect-lamp-<device>`: "Govee Floor Lamp · 192.168.1.42", tap → `connectToLamp`); manual IP → `connectByIp`; cloud key → `saveCloudKey`; every `{ok:false}` shows its `message` under the control it came from, with a Retry button for `permission`. On `{ok:true}` go back. Follow `docs/DESIGN.md` and the existing screen's components.
- [ ] **Step 4: Run** `npm run e2e` and `npm run check` → PASS.
- [ ] **Step 5: Commit** `feat(app): connect wizard finds and connects the real lamp`

### Task 12: "Check my lamp": guided device check and the owner's checklist

**Files:**
- Create: `src/lib/govee/lampChecks.ts`, `src/lib/govee/lampChecks.test.ts`, `src/app/lamp-check.tsx`, `e2e/lamp-check.e2e.mjs`, `docs/LAMP_CHECK.md`
- Modify: `src/app/(tabs)/settings.tsx` (one row in the Lamp section: "Check my lamp", testID `settings-lamp-check`, opens `/lamp-check`)

**Interfaces:**
- Consumes: `lan.*`, packet builders (Task 2), `getLanClient`, `LanClient.send/request/probe` (Task 7), `parseDevStatus`, `useAppStore` (connection.ip).
- Produces (pure): `interface LampCheck { id: string; settles: string; watch: string; steps: { send: LanDatagram; waitMs: number; read?: boolean }[]; question: string | null; answers: string[] }`; `LAMP_CHECKS: LampCheck[]` (below, in order); `interface LampCheckReport { sku, ipField, versions, answers: Record<string, string>, readings: Record<string, DevStatus | null> }`; `summarizeChecks(r: LampCheckReport): string` (pretty JSON for the clipboard).

The checks (one tap "Show me" runs the steps, then one question; "3 of 9" progress):

| id | Steps (vector names or builders) | Question | Answers | Settles |
|---|---|---|---|---|
| `found` | `probe(ip)` | none (records sku, `ip` field present, 4 versions) | | L1 |
| `wakeColor` | turn 0, wait 1500, `lan.datagram.colorwc.red` | Did the lamp turn on red? | Yes / No | L3 |
| `wakeScene` | turn 0, wait 1500, ptReal `frame.scene.rainbow.22` | Did the lamp turn on with a rainbow? | Yes / No | L3 |
| `segments` | turn 1, wait 300, then for i = 0..6: ptReal `frame.color.black.all7` + `frame.color.red.seg<i>`, wait 900; then black + `frame.color.red.seg7probe` | How many red blocks did you count, and where was the first one? | 7, first at the bottom / 7, first at the top / Something else | L8, L9 |
| `white` | colorwc 4000 + read, colorwc 2000 + read, colorwc 4000, colorwc 9000 + read (read = `devStatus` 400 ms later) | none (records readings) | | L5 |
| `mix` | `lan.datagram.colorwc.red`, wait 600, ptReal `frame.color.blue.all7` | Is the lamp blue now? | Yes / No (still red) | L10 |
| `dim` | ptReal `frame.color.red.all7`, wait 600, ptReal `frame.segbright.pct30.seg4-6`, wait 2500, ptReal `frame.segbright.pct100.all7` | Did the top part get dimmer for a moment? | Yes / No | L12 |
| `scene` | `lan.datagram.ptReal.study_2461` | Did a moving scene start (not a plain colour)? | Yes / No | L13 |
| `gradient` | ptReal `seq.sunset_hard` (8 frames), wait 2000, ptReal `frame.gradient.on` | Did the colour borders blur together? | Yes / No | L11 |

- [ ] **Step 1: Write the failing tests** — `lampChecks.test.ts`: 9 checks in the order above; every `send` encodes to a valid datagram and every ptReal frame equals its named vector; `summarizeChecks` includes every id. `lamp-check.e2e.mjs` (web): `/lamp-check` shows "This check needs the iPhone app and your lamp on Wi-Fi." and no page errors; `settings-lamp-check` opens it.
- [ ] **Step 2: Run** `npx jest src/lib/govee/lampChecks.test.ts` and `npm run e2e` → FAIL.
- [ ] **Step 3: Implement** the data and the screen: one check per page, big "Show me" button, the `watch` line ("Look at the lamp"), the answer buttons, "Skip"; the end page has "Copy results" (expo-clipboard) and restores the lamp (`lamp.refresh()`). Without a LAN connection it shows the web/no-lamp sentence. `docs/LAMP_CHECK.md`, at most 15 lines:

```markdown
# Check my lamp (about 5 minutes)
1. Install the new build. When iPhone asks about Local Network, tap Allow.
2. Govee Home app → your floor lamp → settings → turn on LAN Control.
3. Lamp Studio → Settings → Lamp → Check my lamp.
4. Stand where you can see the whole lamp. Tap "Show me", look, tap the answer. 9 steps.
5. At the end tap "Copy results" and paste them into the chat.
Also, after your next 7-day reinstall: open Settings and check your keys still say "Key saved".
```

- [ ] **Step 4: Run** both commands and `npm run check` → PASS.
- [ ] **Step 5: Commit** `feat(app): Check my lamp guided device test and the owner's checklist`

## Final verification (controller, after Wave 5)

- [ ] `npm run check` and `npm run e2e` → all green on `v1-app`.
- [ ] `.github/workflows/ios.yml` (workflow_dispatch) on the branch → green IPA (compiles `GoveeUdpModule.swift`).
- [ ] `grep -rn "DEVICE-CHECK" src` lists L1, L3, L4, L5, L9, L10, L14 (each has a check or a §10 step); hand `docs/LAMP_CHECK.md` to the owner. His pasted results drive a short follow-up that changes `profile.ts` defaults and `docs/research/h8076_profile.json` `unverifiedOnDevice`.
