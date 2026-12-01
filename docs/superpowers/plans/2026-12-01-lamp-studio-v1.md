# Lamp Studio v1 (app without the real-lamp protocol) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A complete, tested Lamp Studio iPhone app (simple Home, detailed Studio, built-in Claude assistant, Library, Settings) running against the demo lamp, ready for the protocol plan to plug in the real H8076 over Wi-Fi.

**Architecture:** Layered Expo app (see spec). Pure logic in `src/lib` behind contract stubs that already compile; each task replaces stub bodies test-first. UI tasks (Wave B) start after the library tasks (Wave A) are merged.

**Tech Stack:** Expo SDK 58, React Native 0.88, expo-router, TypeScript 6 strict, zod 4, zustand 5, @anthropic-ai/sdk, jest-expo 58 + @testing-library/react-native 14, Playwright (web e2e).

**Spec:** `docs/ARCHITECTURE.md` (including its "Addendum" section). The protocol (LAN/cloud/BLE transports, packets, discovery, full scene catalog) is a separate plan, written after `docs/research/PROTOCOL.md` lands.

## Global Constraints

- iOS only target, installed unsigned via Sideloadly + free Apple ID; no paid Apple capabilities, **no multicast entitlement**.
- The whole UI must also run on **web** (`npx expo export -p web`) with the demo lamp. Native-only modules behind `Platform.OS` checks or `.native.ts` / `.web.ts` files.
- No new npm dependencies without need (already allowed: see spec "Hard constraints"; plus `@testing-library/react-native`, `test-renderer` for tests). Sandbox installs: `EXPO_OFFLINE=1 npx expo install <pkg>`.
- Pure modules (`color`, `engine/*` except `player.ts`, `ai/schema`, `panels/panel`, `lamp/actions`, `lamp/preview`, `govee/packets`) must not import `react-native`.
- Core contracts (`color.ts`, `govee/types.ts`, `govee/profile.ts`, `engine/program.ts`, `lamp/actions.ts`, `panels/panel.ts`, `ai/schema.ts`, `store/types.ts`) and every stub's exported names/types: do not change shapes. If a change is unavoidable, stop and report.
- Lamp service rules: optimistic state first; transport errors go to `ConnectionStatus.error`, never thrown into UI handlers; manual controls stop a running program except brightness (and gradient).
- Player rules: static = render once at t=0; native = `lamp.playScene`/`lamp.setMusic`; animated fps = `min(program.fps ?? 10, settings.maxFps, transport.capabilities.maxFps)`; drop frames while a send is in flight; keep awake while playing; stop on background.
- H8076: 15 segments, index 0 = bottom; brightness 1-100; white 2000-9000 K; music modes 1 Energic, 2 Rhythm, 3 Bounce, 4 Hopping, 5 Strike, 6 Vibrate.
- Claude API: model `settings.aiModel` (default `claude-opus-5-5`), `client.beta.messages.parse` + `betaZodOutputFormat(AssistantTurnSchema)` in `output_config.format`, `output_config.effort = settings.aiEffort`, `betas: ['server-side-fallback-2026-07-01']`, `fallbacks: 'default'`, `max_tokens: 16000`, `cache_control` on the system prompt, no `thinking`, no `temperature`; check `stop_reason` (`refusal`, `max_tokens`); on a 400 schema rejection retry once without `output_config.format` and validate with zod. Verify SDK names against `/tmp/claude-0/bundled-skills/2.1.333/8d9f5960909883609a2521d969035788/claude-api/typescript/` before writing code.
- UX (owner has ADHD): one obvious action per area, big touch targets (min 44 pt), instant visual feedback, no walls of text, progressive disclosure. Use tokens from `src/constants/theme.ts` and the UI kit; no hardcoded colors in screens.
- **Feel and layout (owner, 2026-12-01: "buttery smooth ... that classy bounce that iOS has ... symmetry and alignment"):** `docs/DESIGN.md` is binding for every UI task: UI-thread motion (Reanimated 4 + gesture-handler 3, never `PanResponder`), the `Motion` springs, `PressableScale` on every tappable, native bounce/large titles/tabs/sheets, haptics through one helper, 4-pt `Spacing` tokens only, a 16/20 pt gutter as the one leading edge, symmetric grids, `borderCurve: 'continuous'`, tabular numbers on live values. Reviewers check its checklist.
- **Red (owner, 2026-12-01: "I love red"):** the accent is red (`#FF3040`), the AI accent coral (`#FF7A5C`); a featured Red collection of built-in programs leads Home.
- **Flash safety (controller ruling, 2026-12-01):** the lamp and the on-screen preview never flash more than 3 times in any 1 s (WCAG 2.3.1). Metric in `src/lib/engine/flash.ts`: per-channel whole-lamp level (mean over segments of channel/255 x frame brightness/100); a swing is a monotonic run of at least 0.25 between reversals; at most 6 swings per channel in any 1 s. Single effects stay at 2 flashes/s or less by construction (renderer), compositions are held by a frame limiter in the player (Task 18), sequences run output steps at least 250 ms apart (Task 4), and a turn's lamp calls start at least 250 ms apart (Task 18).
- Tests live next to modules as `*.test.ts(x)`. RNTL 14 `render`, `fireEvent.*`, `renderHook`, `act` are async: always `await` them. `npm run typecheck` and `npm test` must pass.
- Each task works in its own git worktree/branch, touches only the files its **Files** block lists, and commits only those files.

## Review Focus

1. **Lamp drops off Wi-Fi mid-use** (transport calls reject or hang): every control still updates the UI instantly, a short error shows, nothing throws into handlers, the next successful call clears the error. Pinned in Task 4.
2. **Fast slider drags and repeated taps** (dozens of commands per second): no unbounded queue of transport calls; the lamp ends on the last value. Pinned in Task 4.
3. **Valid-but-nonsense AI output** (unknown programId, kelvin 50000, brightness 500, 40 segment colors, unknown color names, deleting a built-in): each action is clamped or reported on its own and the rest still run. Pinned in Tasks 5 and 8.
4. **Data from another app version** (persisted or imported: missing new fields, extra fields, wrong types): loads with defaults; a bad import changes nothing. Pinned in Task 3.
5. **App backgrounded or phone locked during an animation**: player stops, keep-awake released, no burst of queued frames on return. Pinned in Task 6.
6. **Busy JS thread during a drag** (player ticking at 10 fps + an AI reply landing while a slider, the colour wheel or the segment painter is dragged): the thumb keeps tracking the finger every frame (UI-thread gestures), `onChange` stays throttled to 50 ms, the lamp ends on the exact release value. Pinned in Task 16.

---

## Wave A: library (Tasks 2-10 are independent; run in parallel worktrees)

### Task 1: Contracts and test tooling (controller, done before dispatch)

**Files:** stubs in `src/lib/**` (see Interfaces of Tasks 3-8), `src/lib/notImplemented.ts`, `jest.setup.ts`, `package.json` (jest `setupFiles`, `moduleNameMapper` for `@/`), `tsconfig.json` (`types: ["jest"]`), `docs/ARCHITECTURE.md` addendum.

- [x] Stubs compile: `npx tsc --noEmit` → exit 0, no output.
- [x] RNTL 14 works under jest-expo (probe test passed, then removed).
- [x] Commit on branch `v1-app`: `chore: contract stubs, test tooling, v1 plan`.
- [x] Before Wave B: add placeholder screens `src/app/(tabs)/{studio,ai,library,settings}.tsx` (one `Screen` with the title) and commit `chore: placeholder tab screens`.

### Task 2: Characterization tests for existing pure modules

**Files:**
- Test: `src/lib/color.test.ts`, `src/lib/lamp/actions.test.ts`, `src/lib/panels/panel.test.ts`, `src/lib/engine/program.test.ts`, `src/lib/ai/schema.test.ts`
- Modify (only to fix a bug a test exposes): `src/lib/color.ts`, `src/lib/lamp/actions.ts`

**Interfaces:**
- Consumes: existing exports of `color.ts`, `actions.ts`, `panel.ts`, `program.ts`, `ai/schema.ts`.
- Produces: nothing new.

- [ ] **Step 1: Write the tests**

```ts
// color.test.ts
expect(parseHex('#ff8800')).toEqual({ r: 255, g: 136, b: 0 });
expect(parseHex('#f80')).toEqual({ r: 255, g: 136, b: 0 });
expect(parseHex('nope')).toBeNull();
expect(toHex({ r: 255, g: 136, b: 0 })).toBe('#ff8800'); // toHex(parseHex(x)) round-trips lowercase
expect(hsvToRgb(rgbToHsv(c))).toEqual(c);                // for 20 fixed sample colors
expect(kelvinToRgb(6600)).toEqual({ r: 255, g: 255, b: 255 }); // within ±3 per channel
expect(kelvinToRgb(2000).r).toBe(255); expect(kelvinToRgb(2000).b).toBeLessThan(60);
expect(parseColorValue('kelvin:2700')).toEqual({ rgb: kelvinToRgb(2700), kelvin: 2700 });
expect(parseColorValue('k2700')?.kelvin).toBe(2700);
expect(parseColorValue('warmwhite')?.kelvin).not.toBeNull();
expect(parseColorValue('red')).toEqual({ rgb: { r: 255, g: 0, b: 0 }, kelvin: null });
expect(parseColorValue('#00ff00')?.rgb).toEqual({ r: 0, g: 255, b: 0 });
expect(parseColorValue('banana')).toBeNull();
expect(mix(BLACK, WHITE, 0.5)).toEqual({ r: 128, g: 128, b: 128 }); // rounding: Math.round
// actions.test.ts: every PrimitiveAction kind and a nested sequence parse with ActionSchema;
// describeAction returns a non-empty string for each; FavoriteSchema rejects a missing action.
// panel.test.ts: one PanelSpec using every widget type parses; unknown widget type fails.
// program.test.ts: one ProgramSpec per EFFECT_TYPES entry parses; a native scene and a native music program parse.
// schema.test.ts:
const fmt = betaZodOutputFormat(AssistantTurnSchema); // import per the claude-api skill docs
const json = JSON.stringify(fmt.schema ?? fmt);
expect(json).not.toMatch(/"\$ref"|"oneOf"|"minimum"|"maximum"|"minLength"|"pattern"/);
expect(json.length).toBeLessThan(60_000);
// an AssistantTurn with one action of each AssistantAction type parses.
```

- [ ] **Step 2: Run** `npx jest src/lib/color.test.ts src/lib/lamp src/lib/panels src/lib/engine/program.test.ts src/lib/ai/schema.test.ts`
Expected: PASS, except any test exposing a real bug (record each in the report).
- [ ] **Step 3: Fix each exposed bug test-first** (the failing test is the RED). If the schema-conversion test fails because of a construct in a contract schema, do NOT change the schema: report it as DONE_WITH_CONCERNS with the offending path.
- [ ] **Step 4: Run** the same command. Expected: PASS. Then `npx tsc --noEmit` → exit 0.
- [ ] **Step 5: Commit** `test: characterize color, actions, panels, program and AI schemas`

### Task 3: ids, persisted store, secrets, store hooks

**Files:**
- Modify: `src/lib/ids.ts`, `src/lib/store/store.ts`, `src/lib/store/secrets.ts`
- Create: `src/hooks/useSecret.ts`, `src/hooks/useStoreHydrated.ts`
- Test: `src/lib/ids.test.ts`, `src/lib/store/store.test.ts`, `src/lib/store/secrets.test.ts`, `src/hooks/useSecret.test.tsx`

**Interfaces:**
- Consumes: `store/types.ts` (AppData, DEFAULT_SETTINGS, DEFAULT_CONNECTION), schemas (`LightProgramSchema`, `PanelSchema`, `FavoriteSchema`) for import validation.
- Produces (exact, already in the stubs): `newId(prefix)`; `useAppStore`, `AppActions`, `AppStore`, `INITIAL_DATA`, `MAX_CHAT_MESSAGES = 200`, `MAX_RECENT_COLORS = 12`, `isStoreHydrated()`, `onStoreHydrated(fn)`; `getSecret`, `setSecret`, `onSecretChange`, `SecretName`; new hooks `useSecret(name: SecretName): { value: string | null; loading: boolean; save(v: string | null): Promise<void> }` and `useStoreHydrated(): boolean`.

- [ ] **Step 1: Write failing tests**

```ts
// ids.test.ts
expect(newId('prog')).toMatch(/^prog-[0-9a-z]{8,}$/);
expect(new Set(Array.from({ length: 2000 }, () => newId('x'))).size).toBe(2000);
// store.test.ts (reset between tests: useAppStore.setState(INITIAL_DATA) and AsyncStorage.clear())
'addProgram upserts by id'            // add p1, add {...p1, name:'B'} -> programs.length 1, name 'B'
'updateProgram patches and stamps updatedAt'  // patch keeps id even if patch.id differs
'deleteProgram removes only that id'
// same three behaviors for panels, favorites, ideas
'appendChat keeps the last 200'       // append 205 -> length 200, first is message #6
'addRecentColor is most-recent-first, lowercase, unique, max 12'
'setSettings merges' ; 'setConnection merges'
'exportData -> importData round-trips programs, panels, favorites, ideas, settings'
'importData accepts a bare AppData object'
'importData("{oops") -> { ok:false, error:"That is not valid JSON." } and state unchanged'
'importData("{}") -> { ok:false, error:"No Lamp Studio data found in that file." } and state unchanged'
'importData skips invalid items and keeps valid ones'
'persists to AsyncStorage under "lamp-studio"'          // after an action, JSON at that key contains the program
'rehydrate fills new settings fields with defaults'     // stored settings missing maxFps -> 10 after rehydrate
'rehydrate tolerates wrong types'                       // stored programs:"x" -> programs [] (no crash)
'isStoreHydrated true after rehydrate; onStoreHydrated fires'
// secrets.test.ts (expo-secure-store is mocked in jest.setup.ts)
'set then get returns the trimmed value'; 'set null deletes'; 'set "  " deletes'
'uses key "lampstudio.anthropicApiKey" in SecureStore'
'onSecretChange is called with the name; unsubscribe stops calls'
'getSecret resolves null when SecureStore throws'
// useSecret.test.tsx (renderHook)
'loads the value, then save() updates it and value re-renders'
```

- [ ] **Step 2: Run** `npx jest src/lib/ids.test.ts src/lib/store src/hooks/useSecret.test.tsx`
Expected: FAIL with "Not implemented yet: ..." (and missing hook module).
- [ ] **Step 3: Implement.** `newId`: prefix + "-" + base36(Date.now()) + 2-char counter + 5 random base36 chars. Store: zustand `persist` with `name: 'lamp-studio'`, `version: 1`, `createJSONStorage(() => AsyncStorage)`, `partialize` to AppData only, `merge` that sanitizes each persisted field (arrays must be arrays, settings/connection merged over defaults). Hydration helpers wrap `useAppStore.persist.hasHydrated()` / `onFinishHydration`. `importData` validates items with the schemas and applies all changes in one `set` only after validation. Secrets: key prefix `lampstudio.`, SecureStore on native, `localStorage` on web, in-memory cache, listeners.
- [ ] **Step 4: Run** the Step 2 command. Expected: PASS, output pristine. Then `npx tsc --noEmit` → exit 0.
- [ ] **Step 5: Commit** `feat(store): persisted app store, secrets and store hooks`

### Task 4: Demo transport, lamp service, connection, lamp hooks

**Files:**
- Modify: `src/lib/govee/demo.ts`, `src/lib/lamp/service.ts`, `src/lib/lamp/connection.ts`
- Create: `src/hooks/useLamp.ts`
- Test: `src/lib/govee/demo.test.ts`, `src/lib/lamp/service.test.ts`, `src/lib/lamp/connection.test.ts`, `src/hooks/useLamp.test.tsx`

**Interfaces:**
- Consumes: `govee/types.ts`, `profile.ts` (`H8076_PROFILE`), `color.ts` (`parseColorValue`, `kelvinToRgb`, `equalRGB`, `clamp`), `lamp/actions.ts` (`Action`), store state reads (`useAppStore.getState().connection/.settings`, works with the Task 3 stub or real store), `getSecret`.
- Produces (exact, in stubs): `createDemoTransport({latencyMs})` → `DemoTransport` (with `log`), `DEMO_CAPABILITIES`; `lamp`, `createLampService(profile)`, `LampService` (incl. `setStatus`), `ConnectionStatus`, `INITIAL_LAMP_STATE`, `INITIAL_STATUS`, `ProgramRunner`, `registerProgramRunner`, `groupSegmentColors`; `registerTransportFactory`, `hasTransportFactory`, `describeTransport`, `connectLamp`, `disconnectLamp`, `AUTO_ORDER`, `TransportFactory`. New hooks: `useLampState(svc: LampService = lamp): LampState`, `useConnectionStatus(svc: LampService = lamp): ConnectionStatus` (both `useSyncExternalStore`).

- [ ] **Step 1: Write failing tests** (use `createLampService()` + `createDemoTransport({ latencyMs: 0 })`, or a fake transport built from the demo with overridden methods)

```ts
// demo.test.ts
'connect/isConnected/disconnect'; 'color() sets all 15 segments and queryState returns them'
'segmentColors applies groups and ignores out-of-range indexes'; 'white(2700) sets kelvin and clears color'
'log records commands, capped at 500'
// service.test.ts
'setColor updates state before the transport resolves'        // assert inside a never-resolving transport.color
'setColor with no transport: state updated, status.error "No lamp connected.", no throw'
'transport rejection -> status.error = message, no throw; next success clears error'   // Review Focus 1
'setBrightness clamps to 1..100'; 'setWhite clamps to 2000..9000'
'setColor while off calls power(true) first'                   // demo log: ['power', 'color']
'manual controls stop a running program; brightness and gradient do not' // fake ProgramRunner via registerProgramRunner
'50 rapid setBrightness calls -> at most 3 transport.brightness calls, last value wins, state is last value' // Review Focus 2 (slow fake transport, latency 30 ms)
'setSegments merges nulls with current segments and groups equal colors'
'groupSegmentColors([red, red, null, blue]) -> [{segments:[0,1],rgb:red},{segments:[3],rgb:blue}]'
'sendFrame uses transport.frame when frameStreaming'
'sendFrame without streaming: uniform frame -> color(); uniform + kelvin -> white(); else only changed segments'
'sendFrame never throws and keeps going after a transport error'
'run(sequence) runs steps in order, honours repeat (clamped 1..100) and wait (clamped 0..60000)'
'a newer sequence supersedes a running one'
'run({kind:"color", color:"banana"}) -> status.error mentions "banana", no throw'          // Review Focus 3
'run({kind:"segments", colors:[...40 entries]}) uses only the first 15'                  // Review Focus 3
'run(runProgram) calls the registered runner with params as an object'
'setTransport disconnects the previous transport, sets status connected + detail, then refresh() merges queryState'
// connection.test.ts
'auto: lan factory returns null, cloud not registered -> demo connected; detail "Demo lamp (not your real lamp)"'
'auto: lan factory throws -> next kinds tried; if all fail status.error is the last error'
'specific preference "lan" tries only lan'
'concurrent connectLamp() calls share one attempt'        // factory called once
'connectLamp never rejects'; 'demo is registered when the module loads'
'describeTransport("lan", {ip:"192.168.1.42",...}) -> "192.168.1.42 over Wi-Fi"'
// useLamp.test.tsx
'useLampState re-renders on state change'; 'useConnectionStatus re-renders on status change'
```

- [ ] **Step 2: Run** `npx jest src/lib/govee/demo.test.ts src/lib/lamp src/hooks/useLamp.test.tsx`
Expected: FAIL with "Not implemented yet: ...".
- [ ] **Step 3: Implement.** Service: a class with listeners; `call(kind, fn)` coalesces per command kind (`brightness`, `color`, `white`, `segments`, `power`, `scene`, `music`, `gradient`, `segmentBrightness`): while one call of a kind is in flight, keep only the latest pending call and run it when the first settles. `sendFrame` keeps `lastFrame` for diffing and bypasses coalescing (the player already drops frames). Connection: `Map<TransportKind, TransportFactory>`, the `'demo'` factory registered at module load (`createDemoTransport()`), shared in-flight promise, `lamp.setStatus({connecting:true})` while trying; on total failure `await lamp.setTransport(null)` then status `{connected:false, connecting:false, error}`. Demo: in-memory state per the stub docs, default latency 40 ms.
- [ ] **Step 4: Run** the Step 2 command. Expected: PASS, output pristine. Then `npx tsc --noEmit` → exit 0.
- [ ] **Step 5: Commit** `feat(lamp): demo lamp, lamp service, connection and lamp hooks`

### Task 5: Renderer, normalizer, built-in programs

**Files:**
- Modify: `src/lib/engine/render.ts`, `src/lib/engine/normalize.ts`, `src/lib/engine/builtins.ts`
- Test: `src/lib/engine/render.test.ts`, `src/lib/engine/normalize.test.ts`, `src/lib/engine/builtins.test.ts`

**Interfaces:**
- Consumes: `program.ts` (schemas/types, `EFFECT_TYPES`), `color.ts`, `H8076_PROFILE.segments` (15) for index limits in the normalizer.
- Produces (exact): `renderFrame(program, tMs, params, segmentCount): Frame`; `normalizeProgram(input): { program; warnings }`; `defaultParamValues(program)`; `BUILTIN_PROGRAMS: LightProgram[]`; `findBuiltin(id)`.

- [ ] **Step 1: Write failing tests**

```ts
// render.test.ts — helper valid(frame): colors.length === 15 and every channel is an integer 0..255
for (const effect of EFFECT_TYPES) test(`${effect} renders 15 valid colors at t=0, 777, 123456`, ...)
'deterministic: same inputs -> deep-equal frames (sparkle, fire, aurora with seed)'
'speed 0 freezes: frame(t=0) equals frame(t=5000) for gradient, rainbow, wave, chase'
'solid fills colors[0]'; 'solid "kelvin:2700" -> every segment kelvinToRgb(2700) and frame.kelvin === 2700'
'non-uniform frames have kelvin null'
'gradient: segment 0 = first color, segment 14 = last color (speed 0)'
'segments effect: colors[i] -> segment i; "" and "off" -> black'
'keyframes: at t = at * durationMs the layer shows that keyframe (durationMs default 10000)'
'colorCycle: at t=0 shows colors[0]; at durationMs/2 with 2 colors shows colors[1]'
'"$key" color and number params resolve from params; missing param falls back to its default'
'layer.segments limits coverage; uncovered segments stay black (or the layer below)'
'opacity 0 layer changes nothing; blend add clamps at 255; multiply by white is identity; max takes channel max'
'brightness: program.brightness 40 -> frame.brightness 40; unset -> 100; "$b" resolves'
'speed 50 ≈ one cycle every 4 s: rainbow frame(t) equals frame(t + 4000)'
// normalize.test.ts
'never throws for null, 42, "x", [], {} -> default program + warning'
'unknown effect -> "solid" + warning'; 'unparseable color dropped + warning; "$key" of a color param kept'
'speed/intensity/opacity clamped 0..100; brightness 1..100; fps 1..30; durationMs 500..600000'
'layer segment indexes outside 0..14 removed'
'kind "native" without native -> "static" + warning'; 'effect "keyframes" without keyframes -> "colorCycle" + warning'
'param default coerced to its type; min > max swapped'
'kelvin 50000 in a color "kelvin:50000" clamped to 9000'                       // Review Focus 3
'a valid program passes through unchanged with no warnings'
'defaultParamValues maps key -> default'
// builtins.test.ts
'at least 12 programs, ids unique and start with "builtin-"'
'every builtin: normalizeProgram returns no warnings and renderFrame is valid at t=0 and t=1234'
'covers every effect except "segments" and "keyframes" at least once, plus one native scene and one native music program'
'findBuiltin("builtin-…") returns it; unknown -> undefined'
```

- [ ] **Step 2: Run** `npx jest src/lib/engine/render.test.ts src/lib/engine/normalize.test.ts src/lib/engine/builtins.test.ts`
Expected: FAIL with "Not implemented yet: ...".
- [ ] **Step 3: Implement.** Pure functions, no `react-native` import, no `Math.random`/`Date` (seeded PRNG, e.g. mulberry32 keyed by seed + time bucket + segment). Speed mapping: `cycleMs = 4000 * 50 / speed` (speed 0 = frozen). Effects follow the descriptions in `EffectTypeSchema`. Layers composite bottom-first with `opacity` and `blend`. Builtins: friendly names + one emoji each (e.g. Warm Evening, Rainbow Flow, Sunset Gradient, Ocean Wave, Campfire, Aurora Night, Starry Sparkle, Party Chase, Meteor Shower, Calm Breathe, Color Drift, Police Strobe is NOT allowed: keep strobe gentle, max speed 30), `createdBy: 'builtin'`.
- [ ] **Step 4: Run** the Step 2 command. Expected: PASS. Then `npx tsc --noEmit` → exit 0.
- [ ] **Step 5: Commit** `feat(engine): renderer, normalizer and built-in programs`

### Task 6: Player, preview colors, player hooks

**Files:**
- Modify: `src/lib/engine/player.ts`, `src/lib/lamp/preview.ts`
- Create: `src/hooks/usePlayer.ts`
- Test: `src/lib/engine/player.test.ts`, `src/lib/lamp/preview.test.ts`, `src/hooks/usePlayer.test.tsx`

**Interfaces:**
- Consumes: `PlayerDeps`/`Player`/`PlayerState`/`IDLE_PLAYER_STATE` (stub), `LampService` type, `registerProgramRunner`, `useAppStore` (programs, settings.maxFps), `findBuiltin`, `renderFrame`, `defaultParamValues`, `expo-keep-awake` (`activateKeepAwakeAsync`/`deactivateKeepAwake`, tag `'lamp-player'`), `AppState`.
- Produces (exact): `createPlayer(deps)`, `player`, `findProgram(id)` (store programs first, then builtins); `previewColorsFromState(state, segmentCount)`; hooks `usePlayerState(p: Player = player): PlayerState` and `usePreviewFrame(opts?: { lamp?: Pick<LampService,'getState'|'subscribe'|'profile'>; player?: Player }): { colors: RGB[]; brightness: number; on: boolean }`.

- [ ] **Step 1: Write failing tests** (fake deps: recording lamp, fake clock, manual interval driver)

```ts
'static: renders once at t=0, sends one frame, state {programId, playing:false}'
'native scene -> lamp.playScene({code,name}); native music -> lamp.setMusic with parsed rgb'
'animated: fps = min(program.fps ?? 10, maxFps, transport maxFps); interval ms = round(1000/fps)'
'animated: each tick emits onFrame; sends only when the previous send resolved (dropped otherwise)'
'frames keep the lamp brightness when program.brightness is unset'
'setParam on animated changes later frames; on static re-renders and re-sends immediately'
'stop(): clears interval, keepAwake(false), state IDLE; play() while playing replaces the program'
'keepAwake(true) while animated playing'
'background -> stop, keepAwake(false), no frames sent after; returning does not replay missed ticks' // Review Focus 5
'runner.isPlaying() true for an active static/native/animated program until stop()'
'findProgram prefers a store program over a builtin with the same id'
// preview.test.ts
'off -> 15 black'; 'segments known -> those (nulls filled with color)'; 'kelvin -> kelvinToRgb'; 'scene/music -> hint palette'
// usePlayer.test.tsx
'usePlayerState re-renders on play/stop'
'usePreviewFrame: player frames while a program is active, else lamp state colors'
```

- [ ] **Step 2: Run** `npx jest src/lib/engine/player.test.ts src/lib/lamp/preview.test.ts src/hooks/usePlayer.test.tsx`
Expected: FAIL with "Not implemented yet: ...".
- [ ] **Step 3: Implement** `createPlayer` per the stub docs; the `player` singleton wires real deps (`lamp`, store maxFps, `renderFrame`, `defaultParamValues`, `Date.now`, global timers, keep-awake, `AppState.addEventListener('change', s => s !== 'active' && fn())`) and registers the runner (`play` looks up `findProgram(id)`, unknown id -> `lamp.setStatus({ error: 'Program not found.' })`). `previewColorsFromState` is pure.
- [ ] **Step 4: Run** the Step 2 command. Expected: PASS. Then `npx tsc --noEmit` → exit 0.
- [ ] **Step 5: Commit** `feat(engine): program player, preview colors and player hooks`

### Task 7: AI client, prompts, snapshot, assistant call

**Files:**
- Modify: `src/lib/ai/client.ts`, `src/lib/ai/prompt.ts`, `src/lib/ai/snapshot.ts`, `src/lib/ai/assistant.ts`
- Test: `src/lib/ai/prompt.test.ts`, `src/lib/ai/snapshot.test.ts`, `src/lib/ai/assistant.test.ts`

**Interfaces:**
- Consumes: `AssistantTurnSchema`, `SCENE_CATALOG`, `H8076_PROFILE`, `EFFECT_TYPES`, `BUILTIN_PROGRAMS` (empty stub until Task 5 merges; the snapshot must handle any list), `lamp` getters, `player.getState()`, `useAppStore.getState()`.
- Produces (exact): `createClient(apiKey)`; `buildSystemPrompt()`; `buildStateNote(snapshot)`; `buildSnapshot()`, `AppSnapshot`; `askAssistant(input)`, `AskAssistantInput`, `AssistantError`, `AssistantErrorCode`.

- [ ] **Step 1: Write failing tests** (fake client: an object with `beta.messages.parse` / `beta.messages.create` jest functions)

```ts
// prompt.test.ts
'system prompt is identical across calls and has no date/time'
'mentions 15 segments with index 0 at the bottom, 2000 and 9000 K, every music mode name'
'lists every EFFECT_TYPES name, every SCENE_CATALOG name with its code, every AssistantAction type'
'is under 40000 characters'
'state note includes on/off, brightness, color hex or kelvin, connection kind, local time, and every program/panel/favorite id'
'state note caps lists at 60 programs and says how many were left out'
// snapshot.test.ts (stubs give initial lamp/player state; seed programs with useAppStore.setState)
'buildSnapshot reflects lamp state, status, player state and store items; marks builtins builtin:true'
// assistant.test.ts
'request: model, max_tokens 16000, output_config {effort, format}, betas include server-side-fallback-2026-07-01, fallbacks "default", system has cache_control, no thinking/temperature'
'messages: last 20 history messages (errors skipped), alternating roles starting with user, final user message = state note + "\n\n" + userText'
'returns parsed_output on success'
'stop_reason "refusal" -> AssistantError code refusal'; 'stop_reason "max_tokens" -> code max_tokens'
'400 schema rejection -> retries once without output_config.format, parses JSON text with zod'
'retry text that does not validate -> code invalid_output'
'AuthenticationError -> code auth with message mentioning Settings'; 'RateLimitError -> rate_limited'
'529/overloaded -> overloaded'; 'APIConnectionError -> network'; 'aborted signal -> cancelled'
```

- [ ] **Step 2: Run** `npx jest src/lib/ai/prompt.test.ts src/lib/ai/snapshot.test.ts src/lib/ai/assistant.test.ts`
Expected: FAIL with "Not implemented yet: ...".
- [ ] **Step 3: Implement.** Read the claude-api skill TypeScript docs first (path in Global Constraints) and use only names documented there. The system prompt teaches: the lamp, the Light Program DSL (when static vs animated vs native), panels (sections → widgets → actions), when to use each AssistantAction (quick change → applyNow; anything reusable/animated → saveProgram with runNow; "make me controls/a remote" → savePanel; "save this" → saveFavorite; needs new app code → fileIdea; delete requests → deleteItem with an id from the state note), reply style (1-3 sentences, no markdown tables, ≤ 3 suggestions), and photosensitivity care (strobe gently, never above speed 30).
- [ ] **Step 4: Run** the Step 2 command. Expected: PASS. Then `npx tsc --noEmit` → exit 0.
- [ ] **Step 5: Commit** `feat(ai): system prompt, state snapshot and Claude assistant call`

### Task 8: AI executor, chat controller, GitHub ideas, chat hook

**Files:**
- Modify: `src/lib/ai/executor.ts`, `src/lib/ai/chat.ts`, `src/lib/ideas/github.ts`
- Create: `src/hooks/useChat.ts`
- Test: `src/lib/ai/executor.test.ts`, `src/lib/ai/chat.test.ts`, `src/lib/ideas/github.test.ts`, `src/hooks/useChat.test.tsx`

**Interfaces:**
- Consumes: `ExecutorDeps`, `ChatDeps`, `ChatController`, `ChatStatus`, `IDLE_CHAT_STATUS` (stubs), `AssistantTurn`, `AssistantError` (stub class, real), `ChatActionResult` (incl. `autoOpen`), `AppStore` type.
- Produces (exact): `executeAssistantTurn(turn, deps?)`; `createChat(deps)`, `chat`; `createGithubIssue(idea, target)`; hook `useChatStatus(c: ChatController = chat): ChatStatus`.

- [ ] **Step 1: Write failing tests** (fake deps: in-memory store object implementing the AppStore actions used, recording lamp/player, `newId` counter, fixed `now`)

```ts
// executor.test.ts
'applyNow -> lamp.run(action); result {type, label, ok:true}'
'saveProgram -> normalized, id newId("prog"), createdBy "ai", saved; runNow plays it; label "Saved program <name>"; refId'
'saveProgram with replacesProgramId of a user program keeps that id'
'saveProgram with replacesProgramId of a builtin saves a copy with a new id'
'savePanel -> newId("panel") saved; openNow -> autoOpen true; replacesPanelId reused when it exists'
'saveFavorite -> newId("fav") saved with createdAt'
'fileIdea -> idea {status:"new", source:"ai"}'
'deleteItem program/panel/favorite by id; builtin -> ok:false "Built-in programs can\'t be deleted."; unknown id -> ok:false "Not found."'  // Review Focus 3
'one failing action does not stop the next ones'                                                          // Review Focus 3
// chat.test.ts
'send appends the user message, then the assistant reply with action results and ≤ 3 suggestions'
'no API key -> status.error {code:"no_key"}, no assistant message, ask not called'
'AssistantError -> assistant message {text: friendly message, error: code} and status.error'
'cancel() aborts: no assistant message, status idle'
'send while busy is ignored'; 'blank text ignored'
'history passed to ask excludes the new user message and error messages'
// github.test.ts (fake fetch)
'POSTs https://api.github.com/repos/o/r/issues with Bearer token, X-GitHub-Api-Version 2022-11-28, title and body; resolves html_url'
'401 -> "GitHub token was rejected."; 404 -> "Repository not found (check owner/repo and token access)."; network -> "Could not reach GitHub."'
// useChat.test.tsx
'useChatStatus re-renders when busy flips'
```

- [ ] **Step 2: Run** `npx jest src/lib/ai/executor.test.ts src/lib/ai/chat.test.ts src/lib/ideas src/hooks/useChat.test.tsx`
Expected: FAIL with "Not implemented yet: ...".
- [ ] **Step 3: Implement.** Default deps use the singletons (`lamp`, `useAppStore.getState`, `player`, `normalizeProgram`, `newId`, `Date.now`; chat: `getSecret('anthropicApiKey')`, `askAssistant`, `executeAssistantTurn`, `buildSnapshot`), resolved lazily inside the functions. Friendly no-key message: "Add your Claude API key in Settings to use the assistant."
- [ ] **Step 4: Run** the Step 2 command. Expected: PASS. Then `npx tsc --noEmit` → exit 0.
- [ ] **Step 5: Commit** `feat(ai): action executor, chat controller and GitHub ideas`

### Task 9: UI component library

**Files:**
- Create: `src/components/ui/SegmentedControl.tsx`, `ListRow.tsx`, `SwitchRow.tsx`, `TextField.tsx`, `EmptyState.tsx`, `Sheet.tsx`; `src/components/lamp/LampPreview.tsx`, `SegmentPainter.tsx`, `ConnectionBanner.tsx`; `src/components/color/Slider.tsx`, `ColorWheel.tsx`, `Swatches.tsx`, `palettes.ts`, `geometry.ts`
- Modify: `src/components/ui/index.ts` (export the new kit components)
- Test: one `*.test.tsx` per component file, `src/components/color/geometry.test.ts`

**Interfaces:**
- Consumes: theme tokens, existing kit (`AppText`, `Button`, `Card`, `Chip`, `tapHaptic`), `RGB`/`toHex`/`hsvToRgb`/`rgbToHsv`, `ConnectionStatus` type.
- Produces (exact props; every component accepts `testID?: string`):
  - `SegmentedControl<T extends string>({ options: { value: T; label: string; icon?: string }[]; value: T; onChange(v: T): void })` — option testIDs `${testID}-${value}`.
  - `ListRow({ title; subtitle?; icon?: string; right?: ReactNode; onPress?(); onLongPress?(); destructive?: boolean })`
  - `SwitchRow({ title; subtitle?; value: boolean; onValueChange(v: boolean): void })`
  - `TextField({ label?; value; onChangeText(t: string): void; placeholder?; secure?: boolean; multiline?: boolean; autoCapitalize?: 'none'|'sentences'; keyboardType?: 'default'|'numeric'|'url' })`
  - `EmptyState({ emoji: string; title: string; body?: string; action?: { label: string; onPress(): void } })`
  - `Sheet({ visible: boolean; onClose(): void; title?: string; children })` (RN `Modal`, slide up, dark overlay)
  - `LampPreview({ colors: RGB[]; brightness: number; on: boolean; size?: 'sm'|'md'|'lg'; onSegmentPress?(i: number): void; selected?: number[] })` — vertical, segment 0 at the BOTTOM, segment testIDs `${testID ?? 'lamp-preview'}-seg-${i}`, each with `accessibilityLabel` "Segment i+1, #rrggbb".
  - `SegmentPainter({ value: RGB[]; brush: RGB; onChange(next: RGB[]): void; onChangeEnd?(next: RGB[]): void; height?: number })` — tap or drag paints touched segments; segment testIDs `${testID ?? 'painter'}-seg-${i}`.
  - `ConnectionBanner({ status: ConnectionStatus; onPress(): void })` — testID `connection-banner`; hidden when connected to lan/cloud/ble without error; "Demo lamp · tap to connect your lamp" for demo; "Connecting…"; or the error.
  - `Slider({ value; min; max; step?; onChange(v: number): void; onChangeEnd?(v: number): void; trackColors?: string[]; label?: string; formatValue?(v: number): string; disabled?: boolean })` — `accessibilityRole="adjustable"`, increment/decrement accessibility actions move by `step` (default 1) and fire both callbacks.
  - `ColorWheel({ value: RGB; onChange(rgb: RGB): void; onChangeEnd?(rgb: RGB): void; size?: number })` — hue by angle, saturation by radius, value 1 (react-native-svg).
  - `Swatches({ colors: string[]; selected?: string | null; onSelect(hex: string): void; size?: number })` — swatch testIDs `${testID ?? 'swatch'}-${hex}`.
  - `palettes.ts`: `QUICK_COLORS: string[]` (12 hex, includes warm white `#ffb547`), `WHITE_PRESETS = [2200, 2700, 4000, 5500, 6500]`, `KELVIN_TRACK: string[]`.
  - `geometry.ts` (pure): `pointToColor(x, y, size): RGB | null` (null outside the wheel), `colorToPoint(rgb, size): { x; y }`, `segmentAt(y, height, count): number` (y from top; returns 0 for the bottom segment).

- [ ] **Step 1: Write failing tests**

```ts
// geometry.test.ts
expect(pointToColor(size/2, size/2, size)).toEqual({ r: 255, g: 255, b: 255 }); // center = white
expect(pointToColor(size, size/2, size)).toEqual({ r: 255, g: 0, b: 0 });       // 0° on the right = red
expect(pointToColor(0, 0, size)).toBeNull();
'colorToPoint(pointToColor(p)) ≈ p for 10 points inside'
expect(segmentAt(height - 1, height, 15)).toBe(0); expect(segmentAt(0, height, 15)).toBe(14);
// component tests (RNTL)
'SegmentedControl: pressing an option calls onChange(value); selected option has accessibilityState.selected'
'LampPreview: renders 15 segments; segment 0 is last in render order (bottom); press calls onSegmentPress(i)'
'LampPreview off: segments are dimmed (opacity < 0.3)'
'SegmentPainter: pressing segment 3 calls onChange with segment 3 = brush and the rest unchanged'
'ConnectionBanner: demo text; connecting text; error text; hidden when lan connected'
'Slider: accessibility increment calls onChange(value+step) and onChangeEnd; clamps to max; shows formatValue'
'Swatches: press calls onSelect(hex); selected swatch has accessibilityState.selected'
'SwitchRow toggles; TextField secure hides text and calls onChangeText; EmptyState action fires; ListRow press/long-press'
'Sheet: renders children when visible, calls onClose from the close button'
```

- [ ] **Step 2: Run** `npx jest src/components`
Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** with React Native primitives, `react-native-svg`, `expo-linear-gradient`, `PanResponder` (works on web and iOS). Styling from tokens; glows via the lamp's average color. No screen logic, no lamp/store imports.
- [ ] **Step 4: Run** `npx jest src/components`. Expected: PASS, no act() warnings. Then `npx tsc --noEmit` → exit 0.
- [ ] **Step 5: Commit** `feat(ui): component library for lamp, color and settings controls`

### Task 10: Tooling: web e2e harness, app config, icon, CI and iOS build, install guide

**Files:**
- Create: `scripts/e2e.mjs`, `scripts/serve-web.mjs`, `scripts/make-icon.mjs`, `e2e/smoke.e2e.mjs`, `.github/workflows/ci.yml`, `.github/workflows/ios.yml`, `docs/INSTALL.md`, `README.md`
- Modify: `app.json`, `package.json` (scripts only: `web:build`, `e2e`), `.gitignore` (`dist-web/`, `e2e/screenshots/`), `assets/images/icon.png`, `assets/images/splash-icon.png`, `assets/images/favicon.png`

**Interfaces:**
- Produces: `npm run web:build` = `expo export -p web --output-dir dist-web`; `npm run e2e` = `node scripts/e2e.mjs` which serves `dist-web` (SPA fallback, free port), runs every `e2e/*.e2e.mjs` (default export `async (t) => {}` with `t = { page, baseUrl, goto(path), expectVisible(testIdOrText), screenshot(name), step(name, fn) }`), fails on any `pageerror` or `console.error`, saves screenshots to `e2e/screenshots/` at 393x852 (iPhone), prints a summary and exits 1 on failure. `--no-build` skips the export.
- app.json: name `Lamp Studio`, slug `lamp-studio`, scheme `lampstudio`, `userInterfaceStyle: "dark"`, `ios.bundleIdentifier: "com.llmxmll.lampstudio"`, `ios.supportsTablet: false`, `ios.infoPlist.NSLocalNetworkUsageDescription: "Lamp Studio talks to your Govee lamp on your home Wi-Fi."`, `ios.infoPlist.ITSAppUsesNonExemptEncryption: false`, `web.output: "single"`, splash background `#07070B`, keep `expo-router`, `expo-secure-store` plugins and `typedRoutes`/`reactCompiler`. Remove the Android icon config.

- [ ] **Step 1: Write the failing e2e smoke spec** `e2e/smoke.e2e.mjs`: goto `/`, expect no page errors, screenshot `smoke-home`.
- [ ] **Step 2: Run** `npm run e2e`. Expected: FAIL (`Missing script: "e2e"`).
- [ ] **Step 3: Implement** the harness (Node stdlib + `require('playwright')`, already installed globally; chromium launches with no options), the scripts, app.json. Icon: `scripts/make-icon.mjs` renders an SVG (dark rounded square, a glowing vertical floor-lamp bar with warm-to-purple gradient) to 1024×1024 PNG with Playwright; splash icon 512×512 transparent; favicon 48×48.
- [ ] **Step 4: Run** `npm run e2e`. Expected: PASS, `e2e/screenshots/smoke-home.png` exists.
- [ ] **Step 5: CI.** `ci.yml`: on push/PR, ubuntu-latest, Node 22, `npm ci`, `npm run typecheck`, `npm test -- --ci`, `npm run web:build`, `npx playwright install --with-deps chromium`, `npm run e2e -- --no-build`. `ios.yml`: `workflow_dispatch` + tags `v*`, `runs-on: macos-26` (fallback comment for `macos-15`), Node 22, `npm ci`, `npx expo prebuild -p ios --clean`, `pod install` (in `ios`), `xcodebuild -workspace ios/LampStudio.xcworkspace -scheme LampStudio -configuration Release -sdk iphoneos -destination 'generic/platform=iOS' -archivePath $RUNNER_TEMP/LampStudio.xcarchive archive CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY=""`, package `Payload/LampStudio.app` into `LampStudio.ipa`, `actions/upload-artifact@v4`, and on tags a release via `softprops/action-gh-release@v2`. Validate both YAML files parse (`node -e` with a YAML-free check: `python3 -c "import yaml,sys;yaml.safe_load(open(sys.argv[1]))"` if PyYAML exists, else `npx --yes yaml-lint` is NOT allowed: skip with a note).
- [ ] **Step 6: Docs.** `docs/INSTALL.md` for a non-developer, numbered, short: get the IPA from the GitHub Release/Actions artifact; install Sideloadly (Mac/Windows); sign in with a free Apple ID; plug in iPhone; drag the IPA; on iPhone enable Developer Mode (Settings › Privacy & Security), trust the profile (Settings › General › VPN & Device Management); allow Local Network on first launch; in the Govee Home app turn on LAN Control for the lamp; reinstall every 7 days (same steps; data is kept). `README.md`: one paragraph + screenshots placeholder + dev commands.
- [ ] **Step 7: Commit** `chore: e2e harness, app config, icon, CI and iOS build, install guide`

---

## Wave A+: feel foundation and the Red collection (added 2026-12-01 from the owner's requests)

Task 16 starts when Task 9 is merged; Task 17 when Tasks 5 and 7 are merged; Task 18 when Tasks 4 and 5 are merged (it can run beside Task 17). Wave B starts after all three.

### Task 16: Feel foundation and red theme

**Files:**
- Modify: `src/constants/theme.ts`; `src/components/ui/{Button,Card,Chip,ListRow,SwitchRow,SegmentedControl,Sheet,index}.tsx`; `src/components/color/{Slider,ColorWheel,Swatches}.tsx`; `src/components/lamp/{LampPreview,SegmentPainter}.tsx`; `jest.setup.ts` (Reanimated and gesture-handler test setup only)
- Create: `src/components/ui/PressableScale.tsx` (+ test), `src/lib/haptics.ts` (+ test), `src/constants/design-lint.test.ts`, `src/constants/theme.test.ts`
- Test: Task 9's component tests stay green (they are the regression suite)

**Interfaces:**
- Consumes: Task 9 components (props unchanged), `useAppStore` `settings.haptics` (Task 3), `docs/DESIGN.md`.
- Produces: `Motion: { press; snappy; bouncy; gentle }` (Reanimated duration/dampingRatio spring configs, values in DESIGN.md); `gutter(windowWidth: number): 16 | 20` (20 when width >= 414); `gridItemWidth(containerWidth: number, columns: number, gap: number): number` (floored to 0.5 pt); `PressableScale({ onPress?; onLongPress?; haptic?: HapticKind | false /* default 'light' */; scaleTo?: number /* 0.96 */; disabled?; style?; children; testID?; accessibilityLabel?; accessibilityRole? /* 'button' */ })` with a 44 pt minimum hit area; `type HapticKind = 'selection' | 'light' | 'medium' | 'success' | 'warning' | 'error'`; `haptic(kind: HapticKind): void` (no-op on web or when `settings.haptics` is false). Colours per DESIGN.md (`accent '#FF3040'`, `accentText '#FFFFFF'`, `magic '#FF7A5C'`, `magicText '#1A0A06'`); `Type` on Apple text-style sizes (title 34, h2 22, h3 17 semibold, body 17, callout 16, caption 13, tiny 11).

- [ ] **Step 1: Tests first**
```
// design-lint.test.ts: scans src/app/** and src/components/** (*.tsx, *.ts, tests excluded); one test per rule, each listing offending file:line
'no PanResponder'; 'no bounces={false}'; 'no useNativeDriver: false'
'no hex colour literals outside src/constants/theme.ts'
'margin*/padding*/gap/rowGap/columnGap literals are 0 or come from Spacing'
'every style object with borderRadius also sets borderCurve: "continuous"'
// theme.test.ts
'gutter(390) === 16 and gutter(430) === 20'
'gridItemWidth(358, 6, 8): 6 items + 5 gaps fit in 358 and leave < 3 pt'
'Motion configs match DESIGN.md'
// PressableScale.test.tsx
'press calls onPress once and haptic("light")'; 'haptic={false} -> no haptic'; 'disabled -> no onPress'
'accessibilityRole defaults to button'; 'small children still get a 44 pt hit area (hitSlop)'
// haptics.test.ts (expo-haptics mocked)
'settings.haptics false -> nothing called'; 'selection -> selectionAsync'; 'light -> impactAsync(Light)'
'success -> notificationAsync(Success)'; 'web -> nothing called'
// Slider / ColorWheel / SegmentPainter (gesture-handler test utilities, fake timers)   // Review Focus 6
'a 1 s drag calls onChange at most once per 50 ms and onChangeEnd once with the final value'
```
- [ ] **Step 2: Run** `npx jest src/constants src/components src/lib/haptics.test.ts`. Expected: FAIL (lint finds Task 9's PanResponder and literals; new modules missing).
- [ ] **Step 3: Implement** per `docs/DESIGN.md`: tokens; `PressableScale` on Reanimated (`useSharedValue` scale + `withSpring(Motion.press)`); the haptics helper; Slider, ColorWheel and SegmentPainter on `GestureDetector` with UI-thread thumbs and throttled JS callbacks; every tappable in the kit on `PressableScale`; SegmentedControl thumb on `Motion.snappy`; `Sheet` on `Modal presentationStyle="pageSheet"` (iOS); `borderCurve: 'continuous'` on rounded styles; tabular numbers on live values. For `jest.setup.ts`, use the jest setup the installed `react-native-reanimated` and `react-native-gesture-handler` document in their `node_modules` READMEs/docs.
- [ ] **Step 4: Run** `npx jest`, `npx tsc --noEmit`, `npm run e2e`. Expected: PASS / exit 0 / PASS.
- [ ] **Step 5: Commit** `feat(ui): iOS feel foundation (springs, haptics, UI-thread gestures) and red theme`

### Task 17: The Red collection

**Files:**
- Create: `src/lib/engine/redCollection.ts` (+ `redCollection.test.ts`)
- Modify: `src/lib/engine/builtins.ts` (append the collection), `src/lib/ai/prompt.ts` (+ `prompt.test.ts`)

**Interfaces:**
- Consumes: `docs/design/red-collection.json` (the 12 programs from the owner's red preview, tour order), `normalizeProgram`, `renderFrame`, `BUILTIN_PROGRAMS`, `findBuiltin` (Task 5), `buildSystemPrompt` (Task 7).
- Produces: `RED_COLLECTION: LightProgram[]` (12, tour order, ids `builtin-red-<kebab-name>`, `createdBy: 'builtin'`, tags include `red`); `BUILTIN_PROGRAMS` includes them; the system prompt says the owner's favourite colour is red.

- [ ] **Step 1: Tests first**
```
'every Red collection program normalizes with zero warnings'
'ids are unique, start with builtin-red- and do not collide with other built-ins'
'red dominates: rendered every 100 ms for 12 s, >= 85% of lit segments (luminance > 8%) have hue 330-30 deg' // the sunrise is exempt in its last third; native programs skipped
'flash safety (flash.ts metric, threshold 0.25 absolute, sampled every 100 ms and every 33 ms over 12 s): no channel of the whole-lamp level and no channel of any single segment has more than 3 swings in any 1 s'
'findBuiltin("builtin-red-night-red") returns Night Red'
// prompt.test.ts
'the system prompt says the owner loves red and stays byte-identical across calls'
```
- [ ] **Step 2: Run** `npx jest src/lib/engine src/lib/ai/prompt.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**: the JSON as typed data in `redCollection.ts` (ids re-prefixed `builtin-`), appended to `BUILTIN_PROGRAMS`; prompt line: "The owner's favourite colour is red: when a request names no colour, lean toward reds; the Red collection programs are good starting points." If the real renderer makes a program fail red dominance or flash safety, adjust that program's parameters minimally and say so in the report.
- [ ] **Step 4: Run** `npx jest` and `npx tsc --noEmit`. Expected: PASS / exit 0.
- [ ] **Step 5: Commit** `feat(engine): the Red collection built-ins`

### Task 18: Flash guard

**Files:**
- Modify: `src/lib/engine/flash.ts` (+ `flash.test.ts`), `src/lib/engine/player.ts` (+ `player.test.ts`), `src/lib/ai/executor.ts` (+ `executor.test.ts`)

**Interfaces:**
- Consumes: `lampLevels`, `countSwings`, `maxSwingsInWindow`, `FLASH_RULE` (Task 5 fix, `flash.ts`); `LampService.cancelSequence()` (Task 4 fix); `createPlayer` (Task 6); the executor's per-turn `lampQueue` (Task 8).
- Produces: `createFlashLimiter(rule = FLASH_RULE): { admit(frame: Frame, tMs: number): boolean; reset(): void }` in `flash.ts`; the player drops animated frames the limiter rejects (neither sent nor shown) and resets it on every play/stop; `player.play()` calls `lamp.cancelSequence()` synchronously before its first lamp call (`PlayerDeps.lamp` picks it); the executor starts consecutive lamp/player calls of one turn at least 250 ms apart.

- [ ] **Step 1: Tests first**
```
// flash.test.ts
'createFlashLimiter admits a 2 Hz red/black square wave and rejects the frame that would make a 4th flash within 1 s'
'a rejected frame does not count; frames are admitted again once the window slides'
// player.test.ts
'a fake render flashing red/black at 5 Hz reaches the lamp and the onFrame listeners at most 3 times a second (maxSwingsInWindow <= 6 on what was sent and shown)'
'frames the limiter drops are neither sent nor shown; stop() and play() reset it'
'play() calls lamp.cancelSequence() before its first lamp call; static frames and setParam are not limited'
// executor.test.ts
'two lamp actions in one turn start at least 250 ms apart (fake timers); store-only actions are not delayed'
```
- [ ] **Step 2: Run** `npx jest src/lib/engine src/lib/ai --reporters=default`. Expected: FAIL.
- [ ] **Step 3: Implement.** The limiter judges whole-lamp levels only (single segments may twinkle). It never delays: it admits or drops, so animations stay on time.
- [ ] **Step 4: Run** `npx jest --reporters=default` and `npx tsc --noEmit`. Expected: PASS / exit 0.
- [ ] **Step 5: Commit** `feat(safety): flash limiter for animations; programs cancel sequences; spaced AI lamp calls`

## Wave B: screens (start after Wave A and Tasks 16-18 are merged; Tasks 11-14 run in parallel)

Common to Tasks 11-14: screens use only hooks, singletons (`lamp`, `player`, `chat`, `useAppStore`, `connectLamp`) and the component library; no protocol code. Each screen gets an e2e spec (`e2e/<screen>.e2e.mjs`) written first, run RED (route missing / testID missing), then GREEN. Run `npm run e2e` (it builds once). Pure helpers extracted from screens get jest tests. Every screen follows `docs/DESIGN.md` with Task 16's `PressableScale`, `Motion`, `haptic`, `gutter` and `gridItemWidth`: native large-title headers, `formSheet` routes with detents for screen-sized sheets, `FlatList` for long lists, layout animations for inserts/removals.

### Task 11: Root layout, tabs, Home, connect wizard

**Files:**
- Modify: `src/app/_layout.tsx`; Delete: `src/app/index.tsx`
- Create: `src/app/(tabs)/_layout.tsx` (+ `_layout.web.tsx` if NativeTabs has no web support in `node_modules/expo-router`), `src/app/(tabs)/index.tsx`, `src/app/connect.tsx`, `src/components/home/*` (sections), `e2e/home.e2e.mjs`, `e2e/connect.e2e.mjs`
- Tabs: Home (`sf: lamp.floor.fill`), Studio (`slider.horizontal.3`), AI (`sparkles`), Library (`square.stack.fill`), Settings (`gearshape.fill`); route names `index`, `studio`, `ai`, `library`, `settings`. Placeholder `studio.tsx`, `ai.tsx`, `library.tsx`, `settings.tsx` already exist (controller, Task 1); do not modify them (Tasks 12-14 own them).

- [ ] **Step 1: e2e first** — home.e2e: no errors; `connection-banner` shows "Demo lamp"; press `home-power` → all `lamp-preview-seg-*` dark; press again → lit; press `swatch-#ff0000` → `lamp-preview-seg-7` label contains `#ff0000`; `home-brightness` adjustable exists; `home-white` slider exists; a builtin program tile `home-program-builtin-…` starts "Now playing"; `home-ask-ai` navigates to `/ai`. `home-red-row` holds at least 6 `home-program-builtin-red-*` tiles and pressing the first shows Now playing. connect.e2e: `/connect` shows "LAN Control" help, `connect-ip` field, `connect-demo` button returns home.
- [ ] **Step 2: Run** `npm run e2e`. Expected: FAIL.
- [ ] **Step 3: Implement.** Root layout: wrap everything in `GestureHandlerRootView`; dark navigation theme from tokens; wait for `useStoreHydrated()`; `connectLamp()` once after hydration; `import '@/lib/engine/player'` (registers the runner); Stack screens `(tabs)` (no header), `connect` (modal), `panel/[id]`, `program/[id]`. Home per spec, with the Red collection as the first row under the preview (tiles `home-program-builtin-red-*` in tour order; quick colours lead with reds) (big `LampPreview` from `usePreviewFrame`, power, brightness via `lamp.setBrightness`, quick colors + recent colors + "More colors" `Sheet` with `ColorWheel`, white slider 2000-9000 with `KELVIN_TRACK`, favorites grid, 6 quick scenes from `SCENE_CATALOG`, built-in programs row with Now playing + Stop, "Ask AI" pill). Connect wizard: LAN Control explanation, "Scan my Wi-Fi" (`discoverLamps`, hidden note on web: "Scanning works in the iPhone app"), manual IP + "Connect" (`probeLamp`; on success `setConnection({ip, device, sku, lastSeenAt})` then `connectLamp()`), Govee cloud key option (`setSecret('goveeApiKey')`), "Use demo lamp for now".
- [ ] **Step 4: Run** `npm run e2e` and `npx tsc --noEmit`. Expected: PASS / exit 0.
- [ ] **Step 5: Commit** `feat(app): root layout, tabs, Home and lamp setup`

### Task 12: Studio (detailed mode)

**Files:** Create `src/app/(tabs)/studio.tsx`, `src/components/studio/{SegmentsTab,EffectsTab,ScenesTab,MusicTab,AdvancedTab}.tsx`, `src/components/studio/studioLogic.ts` (+ `studioLogic.test.ts`), `e2e/studio.e2e.mjs`

**Interfaces:** `studioLogic.ts` (pure): `gradientFill(a: RGB, b: RGB, n: number): RGB[]`, `mirrorBottomToTop(colors: RGB[]): RGB[]`, `draftProgram(opts: { effect: EffectType; colors: string[]; speed: number; intensity: number; direction: 'up'|'down'|'bounce' }): ProgramSpec`, `filterScenes(query: string, scenes: SceneInfo[]): SceneInfo[]` (case-insensitive name match, category match).

- [ ] **Step 1: Tests first** — studioLogic.test: `gradientFill(red, blue, 15)[0]` red, `[14]` blue; `mirrorBottomToTop` makes `c[14-i] === c[i]` for i < 7; `draftProgram` output passes `normalizeProgram` with no warnings and kind `static` for solid/gradient/segments else `animated`; `filterScenes('rain')` finds Rainbow. studio.e2e: tabs `studio-tab-segments|effects|scenes|music|advanced` switch content; painting `painter-seg-0` then `studio-apply` updates `lamp-preview-seg-0`; Effects preview animates (two screenshots differ) and `studio-save-program` adds it to Library; Scenes search filters; Music mode chips; Advanced shows gradient switch and state JSON.
- [ ] **Step 2: Run** `npx jest src/components/studio` and `npm run e2e`. Expected: FAIL.
- [ ] **Step 3: Implement** per spec "Studio" (Segments: painter, brush swatches + wheel sheet, fill, gradient fill, mirror, apply via `lamp.setSegments`, per-segment brightness via `LampPreview` selection + slider → `lamp.setSegmentBrightness`; Effects: effect chips with friendly names, palette up to 6, speed/intensity/direction, local preview loop at 20 fps using `renderFrame` (not the lamp), "Play on lamp" `player.play({...draft, id:'studio-draft'})`, "Save as program" `addProgram` with `newId('prog')`, `createdBy:'user'`; Scenes: search + grouped list → `lamp.playScene`; Music: 6 modes, sensitivity, auto color switch, color swatches → `lamp.setMusic`; Advanced: gradient switch, streaming toggle only when `capabilities.frameStreaming`, raw packet console only when `settings.developerMode && capabilities.rawPackets`, state JSON with copy).
- [ ] **Step 4: Run** both commands and `npx tsc --noEmit`. Expected: PASS / exit 0.
- [ ] **Step 5: Commit** `feat(app): Studio with segments, effects, scenes, music and advanced tabs`

### Task 13: AI chat screen and Settings

**Files:** Create `src/app/(tabs)/ai.tsx`, `src/app/(tabs)/settings.tsx`, `src/components/chat/{MessageBubble,ResultChips,Composer,ExamplePrompts}.tsx`, `src/components/chat/chatLogic.ts` (+ test), `e2e/ai.e2e.mjs`, `e2e/settings.e2e.mjs`

**Interfaces:** `chatLogic.ts` (pure): `resultChipAction(r: ChatActionResult): { label: string; kind: 'play'|'open'|'run'|'ideas'|'none' }`, `EXAMPLE_PROMPTS: string[]` (6, e.g. "Make a slow sunset that fades to warm white over 20 minutes").

- [ ] **Step 1: Tests first** — chatLogic tests for every `ChatActionResult.type`. ai.e2e: no key → `ai-no-key` card with button to Settings; empty state shows 6 `ai-example-*`; typing into `ai-input` + `ai-send` with no key shows the no-key error (no crash). settings.e2e: `settings-anthropic-key` save then reload shows "Key saved" (masked); effort segmented control persists; `settings-export` shows JSON containing `"lamp-studio"`; `settings-import` with invalid JSON shows the error text; `settings-reconnect` shows the banner status.
- [ ] **Step 2: Run** `npx jest src/components/chat` and `npm run e2e`. Expected: FAIL.
- [ ] **Step 3: Implement** per spec "AI" and "Settings". AI: inverted message list, user bubbles in the red accent, assistant bubbles with magic accent, result chips (`Play` → `player.play(findProgram(refId))`, `Open` → `router.push('/panel/'+refId)`, `Run` → favorite action, `Ideas` → `/library?tab=ideas`), suggestion chips send, composer disabled while busy with Cancel, typing indicator, error banner with Retry, `autoOpen` results navigate after the turn. Show `ConnectionStatus.error` next to the chat (lamp failures never reject `lamp.run`, so chips can't show them). `chatLogic` composes chip labels ("Panel Movie Night · Open"). The GitHub token comes only from `getSecret('githubToken')`; never stored elsewhere or logged. Settings: Lamp (status, detail, IP, Set up lamp → `/connect`, Reconnect, transport preference auto/lan/cloud/demo), Claude key (secure, masked when saved) + model + effort, Govee cloud key, GitHub repo + token, max FPS slider 1-30, haptics, developer mode, Export (Share sheet on iOS, clipboard on web) / Import (paste → `importData`), About (version from `expo-constants`).
- [ ] **Step 4: Run** both commands and `npx tsc --noEmit`. Expected: PASS / exit 0.
- [ ] **Step 5: Commit** `feat(app): AI chat and Settings`

### Task 14: Library, program detail, custom panels

**Files:** Create `src/app/(tabs)/library.tsx`, `src/app/program/[id].tsx`, `src/app/panel/[id].tsx`, `src/components/panels/PanelRenderer.tsx` (+ `PanelRenderer.test.tsx`), `src/components/library/*`, `e2e/library.e2e.mjs`, `e2e/program.e2e.mjs`, `e2e/panel.e2e.mjs`

**Interfaces:** `PanelRenderer({ panel: PanelSpec; deps?: { lamp?: Pick<LampService,'run'|'setBrightness'|'setWhite'|'setColor'|'setSegments'|'playScene'>; player?: Pick<Player,'play'|'setParam'|'getState'>; findProgram?: (id: string) => LightProgram | undefined } })`; widget testIDs `panel-w-<sectionIndex>-<widgetIndex>`.

- [ ] **Step 1: Tests first** — PanelRenderer.test (fake deps): button press → `lamp.run(action)`; toggle on/off → onAction/offAction; slider target brightness → `setBrightness`; white → `setWhite`; programParam → `player.setParam(paramKey, v)`; palette tap → `setColor`; program widget → `player.play(program)`; scene → `playScene({code})`; unknown programId → disabled with "Program not found"; note renders text. library.e2e: tabs programs/panels/favorites/ideas; builtin program row opens `/program/builtin-…`; new idea form adds an idea. program.e2e: preview animates, Play/Stop toggles Now playing, Duplicate creates a copy visible in Library. panel.e2e: seed a panel with `importData` via the Settings import flow or `localStorage`, open `/panel/<id>`, press a button widget without errors.
- [ ] **Step 2: Run** `npx jest src/components/panels` and `npm run e2e`. Expected: FAIL.
- [ ] **Step 3: Implement** per spec "Library" and the program/panel routes (program detail: preview from `renderFrame` loop or player frames, params controls by type, Play/Stop, Duplicate, Edit JSON with `normalizeProgram` warnings, Delete for user programs; panel screen: header with emoji/name, `PanelRenderer`, Edit JSON, Delete; long-press deletes ask for confirmation).
- [ ] **Step 4: Run** both commands and `npx tsc --noEmit`. Expected: PASS / exit 0.
- [ ] **Step 5: Commit** `feat(app): Library, program detail and custom panels`

### Task 15: Integration

**Files:** Create `src/__tests__/integration.test.ts`; fixes in any file with a failing test first.

- [ ] **Step 1: Tests first** — integration: real `lamp` + demo transport + real store + real player: `lamp.run({kind:'runProgram', programId: BUILTIN_PROGRAMS[1].id})` → `player.getState().programId` set; manual `lamp.setColor` stops it; `executeAssistantTurn` with a `saveProgram` (runNow) on real deps → program in store and playing; `chat` with a fake `ask` end-to-end appends messages. Also (cross-task rulings in the ledger): playing a native program through the real service + player keeps `player.getState().programId` on it; a manual control cancels a running sequence; an AI `saveProgram` replacing an existing id updates it in place in the real store; `lamp.sendFrame` updates `LampState` and applies `frame.brightness`. e2e alignment check at 393 x 852 on every tab: section titles and cards start on the gutter (±0.5 px), grids have equal gaps and equal outer margins (±0.5 px), no horizontal overflow.
- [ ] **Step 2: Run** `npx jest src/__tests__/integration.test.ts`. Expected: PASS or a FAIL that names the cross-task bug (fix it test-first).
- [ ] **Step 3: Full verification** `npm run check` → all green; `npm run e2e` → all specs pass; save iPhone screenshots of Home, Studio (each tab), AI, Library, Settings, a program, a panel to `e2e/screenshots/`.
- [ ] **Step 4: Commit** `test: integration across lamp, player, AI and screens`
