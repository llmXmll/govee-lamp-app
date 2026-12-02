# Lamp Studio Plan 2: the real lamp over Wi-Fi (protocol, LAN transport, discovery, cloud, Lamp Lab) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lamp Studio drives the owner's real Govee H8076 floor lamp over home Wi-Fi (LAN UDP, unicast only), falls back to the Govee cloud when he stores an API key, plays the lamp's full scene catalog, streams animations as smoothly as the lamp allows, and ships **Lamp Lab**: a feature screen that probes what the lamp can really do and tunes the engine to it.

**Architecture:** Pure byte/JSON builders (`packets.ts`) and pure clients with injected I/O (`lanClient.ts` over a `UdpSocket`, `cloudClient.ts` over `fetch`) carry the protocol and are tested against `docs/research/test_vectors.json`. Thin `LampTransport`s (`lan.ts`, `cloud.ts`) map the contract onto them; `register.ts` plugs them into `connection.ts`; `src/lib/lamp/setup.ts` is what the connect wizard calls. Lamp facts that no source could confirm are **runtime capabilities** (`LampCapabilities` in the store, defaults from PROTOCOL.md): the LAN transport reads them on every call, Lamp Lab (`lampLab.ts`, pure, injected I/O) measures and stores them. The UDP socket is a small local Expo module (`modules/govee-udp`, iOS only); on web and in jest it is absent and the demo lamp runs.

**Tech Stack:** Expo SDK 58, React Native 0.88, TypeScript strict, Expo Modules API (Swift, BSD sockets), expo-network, expo-symbols, jest-expo 58 with fake timers, Playwright web e2e (plan 1 Task 10 harness), `RoomLamp` (plan 1 Task 11a).

**Spec:** `docs/ARCHITECTURE.md` (transport interface, lamp service rules) and `docs/research/PROTOCOL.md` (final; §1-§10 with `h8076_profile.json`, `h8076_scenes.json`, `test_vectors.json`). PROTOCOL.md is binding on lamp facts; this plan decides app design. The Lamp Lab screen follows `docs/design/mockup.html` (sixth phone, "Lamp Lab": layout and copy) and `docs/DESIGN.md`. Plan 1 (`2026-12-01-lamp-studio-v1.md`) Global Constraints still apply, except its "15 segments" and "max FPS 1-30" lines, which Task 1 replaces.

## Global Constraints

- **Preconditions (Task 0).** The final research is committed (`PROTOCOL.md` §10.5 ends at question 41, 478 vector checks). Plan 1 Tasks 5, 6, 16, 18 (flash guard: `admitFrame`, `playNative`, `cancelNative`, `subscribeTakeover`), 11a (`RoomLamp`) and 13 (Settings) are merged into `v1-app` before the task that touches their files starts (Tasks 1, 6, 14, 15).
- **iOS, free Apple ID: unicast only.** Never send to `239.255.255.250`, `255.255.255.255`, an address ending `.255` or `.0`, or any 224.0.0.0/4 address; never join a group; never set `SO_BROADCAST`. No multicast entitlement, no new Info.plist keys (`NSLocalNetworkUsageDescription` is already in `app.json`).
- **Web and jest:** no UDP. `isLanAvailable()` is false, the native module resolves to `null` via `requireOptionalNativeModule`, the demo lamp runs. No `.web.ts` files are needed.
- **No new npm dependencies.** UDP comes from the local module `modules/govee-udp`; the phone IP from `expo-network` `getIpAddressAsync()`; icons from `expo-symbols` (`SymbolView`), never emoji; any lamp drawing is `RoomLamp` (`src/components/lamp/RoomLamp.tsx`).
- **Pure modules** (no `react-native`, no `expo-*`, no store imports): `govee/packets.ts`, `govee/lanClient.ts`, `govee/cloudClient.ts`, `govee/scenes.ts`, `govee/easing.ts`, `govee/lampLab.ts`, `govee/capabilities.ts`. Their I/O is injected.
- **One UDP socket per app**, bound to `0.0.0.0:4002` with `SO_REUSEADDR` and `SO_REUSEPORT`. Scans go to `<ip>:4001`, commands to `<ip>:4003`, every reply arrives on 4002 from the lamp's address. Replies carry no id: match by source address and `cmd`.
- **Datagram encoding:** one UTF-8 compact-JSON object `{"msg":{"cmd":"<cmd>","data":{...}}}`, keys in the order of the `lan.datagram.*` vectors. `ptReal` items are standard base64 with `=` padding, 28 characters per 20-byte frame. `razer` datagrams carry one `pt` string (PROTOCOL.md §5.2); the app only ever sends the four vectors `razer.arm`, `razer.disarm`, `razer.b0.zones7_rainbow`, `razer.b0.zones14_redblue`, and only from Lamp Lab.
- **Pacing per lamp:** one FIFO queue per lamp IP, in call order; at least **20 ms** between datagrams; between consecutive `ptReal` datagrams `ptRealGapMs` = `round(1000 / capabilities.maxFrameHz)` (default **50 ms**, never below **16 ms**); after `turn` value 1 wait `capabilities.wakeMs` (default **1000 ms**, PROTOCOL.md §2.4.1) before the next datagram to that lamp. At most **12 frames** per `ptReal` datagram for app content; an A3 upload plus its play frame always goes in **one** datagram (New Years 13545 is 13 frames).
- **Every transport call settles or rejects within 5000 ms.** Calls to one lamp leave in call order; calls of different kinds may be in flight together (one call never waits for another call's verification or reply).
- **The `lanPtReal` gate (PROTOCOL.md §1.4 rule 3).** `capabilities.lanPtReal` ships `'unknown'`. Until Lamp Lab or the connect wizard's green check stores `'confirmed'`, the LAN transport sends no `ptReal`: segment colours, segment brightness, scenes, music, gradient, raw frames and multi-colour animation frames go to the **cloud fallback transport** when a Govee key is stored, else reject `LampError('unsupported')`. `'unlikely'` behaves the same. Power, brightness, whole-lamp colour and white always use the documented JSON commands.
- **The LAN transport owns its streaming mode.** `razer` is `[unknown]` (§5.3): no transport sends it; `startStreaming`/`stopStreaming` stay undefined on every transport and nothing outside a transport calls them. `frameStreaming` on the LAN transport is true exactly when `lanPtReal === 'confirmed'`, and then `frame()` is the eased `ptReal` cadence of Task 8.
- **Smoothness.** The LAN frame cadence is `sendHz = clamp(settings.maxFps, 1, capabilities.maxFrameHz)`; `settings.maxFps` is 1-60 (default 30). Between two player frames the transport eases every segment channel linearly at the send cadence (`easing.ts`), so one lost datagram shows at most two eased steps, never a jump. The flash limiter keeps judging what is sent: the player admits each rendered frame (`lamp.admitFrame`), and eased frames lie on the per-channel straight line between two admitted frames, so they add no swing (pinned in Task 8).
- **Transports tolerate a second instance** for the same lamp (they share the socket and the per-lamp queue) and an **idempotent `disconnect()`** (second call resolves, does nothing).
- **H8076 numbers (Task 1):** 7 segments by default (`capabilities.segments` may become 14 after Lamp Lab), index 0 = bottom, whole-lamp mask `7f 00` (`ff 3f` at 14), send only bits below `profile.segments`; master brightness 1-100; segment level sent 1-100 (never 0: paint black instead); Kelvin sent **2200-6500** (the cloud declares 2000-9000, never sent); music modes id to `packetCode`: 1 Energic `0x00`, 2 Rhythm `0x04`, 3 Bounce `0x08`, 4 Hopping `0x02`, 5 Strike `0x06`, 6 Vibrate `0x07`; music sensitivity byte = `clamp(round(s), 0, 99)`; 9 firmware scenes (codes 2, 22, 35, 36, 38, 40, 41, 50, 99), 101 library scenes (A3 type 2 upload + play frame), legacy codes 34, 10231, 10232 hidden.
- **Discovery is unicast.** Probe: scan to `<ip>:4001`, resend once at 500 ms, give up at 1500 ms. Sweep: phone IPv4 from `getIpAddressAsync()`, assume /24, targets `.1`-`.254` minus the phone's own address (253 datagrams), **3 ms** apart, total budget **4000 ms**. Plus manual IP. One scan precedes the first command after every socket (re)open.
- **devStatus:** read **400 ms** after the last documented write (`turn`, `brightness`, `colorwc`), reply timeout **500 ms**, resend once, then give up (unconfirmed, not failed). `devStatus` never reflects `ptReal`.
- **Cloud:** base `https://openapi.api.govee.com/router/api/v1`, headers `Govee-API-Key: <key>` and `Content-Type: application/json`, `sku` `H8076`; **one request per 6000 ms per device** (state reads count), newest value per instance wins, a value waiting more than **15000 ms** is dropped; on HTTP 429 pause for `Retry-After` (at most 3600 s) or 60 s. The key comes only from `getSecret('goveeApiKey')` (the `TransportFactory` ctx); it is never logged, never put in an error message, never stored elsewhere.
- **Colour powers on.** The service turns the lamp on before a colour, white, segment, scene or music command when its state says off (existing rule); the LAN transport then waits `wakeMs` after `turn` 1. A look still waiting when the lamp is turned off is held, not sent (Task 6).
- **Lamp Lab safety.** Probes send only documented commands and vectors from `test_vectors.json`. The default run streams at most 5 s per rate (25 s in all). Anything undocumented (`razer`/DreamView) or longer than 60 s of streaming sits behind the confirmation sheet (Task 15) and never runs from "Run all tests" without a tap on it.
- **Unverified lamp facts are marked in code** with a `// DEVICE-CHECK Lnn` comment naming the PROTOCOL.md §10.2 step, and every one of them is either a `LampCapabilities` field Lamp Lab measures or listed in the final verification.
- **Copy:** no emoji anywhere in UI copy or test fixtures for UI; plain sentences; the `·` separator and the `–` range dash of the mockup are allowed.
- Timing tests use `jest.useFakeTimers()` and `await jest.advanceTimersByTimeAsync(ms)`; no real sleeps in tests.
- Each task works in its own worktree/branch, touches only its **Files**, commits only those, and runs `npm run typecheck` and `npm test` before committing.

## Review Focus

1. **The lamp's IP changes** (router restart, DHCP renewal): the app finds it again by `device` id with a sweep and updates the stored IP, instead of reporting "No lamp found". Pinned in Task 11.
2. **Local Network permission refused or not yet answered** (first send fails before "Allow", or the user tapped "Don't Allow"): one clear sentence telling him what to allow, no crash, and the next try after allowing works because the socket is rebuilt. Pinned in Tasks 7 and 11.
3. **App backgrounded and reopened** (socket closed by the app, phone locked, lamp idle 10+ minutes): the first command after returning works: the socket reopens and the lamp gets a scan before it. Pinned in Task 7.
4. **Fast slider drags with the cloud transport** (dozens of brightness values per second): no burst of HTTP requests and no 429 storm, the lamp ends on the last value, every call settles within 5 s. Pinned in Task 5.
5. **Lamp Lab interrupted** (Stop tapped, the app backgrounded, or the lamp stops answering mid-probe): the run ends within 5 s, nothing half-measured is saved, the lamp is restored to the look it had, and `razer` is always disarmed if it was armed. Pinned in Tasks 13 and 14.
6. **Other devices answer on the Wi-Fi** (a Govee strip of another SKU replies to the sweep, junk or non-JSON datagrams arrive on 4002): they are ignored without errors; only H8076/H8076A lamps are offered, and a manual IP that is another Govee model gets a plain "not supported" message. Pinned in Tasks 2, 10 and 11.

---

## Task 0: Preconditions (controller, before dispatch)

- [ ] `git log --oneline -- docs/research/PROTOCOL.md | head -1` on `v1-app` shows the final research commit; `grep -c "^| 41 |" docs/research/PROTOCOL.md` prints `1`; `python3 -I -c "import json;print(len(json.load(open('docs/research/test_vectors.json'))))"` prints `269`.
- [ ] Plan 1 Tasks 5, 6, 16, 18 and 11a are merged into `v1-app` (`grep -c admitFrame src/lib/lamp/service.ts` prints at least 1; `ls src/components/lamp/RoomLamp.tsx` exists). Task 13 (Settings) is merged before Task 15 is dispatched.
- [ ] Dispatch order: Wave 1 = Tasks 1-6 (merge Task 1 first); Wave 2 = Task 7; Wave 3 = Tasks 8, 9, 10; Wave 4 = Task 11; Wave 5 = Tasks 12, 13; Wave 6 = Tasks 14, 15.

## Wave 1: Tasks 1-6 run in parallel (merge Task 1 first: Tasks 1 and 6 both edit `service.test.ts`, in different places)

### Task 1: Core contracts: H8076 numbers, capabilities, Lamp Lab result types, settings.maxFps 1-60

Every later task consumes these types; nothing else in the plan adds to the core contracts.

**Files:**
- Modify: `src/lib/govee/profile.ts`, `src/lib/govee/types.ts`, `src/lib/store/types.ts`, `src/lib/store/store.ts` (actions `setCapabilities`, `setLampLab`; `setSettings` clamps `maxFps`), `src/lib/lamp/service.ts` (`setProfile`), `src/lib/govee/demo.ts` (`maxFrameHz: 60`), `src/lib/lamp/actions.ts:22-31`, `src/lib/engine/program.ts:15,25`, `src/lib/ai/prompt.ts:4`, `src/components/color/palettes.ts:26-27`, `src/components/lamp/LampPreview.tsx:10`, `docs/ARCHITECTURE.md` (lines in PROTOCOL.md §8.6.3, plus the Core contracts list gains `LampCapabilities`/`LampLabResult` and the Module API gains `setProfile`)
- Modify (tests that hard-code 15 segments, 2000/9000 K or `maxFps` 10): `src/lib/ai/prompt.test.ts`, `src/lib/engine/player.test.ts`, `src/lib/lamp/service.test.ts`, `src/lib/lamp/preview.test.ts`, `src/lib/govee/demo.test.ts`, `src/lib/store/store.test.ts`, `src/hooks/usePlayer.test.tsx`, `src/components/lamp/LampPreview.test.tsx`, `src/components/lamp/SegmentPainter.test.tsx`, plus any other test that fails for the same reason
- Create: `src/lib/govee/capabilities.ts`, `src/lib/govee/capabilities.test.ts`, `src/lib/govee/profile.test.ts`

**Interfaces:**
- Produces (`types.ts`): `MusicModeInfo.packetCode?: number` (the `33 05 0f` mode byte; absent = cloud only); `LampError` code union gains `'permission_denied'`; `TransportCapabilities.maxFrameHz: number` (the measured or declared ceiling of the frame path, Hz; `maxFps` stays the tick the player uses and is never above it).
- Produces (`profile.ts`): `H8076_PROFILE` = PROTOCOL.md §8.6.4 exactly (segments 7, kelvin `{min: 2200, max: 6500}`, `musicModes[].packetCode`); `KELVIN_TRACK` (palettes.ts) = 6 evenly spaced stops from `H8076_PROFILE.kelvin.min` to `.max`.
- Produces (`capabilities.ts`, pure):
  ```ts
  export type Verdict = 'unknown' | 'confirmed' | 'unlikely';
  export interface LampCapabilities {
    maxFrameHz: number;                 // 20 until measured
    wakeMs: number;                     // 1000 until measured (L3)
    segments: 7 | 14;                   // 7 until L8 lights bit 7
    segmentOrder: 'bottom-to-top' | 'top-to-bottom';
    kelvin: { min: number; max: number }; // 2200-6500 until L5
    minBrightness: number;              // 1 until L2
    lanPtReal: Verdict;                 // L2a
    colorwcLocksPtReal: Verdict;        // L10
    segmentBrightnessLan: Verdict;      // L12
    firmwareScenes: Verdict; libraryScenes: Verdict; musicLan: Verdict; // L13, L15
    razer: Verdict; icCount: number | null; // L14
    measuredAt: number | null;
  }
  export const DEFAULT_CAPABILITIES: LampCapabilities;  // the values above, every Verdict 'unknown', icCount null
  export function applyCapabilities(profile: LampProfile, caps: LampCapabilities): LampProfile; // segments, segmentOrder, kelvin, brightness.min
  export function wholeLampSegments(profile: LampProfile): number[];                         // [0 .. segments-1]
  export function ptRealGapMs(caps: LampCapabilities): number;                               // max(16, round(1000 / maxFrameHz))
  export function sanitizeCapabilities(input: unknown): LampCapabilities;                    // defaults for anything missing or out of range
  ```
- Produces (`store/types.ts`): `MAX_FPS_RANGE = { min: 1, max: 60 }`; `DEFAULT_SETTINGS.maxFps = 30`; `AppData.capabilities: LampCapabilities` (default `DEFAULT_CAPABILITIES`); `AppData.lampLab: LampLabResult | null`;
  ```ts
  export type LampLabProbeId = 'latency' | 'color' | 'white' | 'frameRate' | 'segments' | 'scenes' | 'streaming';
  export type LampLabStatus = 'ok' | 'warn' | 'fail' | 'skipped';
  export interface LampLabProbeResult { id: LampLabProbeId; status: LampLabStatus; summary: string; detail: string;
    data: Record<string, number | string | boolean | null> }
  export interface LampLabResult { startedAt: number; finishedAt: number; ip: string; sku: string | null;
    firmware: { bleVersionHard?: string; bleVersionSoft?: string; wifiVersionHard?: string; wifiVersionSoft?: string } | null;
    probes: LampLabProbeResult[]; capabilities: LampCapabilities }   // the merged capabilities this run produced
  ```
- Produces (`store.ts`): `setCapabilities(patch: Partial<LampCapabilities>): void`; `setLampLab(result: LampLabResult | null): void` (also sets `capabilities = result.capabilities` when non-null); `setSettings` clamps `maxFps` into `MAX_FPS_RANGE`; `importData` and rehydration run `sanitizeCapabilities`.
- Produces (`service.ts`): `LampService.setProfile(p: LampProfile): void` (replaces `profile`; cuts or pads `state.segments` to the new count with `null`; notifies state subscribers; the profile's segments are what `sendFrame` and `setSegments` cut to from then on).
- Produces (`demo.ts`): `maxFrameHz: 60` beside `maxFps: 30`.

- [ ] **Step 1: Write the failing tests**

```ts
// profile.test.ts
import research from '../../../docs/research/h8076_profile.json';
expect(H8076_PROFILE.segments).toBe(research.segments);              // 7
expect(H8076_PROFILE.kelvin).toEqual(research.kelvin);               // {min:2200,max:6500}
expect(H8076_PROFILE.musicModes.map(({ id, name, packetCode }) => ({ name, id, packetCode }))).toEqual(research.musicModes); // 0,4,8,2,6,7
expect(new LampError('x', 'permission_denied').code).toBe('permission_denied');
expect(KELVIN_TRACK).toHaveLength(6); expect(KELVIN_TRACK[0]).toBe(toHex(kelvinToRgb(2200)));
// capabilities.test.ts
expect(DEFAULT_CAPABILITIES).toMatchObject({ maxFrameHz: 20, wakeMs: 1000, segments: 7, lanPtReal: 'unknown', razer: 'unknown', icCount: null, measuredAt: null });
expect(applyCapabilities(H8076_PROFILE, { ...DEFAULT_CAPABILITIES, segments: 14, segmentOrder: 'top-to-bottom', kelvin: { min: 2700, max: 6500 } }))
  .toMatchObject({ segments: 14, segmentOrder: 'top-to-bottom', kelvin: { min: 2700, max: 6500 } });
expect(wholeLampSegments(H8076_PROFILE)).toEqual([0, 1, 2, 3, 4, 5, 6]);
expect(ptRealGapMs(DEFAULT_CAPABILITIES)).toBe(50); expect(ptRealGapMs({ ...DEFAULT_CAPABILITIES, maxFrameHz: 60 })).toBe(17); expect(ptRealGapMs({ ...DEFAULT_CAPABILITIES, maxFrameHz: 200 })).toBe(16);
expect(sanitizeCapabilities({ segments: 9, maxFrameHz: 'fast', lanPtReal: 'maybe' })).toEqual(DEFAULT_CAPABILITIES);
// store.test.ts (added)
'setSettings({maxFps: 90}) stores 60; ({maxFps: 0}) stores 1; a fresh store has maxFps 30'
'setLampLab(result) stores it and copies result.capabilities into capabilities; setLampLab(null) clears lampLab and keeps capabilities'
'rehydrate without capabilities -> DEFAULT_CAPABILITIES; with segments 14 -> 14'
// service.test.ts (added)
'setProfile({...H8076_PROFILE, segments: 14}) notifies subscribers with state.segments of length 14 (old 7 kept, rest null)'
```

- [ ] **Step 2: Run** `npx jest src/lib/govee/profile.test.ts src/lib/govee/capabilities.test.ts` → FAIL (segments 15, module missing).
- [ ] **Step 3: Implement.** Profile doc comment cites PROTOCOL.md §8; `segmentOrder` carries `// DEVICE-CHECK L9`, `kelvin` `// DEVICE-CHECK L5`. Schema descriptions read the profile: white `` `${min} (warm) - ${max} (cool)` ``, segments `` `Up to ${segments} entries` ``, indexes `` `0-${segments - 1}` `` (built from `H8076_PROFILE`, not literals). Comments in program.ts, prompt.ts, LampPreview.tsx say 7 segments / 2200-6500 K. `applyCapabilities` returns a new object and leaves `musicModes` untouched.
- [ ] **Step 4: Run** `npm test`. Fix every failure that asserts 15 segments, 2000/9000 K or a default `maxFps` of 10 by deriving the value from `H8076_PROFILE` / `DEFAULT_SETTINGS` (tests that pass an explicit count to generic code, like `geometry.test.ts`, stay). Expected: PASS; `npm run typecheck` exit 0.
- [ ] **Step 5: Commit** `feat(core): H8076 is 7 segments and 2200-6500 K; runtime LampCapabilities, Lamp Lab types, maxFps 1-60`

### Task 2: Packets and golden vectors

**Files:**
- Create: `src/lib/govee/packets.ts`, `src/lib/govee/packets.test.ts`, `src/lib/govee/vectors.testutil.ts`

**Interfaces:**
- Consumes: `RGB` (`../color`), `DiscoveredLamp` (`./types`). `isSupportedSku` is NOT used here (filtering belongs to callers).
- Produces (all pure):
  - Bytes: `toBase64(b: Uint8Array): string`, `fromBase64(s: string): Uint8Array`, `toHex(b: Uint8Array): string` (lowercase, contiguous), `utf8Encode(s: string): Uint8Array`, `utf8Decode(b: Uint8Array): string` (own code, no `TextEncoder`/`Buffer`).
  - Frames (20 bytes, byte 19 = XOR of 0-18): `frame(...body: number[]): Uint8Array` (throws `RangeError` above 19 body bytes), `segMask(segments: number[]): [number, number]` (bits 0-15; throws `RangeError` for an index outside 0-15), `power(on: boolean)`, `brightness(percent: number)` (clamp 1-100), `segColor(rgb: RGB, segments: number[])`, `white(kelvin: number, segments: number[])`, `WHITE_COMPANION: ReadonlyMap<number, RGB>`, `segLevel(percent: number, segments: number[])` (clamp 0-100), `gradient(on: boolean)`, `scene(code: number)`, `a3Upload(type: number, param: Uint8Array): Uint8Array[]`, `sceneFrames(code: number, param?: Uint8Array | null, sceneType?: number): Uint8Array[]`, `music(o: { packetCode: number; sensitivity: number; rgb?: RGB | null; calm?: boolean }): Uint8Array`.
  - LAN JSON: `type LanCmd = 'scan' | 'turn' | 'brightness' | 'colorwc' | 'devStatus' | 'status' | 'ptReal' | 'razer'`; `interface LanDatagram { cmd: LanCmd; data: Record<string, unknown> }`; `lan = { scan(), turn(on: boolean), brightness(percent: number), color(rgb: RGB), white(kelvin: number), devStatus(), status(), ptReal(frames: Uint8Array[]), razer(pt: Uint8Array) }` each returning `LanDatagram`; `encodeLan(d: LanDatagram): Uint8Array`; `decodeLan(b: Uint8Array): LanDatagram | null` (null for non-JSON, missing `msg.cmd`, or non-object `data`); `parseScanReply(d: LanDatagram, sourceIp: string): DiscoveredLamp | null` (needs string `device` and `sku`; `ip` = `sourceIp`; copies the four version fields when strings); `interface DevStatus { on: boolean; brightness: number; color: RGB; kelvin: number }`; `parseDevStatus(d: LanDatagram): DevStatus | null` (`onOff` 0/1 or boolean; `brightness` read as signed byte, e.g. 200 → -56); `parseStatusArmed(d: LanDatagram): boolean | null` (`pt` decodes to `bb .. b2 <flag> ..` → flag, else null).
  - Test helper `vectors.testutil.ts`: `vecHex(name: string): string`, `vecBytes(name: string): Uint8Array`, `vecBase64(name: string): string`, `ALL_VECTORS` (throws on an unknown name).

- [ ] **Step 1: Write the failing tests** (`packets.test.ts`; expectations are vector names, compared by `toHex`)

```ts
test.each(ALL_VECTORS)('$name is self-consistent', v => { /* fromBase64(v.base64) hex === v.hex; 20-byte frame.|a3.|seq. vectors pass the XOR */ });
expect(toHex(power(true))).toBe(vecHex('frame.power.on'));          // and frame.power.off
expect(toHex(brightness(50))).toBe(vecHex('frame.brightness.pct50')); // pct100, pct1; brightness(0) === pct1
expect(toHex(segColor(red, [0,1,2,3,4,5,6]))).toBe(vecHex('frame.color.red.all7'));   // green.all7, blue.all7, black.all7
expect(toHex(segColor({r:0x8b,g:0,b:0xff}, [3,4,5,6]))).toBe(vecHex('frame.color.purple.seg3-6'));
expect(toHex(segColor(red, [7]))).toBe(vecHex('frame.color.red.seg7probe')); expect(segMask([0..13])).toEqual([0xff, 0x3f]); expect(() => segMask([16])).toThrow(RangeError);
// white: k2200/k2700/k3000/k4000/k5000/k6500/k2000/k9000 .all7 and k4000.seg0-2; white(3049) === k3000, white(3050) === k3100 (ties up);
// white(1500, all7) equals k2200; white(7000, all7) equals k6500
// segLevel: pct100.all7, pct50.seg0, pct20.seg4-6, pct30.seg4-6, pct0.seg3
// gradient on/off; scene(22) rainbow, scene(402) layered, scene(10191) lasswellt (u16 LE)
// sceneFrames(2461, studyParam, 2) === a3.scene.study_2461.1of3..3of3 (param from h8076_scenes.json paramBase64)
// same for forest_2156 (7), movie_2143 (6), new_years_13545 (13); a3Upload(2, 14 bytes 01..0e) === a3.edge.param14.1of2,2of2
// music: every frame.music.* vector except *.selector.* and frame.musicv3.*: e.g.
expect(toHex(music({ packetCode: 0x02, sensitivity: 75, rgb: { r: 255, g: 0x8c, b: 0 } }))).toBe(vecHex('frame.music.hopping.ff8c00.s75'));
expect(toHex(music({ packetCode: 0x04, sensitivity: 100, calm: true }))).toBe(vecHex('frame.music.rhythm_calm.auto.s99'));
// LAN JSON: encodeLan(lan.scan()) === lan.datagram.scan; turn.on/off; brightness.50; colorwc.red; colorwc.white4000;
// devStatus; status; ptReal.poweron; ptReal.rainbow7 (seq.rainbow7 frames); ptReal.study_2461; razer(vecBytes('razer.arm')) === lan.datagram.razer.arm
expect(decodeLan(utf8Encode('not json'))).toBeNull(); expect(decodeLan(utf8Encode('{"msg":{}}'))).toBeNull();
expect(parseScanReply(decodeLan(utf8Encode(SCAN_REPLY_H6008))!, '192.0.2.99')).toEqual({ ip: '192.0.2.99', device: 'AA:BB:CC:DD:EE:FF', sku: 'H6008', bleVersionHard: '1.07.03', /* ... */ });
expect(parseScanReply({ cmd: 'scan', data: { sku: 'H8076' } }, '1.2.3.4')).toBeNull();   // no device
expect(parseDevStatus(decodeLan(utf8Encode(DEV_STATUS_REPLY))!)).toEqual({ on: true, brightness: 100, color: { r: 255, g: 0, b: 0 }, kelvin: 0 });
expect(parseStatusArmed({ cmd: 'status', data: { pt: vecBase64('razer.status_pt.idle_capture') } })).toBe(false); expect(parseStatusArmed({ cmd: 'status', data: {} })).toBeNull();
```

(`SCAN_REPLY_H6008` and `DEV_STATUS_REPLY` are the JSON strings of PROTOCOL.md §2.3.2 and §2.4.4, copied into the test.)

- [ ] **Step 2: Run** `npx jest src/lib/govee/packets.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** `packets.ts`. `frame`, `segMask` and `a3Upload` are the reference TypeScript of PROTOCOL.md §3.1 and §3.5.10. `white`: clamp to 2200-6500, round to the nearest 100 with ties upward (`Math.floor(k / 100 + 0.5) * 100`), look the companion up in `WHITE_COMPANION`; bytes `33 05 15 01 ff ff ff <K hi> <K lo> <Rw Gw Bw> <mask lo> <mask hi>`. `WHITE_COMPANION` keys and values (hex RGB), from §3.5.4 (2000 and 9000 are kept as data for the vectors, never produced by `white`):

```
2000:ff8d0b 2200:ff9829 2300:ff9d33 2400:ffa23c 2500:ffa645 2600:ffaa4d 2700:ffae54 2800:ffb25b 2900:ffb662
3000:ffb969 3100:ffbd6f 3200:ffc076 3300:ffc37c 3400:ffc682 3500:ffc987 3600:ffcb8d 3700:ffce92 3800:ffd097
3900:ffd39c 4000:ffd5a1 4100:ffd7a6 4200:ffd9ab 4300:ffdbaf 4400:ffddb4 4500:ffdfb8 4600:ffe1bc 4700:ffe2c0
4800:ffe4c4 4900:ffe5c8 5000:ffe7cc 5100:ffe8d0 5200:ffead3 5300:ffebd7 5400:ffedda 5500:ffeede 5600:ffefe1
5700:fff0e4 5800:fff1e7 5900:fff3ea 6000:fff4ed 6100:fff5f0 6200:fff6f3 6300:fff7f7 6400:fff8f8 6500:fff9fb 9000:d9e1ff
```

`music`: `33 05 0f <packetCode> <clamp(round(sensitivity),0,99)>`, then for `packetCode === 0x04` one byte `calm ? 00 : 01`, then `00` (auto colour) or `01 R G B` when `rgb` is given. `sceneFrames`: `param` empty or absent → `[scene(code)]`; else `[...a3Upload(sceneType ?? 2, param), scene(code)]`. JSON keys exactly as in §2: scan `{"account_topic":"reserve"}`, turn/brightness `{"value":n}`, colorwc `{"color":{"r","g","b"},"colorTemInKelvin":k}` (colour `0,0,0` for white, Kelvin `0` for colour), devStatus/status `{}`, ptReal `{"command":[base64...]}`, razer `{"pt":base64}`.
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
- Consumes: `docs/research/h8076_profile.json` (`sceneCodes`: code, name, kind, sceneType, h8076, cloud) and `docs/research/h8076_scenes.json` (code, category, paramBase64), imported as JSON (no copies).
- Produces: `SceneInfo` gains optional `group?: string` (Govee category: Life, Funny, Natural, Emotion, Festival, Art Styles), `kind?: 'firmware' | 'library' | 'legacy'`, `status?: 'confirmed' | 'likely' | 'unknown'`, `sceneType?: number`; `SCENE_CATALOG: SceneInfo[]` (with `param` and `cloud` filled from the data); `findScene(code)` unchanged; new `ALL_SCENE_DATA: SceneInfo[]` (all 113, legacy included, for Task 9 and Lamp Lab).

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
- [ ] **Step 3: Implement**: join the two files by `code`; library order = group order above, then name. The file stays pure (`fromBase64` is only used in the test). The `emoji` field stays data (plan 1 contract); no UI renders it.
- [ ] **Step 4: Run** the Step 2 command and `npx jest src/lib/ai` (the prompt lists every catalog scene) → PASS; `npm run typecheck` → exit 0.
- [ ] **Step 5: Commit** `feat(govee): full H8076 scene catalog from the research data`

### Task 5: Cloud client and cloud transport

**Files:**
- Create: `src/lib/govee/cloudClient.ts`, `src/lib/govee/cloudClient.test.ts`, `src/lib/govee/cloud.ts`, `src/lib/govee/cloud.test.ts`

**Interfaces:**
- Consumes: `LampTransport`, `LampError`, `SceneRef`, `TransportCapabilities` (`./types`), `H8076_PROFILE`, `isSupportedSku` (`./profile`), `findScene` (`./scenes`), `newId` (`../ids`).
- Produces:
  - `cloudClient.ts` (pure, `fetch` injected): `CLOUD_BASE_URL`; `CLOUD_TIMING = { minIntervalMs: 6000, maxWaitMs: 15000, settleMs: 4500, requestTimeoutMs: 4500, retryAfterMaxS: 3600, retryAfterDefaultS: 60 }`; `interface CloudDevice { sku: string; device: string; deviceName: string }`; `interface CloudCapability { type: string; instance: string; value: unknown }`; `interface CloudClient { listDevices(): Promise<CloudDevice[]>; control(sku: string, device: string, cap: CloudCapability, key?: string): Promise<void>; state(sku: string, device: string): Promise<Record<string, unknown> | null>; scenes(sku: string, device: string): Promise<{ name: string; value: { id: number; paramId: number } }[]>; close(): void }`; `createCloudClient(o: { apiKey: string; fetch?: typeof fetch; newRequestId?: () => string }): CloudClient`; `cloudError(httpStatus: number, body: unknown): LampError`.
  - `cloud.ts`: `CLOUD_CAPABILITIES` (all `true` except `frameStreaming: false`, `rawPackets: false`; `readState: true`; `maxFps: 0.1`; `maxFrameHz: 0.1`); `createCloudTransport(o: { apiKey: string; device?: string | null; client?: CloudClient; profile?: LampProfile }): LampTransport & { readonly device: string | null }`.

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
'color({r:255,g:0,b:0}) sends colorRgb 16711680'; 'white(9000) sends colorTemperatureK = profile.kelvin.max (6500)'
'segmentColors sends one segmentedColorRgb per group, indexes outside 0..profile.segments-1 dropped'
'scene uses the id from /device/scenes by name, else SceneRef.cloud, else findScene(code).cloud (jest.mock("./scenes")); none -> unsupported "This scene is not available over the Govee cloud."'
'music -> musicMode {musicMode, sensitivity, autoColor: 1|0, rgb when fixed}'
'queryState -> {on, brightness, color | kelvin}; online false -> rejects unreachable'
'disconnect() twice resolves; queued writes are dropped; a second transport for the same device keeps working'
```

- [ ] **Step 2: Run** `npx jest src/lib/govee/cloud` → FAIL.
- [ ] **Step 3: Implement.** Bodies, instances and values exactly as PROTOCOL.md §7.3; error mapping as §7.2 (read `msg` and `message`). Queue per device (module-level map keyed by device, shared by instances): entries keep call order; a new value for a key already waiting replaces that entry's value in place; one request in flight per device; slot = 6000 ms after the previous request started. A caller's promise resolves on success, rejects on the mapped error, or resolves at 4500 ms while the value stays queued (the 5 s rule). `scenes()` is fetched on the first `scene()` call and cached for the transport's life. `segmentedBrightness` and `brightness` clamp 1-100, `colorTemperatureK` clamps to `profile.kelvin`.
- [ ] **Step 4: Run** the Step 2 command → PASS; `npm run typecheck` → exit 0.
- [ ] **Step 5: Commit** `feat(govee): Govee cloud client with a 6 s per-device throttle, and the cloud transport`

### Task 6: Lamp service: turning off holds a waiting look

DEVICE-CHECK L3 asks whether a colour or scene write wakes an off lamp. The service must be right either way: a look still waiting when the lamp is turned off is held, not sent, and goes out after the next power on.

**Files:**
- Modify: `src/lib/lamp/service.ts` (also its `setWhite` doc comment: "Clamped to profile.kelvin"), `src/lib/lamp/service.test.ts`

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
'the held look is recorded by the flash limiter only when it is sent (flashLimiter.recorded(t) unchanged while held)'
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
- Consumes: `UdpSocket`, `UdpError`, `createNativeUdpSocket`, `onAppBackground` (Task 3; type-only import in `lanClient.ts`); `LanDatagram`, `lan`, `encodeLan`, `decodeLan`, `parseScanReply` (Task 2); `LampError` with `'permission_denied'` (Task 1).
- Produces:
  - `LAN_PORTS = { scan: 4001, listen: 4002, command: 4003 }`; `LAN_TIMING = { gapMs: 20, ptRealGapMs: 50, minPtRealGapMs: 16, afterTurnOnMs: 1000, callTimeoutMs: 5000, probeResendMs: 500, probeTimeoutMs: 1500 }`.
  - `interface SendReceipt { queuedMs: number }` (time from the call to the hand-off to the socket).
  - `interface LanPacing { ptRealGapMs?: number; afterTurnOnMs?: number }`.
  - `interface LanClient { send(ip: string, d: LanDatagram, o?: { port?: number; owner?: object; pacing?: LanPacing }): Promise<SendReceipt>; request(ip: string, d: LanDatagram, timeoutMs: number): Promise<LanDatagram | null>; probe(ip: string, timeoutMs?: number): Promise<DiscoveredLamp | null>; listen(fn: (d: LanDatagram, from: string) => void): () => void; cancel(owner: object): void; pending(ip: string): number; suspend(): Promise<void> }`.
  - `createLanClient(makeSocket: () => UdpSocket | null): LanClient`.
  - `lanShared.ts` (not pure): `getLanClient(): LanClient` — one app-wide client over `createNativeUdpSocket`, suspended on `onAppBackground`.

- [ ] **Step 1: Write the failing tests** (fake `UdpSocket` recording `{bytes, host, port, at}`; fake timers; datagrams compared to vectors)

```ts
'opens the socket on first send; send resolves {queuedMs} when the datagram is handed to the socket'
'datagrams to one ip leave in call order, >= 20 ms apart; ptReal after ptReal >= 50 ms by default; pacing {ptRealGapMs: 16} -> 16 ms; {ptRealGapMs: 5} is raised to 16'
'after turn on the next datagram to that ip waits 1000 ms; pacing {afterTurnOnMs: 300} on the turn call -> 300 ms'
'calls to two ips are not paced against each other'
'after (re)open, the first datagram to an ip on 4003 is preceded by lan.scan() to ip:4001'   // DEVICE-CHECK L4, Review Focus 3
'a socket send that never settles rejects LampError timeout at 5000 ms and the queue moves on'
'a queued datagram not sent within 5000 ms of its call rejects timeout and is never sent'
'LOCAL_NETWORK_DENIED -> rejects LampError permission_denied; the socket is closed and the next send reopens it' // Review Focus 2
'makeSocket() returning null -> rejects native_module_missing "Wi-Fi control needs the iPhone app."'
'request resolves the first reply from that ip with the same cmd; null after timeoutMs; replies from other ips ignored'
'two concurrent requests for (ip, devStatus) share one datagram and one reply'
'probe sends the scan, resends at 500 ms, resolves the parsed reply, null at 1500 ms'
'non-JSON and unknown datagrams on 4002 are dropped without errors'                         // Review Focus 6
'cancel(owner) rejects only that owner's queued datagrams with unreachable "Disconnected."'
'pending(ip) counts queued datagrams for that ip'
'suspend() closes the socket and rejects queued datagrams; the next send reopens'
```

- [ ] **Step 2: Run** `npx jest src/lib/govee/lanClient.test.ts` → FAIL.
- [ ] **Step 3: Implement** with `setTimeout`/`Date.now` (faked in tests). Per-ip queue entries hold `{ bytes, port, isPtReal, isTurnOn, pacing, owner, calledAt, deadline, resolve, reject }`; the gap is measured from when the previous datagram to that ip was handed to the socket; the gap after a `turn` on is `pacing.afterTurnOnMs ?? LAN_TIMING.afterTurnOnMs` of that `turn` call. One listener on the socket decodes every message and fans it out to `request`/`probe` waiters and `listen` subscribers.
- [ ] **Step 4: Run** the Step 2 command → PASS; `npm run typecheck` → exit 0.
- [ ] **Step 5: Commit** `feat(govee): paced per-lamp LAN client over one shared UDP socket`

## Wave 3: Tasks 8, 9 and 10 run in parallel (after Tasks 4 and 7 are merged)

### Task 8: Frame easing (pure)

The LAN transport sends at `sendHz` and moves every segment channel in equal steps from the frame it last sent towards the frame the player last handed over, reaching it in the time between two player frames.

**Files:**
- Create: `src/lib/govee/easing.ts`, `src/lib/govee/easing.test.ts`

**Interfaces:**
- Consumes: `Frame`, `RGB` (`./types`, `../color`); `lampLevels`, `maxSwingsInWindow` (`../engine/flash`, test only).
- Produces:
  ```ts
  export interface FrameEaser {
    /** A new target from the player at tMs. The first target is shown at once (no easing from black). */
    setTarget(frame: Frame, tMs: number): void;
    /** The frame to send at tMs: shown moved towards target so it arrives by lastTargetAt + intervalMs; null when shown === target already. */
    next(tMs: number): Frame | null;
    /** What was last returned by next() (or the first target). */
    shown(): Frame | null;
    reset(): void;
  }
  export function createFrameEaser(o?: { defaultIntervalMs?: number /* 100 */ }): FrameEaser;
  export function lerpFrame(from: Frame, to: Frame, t: number): Frame;   // t 0..1, per channel, brightness too, kelvin from `to` when t === 1 else undefined
  ```
  `intervalMs` = the time between the last two `setTarget` calls (default 100 before the second target, clamped 16-2000).

- [ ] **Step 1: Write the failing tests**

```ts
'first setTarget then next() returns the target itself'
'targets 100 ms apart, next() every 50 ms: shown moves half way, then arrives; next() after arrival is null'
'a new target before arrival restarts from the current shown frame (no jump back)'
'brightness and every channel move monotonically; values stay integers 0-255 / 1-100'
'eased series adds no swing: for 200 random frame pairs, maxSwingsInWindow over [from, eased..., to] equals maxSwingsInWindow over [from, to]'
'lerpFrame(a, b, 1) keeps b.kelvin; lerpFrame(a, b, 0.5).kelvin is undefined'
'a target with a different colors.length replaces shown at once'
```

- [ ] **Step 2: Run** `npx jest src/lib/govee/easing.test.ts` → FAIL.
- [ ] **Step 3: Implement** `easing.ts`: `next(t)` computes `u = clamp((t - lastTargetAt) / intervalMs, 0, 1)` and returns `lerpFrame(startShown, target, u)` where `startShown` is `shown()` at the last `setTarget`; rounding is `Math.round`; when `u === 1` the target itself is returned and later calls return null until a new target.
- [ ] **Step 4: Run** the Step 2 command → PASS; `npm run typecheck` → exit 0.
- [ ] **Step 5: Commit** `feat(govee): linear per-channel frame easing at the send cadence`

### Task 9: LAN transport

**Files:**
- Create: `src/lib/govee/lan.ts`, `src/lib/govee/lan.test.ts`

**Interfaces:**
- Consumes: `LanClient`, `LAN_TIMING`, `SendReceipt` (Task 7); `getLanClient` (default only); `packets` builders and `lan.*` (Task 2); `H8076_PROFILE`, `isSupportedSku` (Task 1); `LampCapabilities`, `DEFAULT_CAPABILITIES`, `applyCapabilities`, `wholeLampSegments`, `ptRealGapMs` (Task 1); `findScene` (Task 4); `createFrameEaser` (Task 8); `LampTransport` for the fallback.
- Produces:
  ```ts
  export interface LanTransportOptions {
    ip: string; device?: string | null; client?: LanClient;
    caps?: () => LampCapabilities;        // default: () => DEFAULT_CAPABILITIES; register.ts passes the store's
    maxFps?: () => number;                // default: () => 30; register.ts passes settings.maxFps
    fallback?: LampTransport | null;      // the cloud transport while the ptReal gate is closed
    now?: () => number; setTimer?: typeof setTimeout; clearTimer?: typeof clearTimeout;
  }
  export function lanCapabilities(caps: LampCapabilities, fallback: LampTransport | null): TransportCapabilities;
  export function createLanTransport(o: LanTransportOptions): LampTransport & { readonly ip: string; readonly found: DiscoveredLamp | null; readonly sendHz: number };
  ```
  `lanCapabilities`: `power`, `brightness`, `color`, `white`, `readState` true; `ptReal = caps.lanPtReal === 'confirmed'`; `segmentColors`, `scenes`, `music`, `gradient` = `ptReal || !!fallback`; `segmentBrightness` = `(ptReal && caps.segmentBrightnessLan !== 'unlikely') || !!fallback`; `rawPackets = ptReal`; `frameStreaming = ptReal`; `maxFrameHz = ptReal ? caps.maxFrameHz : (fallback ? 0.1 : 2)`; `maxFps = maxFrameHz`. The transport's `capabilities` is a getter calling `lanCapabilities(caps(), fallback)` on every read. `startStreaming`/`stopStreaming` are not defined (DEVICE-CHECK L14).

- [ ] **Step 1: Write the failing tests** (a fake `LanClient` that records `send`s and answers `request`/`probe` from a script; fake timers; `caps` is a mutable object the test edits)

```ts
'connect: probe answers H8076 -> connected, found set; no answer -> unreachable "Nothing answered at 192.168.1.42. Check the address and that LAN Control is on."'
'connect: an H6199 answers -> unsupported "That is a Govee H6199. Lamp Studio supports the H8076 floor lamp."'
'connect: o.device given and another device answers -> unreachable'
'power(true) -> lan.datagram.turn.on with pacing {afterTurnOnMs: caps.wakeMs}; brightness(50) -> brightness.50; color(red) -> colorwc.red; white(4000) -> colorwc.white4000'
'white(9000) sends colorTemInKelvin caps.kelvin.max; caps.kelvin {2700, 6500} -> white(2200) sends 2700'
// the gate
'lanPtReal unknown, no fallback: segmentColors/segmentBrightness/scene/music/gradient/raw reject unsupported "Run Lamp Lab once so Lamp Studio knows this lamp takes Wi-Fi frames."; capabilities.frameStreaming false, maxFps 2'
'lanPtReal unknown, fallback given: those calls go to fallback.<same>(...) (fallback.connect() once, lazily); capabilities report them true and maxFps 0.1; power/brightness/color/white still go to LAN'
'caps.lanPtReal flips to confirmed at runtime: the next segmentColors is a ptReal datagram; capabilities.frameStreaming true without reconnect'
// ptReal paths (caps.lanPtReal = 'confirmed')
'segmentColors: one segColor frame per group, all in one ptReal (7 groups -> 7 frames); indexes >= caps.segments dropped; caps.segments 14 -> indexes 7-13 kept; an empty group sends nothing'
'scene({code: 22}) -> ptReal [frame.scene.rainbow.22]; scene({code: 2461}) -> lan.datagram.ptReal.study_2461 (param from findScene); a scene without param or catalog entry -> unsupported'
'music({mode: 4, sensitivity: 75, autoColor: false, rgb: ff8c00}) -> ptReal [frame.music.hopping.ff8c00.s75]; unknown mode -> unsupported'
'segmentBrightness([4,5,6], 30) -> [frame.segbright.pct30.seg4-6]; percent 0 is sent as 1; caps.segmentBrightnessLan unlikely -> fallback or unsupported'
'raw(13 frames) -> unsupported "At most 12 frames per send."; a 19-byte frame -> unsupported'
'colorwcLocksPtReal unknown or confirmed (ptReal confirmed): color(red) -> ptReal [frame.color.red.all7] and white(4000) -> ptReal [frame.white.k4000.all7], no devStatus colour check; colorwcLocksPtReal unlikely -> colorwc'   // DEVICE-CHECK L10
// cadence and easing
'frame(f1) sends f1 at once as one ptReal (diffed groups); frame(f2) 100 ms later with maxFps 20, maxFrameHz 20 -> datagrams every 50 ms whose colours move linearly from f1 to f2; the series ends on f2'
'sendHz = min(maxFps(), caps.maxFrameHz): maxFps 60 and maxFrameHz 20 -> 50 ms; maxFps 10 -> 100 ms; every ptReal send passes pacing {ptRealGapMs: round(1000/sendHz)}'
'frame() never rejects: a client error goes to console.warn once per 10 s and the next frame still goes out'
'a frame identical to the last shown frame sends nothing; after 30 s with no change the last frame is re-sent once (keep-fresh)'  // §5.4
'eased datagrams between two frames are per-channel monotonic: maxSwingsInWindow of the sent series equals that of [f1, f2]'
'power(true) and color(red) called together: both resolve; turn leaves before colorwc'
'400 ms after the last documented write, devStatus is read; a stale reply re-sends the mismatched write once, then reads once more and stops'
'no devStatus reply: asked twice, nothing re-sent, no error'
'brightness() resolves while a devStatus read is still outstanding'
'queryState: devStatus -> {on, brightness, color} (or kelvin when non-zero); after a ptReal look only {on, brightness}; no reply -> null'
'two transports for one ip: disconnecting the first leaves the second sending; disconnect() twice resolves; the second instance's verification timer and easer are its own'
'calls after disconnect reject unreachable at once; disconnect stops the cadence timer'
```

- [ ] **Step 2: Run** `npx jest src/lib/govee/lan.test.ts` → FAIL.
- [ ] **Step 3: Implement** per PROTOCOL.md §9.3 and the gate rules above. Verification state: the last documented values sent (`on`, `brightness`, `color` or `kelvin`) and a single 400 ms debounce timer; compare Kelvin only when the reply's `colorTemInKelvin` is non-zero (`// DEVICE-CHECK L5`), colour only when it was sent by `colorwc` and no ptReal look followed; one repair round at most. `frame(f)`: `easer.setTarget(f, now())`; if the cadence timer is idle, start it at `1000 / sendHz`; each tick takes `easer.next(now())`, diffs it against the last sent frame into colour groups, sends one ptReal with `pacing: { ptRealGapMs }` and `owner: this`, skipping the tick (counted) if the previous cadence send has not been handed off (`client.pending(ip) > 0` for this owner); the timer stops when `next()` returns null. Library scenes: `sceneFrames(code, fromBase64(param), findScene(code)?.sceneType ?? 2)` with `param = scene.param ?? findScene(code)?.param`. Every `send` passes `owner: this`; `disconnect()` = `client.cancel(this)` + clear timers + `connected = false` (+ `fallback.disconnect()` if it was connected).
- [ ] **Step 4: Run** the Step 2 command → PASS; `npm run typecheck` → exit 0.
- [ ] **Step 5: Commit** `feat(govee): LAN transport (documented JSON, gated ptReal with cloud fallback, eased frame cadence)`

### Task 10: Discovery (unicast sweep and manual IP)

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
'onFound fires once per device as replies arrive; duplicate replies ignored; an H6199 reply is not returned'  // Review Focus 6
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

## Wave 4: Task 11 (after Tasks 5, 9 and 10 are merged)

### Task 11: Register the transports; connect-wizard integration points; the green check

**Files:**
- Create: `src/lib/govee/register.ts`, `src/lib/govee/register.test.ts`, `src/lib/lamp/setup.ts`, `src/lib/lamp/setup.test.ts`

**Interfaces:**
- Consumes: `registerTransportFactory`, `connectLamp`, `TransportFactory` (`lamp/connection`); `lamp` (service, incl. `setProfile`); `useAppStore` (`setConnection`, `setSettings`, `setCapabilities`, `capabilities`, `settings.maxFps`); `getSecret`/`setSecret`; `applyCapabilities`, `H8076_PROFILE`; Tasks 5, 9, 10. The green check is the two-datagram version below (Lamp Lab's `frameRate` probe repeats it with priming).
- Produces:
  - `register.ts`: `lanFactory(deps?: Partial<LanFactoryDeps>): TransportFactory` (builds the cloud fallback with the ctx key when present and passes `caps: () => store.capabilities`, `maxFps: () => store.settings.maxFps`), `cloudFactory(deps?: Partial<CloudFactoryDeps>): TransportFactory`, `registerGoveeTransports(): void` (idempotent; also called once at module load), on AppState `'active'` → `void lamp.refresh()`, and `useAppStore.subscribe` on `capabilities` → `lamp.setProfile(applyCapabilities(H8076_PROFILE, caps))` (also once at load).
  - `setup.ts` (what `src/app/connect.tsx` calls; no UI): `type SetupOutcome = { ok: true; status: ConnectionStatus; lamp: DiscoveredLamp | null; needsGreenCheck: boolean } | { ok: false; message: string }` (`needsGreenCheck` = LAN connected and `capabilities.lanPtReal === 'unknown'`); `scanForLamps(o?: { onFound?: (l: DiscoveredLamp) => void; signal?: AbortSignal }): Promise<{ lamps: DiscoveredLamp[]; message: string | null }>`; `connectByIp(ip: string): Promise<SetupOutcome>`; `connectToLamp(l: DiscoveredLamp): Promise<SetupOutcome>`; `saveCloudKey(key: string): Promise<SetupOutcome>`; `sendGreenCheck(): Promise<boolean>` (via the connected LAN transport's client: `turn` 1, then `ptReal [frame.color.green.all7 for the profile's segments]` with the transport's `raw`-free path, i.e. `client.send` directly; false when no LAN transport); `answerGreenCheck(seen: boolean): void` (`setCapabilities({ lanPtReal: seen ? 'confirmed' : 'unlikely', measuredAt: Date.now() })`); `setupMessage(e: unknown): string`; `SETUP_COPY` (below).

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
greenCheck: 'One quick check: is the whole lamp green right now?',
greenYes: 'Yes, it is green', greenNo: 'No', greenLater: 'Later',
```

- [ ] **Step 1: Write the failing tests** (fakes for every dep; the store reset between tests)

```ts
// register.test.ts
'lan: no IP or LAN unavailable -> null'
'lan: probe answers at the stored IP -> a LAN transport for that IP whose caps() reads the store and maxFps() reads settings'
'lan: a Govee key in ctx.secrets -> the LAN transport gets a cloud fallback; no key -> fallback null'
'lan: no answer, device known, sweep finds the same device at .77 -> setConnection({ip: ".77", lastSeenAt}) and a transport for .77'  // Review Focus 1
'lan: no answer and not found -> rejects unreachable with SETUP_COPY.noAnswer(ip)'
'lan: probe + sweep fit inside CONNECT_TIMEOUT_MS (8000)'
'cloud: no key -> null; key -> cloud transport with ctx.secrets.goveeApiKey and connection.device'
'registerGoveeTransports twice registers once; hasTransportFactory("lan") and ("cloud") true'
'setCapabilities({segments: 14}) -> lamp.setProfile called with segments 14'
// setup.test.ts
'connectByIp("192.168.1.300") -> {ok:false, message: badIp} and nothing sent'
'connectByIp: probe null -> noAnswer(ip); H6199 -> otherSku("H6199")'                      // Review Focus 6
'connectByIp: H8076 -> setConnection({ip, device, sku, lastSeenAt}); preference "demo" becomes "auto"; returns connectLamp() status with needsGreenCheck true while lanPtReal unknown, false once confirmed'
'scanForLamps: web -> {lamps: [], message: web}; permission_denied -> permission; none -> noneFound'  // Review Focus 2
'saveCloudKey(" ") -> emptyKey; 401 -> badKey; no H8076 -> noCloudLamp; ok -> setSecret("goveeApiKey", trimmed), device stored if none, connectLamp()'
'sendGreenCheck sends turn.on then one ptReal whose frame is frame.color.green.all7; answerGreenCheck(true) -> capabilities.lanPtReal confirmed; (false) -> unlikely'
'setupMessage maps every LampError code to one sentence (permission_denied -> permission); unknown errors -> their message'
```

- [ ] **Step 2: Run** `npx jest src/lib/govee/register.test.ts src/lib/lamp/setup.test.ts` → FAIL.
- [ ] **Step 3: Implement.** LAN factory: `probeLamp(ip, 1500)`; on `null` with `connection.device` set, `discoverLamps({ timeoutMs: 4000 })` and match `device` after normalising hex (uppercase, colons). `saveCloudKey` validates with `createCloudClient({ apiKey }).listDevices()` before storing. `sendGreenCheck` uses `getLanClient().send(ip, lan.turn(true))` then `send(ip, lan.ptReal([segColor(green, wholeLampSegments(lamp.profile))]))` (`// DEVICE-CHECK L2a`).
- [ ] **Step 4: Run** the Step 2 command and `npx jest src/lib/lamp` → PASS; `npm run typecheck` → exit 0.
- [ ] **Step 5: Commit** `feat(lamp): register LAN and cloud transports; setup helpers and the green check for the connect wizard`

## Wave 5: Tasks 12 and 13 run in parallel (after Task 11, and after plan 1 Tasks 11 and 13 are merged)

### Task 12: Connect wizard and root layout use the real lamp

**Files:**
- Modify: `src/app/_layout.tsx` (one import), `src/app/connect.tsx`, `e2e/connect.e2e.mjs`

**Interfaces:**
- Consumes: `setup.ts` (Task 11); `import '@/lib/govee/register'` in the root layout before the first `connectLamp()`.

- [ ] **Step 1: e2e first** (web build, so the LAN paths show their web copy): `/connect` → `connect-scan` shows "Scanning works in the iPhone app."; `connect-ip` = `192.168.1.300` + `connect-ip-go` shows `SETUP_COPY.badIp`; `connect-cloud-key` empty + `connect-cloud-go` shows `SETUP_COPY.emptyKey`; `connect-demo` returns home; no page errors.
- [ ] **Step 2: Run** `npm run e2e` → FAIL on the new expectations.
- [ ] **Step 3: Implement.** Scan button → `scanForLamps` with a progress state and one row per lamp found (`connect-lamp-<device>`: "Govee Floor Lamp · 192.168.1.42", tap → `connectToLamp`); manual IP → `connectByIp`; cloud key → `saveCloudKey`; every `{ok:false}` shows its `message` under the control it came from, with a Retry button for `permission`. On `{ok:true, needsGreenCheck: true}` call `sendGreenCheck()` and show the green-check card (`connect-green-check`: `SETUP_COPY.greenCheck`, buttons `connect-green-yes` / `connect-green-no` / `connect-green-later` with the copy above) → `answerGreenCheck`, then go back; "Later" leaves `lanPtReal` unknown and goes back. On `{ok:true, needsGreenCheck: false}` go back. Icons via `SymbolView`; follow `docs/DESIGN.md` and the existing screen's components.
- [ ] **Step 4: Run** `npm run e2e` and `npm run check` → PASS.
- [ ] **Step 5: Commit** `feat(app): connect wizard finds and connects the real lamp, with the green check`

### Task 13: Lamp Lab core (pure probes)

The probes, their order, what each sends, measures, asks, and how results become capabilities. No UI.

**Files:**
- Create: `src/lib/govee/lampLab.ts`, `src/lib/govee/lampLab.test.ts`

**Interfaces:**
- Consumes: `lan.*`, packet builders, `parseDevStatus`, `parseStatusArmed`, `fromBase64` (Task 2); `LanClient` (Task 7); `LampCapabilities`, `DEFAULT_CAPABILITIES`, `wholeLampSegments`, `ptRealGapMs` (Task 1); `LampLabResult`, `LampLabProbeResult`, `LampLabProbeId` (Task 1 store types); `renderFrame` (`../engine/render`), `findScene` (Task 4); `createFrameEaser` is NOT used (the rate probe sends rendered frames directly); vectors are read from `docs/research/test_vectors.json` by name for the razer and segment-order datagrams.
- Produces:
  ```ts
  export const LAB_SWEEP_PROGRAM: ProgramSpec;   // the mockup's probe pattern: gradient ['#ff3040','#ff8c3c','#fff4e0','#ff3040'], speed 10, direction 'up', brightness 100
  export const LAB_RATES_HZ = [10, 20, 30, 45, 60] as const;
  export const LAB_TIMING = { runPerRateMs: 5000, readTimeoutMs: 1000, settleMs: 400, questionTimeoutMs: 120000, probeBudgetMs: 60000, stallShare: 0.05 };
  export type LabQuestion = { text: string; answers: string[] };
  export interface LampLabDeps {
    client: Pick<LanClient, 'send' | 'request' | 'probe' | 'pending'>; ip: string; profile: LampProfile; caps: LampCapabilities;
    now(): number; sleep(ms: number, signal: AbortSignal): Promise<void>;
    ask(q: LabQuestion, signal: AbortSignal): Promise<number>;        // index into answers; rejects on abort
    confirm(text: string, signal: AbortSignal): Promise<boolean>;      // the risky-step sheet
    onFrame?(frame: Frame | null): void;                                // what the lamp is being sent, for the hero
    vector(name: string): Uint8Array;                                   // test_vectors.json lookup, injected
  }
  export type LabProgress = { probe: LampLabProbeId | null; step: string; done: LampLabProbeResult[]; running: boolean };
  export interface LampLabRun { progress(): LabProgress; subscribe(fn: (p: LabProgress) => void): () => void; stop(): void;
    result: Promise<LampLabResult | null> }  // null when stopped or when 'latency' fails
  export function startLampLab(deps: LampLabDeps, probes?: LampLabProbeId[]): LampLabRun;  // default: all seven in LAB_ORDER
  export const LAB_ORDER: LampLabProbeId[] = ['latency', 'color', 'white', 'frameRate', 'segments', 'scenes', 'streaming'];
  export function mergeCapabilities(prev: LampCapabilities, probes: LampLabProbeResult[], at: number): LampCapabilities;
  export const LAB_COPY: { rows: Record<LampLabProbeId, { title: string; subtitle?: string }>; questions: Record<string, LabQuestion>; confirmStreaming: string; webOnly: string; footer: string };
  ```

`LAB_COPY.rows` (from the mockup): latency "Latency"; color "Colour range"; white "Warm white"; frameRate "Frame rate ceiling" with subtitle "Govee app: ~15 fps"; segments "Segments"; scenes "Scenes & music"; streaming "Streaming". `webOnly`: "Lamp Lab needs the iPhone app and your lamp on Wi-Fi." `footer`: "Results are saved. The engine tunes itself to the measured ceiling." `confirmStreaming`: "DreamView streaming is undocumented on this lamp. Lamp Lab will arm it for about ten seconds and turn it off again. If the lamp gets stuck, switch it off and on at the wall."

The probes, in `LAB_ORDER`. Each records `data` keys as named; `summary` strings are exact; a probe whose first step needs `lanPtReal === 'confirmed'` (after the gate inside `frameRate`) and does not have it ends `fail` with summary "Needs Wi-Fi frames" and detail "The lamp did not take the green test frame. These features use the Govee cloud instead." Every probe restores master brightness 100 and the look it found at the start (first `devStatus`: `on`, `brightness`, `color`/`kelvin`) at the end of the run, and ends within `probeBudgetMs`.

| id | Steps | Measures (data) | Asks | Summary |
|---|---|---|---|---|
| `latency` | `probe(ip)` (firmware, sku); 5 × `request(devStatus, 1000)` 200 ms apart | `medianMs`, `replies` (of 5), `first` devStatus kept for restore | none | `"<median> ms round trip"`; `fail` "No reply from the lamp" when replies < 3 (the run stops here) |
| `color` | `brightness` 1 → read; `colorwc` red → read; `turn` 0, wait 1500, `turn` 1 with pacing `{afterTurnOnMs: 0}`, then `request(devStatus, 300)` every 100 ms until `on` or 2500 ms; `brightness` 100 | `minBrightness` (reply.brightness or 1), `colorEcho` (reply.color equals red), `wakeMs` (first `on` reading, rounded up to 100; 1000 when none) | none | `"16.7M colours · min <minBrightness>%"`; `warn` "Lamp does not report state" when no reply |
| `white` | L5 anchor method: `colorwc` 4000 → read; `colorwc` 2000 → read; `colorwc` 4000; `colorwc` 9000 → read | `kelvinEcho` (anchor read 4000), `min` (2000-read: 2200/2700 = clamp, 4000 = refused → 2200), `max` (9000-read, 6500 when refused) | none | `"<min>–<max> K"`; `warn` "White range not reported" when `kelvinEcho` false (defaults kept) |
| `frameRate` | gate: `turn` 0, wait 1500, `turn` 1 (wake `wakeMs`), ptReal green all → ask `gate`; "No" → priming (red seg0..6, one datagram each, 50 ms) + green → ask again; then L10: `colorwc` red, 600 ms, ptReal blue all → ask `lock`. Then for each hz in `LAB_RATES_HZ` (needs gate confirmed): render `LAB_SWEEP_PROGRAM` at `t` every `1000/hz` ms for 5 s, each as one ptReal (groups by colour) with pacing `{ptRealGapMs: max(16, round(1000/hz))}`, skipping a tick while `client.pending(ip) > 0`; then `request(devStatus, 1000)` twice at most. Stop climbing at the first stalled rate. Then replay 3 s at the best rate → ask `smooth`; "No" steps down one rate (not below 10) | per rate `sent`, `skipped`, `late` (receipt.queuedMs > period), `readOk`; `stall = (skipped + late) / (sent + skipped) > 0.05 || !readOk`; `maxFrameHz` (best), `lanPtReal`, `colorwcLocksPtReal` | `gate`: "Is the whole lamp green?" [Yes / No]; `lock`: "Is the lamp blue now?" [Yes / No, still red]; `smooth`: "Did the sweep look smooth?" [Yes / No] | `"<maxFrameHz> fps · no drops"`; `warn` `"<maxFrameHz> fps · drops above"` when a higher rate stalled; `fail` "Needs Wi-Fi frames" when the gate failed |
| `segments` | ptReal black all; red seg0..6 one datagram each, 700 ms apart → ask `count`; black; red on bit 7 (`frame.color.red.seg7probe`) → ask `bit7`; "Yes" → black on 0-6 and red on 7-13 in one datagram → ask `fullRed`; `seq.order_test` (vector pair) → ask `order`; red all, `segLevel(30, [4,5,6])`, wait 2000 → ask `dim`; `segLevel(100, all)` | `blocks` (7 / fewer / more), `segments` (14 when `bit7` and `fullRed` are "Yes", else 7), `segmentOrder`, `segmentBrightnessLan` | `count`: "How many red blocks lit up, one after another?" [7 / Fewer / More]; `bit7`: "Did a new part of the lamp light up just now?" [Yes / No]; `fullRed`: "Is the whole lamp red now?" [Yes / No]; `order`: "Where is the red block?" [At the bottom / At the top]; `dim`: "Did the top part dim for a moment?" [Yes / No] | `"14 addressable · 7 pairs"` or `"7 segments · bottom first"` (or `top first`); `warn` when `blocks` is not 7 or `dim` is No |
| `scenes` | ptReal `frame.scene.rainbow.22` → ask `rainbow`; `lan.datagram.ptReal.study_2461` (sceneFrames(2461)) → ask `study`; ptReal `music({packetCode: 4, sensitivity: 99})` → ask `music`; then ptReal red all (leaves the mode) | `firmwareScenes`, `libraryScenes`, `musicLan` | `rainbow`: "Is a rainbow moving on the lamp?" [Yes / No]; `study`: "Did a different moving scene start?" [Yes / No]; `music`: "Clap or play music. Does the lamp react?" [Yes / No / Skip] | `"9 scenes · 6 modes"` when all Yes; `warn` `"9 scenes · 101 library"` with detail naming what failed; music Skip keeps `musicLan` unknown |
| `streaming` | `confirm(confirmStreaming)`; "No" → `skipped` "Not tested". Else: `request(status, 500)`; `razer.arm`; wait 500; `razer.b0.zones7_rainbow`; `request(status, 500)` → `armed` (parseStatusArmed); ask `stripes7`; "Yes" → `razer.b0.zones14_redblue` → ask `stripes14`; `razer.disarm` (always, also on abort); ptReal red all | `razer` (confirmed when `stripes7` Yes or `armed` true, else unlikely), `icCount` (14 / 7 / null), `armedRead` (status answered) | `stripes7`: "Is the lamp showing a rainbow in seven stripes?" [Yes / No]; `stripes14`: "How many red and blue stripes do you see?" [14 / 7 / Mixed / None] | `"DreamView: supported · <icCount> zones"`, `"DreamView: not supported"`, or `skipped` `"Not tested"` |

`mergeCapabilities(prev, probes, at)`: for every probe with status `ok` or `warn`, copy its `data` into the matching fields (`maxFrameHz`, `wakeMs`, `minBrightness`, `kelvin` from `white` only when `kelvinEcho`, `segments`, `segmentOrder`, every Verdict, `icCount`); `skipped` and `fail` probes change nothing except that a failed gate sets `lanPtReal: 'unlikely'`; `measuredAt = at`. The run's `LampLabResult.capabilities = mergeCapabilities(deps.caps, probes, finishedAt)`.

- [ ] **Step 1: Write the failing tests** (fake client scripted per cmd and per ptReal content; fake `ask`/`confirm` answering from a table; fake timers; `vector` reads the real JSON)

```ts
'LAB_ORDER has the seven ids; LAB_COPY.rows has a title for each; no copy string contains a character above U+2BFF (no emoji)'
'latency: 5 devStatus 200 ms apart; medianMs from the scripted delays; 2 replies -> fail "No reply from the lamp" and result resolves null with no later probe sent'
'color: brightness 1, colorwc red, turn 0/1 and devStatus polls; wakeMs is the first on reading rounded up to 100; minBrightness 1 -> "16.7M colours · min 1%"'
'white: 2000 reads 2700 -> min 2700; 9000 reads 6500 -> max 6500 -> "2700–6500 K"; anchor reads 0 -> warn and kelvinEcho false'
'frameRate: gate No then No after priming -> lanPtReal unlikely, fail "Needs Wi-Fi frames"; segments and scenes also fail with that summary; streaming still runs'
'frameRate: gate Yes, lock "No, still red" -> colorwcLocksPtReal confirmed; blue Yes -> unlikely'
'frameRate: datagrams at 10 Hz are 100 ms apart with pacing ptRealGapMs 100, 60 Hz -> 17 ms; 5 s per rate; a scripted devStatus silence at 45 -> maxFrameHz 30 and warn "30 fps · drops above"; smooth No -> 20'
'frameRate: every ptReal datagram holds at most 7 frames, each a valid segColor for the profile mask; onFrame receives the rendered frame'
'segments: 7 red probes 700 ms apart from black; bit7 Yes + fullRed Yes -> segments 14 and "14 addressable · 7 pairs"; order "At the top" -> top-to-bottom; dim No -> warn and segmentBrightnessLan unlikely'
'scenes: rainbow frame, study datagram equals lan.datagram.ptReal.study_2461, music frame equals frame.music.rhythm_dynamic.auto.s99; Skip keeps musicLan unknown'
'streaming: confirm false -> skipped "Not tested", nothing sent; confirm true -> arm, 500 ms, zones7, status, zones14 on Yes, disarm last; stripes14 "14" -> icCount 14 and "DreamView: supported · 14 zones"'
'stop() during frameRate: no further datagrams after 50 ms, razer never armed, result resolves null, the restore look is sent (colorwc of the first devStatus)'   // Review Focus 5
'stop() during streaming after arm: razer.disarm is still sent'                                                                                       // Review Focus 5
'a question not answered within 120 s counts as stop()'
'every probe finishes within 60 s of fake time even with a lamp that never answers devStatus'
'mergeCapabilities: fail/skipped probes change nothing; a failed gate sets lanPtReal unlikely; measuredAt = at; kelvin copied only when kelvinEcho'
'the full happy run yields LampLabResult with 7 probes, sku and firmware from the scan reply, capabilities.maxFrameHz 60'
```

- [ ] **Step 2: Run** `npx jest src/lib/govee/lampLab.test.ts` → FAIL.
- [ ] **Step 3: Implement** `lampLab.ts`: one `AbortController` per run; every `sleep`, `ask`, `confirm`, `request` observes its signal; a probe is an `async (ctx) => LampLabProbeResult` in a table keyed by id; `finally` blocks send `razer.disarm` when armed and the restore look. Rate runs use `deps.now()` for due times and count a tick as `late` when `receipt.queuedMs > 1000 / hz`.
- [ ] **Step 4: Run** the Step 2 command → PASS; `npm run typecheck` → exit 0.
- [ ] **Step 5: Commit** `feat(govee): Lamp Lab probes (pure): latency, colour, white, frame rate, segments, scenes, streaming`

## Wave 6: Tasks 14 and 15 run in parallel (after Tasks 12 and 13 are merged)

### Task 14: Lamp Lab hook: the run wired to the store and the lamp

**Files:**
- Create: `src/hooks/useLampLab.ts`, `src/hooks/useLampLab.test.tsx`

**Interfaces:**
- Consumes: `startLampLab`, `LampLabDeps`, `LabProgress`, `LAB_COPY` (Task 13); `getLanClient` (Task 7); `useAppStore` (`connection.ip`, `capabilities`, `lampLab`, `setLampLab`); `lamp` (`profile`, `getStatus`, `refresh`, `cancelSequence`, `subscribeTakeover`); `isLanAvailable` (Task 10); `test_vectors.json` imported as JSON for `vector`; `AppState`.
- Produces:
  ```ts
  export type LabSheet = { kind: 'question'; text: string; answers: string[]; answer(i: number): void } | { kind: 'confirm'; text: string; answer(ok: boolean): void } | null;
  export function useLampLab(): {
    available: boolean;                 // LAN transport connected and isLanAvailable()
    progress: LabProgress; sheet: LabSheet; frame: Frame | null; last: LampLabResult | null;
    runAll(): void; runOne(id: LampLabProbeId): void; stop(): void;
  };
  ```
  `runAll`/`runOne` call `lamp.cancelSequence()` first (a takeover), build `LampLabDeps` over `getLanClient()` with `caps = store.capabilities`, `profile = lamp.profile`, `sleep` on `setTimeout` + signal, `ask`/`confirm` surfacing the `sheet`, `vector` from the JSON; on a non-null result call `setLampLab(result)` and `lamp.refresh()`; a takeover (`subscribeTakeover`) or AppState leaving `'active'` calls `stop()`.

- [ ] **Step 1: Write the failing tests** (`renderHook`; `jest.mock` for `lanShared`, `lampLab` (`startLampLab` returns a controllable fake run), the lamp singleton)

```ts
'available is false on web / when the transport is not LAN; runAll then does nothing'
'runAll: cancelSequence called, startLampLab called with ip from the store, caps from the store, profile from lamp'
'a question from deps.ask shows sheet.kind "question" with its text and answers; answer(1) resolves ask with 1 and clears the sheet'
'a confirm shows sheet.kind "confirm"; answer(false) resolves false'
'result -> setLampLab(result) and lamp.refresh(); last reflects store.lampLab'
'result null (stopped) -> store unchanged'
'a takeover during a run -> run.stop(); AppState background -> run.stop()'   // Review Focus 5
'runOne("streaming") passes ["streaming"] to startLampLab'
```

- [ ] **Step 2: Run** `npx jest src/hooks/useLampLab.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the hook; the sheet state holds the pending resolver; unmount calls `stop()`.
- [ ] **Step 4: Run** the Step 2 command → PASS; `npm run typecheck` → exit 0.
- [ ] **Step 5: Commit** `feat(lab): useLampLab wires the probes to the store, the lamp and the question sheet`

### Task 15: Lamp Lab screen, Settings row and the owner's guide

**Files:**
- Create: `src/app/lab.tsx`, `src/components/lab/ProbeRow.tsx`, `src/components/lab/ProbeRow.test.tsx`, `e2e/lab.e2e.mjs`, `docs/LAMP_LAB.md`
- Modify: `src/app/(tabs)/settings.tsx` (one row in the Lamp group: title "Check my lamp", subtitle "Lamp Lab", icon `waveform.path.ecg` on a green tile, testID `settings-lamp-lab`, `router.push('/lab')`), `src/app/_layout.tsx` (the `lab` route as a stack screen with the native back title "Settings"), `docs/ARCHITECTURE.md` (Screens list gains `src/app/lab.tsx  LAMP LAB: probes the lamp and tunes capabilities`)
- Delete: nothing (`docs/LAMP_CHECK.md` was never created)

**Interfaces:**
- Consumes: `useLampLab` (Task 14); `LAB_COPY`, `LAB_ORDER` (Task 13); `RoomLamp` (`colors`, `brightness`, `on`, `size: 'lg'`, `exposure: 'stage'`); `useLampState`; `Screen`, `Button`, `Sheet`, `AppText`, `Card`, `ListRow` (`src/components/ui`); `SymbolView` (`expo-symbols`); `renderFrame` + `LAB_SWEEP_PROGRAM` for the idle hero animation; `Colors`, `Type`, `gutter` (`src/constants/theme.ts`).
- Produces: `ProbeRow({ id, title, subtitle?, status: LampLabStatus | 'wait' | 'running', result: string | null, onPress?, testID })` — 44 pt row, 10 pt status dot (ok `Colors.success`, warn/fail `Colors.accent`, wait `Colors.textFaint`, running pulses with `Motion.gentle`), title 15/20 semibold, subtitle 13/16 dim, result right-aligned tabular-nums (dim when status is wait or skipped), hairline separator inset 34 pt.

Screen layout (the mockup's sixth phone, top to bottom): large title "Lamp Lab"; subtitle "What your lamp can really do"; hero card 140 pt tall, rounded `--r-lg`, black background, `RoomLamp` filling it with `frame` while a run is active else the lamp's state (idle: the sweep rendered at 20 fps on a timer only while the screen is focused), a glass pill top-left with a red dot and "Probing · <row title lowercased>" during a run ("Ready" when idle, "Last run · <time>" after), and a 4 pt progress bar at the bottom (probes done / probes planned); button row: primary "Run all tests" (`waveform.path.ecg`, testID `lab-run-all`) and ghost "Stop" (`stop.fill`, testID `lab-stop`, disabled when idle); a grouped list of the seven `ProbeRow`s in `LAB_ORDER` (testID `lab-row-<id>`; tap a row → `runOne(id)`; result text from `last.probes` or the live run); footer `LAB_COPY.footer` and "Last run · <relative time>" (or "Not run yet"). Without `available`: the hero still shows the sweep, the buttons are disabled, and a caption under them reads `LAB_COPY.webOnly`. Questions and the confirmation use `Sheet` (`testID` `lab-sheet`): the text in `Type.h3`, one full-width `Button` per answer (`lab-answer-<i>`, the first primary, the rest secondary; confirm: "Run streaming test" primary, "Not now" ghost). No emoji anywhere.

- [ ] **Step 1: Tests first.** `ProbeRow.test.tsx`: renders title, subtitle and result; status `wait` → result dim colour; `onPress` fires. `lab.e2e.mjs` (web): `/lab` shows "Lamp Lab", "What your lamp can really do", seven rows with the `LAB_COPY.rows` titles in order, the caption `LAB_COPY.webOnly`, `lab-run-all` disabled; no page errors; from `/settings`, `settings-lamp-lab` navigates to `/lab`.
- [ ] **Step 2: Run** `npx jest src/components/lab` and `npm run e2e` → FAIL.
- [ ] **Step 3: Implement** the screen, the row, the Settings row and `docs/LAMP_LAB.md` (at most 15 lines):

```markdown
# Lamp Lab (about 5 minutes)
1. Install the new build. When iPhone asks about Local Network, tap Allow.
2. Govee Home app: your floor lamp > settings > turn on LAN Control.
3. Lamp Studio > Settings > Check my lamp (Lamp Lab).
4. Stand where you can see the whole lamp. Tap "Run all tests". When a question appears, look at the lamp and tap the answer. About 5 minutes.
5. The Streaming test asks first because it is undocumented. Say yes if you are curious; the lamp is turned back to normal afterwards.
6. Results are saved on the phone: programs then run at the frame rate your lamp handled, with the segment count it showed.
Run it again after a firmware update, or tap one row to redo just that test.
```

- [ ] **Step 4: Run** both commands and `npm run check` → PASS.
- [ ] **Step 5: Commit** `feat(app): Lamp Lab screen, Settings row and the owner's guide`

## Final verification (controller, after Wave 6)

- [ ] `npm run check` and `npm run e2e` → all green on `v1-app`.
- [ ] `.github/workflows/ios.yml` (workflow_dispatch) on the branch → green IPA (compiles `GoveeUdpModule.swift`).
- [ ] `grep -rn "DEVICE-CHECK" src` lists L1, L2a, L4, L5, L9, L10, L14; each is either a `LampCapabilities` field Lamp Lab measures (L2a, L5, L9, L10, L14) or noted here as not measurable in-app (L1 scan `ip` field, L4 scan priming: the client always scans first).
- [ ] Hand `docs/LAMP_LAB.md` to the owner. His first run's `LampLabResult` (Settings export JSON, `lampLab`) drives a short follow-up that updates `docs/research/h8076_profile.json` `unverifiedOnDevice` and, if `segments` is 14 or `kelvin.min` is 2700, the collection re-tune noted in the ledger (Plan 2 ruling, 7/14).
