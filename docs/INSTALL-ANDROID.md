# Install Lamp Studio on an Android phone

No developer account, no Play Store: the APK is sideloaded.

## Get the app file

1. On GitHub, open **Actions > Android build**, pick the latest green run, download the
   **LampStudio-apk** artifact and unzip it: `LampStudio.apk`.
2. Send the file to the phone (Drive, a cable, a chat to yourself).

## Put it on your phone

1. Tap `LampStudio.apk` in the phone's Files app.
2. When asked, allow installs from that app (Files, Chrome or Drive) once.
3. Install. Android warns that the app is unknown: that is expected for a sideloaded app.

## First launch

- Phone and lamp on the same Wi-Fi; LAN Control on in the Govee Home app.
- Open Lamp Studio, go to Connect, let the scan find the lamp (or type its IP).
- On a dock: Settings > Display > Screen timeout to a long value, or keep the app on screen while an
  effect plays (the app holds the screen awake while an animation runs, exactly as on iOS).

## Updating

Install the new APK over the old one; the app keeps its library and settings.
