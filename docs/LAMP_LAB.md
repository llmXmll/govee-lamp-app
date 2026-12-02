# Lamp Lab (about 5 minutes)
1. Install the new build. When iPhone asks about Local Network, tap Allow.
2. Govee Home app: your floor lamp > settings > turn on LAN Control.
3. Lamp Studio > Settings > Check my lamp (Lamp Lab).
4. Stand where you can see the whole lamp. Tap "Run all tests". When a question appears, look at the lamp and tap the answer. About 5 minutes.
5. The Streaming test asks first because it is undocumented. Say yes: it is the lamp's fast lane (one small packet paints all 14 zones), and once it passes, every program and segment paint uses it. It also asks where the red block is and whether a sweep looked smooth, stepping the speed down until you say yes. The lamp is turned back to normal afterwards.
6. Results are saved on the phone: programs then run at the frame rate your lamp handled, with the segment count it showed.
Run it again after a firmware update, or tap one row to redo just that test.

While it runs, the picture at the top shows what the lamp is being told to show. Tap **Stop** (or leave the app) at any time: the lamp goes back to the look it had and nothing half-measured is saved.

## Reading the rows
- **White dot**: passed. **Amber dot**: worked, but something needs a look; the reason is written under the row. **Red dot**: failed.
- **Frame rate ceiling** tests the older colour-by-colour route. "Phone was late" means the phone could not keep the rate, so the run says nothing about the lamp: close other apps and tap the row again. "Lamp falls behind" means the lamp went quiet after the stream: that route is then capped at 5 fps, and Streaming is the one that matters.
- **Streaming** ends with a frame rate ("Streaming: yes · 14 zones · 60 fps"). That number is what animations run at.
