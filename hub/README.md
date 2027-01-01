# Lamp Hub

The hub runs on your Mac and drives the lamp. Any phone or laptop on your home Wi-Fi controls it from a browser.

1. Install Node: go to nodejs.org, download the LTS version and install it.
2. Unzip `lamp-hub.zip`. Keep the folder anywhere, for example in Documents.
3. Double-click `Start Lamp Hub.command`. The first time, macOS blocks it. Open System Settings > Privacy & Security, scroll down and click Open Anyway, then double-click it again. (Or paste this one line in Terminal once: `xattr -dr com.apple.quarantine ~/Downloads/lamp-hub`, using the folder where you unzipped it.)
4. If your Mac asks whether Node may accept incoming network connections, click Allow.
5. On your iPhone, open the link the Terminal window shows (or scan its QR code with the camera). To change keys or import data from the iPhone, type the pairing code it shows.
6. Share the same link with friends on your Wi-Fi. They can play with the lamp too. Keep the Terminal window open while the hub runs; close it to stop.

While the hub runs, it turns off AirDrop's Wi-Fi scanning (it makes short Wi-Fi gaps that show as hitches on the lamp), so your Mac may ask for its password once. AirDrop and Handoff come back when you close the window. If you skip the password, the hub still runs, but the lamp may stutter.
