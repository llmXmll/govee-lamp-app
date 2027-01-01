# Lamp Studio in the browser, driven by a hub on the Mac

Date: 2026-12-03. Owner: Apurv. Status: draft for approval.

## Intent

Apurv wants to open Lamp Studio in a browser and share a link with friends, so that anyone at his
place can control the H8076A lamp from their own phone or laptop and have fun with it, with nothing to
install. Second win: the lamp keeps playing when Apurv's iPhone locks (today iOS suspends the app, the
stream stops and the lamp falls back to its old look).

## Decisions Apurv made (2026-12-03)

- **Same Wi-Fi only.** Friends must be on his home Wi-Fi. No internet tunnel, no accounts.
- **Free for all.** Anyone can change anything; the latest change wins. The app shows who made it.
- **Hub on his Mac** (not a Raspberry Pi for now; the code must stay portable to one).
- **The full app** in the browser, not a cut-down party page.
- **It must be SMOOTH.** As smooth as the iPhone build `66abaf0` he called perfect.
- **He keeps using the iPhone app whenever he wants**, but mostly uses the hub from a browser. The
  two must never fight over the lamp.
- (Suggestions shown to him, not objected to:) one-time Export on the iPhone, Import in the web app,
  to bring his library and Engine Lab settings over; friends can do everything except API keys,
  Import data and Lamp Lab (Mac only), and get 20 AI messages an hour each.

## Goals

1. `http://<mac-name>.local:8080` (and the Mac's IP) opens the full Lamp Studio on any phone or laptop
   on the Wi-Fi: Home, collections, Library, Studio, Engine Lab, AI, Settings.
2. Every browser controls the one real lamp; every browser sees the same live lamp state, the same
   now-playing program and the same library, within ~100 ms.
3. Lamp animation is exactly the proven engine: one stream, 40/s on one clock (Engine Lab values),
   easing, flash guard, razer streaming with 14 zones bottom first, arm once.
4. The lamp keeps playing when every browser is closed, until someone changes it or the hub stops.
5. Apurv starts it with one command on the Mac (later: one double-click), and the app shows an
   "Invite friends" link and QR code.

## Non-goals

- Access from outside the home Wi-Fi.
- Accounts, passwords, roles or turns.
- Removing the iPhone app's direct mode: with no hub on the Wi-Fi it works on its own as today.
- A Raspberry Pi image (portable code only).

## Anti-goals (it fails even if it works if...)

- The lamp stutters, jumps or blanks because of a phone: a slow phone, a locked phone, a phone on
  weak Wi-Fi, two phones at once, a phone closing mid-animation.
- Two streams fight over the lamp (a second razer arm blanks the lamp).
- Friends see a cluttered or broken UI; any screen that cannot work in the browser must be hidden,
  never shown broken.

## Constraints and facts

- Browsers cannot send UDP, so the lamp can only be reached through the hub.
- Lamp facts: `real-lamp-findings` memory and `docs/research/PROTOCOL.md`. Razer streaming, 14 zones,
  40/s best, a second arm blanks the lamp (re-arm only after a 30 s rest), the lamp pauses itself
  ~100 ms a few times a second (not fixable from the sender), colours survive brightness commands.
- The lamp's IP is 192.168.1.66 (discovery code exists; the hub uses the same unicast sweep).
- Existing code is built for reuse: `createPlayer(deps)` is injectable, `createLanClient(socket)`
  takes any `UdpSocket`, `render`, `packets`, `easing`, `flash`, `soften`, collections are pure TS.
  Non-pure edges are `udp.ts` (Swift module), `lanShared.ts`/`register.ts`/`player.ts` singletons
  (AppState, expo-keep-awake), `store.ts` (AsyncStorage), `secrets.ts` (expo-secure-store).
- The app already builds for web (`npx expo export -p web`, `RoomLamp.web.tsx`, `_layout.web.tsx`),
  today running on the demo lamp.
- Mac: Node is needed (check on his Mac; install if missing). macOS sleeps on lid close; while the hub
  runs it holds a `caffeinate` assertion so an open, idle Mac does not sleep. Lid closed = hub paused,
  the lamp falls back to its last look (stated in the app).

## Approaches considered

| | Where the engine runs | Trade-off |
|---|---|---|
| A (picked) | **On the hub.** Browsers send actions, the hub plays and streams. | One clock, one stream, phones can't cause stutter, keeps playing with no browser open. Needs a remote mirror of the lamp service and player on web. |
| B | In the browser, which streams frames to the hub over WebSocket. | Simplest hub, but browser timers throttle, a locked phone stops the lamp, two browsers fight. Fails the anti-goals. |
| C | Govee cloud API | No streaming, rate-limited. Too slow. |

Where it runs: Mac (picked) over Raspberry Pi (always on, but costs money and setup). What friends
open: the full app (picked by Apurv) over a light party page.

## Design

### 1. The hub (`hub/`, Node, TypeScript)

A Node program bundled into one file (`hub/dist/lamp-hub.mjs`) so the Mac needs only Node.

- **Lamp side:** the real lamp service + player + LAN transport, built from the existing modules
  with Node edges injected: a `UdpSocket` on `node:dgram` (bind 4002, same unicast rule), no AppState,
  no keep-awake (caffeinate instead), a file-backed store instead of AsyncStorage. Exactly one LAN
  client, one transport, one player: the only streamer.
- **State it owns (source of truth):** lamp state and connection status, player state (what is
  playing, params, who started it), the shared app data (programs, panels, favorites, ideas,
  settings incl. Engine Lab values and profiles, capabilities, Lamp Lab result, recent colours),
  and Apurv's Anthropic key. Saved to `~/.lamp-studio/data.json` (key in a separate file, mode 600),
  with a rolling backup so a friend deleting things is undoable by hand.
- **Web side:** one HTTP port (default 8080) serving the static web export and a WebSocket at `/ws`.
- **Protocol (JSON over the WebSocket):** client → hub: `hello {name}`, `call {id, method, args}`
  (lamp service methods, player methods, store actions), `ai {messages}`; hub → client: `welcome`
  (full snapshot), `state` (lamp state / status / player / data patches), `frame` (the frames as
  sent, throttled to 10/s for the preview), `result {id}`, `activity {who, what}`.
  Every `call` is validated (zod schemas already exist for actions, programs, panels, favorites).
- **AI:** the assistant runs on the hub with Apurv's key, so friends can use it without a key.
- **Lamp Lab:** probes run on the hub, triggered from any browser like everything else.

### 2. The app on web (remote mode)

- Web builds pick remote versions of the singletons via `.web.ts` files: `lamp` and `player` keep
  their exact APIs, but forward every call to the hub and mirror the hub's state; `useAppStore` stays
  the same zustand store, hydrated from the hub's snapshot and patched live, its write actions sent
  to the hub (optimistic locally, hub wins). Screens and hooks do not change.
- Optimistic UI: controls update locally at once (UI feels instant), the hub confirms.
- The lamp preview uses the hub's `frame` messages (10/s), so every phone shows the real lamp.
- **Who is here:** first visit asks for a name (stored in the browser). A small chip shows how many
  are connected; a short toast shows "Rahul played Blood Moon" when someone else changes the lamp.
- **Invite friends** in Settings: the link and a QR code.
- **Hub lost:** a banner "Reconnecting to the lamp hub" and automatic retry; controls disabled
  meanwhile. iPhone-only items (Bluetooth, local network permission text, iOS install notes) hidden.
- Look and feel: unchanged from the app (the approved design). New UI pieces (name prompt, people
  chip, toast, invite card, reconnect banner) get a mockup for Apurv's approval before they are built.

### 2b. The iPhone app and the hub (no fighting)

- On launch and on returning to the foreground, the native app looks for the hub (the saved hub
  address, then `<lamp IP's /24>:8080` unicast probe of `/hub.json`; no multicast). If a hub answers,
  the app runs in **remote mode**: the same remote `lamp` / `player` / store mirrors as the web build
  (React Native has WebSocket), so it is just one more controller of the hub and never streams. If no
  hub answers, it is **direct mode**, exactly as today. A small "via Mac hub" / "direct" line in
  Settings shows which, with a switch to force direct mode.
- If the hub disappears while the app is in remote mode, the app shows the reconnect banner; it does
  not silently start streaming (a hub that comes back would then arm a second stream).
- If the hub starts while the app is streaming directly, the hub sees the lamp already armed
  (`status` reply) and waits; the app hands over on its next foreground check (stops streaming,
  disarms, switches to remote mode), then the hub arms after the lamp's rest. Edge case; best effort.

### 2c. Owner-only actions and limits

- "Owner" = a browser on the Mac itself (request from 127.0.0.1 / the Mac's own address) or the
  iPhone app in remote mode after a one-time pairing code shown in the hub's Terminal.
- Owner only: API keys, Import data, Lamp Lab. The hub refuses these calls from anyone else and the
  app hides those rows for non-owners.
- AI: 20 messages per hour per person (by name + browser id) for non-owners; owner unlimited.
- AI chat history stays in each browser; the hub runs the model call and returns the turn; the
  browser's executor runs its actions through the remote lamp (so the "takeover" rule treats changes
  from other people like a manual change). Haptics, onboarding and the name stay per device.
- Day one: the web app's existing Import (owner only) takes the iPhone's Export once.

### 3. Smoothness rules

- The hub's player is the only lamp clock. Browsers never send frames.
- Engine Lab values on the hub decide rate, softness and speed, exactly as on the iPhone.
- Several people changing things: each change is applied in arrival order through the same player,
  so the lamp switches looks cleanly (the player already cancels and restarts without re-arming).
- WebSocket traffic is small; frame previews are throttled and dropped for slow clients (never queued).

### 4. Running it on the Mac

- `npm run hub` from the repo (dev), and a release zip: `lamp-hub.mjs` + `web/` + `Start Lamp
  Hub.command` (double-click). First run asks the lamp IP or finds it.
- The hub prints the link and QR code in Terminal too.

## Left to the builder

- Exact WebSocket message schemas and file names; the bundler (esbuild is fine).
- How to split the singletons for Node vs web vs native with the least churn.
- Throttling numbers beyond those stated, reconnect backoff.
- Test approach: unit tests for the hub core with a fake UDP socket and fake clock; an end-to-end
  test (hub + a fake lamp UDP listener + Playwright on the web export) checking that two browsers see
  each other's changes and the fake lamp receives one steady 40/s razer stream.
