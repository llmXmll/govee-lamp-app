# Lamp Studio for Mac: design

Date: 2026-12-03. Owner: Apurv. Branch: `claude/project-thread-qzcn00` (on top of the hub branch).

## Intent

Apurv wants Lamp Studio as a real Mac app on his M4 MacBook Air: install once, never re-sign, same
look as the iPhone app (red, lamp glow, smooth), controls the lamp at 192.168.1.66 over the LAN.
When the Mac app runs, the iPhone app turns into a remote (it already does that when it finds a hub)
and friends on the Wi-Fi still get the browser link.

## What exists

The app is Expo / React Native, not Swift. The Mac already has a **hub** (PR #2): `hub/` is a Node
program (`lamp-hub.mjs`) that owns the lamp and the engine clock and serves the built web app plus a
WebSocket at `http://<mac>:8080`. Today it is started by double-clicking `Start Lamp Hub.command`,
which needs Node installed, a Terminal window left open, and a `sudo` password to turn AirDrop's
`awdl0` off (its Wi-Fi gaps show as hitches on the lamp).

## Goals

- One `Lamp Studio.app`: Dock icon, its own window, Cmd-Q quits, nothing else to install.
- Signed ad-hoc (`codesign -s -`): no Apple account, no 7-day expiry, nothing to renew.
- Same UI as the hub's web app, the same hub code: no second engine, no second protocol.
- Keeps Apurv's existing hub data (`~/.lamp-studio`): capabilities, library, names.
- Still turns AirDrop's Wi-Fi scanning off while running (one password dialog), restores it on quit.
- Friends' link and the pairing code one click away (menu).

## Non-goals / anti-goals

- No App Store, no notarization, no distribution beyond this Mac.
- No port to react-native-macos (Expo SDK 58 does not support it; weeks of work).
- No "Designed for iPad" build: a free Apple ID provisioning profile expires in 7 days.
- Must not fight the iPhone app for the lamp: the hub arm/release rules stay as they are.

## Approaches considered

1. **Swift AppKit shell + bundled hub** (chosen). A small Swift app (one file, `swiftc`, no Xcode
   project) with a `WKWebView`. On launch it starts the bundled `node` + `lamp-hub.mjs`, waits for
   `/hub.json`, loads `http://127.0.0.1:<port>` (loopback with the hub's own Origin: the hub treats
   it as the owner). Node's arm64 binary is bundled in `Contents/Resources`, so nothing to install.
   ~30 MB plus Node (~110 MB). Ad-hoc signed; built on the Mac via Remote Control.
2. **Electron**: same web app in Chromium, ~250 MB, less Mac-like, same signing story. Only win: it
   can be packaged in the cloud. Not worth the weight.
3. **react-native-macos**: rejected above.

## Design

### Bundle layout

```
Lamp Studio.app/Contents/
  MacOS/Lamp Studio          Swift binary (AppKit + WebKit)
  Resources/
    node                     Node LTS arm64 binary (downloaded at build time, verified by SHA-256)
    lamp-hub.mjs             hub bundle (hub/build.mjs output)
    web/                     expo export -p web output
    smooth-wifi.sh           the awdl0 helper (runs as root, see below)
    AppIcon.icns             from assets/icon.png
  Info.plist                 bundle id com.llmxmll.lampstudio.mac, NSLocalNetworkUsageDescription,
                             LSMinimumSystemVersion 14.0
```

### Launch sequence (Swift)

1. If `http://127.0.0.1:8080/hub.json` already answers (a hub from the `.command` or a second copy
   of the app), do not start a second hub: just show that one. Otherwise spawn
   `Resources/node Resources/lamp-hub.mjs --web Resources/web` (data dir stays the default
   `~/.lamp-studio`). Hub stdout/stderr go to `~/Library/Logs/Lamp Studio/hub.log`.
2. Poll `/hub.json` every 200 ms, up to 15 s. Meanwhile the window shows a dark screen with the red
   glow and "Starting". If the hub exits or the wait runs out, show the last log lines and a Retry
   button.
3. Load `http://127.0.0.1:8080/` in the WKWebView. The window is 1180 x 820 by default, resizable,
   remembers its frame. Title "Lamp Studio". Dark appearance.
4. Smooth Wi-Fi: once per launch, run `smooth-wifi.sh <app pid>` with administrator rights through
   `osascript` (`do shell script ... with administrator privileges`): one macOS password dialog.
   The script turns `awdl0` down, keeps it down every 30 s, and brings it up when the app's pid
   exits. Cancelling the dialog is fine: the app keeps running, the lamp may stutter, and the
   "Smooth Wi-Fi" menu item lets him try again.
5. Quit: SIGTERM to the hub (it disarms the lamp, saves, exits), wait up to 3 s, then quit. The
   helper notices the pid is gone and restores awdl0.

### Menu

App: About, Quit. Edit: standard (copy/paste works in the web view). Lamp: "Open in Browser",
"Copy link for friends" (the LAN `http://<ip>:8080` the hub prints), "Show pairing code"
(read from the hub's stdout), "Smooth Wi-Fi (turn AirDrop off while running)", "Reload".
Window: standard.

### Build (`mac/build.sh`, runs on the Mac)

`npm ci` (if needed) -> `npm run web:build` -> `npm run hub:build` -> download Node (pinned
version + SHA-256, cached in `mac/.cache`) -> `iconutil` icon -> `swiftc -O` -> assemble bundle ->
`codesign -s - --force --deep` -> `dist-mac/Lamp Studio.app` and `dist-mac/Lamp Studio.zip`.
`mac/install.sh` copies it to `/Applications` and opens it. `npm run mac:build` wraps it.

### Why no sandbox / entitlements

An ad-hoc signed, non-sandboxed app needs no network entitlements. macOS still asks once for
Local Network access (Info.plist `NSLocalNetworkUsageDescription` explains it); the Node child is
attributed to the app.

### Tests

Swift cannot compile in the cloud sandbox. Unit tests cover what can run here: the plist is valid
and names the required keys, `smooth-wifi.sh` behaves with stubbed `ifconfig`/`kill` (like
`hub/test/startCommand.test.ts`), `build.sh` passes `bash -n` and references files that exist.
The real build and a launch check run on Apurv's Mac through Remote Control.

## Left to the builder

Window min size, the exact starting-screen glow, log rotation. The hub's existing `caffeinate`
keeps the Mac awake while the app runs; nothing more needed.
