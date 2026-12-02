# Install Lamp Studio on your iPhone

Free. No developer account. Takes about 10 minutes the first time.

## Get the app file

1. Open the project on GitHub, then **Releases**.
2. Download `LampStudio.ipa` from the newest release.
   (No release yet? Go to **Actions**, open the latest "iOS build", download `LampStudio-ipa` at the bottom, unzip it.)

## Put it on your phone

3. Install **Sideloadly** from sideloadly.io (Mac or Windows).
4. Open Sideloadly and sign in with your normal Apple ID.
5. Plug your iPhone into the computer. Tap **Trust** on the phone if asked.
6. Drag `LampStudio.ipa` into Sideloadly and press **Start**.
7. On the iPhone: **Settings > Privacy & Security > Developer Mode** > turn on. The phone restarts.
8. On the iPhone: **Settings > General > VPN & Device Management** > tap your Apple ID > **Trust**.

## First launch

9. Open **Lamp Studio**.
10. When it asks for **Local Network**, tap **Allow**. The app needs it to find the lamp.
11. In the **Govee Home** app: open the lamp > settings > turn on **LAN Control**.
12. In Lamp Studio, tap the pill beside the title on Home (it says **Demo lamp**). On **Your lamp**, tap **Scan my Wi-Fi** and pick the lamp. Phone and lamp must be on the same Wi-Fi.
13. The lamp turns green and the app asks whether you see it. Answer honestly: **Yes** unlocks segments, effects and smooth animation over Wi-Fi.
14. Then **Settings > Check my lamp (Lamp Lab)** and **Run all tests** (about 5 minutes, see `docs/LAMP_LAB.md`). It measures your lamp's real frame rate and segment count.

No lamp nearby? Tap **Use demo lamp for now**: every look plays on the lamp inside the app.

## If the lamp stops answering

- The app finds the lamp again by itself when its address changes (router restart). Open the app and give it a few seconds.
- Still nothing: **Settings > Connection > Reconnect**, and check that LAN Control is still on in Govee Home.

## Every 7 days

A free Apple ID lets the app run for 7 days. When it stops opening, repeat steps 4 to 6. Your data stays.
