# Lamp Studio Browser Hub Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Node hub on Apurv's Mac drives the lamp with the existing engine and serves the full Lamp Studio web build; every browser and the iPhone app (when it finds the hub) become remotes of that one hub.

**Architecture:** The hub builds the real lamp service, player, LAN transport and app store from the existing modules with Node edges (dgram socket, file storage, Node timers) and exposes them over one WebSocket. On web (always) and native (when a hub answers), the exported `lamp`, `player` and `useAppStore` singletons switch to remote backends that forward calls and mirror the hub's state, so screens and hooks do not change. Only the hub ever streams to the lamp.

**Tech Stack:** TypeScript strict, Node 20+ (`node:dgram`, `node:http`), `ws` (bundled), esbuild (bundles the hub to one file), zod v4, zustand, jest-expo, Playwright (pre-installed Chromium).

**Spec:** `docs/superpowers/specs/2026-12-03-browser-hub-design.md`

## Global Constraints

- Same home Wi-Fi only. No tunnel, no accounts. Hub HTTP + WebSocket on port **8080** (flag `--port`), WebSocket path **`/ws`**, discovery endpoint **`/hub.json`** → `{"app":"lamp-studio-hub","version":1,"name":<mac hostname>}`.
- Hub data dir **`~/.lamp-studio/`** (flag `--data-dir`): `data.json` (shared AppData), `secrets.json` (mode 0600), `backups/data-<ISO>.json` (keep the newest 20, one written at most every 10 minutes when data changed).
- Only the hub streams. Browsers never send frames. Engine values come from the hub's `settings.engine` (default 40/s).
- Free for all: any client may call any allowed method; latest call wins. Owner only: `secrets.*`, `store.importData`. Lamp Lab is not offered in remote mode (rows hidden with the line "Run Lamp Lab from the iPhone app with the hub off."); this narrows spec §1 "Lamp Lab on the hub", stated to Apurv.
- Owner = a WebSocket whose remote address is loopback or one of the Mac's own interface addresses, or a client that presented the pairing code printed in the hub's Terminal (6 digits, regenerated each hub start, stored per device after success).
- AI: 20 assistant calls per rolling hour per non-owner client id; owner unlimited. Chat history stays on each device.
- Per-device (never synced): `chat`, `onboardingDone`, `connection`, `settings.haptics`, the person's name, client id.
- Pure modules (`color`, `engine/*` except `player.ts`, `lib/hub/protocol.ts`, `govee/packets`) import no React Native. Hub code imports no React Native, Expo or AsyncStorage: the hub bundle must build with those packages absent.
- App runtime dependency added: `qrcode-generator` only. Dev dependencies added: `ws`, `@types/ws`, `esbuild`.
- `npm run typecheck` and `npm test` pass before every commit. Commit messages end with the repo's attribution lines.
- UI copy: plain, short, no emoji. New UI pieces follow the approved mockup (`docs/design/hub-mockup.html`, Task 10 starts only after Apurv approves it).

## Review Focus

1. Two clients start different programs within 100 ms: the lamp ends on the later call, the fake lamp sees exactly one arm and no gap over 3 frame periods (test in Task 3).
2. A client on a slow link (socket `bufferedAmount` above 256 KB): the hub skips its preview frames; the lamp cadence and other clients are unaffected (test in Task 4).
3. The hub restarts while browsers are open: they show the reconnect banner, reconnect within 5 s and resync the full snapshot (test in Task 7).
4. A malformed message, unknown method, or a non-owner calling an owner-only method: rejected with an error result, connection stays open, hub keeps running (test in Task 4).
5. The lamp is off or not at the saved IP when the hub starts: the hub serves the app, status shows "Lamp not found at <ip>.", retries every 10 s, connects when the lamp answers (test in Task 3).

---

### Task 1: Make the engine, store and LAN code loadable in plain Node

**Files:**
- Create: `src/lib/engine/playerCore.ts` (move `createPlayer`, `Player`, `PlayerDeps`, `PlayerState`, `IDLE_PLAYER_STATE`, `createProgramRunner`, `findProgram` taking a lookup)
- Modify: `src/lib/engine/player.ts` (re-exports from playerCore; keeps the singleton wiring: expo-keep-awake, AppState, store)
- Create: `src/lib/store/storeCore.ts` (`createAppStore(storage: StateStorage | null)`, `INITIAL_DATA`, `AppActions`, `AppStore`, constants)
- Modify: `src/lib/store/store.ts` (`export const useAppStore = createAppStore(AsyncStorage)` plus hydration helpers; same exports as today)
- Modify: `src/lib/govee/lan.ts`, `src/lib/govee/discovery.ts` (drop the module-level `lanShared` import: `client` becomes required in `LanTransportOptions` and `DiscoveryDeps`; `register.ts` and callers pass `getLanClient()`)
- Test: `src/lib/hub/nodeSafe.test.ts`

**Interfaces:**
- Produces: `createPlayer(deps: PlayerDeps): Player` from `engine/playerCore`; `createAppStore(storage: StateStorage | null): UseBoundStore<StoreApi<AppStore>>` from `store/storeCore` (null = no persist); `createLanTransport({ ip, client, ... })` with `client: LanClient` required; `probeLamp(ip, timeoutMs, deps: { client })`.

- [ ] **Step 1: Write the failing test** `nodeSafe.test.ts` (`@jest-environment node`): `jest.mock('react-native', () => { throw new Error('react-native imported'); })`, same for `expo-keep-awake`, `@react-native-async-storage/async-storage`, `expo-secure-store`; then `require` each of `engine/playerCore`, `store/storeCore`, `lamp/service`, `govee/lan`, `govee/lanClient`, `govee/discovery`, `govee/capabilities`, `engine/render`, `engine/builtins`, `ai/assistant`, `ai/executor` and `expect(...).not.toThrow()`.
- [ ] **Step 2: Run** `npx jest src/lib/hub/nodeSafe.test.ts` → FAIL ("react-native imported").
- [ ] **Step 3: Do the moves above.** No behaviour change. If `ai/executor` pulls the store singleton through `appDeps()`, move `appDeps` to a separate `executorApp.ts`.
- [ ] **Step 4: Run** `npm run typecheck && npm test` → all pass (existing suites unchanged in behaviour).
- [ ] **Step 5: Commit** `refactor: split player, store and LAN modules so they load in plain Node`

### Task 2: Hub protocol (shared, pure)

**Files:**
- Create: `src/lib/hub/protocol.ts`, Test: `src/lib/hub/protocol.test.ts`

**Interfaces:**
- Produces:
  - `HUB_PORT = 8080`, `HUB_WS_PATH = '/ws'`, `PREVIEW_FPS = 10`, `AI_PER_HOUR = 20`.
  - `type HubMethod` = `'lamp.power' | 'lamp.setBrightness' | 'lamp.setColor' | 'lamp.setWhite' | 'lamp.setSegments' | 'lamp.setSegmentBrightness' | 'lamp.playScene' | 'lamp.setMusic' | 'lamp.setGradient' | 'lamp.run' | 'lamp.refresh' | 'lamp.cancelSequence' | 'player.play' | 'player.playById' | 'player.stop' | 'player.setParam' | 'store.<each AppActions write except per-device ones>' | 'secrets.set' | 'secrets.has' | 'ai.ask' | 'hub.pair'`.
  - `OWNER_ONLY: ReadonlySet<HubMethod>` = `secrets.set`, `secrets.has`, `store.importData`.
  - `ClientMessageSchema` (zod, discriminated on `t`): `hello {clientId, name, pairToken?}`, `call {id: number, method: HubMethod, args: unknown[]}`.
  - `HubMessageSchema`: `welcome {you: {clientId, owner}, people: number, lamp: LampState, status: ConnectionStatus, player: WirePlayerState, data: SharedData, hubName}`, `lamp {state}`, `status {status}`, `player {state}`, `data {patch: Partial<SharedData>}`, `frame {colors: [r,g,b][], brightness, on}`, `people {count}`, `activity {who, what, at}`, `result {id, ok, value?, error?}`.
  - `SharedData` = `Pick<AppData, 'settings' | 'capabilities' | 'lampLab' | 'favorites' | 'programs' | 'panels' | 'ideas' | 'recentColors'>` with `settings.haptics` excluded on send.
  - `WirePlayerState` = `PlayerState` with `program` replaced by `programId` + `programName` and `startedBy: string | null`.
  - `parseClientMessage(raw: string): ClientMessage | null`, `describeCall(method, args, programName?): string` (activity text, e.g. `played Blood Moon`, `turned the lamp off`, `set the colour to red`, `changed brightness`).
- [ ] **Step 1: Tests:** valid `hello`/`call` parse; unknown method, missing id, non-JSON, >64 KB → `null`; `OWNER_ONLY.has('store.importData')`; `describeCall('lamp.power',[false])` = `'turned the lamp off'`; `describeCall('player.playById',['builtin-red-blood-moon'],'Blood Moon')` = `'played Blood Moon'`.
- [ ] **Step 2: Run** `npx jest src/lib/hub/protocol.test.ts` → FAIL.
- [ ] **Step 3: Implement** `protocol.ts` (no React Native imports).
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `feat(hub): shared hub protocol`

### Task 3: Hub lamp core (Node UDP, store on disk, one streamer)

**Files:**
- Create: `hub/src/udpNode.ts`, `hub/src/fileStorage.ts`, `hub/src/lampCore.ts`, `hub/tsconfig.json`
- Test: `hub/test/lampCore.test.ts`, `hub/test/fakeLamp.ts`; add `hub/test` to jest roots (node environment via docblock).

**Interfaces:**
- Consumes: Task 1 factories; `createLanClient`, `createLanTransport`, `probeLamp`, `applyCapabilities`, `parseStatusArmed`.
- Produces:
  - `createNodeUdpSocket(): UdpSocket` (binds 0.0.0.0:4002 with `reuseAddr`, unicast rule via `isUnicastTarget`).
  - `createFileStorage(dir: string): StateStorage & { flush(): Promise<void> }` (atomic write via temp file + rename, backups per Global Constraints).
  - `createHubLamp(o: { lampIp: string; socket: UdpSocket; storage: StateStorage | null; now?: () => number; timers?: {setTimeout, clearTimeout, setInterval, clearInterval} }): HubLamp` where `HubLamp = { lamp: LampService; player: Player; store: UseBoundStore<StoreApi<AppStore>>; start(): Promise<void>; stop(): Promise<void>; playById(id: string, params?: ParamValues): Promise<RunOutcome>; onFrame(fn): () => void }`.
- Rules: connect = `probeLamp(lampIp)`; not found → `lamp.setStatus({connected:false, error:'Lamp not found at <ip>.'})`, retry every 10 s. Before the first razer arm, read `status`; if already armed by someone else, status detail `'The iPhone app is driving the lamp.'` and retry every 5 s (the transport must not arm meanwhile). `stop()` disarms and restores nothing else. Player deps: Node timers, `keepAwake` no-op, `onBackground` never fires, `getEngine` from the store.
- [ ] **Step 1: Write `fakeLamp.ts`**: a dgram listener on an ephemeral port pair standing in for the lamp (answers `scan`, `devStatus`, `status` with configurable armed flag; records every `razer` datagram with a timestamp). Expose the target ports to the LAN client via an injectable port map (add `ports?: typeof LAN_PORTS` to `createLanClient` if it lacks one).
- [ ] **Step 2: Failing tests** (real timers, short runs):
  - `streams one arm then ~40 razer frames a second for an animated builtin` (play `builtin-red-blood-moon` or the first animated builtin for 1.5 s: exactly 1 arm, frame count in 50-70, no gap over 75 ms between frames 5..end).
  - `switching programs twice within 100 ms keeps one arm and ends on the last program` (Review Focus 1).
  - `waits while the lamp is armed by someone else` (fake reports armed: 0 arm datagrams sent in 1 s, status detail as above).
  - `retries when the lamp is missing` (no fake for 1 s, then start it; with retry interval injected at 200 ms the hub connects) (Review Focus 5).
  - `store persists to the data dir and reloads` (setSettings engine.rateHz 30 → new HubLamp on same dir reads 30).
- [ ] **Step 3: Run** `npx jest hub/test/lampCore.test.ts` → FAIL.
- [ ] **Step 4: Implement** the three files.
- [ ] **Step 5: Run** → PASS; `npm run typecheck && npm test` → PASS. **Step 6: Commit** `feat(hub): lamp core on Node with one streamer`

### Task 4: Hub server (HTTP, WebSocket, dispatch, broadcast)

**Files:**
- Create: `hub/src/server.ts`, `hub/src/dispatch.ts`, `hub/src/owner.ts`; Test: `hub/test/server.test.ts`
- Modify: `package.json` (devDeps `ws`, `@types/ws`)

**Interfaces:**
- Consumes: `HubLamp` (Task 3), protocol (Task 2).
- Produces: `startHubServer(o: { hub: HubLamp; port: number; webDir: string | null; hubName: string; pairCode: string; ownerAddresses: () => string[]; ai?: AiHandler }): Promise<{ port: number; close(): Promise<void>; clients(): number }>`; `type AiHandler = (input: {history: ChatMessage[]; userText: string; owner: boolean; clientId: string}) => Promise<AssistantTurn>`.
- Rules: static files from `webDir` with SPA fallback to `index.html`, `Cache-Control: no-cache` for html; `/hub.json`. On `hello` → `welcome`; broadcast `people` on join/leave. Every `call` validated; dispatch maps `lamp.*` to `hub.lamp`, `player.playById` to `hub.playById`, `player.play` (program validated with `LightProgramSchema`), `store.*` to the store action (args validated by the action's zod schema where one exists), per-device actions rejected. Results always answered. After a lamp/player call by a client, broadcast `activity {who: name, what: describeCall(...)}` to everyone except that client. Lamp/status/player/data changes are broadcast (data as patches of the changed top-level keys, coalesced per 50 ms). Preview `frame` messages at `PREVIEW_FPS`, skipped for a socket whose `bufferedAmount > 256 * 1024`.
- [ ] **Step 1: Failing tests** (fake `HubLamp` built from Task 3 with the fake lamp, `ws` client):
  - `serves index.html and hub.json`.
  - `welcome carries the snapshot and owner=true from loopback`; with `ownerAddresses` empty and loopback excluded via an injected `isLocal` → `owner=false`.
  - `a call from A is applied, A gets result ok, B gets activity "Rahul played Blood Moon" and the new player state`.
  - `non-owner store.importData → result ok:false error "Only the Mac can do that."`; `garbage text and unknown method → error results, socket still open` (Review Focus 4).
  - `slow client is skipped for frames` (stub a socket with `bufferedAmount = 300000`: it gets 0 frame messages while a normal client gets 8-12 in 1 s) (Review Focus 2).
  - `hub.pair with the right code makes the client owner`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS, plus typecheck/test.
- [ ] **Step 5: Commit** `feat(hub): web server, websocket dispatch and live broadcast`

### Task 5: Hub AI, secrets, entry point and packaging

**Files:**
- Create: `hub/src/ai.ts`, `hub/src/secrets.ts`, `hub/src/main.ts`, `hub/build.mjs`, `hub/Start Lamp Hub.command`, `scripts/package-hub.sh`, `hub/README.md`
- Modify: `package.json` scripts: `"hub": "node hub/build.mjs && node hub/dist/lamp-hub.mjs"`, `"hub:build": "node hub/build.mjs"`, `"hub:package": "npm run web:build && npm run hub:build && bash scripts/package-hub.sh"`; devDep `esbuild`; dep `qrcode-generator`.
- Test: `hub/test/ai.test.ts`, `hub/test/bundle.test.ts`

**Interfaces:**
- Produces: `createAiHandler(o: { getKey(): Promise<string | null>; getStore(): AppStore; now(): number; ask?: typeof askAssistant }): AiHandler` (snapshot built on the hub from its store and lamp; 20/h per non-owner client id → error `"That's 20 AI messages this hour. Try again in <n> min."`; no key → `"The AI needs Apurv's key on the Mac."`). `createSecretsFile(dir): { get(name), set(name, value|null), has(name) }` (mode 0600). `main.ts` flags `--port 8080 --lamp-ip 192.168.1.66 --data-dir ~/.lamp-studio --web <dir next to the bundle>/web`; on darwin spawns `caffeinate -i -w <pid>`; prints `Lamp hub running. Open http://<hostname>.local:8080 or http://<ip>:8080`, an ASCII QR (qrcode-generator) and `Pairing code: 123456`; SIGINT → `hub.stop()` then exit.
- [ ] **Step 1: Failing tests:** rate limit (owner 25 calls ok; non-owner 21st rejected with the copy above, allowed again after the hour with injected clock); no-key copy; `bundle.test.ts` runs `node hub/build.mjs` and asserts `hub/dist/lamp-hub.mjs` exists and contains none of `react-native`, `expo-`, `AsyncStorage` imports.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (esbuild: `platform:'node'`, `format:'esm'`, `bundle:true`, target `node20`, banner adds `createRequire`).
- [ ] **Step 4: Run** → PASS; manual: `npm run hub -- --lamp-ip 127.0.0.1` prints the link, QR and pairing code. **Step 5: Commit** `feat(hub): AI with limits, secrets, entry point and Mac package`

### Task 6: Hub client (app side)

**Files:**
- Create: `src/lib/hub/client.ts`; Test: `src/lib/hub/client.test.ts`

**Interfaces:**
- Produces: `createHubClient(o: { url: string; name: () => string; clientId: string; pairToken?: () => string | null; WebSocketImpl?: typeof WebSocket; setTimeout?; clearTimeout? }): HubClient` with `HubClient = { connect(): void; close(): void; call<T>(method: HubMethod, ...args: unknown[]): Promise<T>; getInfo(): HubInfo; subscribeInfo(fn): () => void; on<K extends HubMessage['t']>(t: K, fn): () => void }`, `HubInfo = { connected: boolean; everConnected: boolean; owner: boolean; people: number; hubName: string | null }`.
- Rules: reconnect backoff 0.5, 1, 2, 4 s then every 4 s; calls made while disconnected reject at once with `"Not connected to the lamp hub."`; a call without result in 5 s rejects `"The lamp hub did not answer."`; each reconnect re-sends `hello` and the next `welcome` replaces all mirrored state.
- [ ] **Step 1: Failing tests** with a fake WebSocket class: hello sent on open; call resolves on matching result; timeout copy; disconnected copy; reconnect schedule; welcome after reconnect fires `on('welcome')` (Review Focus 3, client side).
- [ ] **Step 2-4:** run FAIL, implement, run PASS. **Step 5: Commit** `feat(app): hub client with reconnect`

### Task 7: Remote lamp, remote player, store sync, switchable singletons

**Files:**
- Create: `src/lib/hub/remoteLamp.ts`, `src/lib/hub/remotePlayer.ts`, `src/lib/hub/storeSync.ts`, `src/lib/hub/switchable.ts`
- Modify: `src/lib/lamp/service.ts` (`export const lamp = createSwitchableLamp(createLampService())`), `src/lib/engine/player.ts` (`player = createSwitchablePlayer(localPlayer)`)
- Test: `src/lib/hub/remoteLamp.test.ts`, `remotePlayer.test.ts`, `storeSync.test.ts`, `switchable.test.ts`

**Interfaces:**
- Consumes: `HubClient` (Task 6).
- Produces:
  - `createRemoteLamp(c: HubClient, profile: LampProfile): LampService & { dispose(): void }`: control methods update state optimistically then `c.call('lamp.<m>', ...)`; a rejected call sets `status.error` to its message (never throws to UI); `run` resolves the hub's `RunOutcome`; `getTransport()` returns `{ kind: 'lan', capabilities: <from welcome data.capabilities via lanCapabilities>, remote: true, stopStreaming: () => c.call('lamp.cancelSequence') }` cast to `LampTransport` with every other method rejecting `unsupported`; `setTransport`, `admitFrame`, `playNative` reject or no-op as documented in the file header; `subscribeTakeover` fires when an `activity` from another client arrives.
  - `createRemotePlayer(c: HubClient): Player & { dispose(): void }`: `play(program)` → builtin or stored ids go as `player.playById`, others as `player.play`; state mirrors `player` messages (program resolved from builtins or the synced store by id); `onFrame` fires from `frame` messages.
  - `bindStoreToHub(store, c): () => void`: on `welcome` replace shared keys (keep per-device keys); wraps shared write actions so they apply locally then `c.call('store.<action>', ...args)`; on `data` patches set state without re-sending; per-device keys stay in local persist.
  - `createSwitchableLamp(local: LampService): LampService & { use(backend: LampService): void; isRemote(): boolean }` and `createSwitchablePlayer(local: Player): Player & { use(backend: Player): void }`: forward every member to the current backend; subscriptions survive a switch (re-subscribed on the new backend, fired once with its current state).
- [ ] **Step 1: Failing tests:** remote setColor shows the colour before the hub answers; hub error lands in status.error; `run` returns the hub outcome; remote player state follows `player` messages and resolves a builtin program; store sync keeps `chat` when a welcome arrives and sends `store.addFavorite`; switching backends keeps a `subscribe` listener and fires it with the new state; a second `welcome` after reconnect replaces mirrored state (Review Focus 3).
- [ ] **Step 2-4:** FAIL, implement, PASS, plus full typecheck/test. **Step 5: Commit** `feat(app): remote lamp, player and store over the hub`

### Task 8: Choosing hub or direct mode

**Files:**
- Create: `src/lib/hub/mode.ts`, `src/lib/hub/mode.web.ts`, `src/lib/hub/findHub.ts`; Test: `src/lib/hub/findHub.test.ts`, `src/lib/hub/mode.test.ts`
- Modify: `src/app/_layout.tsx` and `_layout.web.tsx` (call `startHubMode()` before transports register / connect), `src/lib/store/types.ts` (`Settings.useHub: boolean` default true, `LampConnection.hubAddress: string | null`; per-device), `src/lib/govee/register.ts` (do not connect a direct transport while in hub mode; on foreground run `findHub` first)

**Interfaces:**
- Produces: `findHub(o: { saved: string | null; lampIp: string | null; fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<string | null>` (saved address first, then every host of the lamp IP's /24 on port 8080 `/hub.json`, 32 in flight, 400 ms each, first valid wins); `startHubMode(): Promise<'hub' | 'direct'>` (web: always hub at `location.origin`, never direct; native: `settings.useHub` and `findHub` → hub, else direct); `useHubInfo(): HubInfo & { mode: 'hub' | 'direct' }` hook.
- Rules (spec §2b): in hub mode a lost hub shows the banner and never falls back to direct by itself; native re-decides on the next foreground (direct only if no hub answers). Switching direct → hub first calls `lamp.getTransport()?.stopStreaming?.()` and disconnects the local transport.
- [ ] **Step 1: Failing tests:** findHub returns the saved address when it answers; sweeps and finds `192.168.1.40` given lampIp `192.168.1.66`; ignores a server whose hub.json has another `app`; returns null after all time out. mode: native with `useHub:false` → direct without fetching; direct→hub switch stops streaming before using the remote backend.
- [ ] **Step 2-4:** FAIL, implement, PASS. **Step 5: Commit** `feat(app): find the hub and switch between hub and direct mode`

### Task 9: Mockup of the new UI pieces (for Apurv's approval)

**Files:**
- Create: `docs/design/hub-mockup.html` (copy to `/mnt/project-files/govee-app/browser-hub/mockup.html` and publish as an artifact)

- [ ] **Step 1:** Build one HTML page in the approved mockup style (room-corner lamp render, red accent, iOS springs, 8-pt grid) showing on phone frames: name prompt (first visit), Home with the people chip ("4 here") and an activity toast ("Rahul played Blood Moon"), the reconnect banner, Settings with "Connected via Mac hub" + Invite friends card (link + QR) + owner-only rows hidden for a friend, and the iPhone app's Settings line "Via Mac hub / Direct" with the "Use the Mac hub" switch.
- [ ] **Step 2:** Screenshot at deviceScaleFactor 2, send to Apurv, wait for approval or changes before Task 10.

### Task 10: New UI pieces and remote-mode screen rules

**Files:**
- Create: `src/components/hub/NamePrompt.tsx`, `PeopleChip.tsx`, `ActivityToast.tsx`, `HubBanner.tsx`, `InviteCard.tsx` (QR via `qrcode-generator` → react-native-svg), with tests
- Modify: `src/app/(tabs)/_layout*.tsx` (mount banner, toast, chip, name prompt), `src/app/(tabs)/settings.tsx` (connection line, invite card, pairing code entry for native remote mode, hide owner-only rows when `!owner`, hide Lamp Lab and iPhone-only rows in remote mode), `src/app/lab.tsx` (remote mode: the Lamp Lab line from Global Constraints), `src/components/studio/AdvancedTab.tsx` (raw packet tools hidden in remote mode), `src/hooks/useChat.ts` (remote mode sends `ai.ask` through the hub client instead of calling Anthropic with a local key)

- [ ] **Step 1: Failing component tests:** name prompt shows only when no name is stored and saves it; toast shows `"<who> <what>"` for 3 s; people chip shows the count; banner shows `"Reconnecting to the lamp hub"` while `everConnected && !connected`; invite card renders the hub URL text; settings hides "Import data" and the API key rows when `owner` is false.
- [ ] **Step 2-4:** FAIL, implement per the approved mockup, PASS. **Step 5:** `npm run web:build` succeeds. **Step 6: Commit** `feat(app): hub UI: name, people, activity, invite, reconnect`

### Task 11: End-to-end test

**Files:**
- Create: `e2e/hub.e2e.mjs`; Modify: `scripts/e2e.mjs` (add a `hub` target)

- [ ] **Step 1:** Script: build web + hub, start the fake lamp (Task 3) and the hub pointed at it, open two Playwright contexts (names "Apurv", "Rahul") on `http://127.0.0.1:<port>`; Rahul taps the first Red collection program; assert Apurv sees the toast and the same now-playing title within 2 s; the fake lamp got exactly 1 arm and 36-44 razer frames/s over 3 s; close both contexts; the stream continues for 2 more seconds; kill and restart the hub with a context open: it reconnects within 5 s.
- [ ] **Step 2: Run** `npm run e2e -- hub --trace off` → PASS. **Step 3: Commit** `test(e2e): two browsers drive one lamp through the hub`

### Task 12: Real lamp on the Mac (with Apurv)

- [ ] **Step 1:** `npm run hub:package` → `dist-hub/lamp-hub.zip`; copy to project files.
- [ ] **Step 2:** With Apurv's go-ahead, over Remote Control on his Mac: check `node -v` (install Node LTS if missing, with his OK), unzip, start the hub against 192.168.1.66, open the link on his iPhone in Safari.
- [ ] **Step 3:** Apurv judges: Engine Lab test glide via browser vs the iPhone build `66abaf0`; a friend's phone joining; lock the iPhone and the lamp keeps playing. Record findings in the `real-lamp-findings` memory.
