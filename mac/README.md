# Lamp Studio for Mac

The Mac app is the lamp hub with a window: it starts the bundled hub (Node + `lamp-hub.mjs`), shows
the web app, and owns the lamp. While it runs, the iPhone app becomes a remote and friends on the
Wi-Fi open the link from **Lamp > Copy Link for Friends**.

## Build and install (on the Mac, once)

```
npm run mac:build      # dist-mac/Lamp Studio.app (+ .zip), ~2-5 min the first time
bash mac/install.sh    # copies it to /Applications and opens it
```

Needs Xcode (or `xcode-select --install`) and Node for the build itself. The app is signed ad-hoc:
no Apple account, nothing expires, no weekly re-sign. It only runs on Macs you build it on
(or copy it to and `codesign -s -` again). `SKIP_WEB=1 npm run mac:build` reuses the last web and
hub build to iterate on the Swift shell.

## First launch

- macOS asks to allow **Local Network**: Allow (that is the lamp).
- A password dialog: Lamp Studio turns AirDrop's Wi-Fi scanning off while it runs, because its gaps
  show as hitches on the lamp. Cancel is fine; **Lamp > Smooth Wi-Fi** asks again.
- Data lives in `~/.lamp-studio` (the same folder the `Start Lamp Hub.command` used), so the
  capabilities and library carry over. The hub log is in `~/Library/Logs/Lamp Studio/hub.log`
  (**Lamp > Show Hub Log**).

If a hub is already running on port 8080 (the `.command`, or another copy of the app), the app
shows that hub instead of starting a second one.

## Files

- `Sources/main.swift`: the whole app (AppKit window, WKWebView, hub process, menu, awdl0 helper).
- `Info.plist`: bundle id `com.llmxmll.lampstudio.mac`, Local Network text, local networking.
- `smooth-wifi.sh`: runs as root while the app lives; `awdl0` down, back up when the app quits.
- `build.sh` / `install.sh`: see above. `node-version` pins the bundled Node.
