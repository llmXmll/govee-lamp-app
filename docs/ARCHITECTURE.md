# Lamp Studio: architecture

Lamp Studio is an iPhone app (Expo SDK 58, React Native 0.88, expo-router, TypeScript strict) that
controls a **Govee H8076 / H8076A floor lamp** (RGBICW: 7 segments (14 ICs) + warm-white LEDs) and has a built-in
Claude assistant that turns ideas into light programs, control panels and lamp actions.

Owner: Apurv (GitHub `llmXmll`). Repo: private `llmXmll/govee-lamp-app`.

## Hard constraints

- **iOS first**, installed for free: GitHub Actions (macOS runner) builds an **unsigned .ipa**,
  the owner installs it with **Sideloadly + a free Apple ID** (re-install every 7 days).
- **Android too** (since 2026-12-04, for the owner's docked Nothing Phone): the same app, the UDP
  module has a Kotlin side, the tab bar is the floating one from web, the APK is sideloaded.
  - No paid Apple capabilities: no push, no app groups, no iCloud, and **no multicast entitlement**.
    LAN discovery must use **unicast** (manual IP and a unicast sweep of the /24), never multicast.
  - Info.plist needs `NSLocalNetworkUsageDescription` (UDP to the lamp) and
    `NSBluetoothAlwaysUsageDescription` (only if BLE ships); add `NSMicrophoneUsageDescription` when
    phone-microphone sync ships (PROTOCOL.md §9.9).
- **Expo Go cannot run this app** (custom native UDP), but the whole UI must also run on **web**
  (`npx expo export -p web`) with the demo lamp, for screenshots and fast UI checks.
  Native-only modules must be behind `Platform.OS` checks or `.native.ts` / `.web.ts` files.
- Do not add npm dependencies without need. Already installed and allowed: expo-router, expo-haptics,
  expo-clipboard, expo-network, expo-keep-awake, expo-secure-store, expo-linear-gradient, expo-symbols,
  expo-glass-effect, @expo/ui, react-native-svg, react-native-reanimated, react-native-gesture-handler,
  @react-native-async-storage/async-storage, zustand, zod (v4), @anthropic-ai/sdk, jest-expo.
  Network access to docs.expo.dev is blocked in the build sandbox: read types in `node_modules` instead.
- `npx expo install` needs `EXPO_OFFLINE=1` in the sandbox.

## Layers

```
src/app/            expo-router screens (UI only, no protocol logic)
src/components/     UI building blocks (ui/, lamp/, color/, panels/, chat/)
src/hooks/          React hooks over the services and the store
src/lib/color.ts    pure color math (RGB/HSV/kelvin/hex)
src/lib/govee/      protocol layer: transports that implement LampTransport (types.ts)
src/lib/lamp/       lamp service (single entry point for controlling the lamp) + actions
src/lib/engine/     light-program DSL, renderer, player, built-in programs
src/lib/panels/     custom panel DSL (rendered by components/panels/PanelRenderer)
src/lib/ai/         Claude assistant: prompt, API call, structured output, executor
src/lib/store/      zustand store (persisted) + secrets (expo-secure-store)
src/lib/ideas/      idea inbox -> optional GitHub issue
```

Pure modules (`color`, `engine/*` except player timing, `ai/schema`, `panels/panel`, `lamp/actions`,
`govee/packets`, `govee/capabilities`) must not import React Native so they are unit-testable in Node.

## Core contracts (already written, do not change shapes without updating every user)

- `src/lib/color.ts`: `RGB`, hex/HSV/kelvin helpers, `parseColorValue("#ff0000" | "kelvin:2700" | "red")`.
- `src/lib/govee/types.ts`: `LampTransport`, `LampState`, `Frame`, `SceneRef`, `MusicOptions`,
  `SegmentColor`, `TransportCapabilities` (`maxFps` the player tick, `maxFrameHz` the frame-path ceiling),
  `DiscoveredLamp`, `LampError`.
- `src/lib/govee/profile.ts`: `H8076_PROFILE` (7 segments, 1-100 %, 2200-6500 K, 6 music modes with their
  `packetCode`; PROTOCOL.md §8.6.4).
- `src/lib/govee/capabilities.ts` (pure): `LampCapabilities`, `DEFAULT_CAPABILITIES` (PROTOCOL.md defaults:
  20 Hz, 1000 ms wake, 7 segments, 2200-6500 K, every verdict `'unknown'`), `applyCapabilities(profile, caps)`,
  `wholeLampSegments`, `ptRealGapMs`, `sanitizeCapabilities`. Lamp Lab measures them; the store keeps them.
- `src/lib/engine/program.ts`: Light Program DSL (zod): `ProgramSpecSchema`, `LightProgramSchema`, `LayerSchema`...
- `src/lib/lamp/actions.ts`: `ActionSchema` (primitive actions + `sequence`), `FavoriteSchema`, `describeAction`.
- `src/lib/panels/panel.ts`: `PanelSpecSchema`, `PanelSchema`, `WidgetSchema`.
- `src/lib/ai/schema.ts`: `AssistantTurnSchema` (reply + actions + suggestions).
- `src/lib/store/types.ts`: `AppData` (with `capabilities: LampCapabilities` and `lampLab: LampLabResult | null`),
  `Settings` (`engine` and `engineProfiles`, see the player; `maxFps` is superseded by `engine.rateHz`), `ChatMessage`, `Idea`, `LampConnection`,
  `LampLabResult` / `LampLabProbeResult` (what one Lamp Lab run found), defaults.

## Module APIs (implement exactly these exports)

### `src/lib/lamp/service.ts`
```ts
export type ConnectionStatus = {
  kind: TransportKind | null; connected: boolean; connecting: boolean;
  error: string | null; detail: string | null;          // e.g. "192.168.1.42 over Wi-Fi"
};
export interface LampService {
  readonly profile: LampProfile;
  setProfile(p: LampProfile): void;           // Lamp Lab measured the lamp (applyCapabilities): replaces profile,
                                              // cuts or pads state.segments with null, notifies state subscribers
  subscribeProfile(fn: (p: LampProfile) => void): () => void;  // every profile change (setProfile, hub capabilities, backend switch)
  getState(): LampState;                      subscribe(fn: (s: LampState) => void): () => void;
  getStatus(): ConnectionStatus;              subscribeStatus(fn: (s: ConnectionStatus) => void): () => void;
  getTransport(): LampTransport | null;
  setTransport(t: LampTransport | null, detail?: string): Promise<void>;  // used by connection.ts
  power(on: boolean): Promise<void>;
  setBrightness(percent: number): Promise<void>;
  setColor(rgb: RGB): Promise<void>;
  setWhite(kelvin: number): Promise<void>;
  setSegments(colors: (RGB | null)[]): Promise<void>;      // null = leave unchanged; groups equal colors
  setSegmentBrightness(segments: number[], percent: number): Promise<void>;
  playScene(scene: SceneRef): Promise<void>;
  setMusic(options: MusicOptions): Promise<void>;
  setGradient(on: boolean): Promise<void>;
  playNative(start: Partial<NativeStart>): Promise<void>;  // used by the player for a native program: scene/music
                                              // and its own brightness, judged by the limiter as one look
                                              // (brightness first), delayed while the window is full (Task 18)
  cancelNative(): void;                       // the player's stop()/play(): a native start still waiting is moot
  sendFrame(frame: Frame): Promise<void>;     // used by the player: transport.frame() if available,
                                              // else uniform -> color/white, else diff + segmentColors
  run(action: Action): Promise<RunOutcome>;   // executes any Action incl. sequence/runProgram/stopProgram;
                                              // never rejects; resolves { ok, error? } (bad input: an unknown
                                              // colour, scene or program id) so the AI chips report per action
  readonly flashLimiter: FlashLimiter;        // the lamp's one flash limiter (engine/flash.ts); judges a
                                              // sequence's output steps too (Task 18)
  getLook(): LampLook;                        // state + per-segment brightness (lamp/stepModel.ts)
  admitFrame(frame: Frame): Frame | null;     // the player asks before sendFrame: the frame as it will be
                                              // sent if the limiter admits it (recorded), else null
  cancelSequence(): void;                     // stops a running sequence; ignored when called synchronously
                                              // from inside that sequence's own step (Task 4 fix)
  subscribeTakeover(fn: () => void): () => void;  // fired synchronously when the user takes the lamp over:
                                              // manual controls except brightness/gradient, a top-level
                                              // run(sequence | runProgram), cancelSequence() (a program
                                              // started from the UI); never a sequence's own step (Task 18)
  refresh(): Promise<void>;                   // transport.queryState() -> merge into state
}
export const lamp: LampService;               // singleton
```
Rules: every control updates `LampState` optimistically first (UI must feel instant), then calls the
transport; errors set `ConnectionStatus.error` and never throw into UI handlers (log + status).
Manual controls (power/color/white/segments/scene/music from the UI or a top-level `run`) stop a running
program and cancel a running sequence first, synchronously before the first await, and tell the
`subscribeTakeover` listeners; so do a top-level `run` of a sequence or runProgram (a favorite) and
`cancelSequence()` itself (the player calls it when the user starts a program). Brightness and the gradient
toggle do none of that. A sequence's own steps never cancel it (nor count as a takeover), and its output
steps start at least 250 ms apart (flash safety). One step model (`src/lib/lamp/stepModel.ts`, pure): every
control and step is a `LampChange` (`resolveStep(step, profile, onError)` parses a step's colors, clamps its
numbers to the profile and gives null for a step that changes nothing or that the lamp cannot take: an
unreadable color, an unknown scene code or music mode, reported through `onError`);
`applyChange(look, change, profile)` gives the optimistic state the
service commits AND the look the flash limiter judges (`lampLevelsOfState` in `engine/flash.ts`: off is dark,
segments ?? fill(color or the kelvin white) scaled by brightness and per-segment brightness; a lit scene or
music is an opaque lamp at brightness/100, and entering one is a full swing on every channel; a brightness
step never implies power on). Before a sequence's output step runs, the service asks the limiter for the look
the step would leave; a rejected step is delayed, never dropped (at most 1 s + 50 ms, then it runs recorded;
a step that stops the program does so before waiting), keeping the step order and the 250 ms floor. A
waiting step takes priority: while one waits, the player's frames that would add a swing are held
(`admitFrame` returns null; frames that change nothing pass) so the window drains and the step goes out
within 1 s without a forced record; the forced record at the deadline stays only as the last resort (manual
taps can keep the window full). A `runProgram` step of a native program is judged as the look it leaves
(`ProgramRunner.nativeStart` -> `nativeChanges`: the scene or music at the program's brightness, an opaque
look; the same scene or music at another brightness is judged by that brightness), and the player's native
start then runs through `playNative` without being judged twice; a native program started from the UI is
judged and delayed by `playNative` itself. Once admitted, both parts of the start are handed to their lanes
at once (no await between admission and the sends), and the player's `stop()`/`play()` call `cancelNative()`,
so a start still waiting is moot: nothing of a stale start is sent or recorded. In the limiter, an opaque look
(`admitOpaque(level, t)`, level = brightness/100 on every channel) is a sample of the lamp's physical run like
any other level (a swing it completes counts, a swing that spans it is counted when it completes, never
before) plus one full entry swing for the look itself, and the first change admitted after the look records
one exit swing on top of its own (a change into or out of a scene or music is a full swing; `wouldSwing` is
true while that exit is pending; a brightness change inside the same scene or music is judged by its level
with `{ stillOpaque: true }` and leaves the exit pending, so leaving a look is counted exactly once whatever
happened inside it; the exit record stands for the real move out of the look, which completes with the first
value that differs from the exit value or with the next look, so it takes that time when it falls inside the
window and otherwise ages out like any record); the run is never replaced, so the limiter's history is never short of a
swing the lamp physically showed (in any 1 s window when the scene shows its brightness, in all when it shows
anything else), and what it admits never flashes more than the rule allows whatever the scene really looks
like (property-tested over 20 000 random sequences in both models). Manual controls from the UI (top-level, not sequences) are
human-paced: never delayed, but recorded in the limiter (as a forced record), so its history is what the
lamp really showed and the next program or step is judged against it; they already cancel sequences.

### `src/lib/lamp/connection.ts`
```ts
export type TransportFactory = (ctx: { connection: LampConnection; settings: Settings;
  secrets: { goveeApiKey: string | null } }) => Promise<LampTransport | null>;
export function registerTransportFactory(kind: TransportKind, factory: TransportFactory): void;
export async function connectLamp(): Promise<ConnectionStatus>;  // in hub mode: nothing; else honours settings.transportPreference:
  // 'auto': lan (if ip known) -> cloud (if Govee key) -> demo; specific kind: only that one.
export async function disconnectLamp(): Promise<void>;
```
`src/lib/govee/demo.ts` exports `createDemoTransport(): LampTransport` (in-memory lamp with realistic
latency, supports everything, maxFps 30) and is always registered. LAN / cloud / BLE transports
register themselves from `src/lib/govee/register.ts` (built in the protocol phase), imported by
`src/lib/hub/mode.ts` only: the browser build (`mode.web.ts`) never registers or connects them. `lan.ts` and
`discovery.ts` take their LAN client as a parameter (no React Native, so the Mac hub reuses them); the app
passes `getLanClient()` from `lanShared.ts`, and `discoveryApp.ts` holds the app's `isLanAvailable`,
`discoverLamps` and `probeLamp` over the shared client and expo-network.

### `src/lib/engine/*`
```ts
// render.ts (pure)
export function renderFrame(program: ProgramSpec, tMs: number, params: ParamValues, segmentCount: number): Frame;
// normalize.ts (pure)
export function normalizeProgram(input: unknown): { program: ProgramSpec; warnings: string[] };
export function defaultParamValues(program: ProgramSpec): ParamValues;
// playerCore.ts (no React Native: createPlayer, createProgramRunner, findProgram(id, programs), the types)
// player.ts (the app singleton over expo-keep-awake, AppState and the store; re-exports playerCore)
export type PlayerState = { programId: string | null; program: LightProgram | null; playing: boolean;
  params: ParamValues; startedAt: number | null; fps: number };
export const player: {
  play(program: LightProgram, params?: ParamValues): Promise<void>;
  stop(): void;
  setParam(key: string, value: string | number | boolean): void;
  getState(): PlayerState; subscribe(fn: (s: PlayerState) => void): () => void;
  onFrame(fn: (frame: Frame) => void): () => void;      // UI preview, fires even with no lamp
};
// builtins.ts
export const BUILTIN_PROGRAMS: LightProgram[];           // ids prefixed "builtin-"
```
Player rules: `static` -> render once at t=0 and send; `native` -> `lamp.playNative({ native, brightness })`
(one judged look: the scene or music and the program's own brightness; never the manual controls, so the
limiter sees and judges it like any other change; `Player.nativeStart(program, params)` gives that start and
`ProgramRunner.nativeStart(programId, params)` lets a sequence judge a runProgram step before it runs);
`animated` -> tick at `min(settings.engine.rateHz, transport.capabilities.maxFps ?? 20)`; every frame is rendered at `t * engine.speed / 100` and blurred along the pole by `softnessSigma(engine.softness)` (`src/lib/engine/engineProfile.ts`, `soften.ts`; Sharp and Soft are built in, Engine Lab's profiles live in `settings.engineProfiles`) (the renderer is time-driven,
so `program.fps` is only the fallback when the setting is missing, else 10; a Max FPS change re-arms the
running program's interval at once), drop
a frame if the previous send has not finished (no queue build-up), keep the screen awake while playing
(expo-keep-awake), stop when the app goes to background (AppState 'background' only: 'inactive', e.g. Control Center, does not end a program). Flash safety (Task 18): every frame passes the
lamp's flash limiter through `lamp.admitFrame` at the moment it is handed to `sendFrame`; the service judges
the frame exactly as it will send it (colors cut to the lamp, the brightness slider's rule applied) against
the look the lamp will have, and `onFrame` listeners see exactly the frames as sent, in that order
(judged == sent == shown). An animated frame that arrives while a send is in
flight, or that the limiter rejects, is dropped, never delayed. A static frame (static program, static
setParam) is never dropped: it waits (latest only) while a send is in flight or the limiter rejects it and
goes out as soon as it may, at most 1 s later; stop() and a program switch drop it. The limiter runs on the
lamp service's one limiter (`lamp.flashLimiter`, shared with the service's sequence-step judging) on one
monotonic clock (`monotonicNow` in `engine/flash.ts`: `performance.now()` where available), never reset on
play or stop: restarting or alternating programs (even every 250 ms, from a sequence), or a program's first
frame after a sequence's color/scene step, is judged like any other change, against what the lamp last got;
old swings leave the 1 s window by time alone. `play()`
calls `lamp.cancelSequence()` synchronously before its first lamp call (a program started by the user ends
an AI sequence and counts as a takeover; from inside a sequence's own runProgram step the service ignores
it).

### `src/lib/store/*`
```ts
// storeCore.ts (no React Native): createAppStore(storage: StateStorage | null), INITIAL_DATA, AppActions, AppStore
// store.ts
export const useAppStore: UseBoundStore<StoreApi<AppData & AppActions>>;  // createAppStore(AsyncStorage)
// AppActions: addProgram(p) / updateProgram(id, patch) / deleteProgram(id), same for panels and favorites,
// addIdea / updateIdea / deleteIdea, appendChat(msg) / updateChat(id, patch) / clearChat(),
// setConnection(patch), setSettings(patch), addRecentColor(hex), setOnboardingDone(v),
// exportData(): string (JSON), importData(json: string): { ok: boolean; error?: string }
// secrets.ts
export type SecretName = 'anthropicApiKey' | 'goveeApiKey' | 'githubToken';
export async function getSecret(name: SecretName): Promise<string | null>;
export async function setSecret(name: SecretName, value: string | null): Promise<void>;
// ids.ts
export function newId(prefix: string): string;
```

### `src/lib/ai/*`
```ts
// client.ts: new Anthropic({ apiKey, dangerouslyAllowBrowser: true }) (user's own key, on their own phone)
// prompt.ts
export function buildSystemPrompt(): string;                     // frozen -> prompt-cached
export function buildStateNote(snapshot: AppSnapshot): string;   // current lamp/programs/panels, sent with the user turn
// assistant.ts
export async function askAssistant(input: { history: ChatMessage[]; userText: string; snapshot: AppSnapshot;
  settings: Settings; apiKey: string; signal?: AbortSignal }): Promise<AssistantTurn>;
// executor.ts (deps injected, no React Native); executorApp.ts wires the app singletons as the default deps
export async function executeAssistantTurn(turn: AssistantTurn, deps: ExecutorDeps): Promise<ChatActionResult[]>;
```
Executor rules (Task 18): a turn's lamp and player calls (`applyNow`, `saveProgram` with `runNow`) run one
after another, each waited for at most 2 s for the report, starting at least 250 ms apart (flash safety).
User takeover: the executor listens with `lamp.subscribeTakeover` while the turn's calls run; a takeover
that does not come from the synchronous part of the turn's own `lamp.run` / `player.play` call marks the
turn taken over, and its remaining lamp/player calls are skipped and reported `{ ok: false, error:
"Skipped: you changed the lamp." }` (a saved program keeps its `refId`). Store-only actions still run.
API usage (from the claude-api skill): model `settings.aiModel` (default `claude-opus-5-5`),
`client.beta.messages.parse` with `betaZodOutputFormat(AssistantTurnSchema)` in `output_config.format`,
`output_config.effort = settings.aiEffort`, server-side refusal fallback on
(`betas: ['server-side-fallback-2026-07-01']`, `fallbacks: 'default'`), `max_tokens: 16000`,
`cache_control` on the system prompt, no `thinking` param (Opus 5.5 thinks adaptively by default),
never `temperature`. Check `stop_reason` (`refusal`, `max_tokens`) before using output. If the API
rejects the schema (400), retry once without `output_config.format`, asking for the same JSON in
plain text, and validate with zod. Use typed SDK errors (`Anthropic.AuthenticationError`, ...) for
friendly messages.

## Screens (expo-router)

```
src/app/_layout.tsx            root Stack, dark theme, store hydration gate, startHubMode() on start (hub/mode.ts)
src/app/(tabs)/_layout.tsx     NativeTabs (iOS liquid glass): Home, Studio, AI, Library, Settings
src/app/(tabs)/index.tsx       HOME = simple mode
src/app/(tabs)/studio.tsx      STUDIO = detailed mode
src/app/(tabs)/ai.tsx          AI chat ("Ideas")
src/app/(tabs)/library.tsx     programs, panels, favorites, idea inbox
src/app/(tabs)/settings.tsx    lamp connection, keys, AI model/effort, data export/import, about
src/app/connect.tsx            lamp setup wizard (modal)
src/app/lab.tsx                LAMP LAB: probes the lamp and tunes capabilities
src/app/engine.tsx             ENGINE LAB: tunes settings.engine (rate, softness, speed), saves profiles
src/app/panel/[id].tsx         renders a custom panel
src/app/program/[id].tsx       program detail: live preview, params, run/stop, edit JSON, duplicate
```

UX principles (owner has ADHD): one obvious action per area, big touch targets, instant visual
feedback (the lamp preview updates immediately), no walls of text, defaults that just work,
progressive disclosure (simple Home; everything else in Studio).

- **Home**: big glowing lamp preview (7 segments), power button, brightness slider, color swatches +
  "more colors" sheet, white-temperature slider, favorites grid and built-in
  programs, "Ask AI" pill. Connection banner when not connected (tap -> /connect).
- **Studio** (segmented control): Segments (tap/drag to paint 7 segments, gradient fill, mirror,
  per-segment brightness), Effects (pick effect + palette + speed/intensity with live preview -> save
  as program), Music (6 modes, sensitivity, auto color),
  Advanced (gradient toggle, raw packet console in developer mode, state JSON). No DreamView switch
  (PROTOCOL.md §5.1); "Streaming" is shown only once `razerStreaming` is confirmed by Lamp Lab (§5.3).
  Govee's own scene catalog has no browser any more (Studio's Scenes pill and Home's "Lamp scenes"
  chips were removed on 2026-12-03); `govee/scenes.ts` stays for the scene steps saved programs,
  panels and favorites still play, and for naming the scene that is on.
- **AI**: chat; each assistant message shows result chips ("Saved program Sunset Drift - Play",
  "Panel Movie Night - Open"); suggestion chips; empty state with 6 example prompts; settings shortcut
  when no API key.
- **Library**: segmented Programs / Panels / Favorites / Ideas, tap to run/open, long-press to delete.
- **Settings**: Lamp (status, IP, rescan, transport preference), Claude API key (secure), model +
  effort, Govee cloud API key (optional), GitHub repo + token for ideas (optional), max FPS, haptics,
  developer mode, export/import JSON, version.

Visual language: dark (#07070B), cards #111118, warm amber accent (#FFB547) for lamp actions, purple
(#8B6CFF) for AI, generous spacing, rounded 20 px cards, glows in the lamp's current color.
The lamp's visual everywhere (Home hero, program cards, Studio preview, AI cards, the Red collection
gallery) is `src/components/lamp/RoomLamp`: the Red collection preview page's corner-room render (the
H8076 in a room corner, per-segment light on two walls and a varnished floor, filmic tone map), one Skia
runtime shader on iOS (`RoomLamp.tsx`, uniforms driven on the UI thread from a Reanimated frame) and a
`<canvas>` port of the page's JS renderer on web (`RoomLamp.web.tsx`); both take their camera, lamp
geometry, lights and exposure from the pure `roomLight.ts`, and both expose `lamp-preview-seg-<i>`
labels for tests. `LampPreview` stays as the flat drawing behind the Studio segment painter.

Shared UI kit in `src/components/ui` (AppText, Button, Card, Chip, Screen, SectionHeader) and tokens in
`src/constants/theme.ts`. Use them; extend them rather than restyling ad hoc.

## Tests

`npm test` (jest-expo). Unit tests live next to modules as `*.test.ts`. Required coverage:
packets (golden vectors from docs/research/test_vectors.json), renderer (every effect renders
`profile.segments` (7) valid colors, determinism), normalizer (clamping, bad input), actions/panels/AI schemas (examples
parse), AI executor (with fake lamp/store), assistant (mocked SDK: success, refusal, schema-400 fallback),
lamp service (optimistic state, frame diffing). `npm run typecheck` must pass.

## Build and install

- `.github/workflows/ci.yml`: ubuntu, `npm ci`, typecheck, tests, web export (on every push/PR).
- `.github/workflows/ios.yml`: macOS runner, `npx expo prebuild -p ios`, `xcodebuild archive` with
  signing disabled, package `Payload/*.app` into `LampStudio.ipa`, upload as artifact and attach to a
  GitHub Release. Manual trigger + on tags `v*`.
- `.github/workflows/android.yml`: ubuntu, JDK 17 + Android SDK, `npx expo prebuild -p android`,
  `gradlew :app:assembleRelease` (Expo's template signs release with the debug key, so the APK
  sideloads), upload `LampStudio.apk` as artifact. Manual trigger + on `build/android/**` branches.
- Android install guide: `docs/INSTALL-ANDROID.md`.
- Install guide for the owner: `docs/INSTALL.md` (Sideloadly, free Apple ID, Developer Mode on iPhone,
  trust the developer profile, Local Network permission, LAN Control on in the Govee app, 7-day refresh).

## The Mac hub (browser and remote control)

Spec: `docs/superpowers/specs/2026-12-03-browser-hub-design.md`. A small Node program on the owner's
Mac is the **only lamp streamer**. Browsers on the home Wi-Fi, and the iPhone app when it finds the
hub, are **remote controllers** of it: they never send frames to the lamp. This keeps the lamp's
rules on one clock (40 frames/s best, 120 ms arm settle, re-arm only after a 30 s rest, repeated
frames skipped; a second arm blanks the real lamp).

### `hub/` (plain Node, bundled to one file)

```
hub/src/main.ts        entry: flags, data dir, lamp core, web server, AI, prints link + QR + pairing code
hub/src/lampCore.ts    the one streamer: LAN client on a Node UDP socket, store, lamp service, player,
                       arm marker <dataDir>/hub-armed, status check before the first arm, 30 s watchdog,
                       release() (hub.release) and stop() (one disarm); capabilities never measured
                       (measuredAt null, razer unknown) start as the real H8076A's: razer confirmed,
                       14 ICs, razerMaxHz 40; lanPtReal stays unknown (ptReal lights 7 of 14 zones,
                       solid colours/white go as colorwc); measured or imported ones are kept
hub/src/server.ts      HTTP (the built web app, /hub.json for discovery) + WebSocket /ws: hello/welcome,
                       call/result, live broadcasts (player, status, lamp and frame at PREVIEW_FPS, data, people, activity)
hub/src/dispatch.ts    each HubMethod: args checked with zod, OWNER_ONLY refused for non-owners
hub/src/ai.ts          ai.ask with the owner's key; 20 per rolling hour per non-owner, counted by client id
                       and by remote address; owner unlimited
hub/src/owner.ts       owner by address (loopback / the Mac's own addresses, same-origin, Host names the Mac)
hub/src/secrets.ts     secrets.json and pair-tokens.json, mode 0600, values never leave the hub
hub/src/fileStorage.ts the store on disk: <dataDir>/data.json, atomic writes
hub/src/lifecycle.ts   Node version check, SIGINT/SIGTERM/SIGHUP -> one stop (server, disarm, flush)
hub/src/udpNode.ts     UdpSocket over dgram, unicast only
hub/src/testPorts.ts   TEST ONLY: LAMP_HUB_TEST_PORTS points the LAN client at a fake lamp
hub/test/              jest: fake lamp (fakeLamp.ts) and fake clock; bundle.test.ts builds the bundle
                       with react-native, expo and AsyncStorage absent
```

- **Flags**: `--port 8080`, `--lamp-ip 192.168.1.66`, `--data-dir ~/.lamp-studio`, `--web <folder>`
  (default `web/` beside the bundle, else `./dist-web` in the repo).
- **Data dir** (`~/.lamp-studio/`): `data.json` (shared store), `secrets.json`, `pair-tokens.json`,
  `hub-armed` (present while this hub has the lamp armed).
- **Run**: `npm run hub` (build + run from the repo), `npm run hub:build` (`hub/dist/lamp-hub.mjs`),
  `npm run hub:package` (web export + hub bundle -> `dist-hub/lamp-hub.zip` with `lamp-hub.mjs`,
  `web/`, `Start Lamp Hub.command` and `README.md`). On the Mac the owner double-clicks
  **Start Lamp Hub.command** (runs `node lamp-hub.mjs`; `caffeinate` keeps the Mac awake).
- Hub code imports no React Native, Expo or AsyncStorage; it reuses the app's pure modules
  (`govee/lan.ts`, `packets`, `capabilities`, `engine/playerCore`, `store/storeCore`, `lamp/service`).

### `src/lib/hub/*` (the app side; pure except mode/session)

```
protocol.ts     the wire: HubMessage / ClientMessage (zod), HubMethod, OWNER_ONLY, SharedData,
                HUB_PORT 8080, HUB_WS_PATH /ws, PREVIEW_FPS 10, AI_PER_HOUR 20. Pure.
client.ts       WebSocket client: hello on open, call() with ids and timeouts, backoff reconnect
                (0.5, 1, 2, 4 s), reconnectNow(), getInfo()/subscribeInfo(), on(type); a throwing
                listener is logged and the others still run
remoteLamp.ts   LampService over the hub: optimistic controls, hub lamp/status mirrored, the profile
                from the hub's capabilities (subscribeProfile), per-group holds
remotePlayer.ts Player over the hub: play by id (built-in or stored) or whole (drafts), mirrors `player`
hold.ts         HOLD_MS 300: while this client's call is in flight and 300 ms after, a hub broadcast
                leaves that value as shown; createHoldTimer applies the held-back broadcast when the
                hold ends (retrying if the timer fires early)
storeSync.ts    the store follows the hub's shared data; shared writes go to the hub; per-device keys
                (chat, connection, onboarding, haptics) stay local
switchable.ts   the app's `lamp` and `player` singletons as switches between the local and remote
                backends; listeners (state, status, takeover, profile) follow the switch
session.ts      identity (client id, name, pair token), enterHub / leaveHub / releaseHub, callHub
findHub.ts      GET http://<host>:8080/hub.json: the saved address, then the lamp IP's /24 (unicast)
mode.ts         iPhone: hub or direct mode on start and on each foreground (registers govee/register.ts)
mode.web.ts     browser: always a remote of the hub that served the page; never direct
```

### Remote vs direct mode

- **Browser**: always remote (`mode.web.ts`), at `ws(s)://<page host>/ws`.
- **iPhone** (`mode.ts`, setting "Use the Mac hub", per device, default on): the saved hub is asked
  first (500 ms); found -> **remote mode** (`enterHub` stops and disconnects the phone's own stream
  first). Not found -> **direct mode** at once (exactly the app without a hub) while the /24 is swept in
  the background; a hub found later takes over. A phone that was in remote mode keeps asking the saved
  hub for 5 s (the reconnect banner stays) before it goes direct. A hub lost while the app is open is
  never left by itself: the client keeps reconnecting and the banner shows it.
- **No second streamer**: in direct mode, only when a hub is known (a saved `connection.hubAddress`;
  with none, direct mode arms exactly as before the hub), the LAN transport reads the lamp's `status`
  before its first arm (`armCheck` in `lan.ts`); a lamp armed by someone else is not armed again and
  the status says "The Mac hub is driving the lamp." The phone's own arm is the persisted, per-device
  `connection.directArmed` (set on arm, cleared on disarm and on entering remote mode, never synced),
  so an arm left by an app iOS killed still counts as the phone's own. The hub does the same in reverse ("The iPhone app is driving the
  lamp."). Switching "Use the Mac hub" off sends `hub.release` first (reconnecting at once if needed,
  at most 2 s): the hub stops, disarms and waits until the lamp reads "not armed".
- Screens read the lamp profile through `useLampProfile()` (never `lamp.profile` in render: the React
  Compiler memoizes such reads), so a 14-zone profile from the hub reaches every screen.

### Owner rules

- Owner = a browser on the Mac itself (loopback or one of the Mac's addresses, with no Origin or the
  hub's own, and a Host that names the Mac), or a client that entered the pairing code from the hub's
  Terminal (`hub.pair`; the token is saved so a paired phone stays owner across restarts).
- Owner only (`OWNER_ONLY`): `secrets.set`, `secrets.has`, `store.importData`; the app hides those rows
  for non-owners. Lamp Lab is hidden in hub mode (it talks to the lamp directly: run it from the iPhone
  app with the hub off). Everything else is free for all: no locks, the latest call wins.
- AI: the hub runs the call with the owner's key; non-owners get 20 messages per rolling hour, counted
  by client id and by network address; a connection cannot change its client id after its first hello.

## Addendum: contract details fixed by the v1 plan (2026-12-01)

These were open in the sections above and are now decided. The stub files in `src/lib` carry the exact
signatures; `docs/superpowers/plans/2026-12-01-lamp-studio-v1.md` says which task implements each.

- **Testability by injection.** `createLampService(profile)`, `createPlayer(deps)`, `createChat(deps)`,
  `executeAssistantTurn(turn, deps?)` and `askAssistant({..., client?})` are the testable cores; the
  exported singletons (`lamp`, `player`, `chat`) are wired to the real modules.
- **Lamp service extras.** `LampService.setStatus(patch)` (used by connection.ts and the player),
  `registerProgramRunner(runner)` with `ProgramRunner.isPlaying()` = "a program is active" (animated,
  or a static/native program not yet replaced) and `ProgramRunner.nativeStart(programId, params)` (what a
  native program does to the lamp when it starts, for the sequence's flash judging), `groupSegmentColors(colors)`.
  Rapid commands are coalesced per command kind (one call in flight + latest pending value), so slider
  drags never queue up. `setGradient` and `setBrightness` do not stop a running program.
- **Connection.** `connectLamp()` only reads the store; it never rejects (failures are in the returned
  status). `AUTO_ORDER = ['lan','cloud','demo']` (becomes `['lan','ble','cloud','demo']` when BLE ships,
  PROTOCOL.md §1.2); `describeTransport(kind, connection)`.
- **Frames and brightness.** `renderFrame` returns `brightness` = the program's brightness (1-100) or 100
  when unset; layer/keyframe brightness scales colors. The player sends frames with the lamp's current
  brightness when `program.brightness` is unset ("leave as is").
- **Hooks** (`src/hooks`): `useLampState(svc?)`, `useConnectionStatus(svc?)`, `useLampProfile(svc?)`, `usePlayerState(p?)`,
  `usePreviewFrame(opts?)` -> `{ colors, brightness, on }`, `useChatStatus(c?)`, `useSecret(name)` ->
  `{ value, loading, save }`, `useStoreHydrated()`, `useScreenFocused()` (useIsFocused, true outside the route tree).
- **Chat.** The AI screen only calls `chat.send(text)` / `chat.cancel()` and reads `useChatStatus()`.
  Missing key -> status error `no_key` (screen shows the Settings shortcut). `ChatActionResult.autoOpen`
  tells the screen to open a panel right away.
- **Tests for UI** use `@testing-library/react-native` 14 (async `render`/`fireEvent`/`renderHook`) and
  web end-to-end checks (`npm run e2e`: Playwright against `expo export -p web` output, served by
  the built hub on a fake lamp, one fresh hub per spec: scripts/hub-harness.mjs). `npm run perf:web`
  prints fps per screen (phone viewport, 4x CPU throttle, a program playing; target 45+); it is a
  check to run by hand, not a CI test. Web RoomLamps paint only while in the viewport and on the
  focused screen; the hub sends no `lamp` for frame-only changes while a program plays.
