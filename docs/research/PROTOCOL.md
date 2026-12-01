# Govee H8076 / H8076A floor lamp: protocol specification for Lamp Studio

This is the single source of protocol facts for the app (`app:CLAUDE.md`). It merges six research notes in `docs/research/raw/` (`lan.md`, `packets.md`, `ble.md`, `scenes.md`, `device.md`, `rn.md`), settles where they disagree, and lists what is still open. Written 2026-12-01.

**Nothing in any source was captured from an H8076.** The lamp's own evidence is limited to three things:

- its Govee Platform API v2 capability list (`disforw/h8076.json`);
- Govee's official LAN list (`damient/docs/lan-supported-devices.md:310`);
- its firmware scene set, generated from Govee's library for this SKU (`Galorhallen/pkg/data/model_scenes.json:67,352`).

Everything else comes from the **H6076**, which is the same lamp family, or from protocol-wide behaviour. Every statement says which.

### How to read this document

**Applicability tags** (H8076):

| Tag | Meaning |
|---|---|
| **[confirmed]** | Shown for the H8076 itself (the three sources above), or a platform rule that does not depend on the lamp. |
| **[likely]** | Shown on the H6076 twin or across the whole Govee family, with no evidence against it. |
| **[unknown]** | No evidence either way, or the sources conflict and nothing settles it. Test on the lamp (§10). |
| **[unlikely]** | The evidence points against it. Do not build on it. |

**Confidence** (high / medium / low) rates the command reference itself, separately from the tag.

**Citations** are `path:line` inside `/home/user/ref/<repository>/`. Repository names are shortened:

| Alias | Repository (under `/home/user/ref/`) | Sub-aliases |
|---|---|---|
| `damient/` | `damient_govee-toolkit` | |
| `teh-hippo/` | `teh-hippo_ha-govee-led-ble` | `teh-hippo/cc/` = `custom_components/ha_govee_led_ble/`; `teh-hippo/kaitai/` = `tools/ble/kaitai/` |
| `lasswellt/` | `lasswellt_govee-homeassistant` | `GPR` = `lasswellt_govee-homeassistant/docs/govee-protocol-reference.md` |
| `Galorhallen/` | `Galorhallen_govee-local-api` | `Galorhallen/pkg/` = `src/govee_local_api/` |
| `wez/` | `wez_govee2mqtt` | |
| `homebridge/` | `homebridge-plugins_homebridge-govee` | |
| `Mavrrick/` | `Mavrrick_Hubitat-by-Mavrrick` | `Basic_Lamp.json` = `Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json` |
| `egold/` | `egold555_Govee-Reverse-Engineering` | |
| `dreamsync/` | `BrianHuang05_dreamsync` | |
| `Beshelmek/` | `Beshelmek_govee_ble_lights` | |
| `Fefedu/` | `Fefedu973_govee-control-center` | |
| `JimmyJammed/` | `JimmyJammed_govee-lan-api-plus` | |
| `disforw/` | `disforw_goveelife` | `disforw/h8076.json` = `tests/fixtures/device_responses/h8076_2025-10-16.json`; `disforw/h6076.json` = `…/h6076_2026-01-22.json` |

- `raw/<note>.md §n` points to a section of one of our research notes. Those notes carry the long-form citations behind a summary line here.
- `app:` paths are relative to the app repository root, `/home/user/govee-lamp-app/`.
- `[web]` marks a vendor page outside the repos (manual, product page, Matter listing), listed in `raw/device.md` Appendix C. Medium trust.
- "Platform knowledge" marks an iOS / Android / Expo rule that is not in the reference repos. Each one is rated in `raw/rn.md` §1.

**Test vectors.** Every complete frame, packet and datagram in this document, in hex and in base64, is produced by a script, not typed. The one exception is a quoted source string in §3.5.3, which the script reproduces byte for byte. Short byte fragments in prose and in layout diagrams, such as opcodes (`33 05 04`) and masks (`7f 00`), are typed. The script is `/home/user/scratch-scripts/final/synth/synth_vectors.py`, run with `python3 -I`. It imports nothing from the reference repositories.

- It builds 269 vectors. They are in `docs/research/test_vectors.json` as `[{name, description, hex, base64}]`. A vector's name is shown as `vec <name>`.
- It runs 478 checks, and all 478 pass:
  - the XOR checksum of every 20-byte frame;
  - re-assembly of all 101 library scene parameters from their A3 frames;
  - byte-for-byte reproduction of published vectors: damient's goldens, wez's FOREST scene, Mavrrick's H6076 frames, teh-hippo's vectors, egold's captures, the H6008 V1 handshake capture, the H1270 and H3001 V2 vectors, and damient's Wi-Fi provisioning example.
- `/home/user/scratch-scripts/final/synth/render_protocol.py` writes this file from a template. It fails if a vector name is unknown, if a checksum is wrong, or if the ten required section headings change.
- **base64** is the standard alphabet with `=` padding, exactly as the frame appears inside a LAN `ptReal` command array. A 20-byte frame is always 28 characters.

**The machine-readable profile** is `docs/research/h8076_profile.json` (§8.3).

**The app must change** its segment count, Kelvin range and several docs and types. The list is in §8.6.

## 1. Transport strategy (what to use for what, priority order, fallbacks)

### 1.1 The transports

| Transport | What it is | Carries | Needs | H8076 | Section |
|---|---|---|---|---|---|
| **LAN, documented JSON** | UDP to `<ip>:4003`, replies to our port 4002: `turn`, `brightness`, `colorwc`, `devStatus` | power, master brightness, whole-lamp colour or white, basic state read | "LAN Control" switched on in Govee Home; phone and lamp on one subnet; iOS Local Network permission | **[confirmed]** listed by Govee (`damient/docs/lan-supported-devices.md:310`); **[likely]** works | §2 |
| **LAN `ptReal`** | the same UDP socket; JSON carrying base64 20-byte command frames | everything in §3: segments, segment brightness, gradient, scenes, uploads, DIY, music | as above | **[likely] supported, unconfirmed on any H6076/H8076 hardware.** Driver and library code send scenes over LAN `ptReal` for the H6076 (`Mavrrick/Govee/v2/Mavrrick.Govee_LAN_API.groovy:360-381,653`) and generate them for the H8076 (`Galorhallen/pkg/data/model_scenes.json:352`), but no test statement exists, and the H6008 bulb ignores every `ptReal` frame over LAN (`damient/devices/H6008.yaml:264-270`). Gated by `lanPtReal` (§1.4 rule 3, §10.2 L2a). UNVERIFIED - test on the real lamp | §2.4.6, §3 |
| **LAN `razer`** | the same UDP socket; variable-length `BB` frames for per-zone streaming | fast animation and phone-microphone sync | as above, plus DreamView firmware | **[unknown]**: works on some lamps, renders nothing on others (`damient/devices/H6022.yaml:11`, `damient/devices/H6008.yaml:183-187`) | §5 |
| **BLE** | GATT service `…1910`, the same 20-byte frames, very likely behind Govee's link encryption | everything `ptReal` carries, plus real state reads, acknowledgements and Wi-Fi provisioning | Bluetooth permission; the lamp in radio range; the Govee app disconnected (one central at a time) | **[likely]** with encryption; plaintext-only **[unlikely]** | §6 |
| **Cloud** | Govee Platform API v2, HTTPS | power, brightness, colour, Kelvin, segments, gradient, scenes, DIY, snapshots, music, dreamView | the user's own API key; internet | **[confirmed]**: the capability list is the lamp's own (`disforw/h8076.json:7-267`) | §7 |
| **Demo** | in-app simulated lamp | everything, for UI work | nothing | n/a | `app:docs/ARCHITECTURE.md:106-108` |

### 1.2 Priority order

**Connection order: `AUTO_ORDER = ['lan', 'ble', 'cloud', 'demo']`.**

1. **LAN first.** It needs no account, has the lowest latency (16 ms read round trip on a sibling, `damient/devices/H61A0.yaml:292-296`), and carries nearly every feature. It also leaves the lamp free for the Govee app.
2. **BLE second**, but only if a short scan (3 s or less) finds the lamp. BLE is phase 2. Until the BLE transport ships, the order is the current `['lan', 'cloud', 'demo']` (`app:src/lib/lamp/connection.ts:28`; `app:docs/ARCHITECTURE.md:244`).
3. **Cloud third.** It is only possible when the user has stored an API key. It has seconds of latency, a budget of 10 requests per minute per device, and no proof that a command was applied (§7).
4. **Demo last**, so the UI always works.

**Within LAN, per feature:**

- Use the **documented JSON** command when one exists (power, master brightness, whole-lamp colour or white). It is the only path the lamp reads back through `devStatus`.
- Use **`ptReal`** for everything else.
- Use **`razer`** for streaming only after the on-device test (§10.2, step L14) marks `razerStreaming` as confirmed or likely. Until then, animate through `ptReal` (§5.4).

### 1.3 What to use for what

Each `features` entry in `h8076_profile.json` (§8.3) lists these routes in priority order.

| Feature | Primary | Fallbacks, in order | H8076 | Spec |
|---|---|---|---|---|
| Power | LAN `turn` | LAN `ptReal` `33 01`, BLE, cloud `powerSwitch` | [confirmed] | §2.4.1, §3.5.1 |
| Master brightness 1-100 % | LAN `brightness` | `ptReal` `33 04`, BLE, cloud `brightness` | [confirmed] | §2.4.2, §3.5.2 |
| Whole-lamp colour | LAN `colorwc` (Kelvin 0) | `ptReal` `33 05 15 01` with mask `7f 00`, BLE, cloud `colorRgb` | [confirmed] | §2.4.3, §3.5.3 |
| Whole-lamp white (Kelvin) | LAN `colorwc` (colour 0,0,0) | `ptReal` white frame, BLE, cloud `colorTemperatureK` | [confirmed] (range unknown) | §2.4.3, §3.5.4 |
| Segment colours (7) | `ptReal` `33 05 15 01`, one frame per distinct colour | BLE, cloud `segmentedColorRgb` (one colour per call) | [confirmed] | §3.5.3 |
| Segment brightness | `ptReal` `33 05 15 02` | BLE (proven on siblings), cloud `segmentedBrightness` | [confirmed] (LAN path unknown) | §3.5.5 |
| All 7 levels in one frame | `ptReal` `33 05 15 03` | BLE | [unknown] | §3.5.6 |
| White on some segments | `ptReal` masked white frame | RGB-mixed white through the colour frame | [unknown] | §3.5.4 |
| Gradient (zone blending) | `ptReal` `33 a3` | BLE, cloud `gradientToggle` | [confirmed] (mapping likely) | §3.5.7 |
| Firmware scenes (9), night light | `ptReal` `33 05 04 <code>` | BLE, cloud `lightScene` | [confirmed] | §4.1 |
| Library scenes (101) | `ptReal` A3 upload + play | BLE, cloud `lightScene {id, paramId}` | [likely] | §4.2 |
| Custom layered effects (AI programs) | `ptReal` A3 type 02 + scene 402 | BLE | [likely], medium-high (Govee app on the H6076) | §4.4 |
| DIY from the Govee app | cloud `diyScene` | none (Tap-to-Run export needs the account login, §4.6.4) | [confirmed] | §4.6.2 |
| DIY made by the app | `ptReal` A3 type 04 + `33 05 0a 18 00` | BLE | [likely] flat, [unknown] painted | §4.6.3 |
| Snapshots | app-local state replay (§4.7) | cloud `snapshot` for Govee-app snapshots | cloud [confirmed] | §4.7 |
| Music, lamp microphone (6 modes) | `ptReal` `33 05 0f` | BLE, cloud `musicMode` | [confirmed] feature; frame mapping medium/low | §4.8 |
| Music, 6 newer companion modes | `ptReal` A3 type 41 + `33 05 0f` | BLE | [unknown] | §4.8.4 |
| Music, phone microphone | `razer` if confirmed, else `ptReal` colour frames | BLE (4 fps) | [likely] (phone side confirmed) | §5.6 |
| Animation (app programs) | `razer` if confirmed, else `ptReal` | BLE | [likely] | §5.4 |
| State: power, brightness, colour, Kelvin | LAN `devStatus` | BLE `aa` reads, cloud `/device/state` | [likely] | §2.4.4 |
| State: segments, levels, mode, scene code | BLE `aa a5`, `aa 05` | none (LAN and cloud cannot) | [likely] | §3.5.11 |
| Firmware versions | LAN scan reply | BLE `aa 06`, `aa 07 03` | [likely] | §2.3 |
| `razer` armed flag | LAN `status` | none | [unknown] | §2.4.5 |
| DreamView session off | cloud: dismiss every `DreamViewScenic` virtual device (`powerSwitch` 1), then `dreamViewToggle` = 0 on the lamp | none | [confirmed] exists; effect [unknown] | §5.1 |
| Wi-Fi (re)provisioning | BLE only | none | [likely] | §6.9 |
| On-device timers, sleep, wake | none yet (Govee Home) | BLE read probes only | [likely] exist; protocol [unknown] | §3.5.11, §9.8 |
| Power-on behaviour, low blue light | none | none | [unlikely] | §8.4 |
| Matter | not used | none | [confirmed] certified [web] | §8.1 |

### 1.4 Fallback rules

1. **Choosing a transport at start.** Probe the cached LAN IP (§2.3.4). If there is no reply, run the /24 sweep. If that finds nothing, or the OS reports `LOCAL_NETWORK_DENIED`:
   - try BLE (once it ships), but only if a scan of 3 s or less sees the lamp;
   - then cloud, if a key is stored;
   - then demo.
   Show the reason in the status line; never show an error dialog for this.
2. **When a feature is missing.** If the active transport cannot carry a feature, use the next route in §1.3 for that feature only. If no route is left, **fail explicitly** with `LampError('unsupported')`. Never approximate silently. damient's SDK takes the same rule: a command outside the carried set "fails explicitly; it is never approximated" (`damient/docs/protocol/cloud.md:144-147`).
3. **`razer` gate.** A `lan:razer` route may be used only when the `razerStreaming` feature is `confirmed` or `likely` in the stored profile. Otherwise skip to `lan:ptReal`.
   - **`ptReal` gate.** A `lan:ptReal` route may be used only when the `lanPtReal` feature is `confirmed` or `likely` in the stored profile. It ships as `unknown`, so until the acceptance check (§10.2 L2a) passes, segment, scene, gradient, music, DIY and animation features skip to BLE (once it ships) or the cloud route, and features with no other route fail with `LampError('unsupported')`. Reason: an ignored `ptReal` is silent and would show success in the UI (`homebridge/lib/utils/command-builder.js:205-209`; `damient/devices/H6008.yaml:264-270`). The app can run L2a itself as a one-tap "Did the lamp turn green?" check during setup and store the answer.
4. **One stream owner.** Do not drive the lamp from two transports at once while streaming. A BLE or cloud command ends the `razer` channel (`damient/docs/protocol/state.md:67-75`).
5. **What counts as success.** Nothing on LAN acknowledges a write (`damient/docs/protocol/lan.md:167-170`).
   - Documented writes are verified with `devStatus` (§2.5).
   - `ptReal` and `razer` writes are optimistic: the app keeps its own state.
   - A cloud `success` is not proof that the lamp acted (`damient/docs/protocol/cloud.md:79-81`; `GPR:5197`).
   - A BLE `33 <cmd> 00` ack proves receipt, not effect (`damient/docs/protocol/ble.md:101-108`).
6. **Cloud is throttled, never chatty.** Coalesce slider moves and send at most one request per 6 s per device (§7.5).
7. **BLE fails closed.** If the lamp asks for encryption and the handshake fails, disconnect. Never send the command in plaintext (§6.4).
8. **Do not hold BLE.** Release the link when the app goes to the background, or after 15-30 s idle. The Govee app can then connect (§6.8).

## 2. LAN UDP API

Govee lists the H8076 for LAN control as "Govee Floor Lamp (H8076A)" (`damient/docs/lan-supported-devices.md:310`; `damient/docs/lan-supported-devices.json:267`): **[confirmed]**. No LAN capture of an H8076 exists, so every behaviour below is **[likely]** unless a line says otherwise. It rests on measured siblings, the H6022 table lamp, the H61A0 and the H6008 (damient) and the H619D (egold), and on driver and library evidence for the H6076 twin (Mavrrick and Galorhallen code, a lasswellt user report that calls it "LAN-capable"); no H6076 LAN behaviour is recorded as measured. The long-form evidence is `raw/lan.md`.

### 2.1 Prerequisites, ports and encoding

| Role | Destination | Port | Source |
|---|---|---|---|
| Scan request | the lamp's IP, as unicast (§2.3.4) | 4001 | `damient/docs/protocol/lan.md:35`; `wez/src/lan_api.rs:20,27` |
| Every reply (`scan`, `devStatus`, `status`) | the phone's IP | 4002 | `damient/docs/protocol/lan.md:36`; `egold/Products/H619D.md:32,35` |
| Commands and state requests | the lamp's IP | 4003 | `damient/docs/protocol/lan.md:37`; `wez/src/lan_api.rs:25` |

- **Switch it on first.** "LAN Control" must be on for the lamp in Govee Home (`damient/docs/protocol/lan.md:26-29`; `Galorhallen/README.md:12`).
  - If a listed model shows no switch, Govee says: unplug it, power it on and wait about 30 minutes (`damient/docs/lan-supported-devices.md:31-38`).
  - Old firmware can also hide the switch (`wez/src/commands/serve.rs:319-324`).
  - **[confirmed]** that the H8076 is on the list.
- **Encoding.** Each UDP datagram carries one UTF-8 JSON object, `{"msg":{"cmd":"<command>","data":{...}}}` (`damient/docs/protocol/lan.md:39,43-45`; `Galorhallen/pkg/message.py:17-21`).
  - Send compact separators, as Galorhallen and dreamsync do (`Galorhallen/pkg/message.py:21`; `dreamsync/src/dreamsync/output/govee_lan.py:106`).
  - Every byte count in this document is for compact JSON.
  - JSON with spaces also worked on hardware (`egold/Products/H619D.md:169`).
- **No authentication and no encryption** (`damient/docs/protocol/lan.md:9-13`).
- **No write is acknowledged.** Unknown commands and malformed frames are dropped in silence (`damient/docs/protocol/lan.md:167-170,396-398`). A failed probe therefore looks exactly like an unsupported feature, so every LAN test in §10 needs eyes on the lamp.
- **Stray traffic on 4002.** Drop non-JSON or unknown datagrams; do not fail on them (`Galorhallen/pkg/message.py:269-284`; `damient/packages/rust/src/lan/socket.rs:180`).
- **iOS Local Network permission.** The app needs `NSLocalNetworkUsageDescription`. The first send triggers the prompt, and sends fail until the user allows it. This is platform knowledge (`raw/rn.md` §4.5); damient's macOS app shows the same rule (`damient/apps/desktop/src-tauri/Info.plist:17-19`; `damient/packages/rust/src/transport/error.rs:159-169`).

### 2.2 The socket

**Use one UDP socket, bound to `0.0.0.0:4002`, for everything:** scans to 4001, commands to 4003, and every reply.

- **Why 4002.** The lamp replies to port 4002 whatever port the request came from (§2.3.3). Every implementation that reads replies binds 4002 (`wez/src/lan_api.rs:457-465`; `Galorhallen/pkg/controller.py:437`; `homebridge/lib/connection/lan.js:218`; `damient/packages/rust/src/lan/socket.rs:108-127`).
- **Why one socket.** Galorhallen, damient and Fefedu send from the 4002 socket too (`Galorhallen/pkg/controller.py:995-1002`; `damient/packages/rust/src/lan/socket.rs:1-6`; `Fefedu/server/lan.js:50-60,96`). damient says never to recreate the socket for each send (`damient/docs/protocol/lan.md:130-131`).
- **Options.** Set SO_REUSEADDR, and SO_REUSEPORT where it exists, before binding (`Galorhallen/pkg/controller.py:425-437`; `damient/packages/rust/src/lan/socket.rs:115-127`).
- **Never two sockets on 4002 in one app.** With SO_REUSEPORT the OS load-balances unicast datagrams between them, so each sees about half the replies (`lasswellt/custom_components/govee/api/lan_client.py:376-387`; `Galorhallen/pkg/controller.py:154-156`).
- **No multicast and no broadcast.** Lamp Studio has no multicast entitlement (`app:docs/ARCHITECTURE.md:13-14`). Do not join `239.255.255.250`, and do not send to it or to `x.x.x.255`: on iOS both need the entitlement (platform knowledge, `raw/rn.md` §4.5).
- **Read buffer.** 4096 bytes is plenty (`damient/packages/rust/src/lan/socket.rs:20`; `dreamsync/src/dreamsync/output/discovery.py:100`).
- **Matching replies.** Replies carry no request id. Match them by source IP and `cmd`, and keep at most one outstanding read per lamp (`homebridge/lib/connection/lan.js:174-188`; `Galorhallen/pkg/controller.py:891-902`; `JimmyJammed/src/govee_lan_api_plus/client.py:25-26`).
- **Lifecycle.** Close the socket when the app goes to the background and reopen it when the app becomes active (platform knowledge, `raw/rn.md` §4.4-§4.5).
- **Permission errors.** damient treats `HostUnreachable` and `NetworkUnreachable` as the system refusing local network access: "macOS answers 'No route to host' while the local network access is not given" (`damient/packages/rust/src/transport/error.rs:159-169`). So map `EHOSTUNREACH` and `ENETUNREACH`. (`EPERM` comes from Android notes, `raw/rn.md:378,383`, and does not apply to this iOS app.)
  - Report `LOCAL_NETWORK_DENIED`, then close and rebind, **only** when the cached-IP probe send fails this way, or when every send of a sweep fails. A socket that sent before the permission was granted can keep the refusal (`damient/packages/rust/src/lan/transport/mod.rs:135-145`; `damient/packages/rust/crates/server/CHANGELOG.md:18-19`).
  - Ignore errors on individual hosts during the /24 sweep: a send to an absent address can fail on its own after ARP gives up (platform knowledge, not from the repos), and must not raise the "Allow Local Network" message or rebind the socket mid-sweep.
- **If 4002 cannot be bound.** The lamp accepts commands from any source port (`wez/src/lan_api.rs:218-225`; `dreamsync/src/dreamsync/output/govee_lan.py:109-115`). This document's own design: fall back to write-only LAN plus cloud state. No source implements that; wez aborts ("Cannot bind to UDP Port 4002, which is required for the Govee LAN API to function", `wez/src/lan_api.rs:457-465`) and lasswellt leaves its LAN client disabled (`lasswellt/custom_components/govee/api/lan_client.py:388-393`). This is unlikely on a phone.

### 2.3 Discovery

#### 2.3.1 Scan request

Send this to `<ip>:4001`. It is 57 bytes:

```
{"msg":{"cmd":"scan","data":{"account_topic":"reserve"}}}
```

Sources: `damient/packages/rust/src/lan/discovery.rs:49-51`; `Galorhallen/pkg/message.py:37-41`; `homebridge/lib/connection/lan.js:265-270`.

One user saw replies to `{"account":"IH"}` as the data (`lasswellt/docs/_research/2026-06-30_30day-issue-sweep.md:1346,1380-1382`). Send the documented form above.

#### 2.3.2 Scan reply

One reply per lamp arrives on 4002. This is a real capture from an H6008, with the IP and MAC redacted (`damient/tests/fixtures/lan-captures/H6008/scan.json:14-29`):

```json
{"msg":{"cmd":"scan","data":{"ip":"192.0.2.10","device":"AA:BB:CC:DD:EE:FF","sku":"H6008","bleVersionHard":"1.07.03","bleVersionSoft":"1.01.12","wifiVersionHard":"1.07.03","wifiVersionSoft":"1.01.12"}}}
```

| Field | Rule | Source |
|---|---|---|
| `ip` | Missing on some models. Route by the datagram's source address and keep `ip` only for logs. | `wez/src/lan_api.rs:482-494`; `homebridge/lib/connection/lan.js:114-118`; `Galorhallen/pkg/controller.py:910-919` |
| `device` | Required. Colon-hex, 6 bytes (redacted capture) or 8 bytes (real captures). The cloud uses the same id format for the H8076 (`disforw/h8076.json:4`), so the cloud and LAN ids can be matched after normalising the hex. | `lasswellt/custom_components/govee/api/lan_client.py:16-21`; `GPR:1268-1282` |
| `sku` | Required. Expect `H8076`, and accept `H8076A`, case-insensitively (`app:src/lib/govee/profile.ts:32-36`). Which of the two the lamp reports is **[unknown]**. | `Galorhallen/pkg/light_capabilities.py:546-547` |
| `bleVersionHard`, `bleVersionSoft`, `wifiVersionHard`, `wifiVersionSoft` | Store and log them. These are the "firmware versions" of §1.3: behaviour changes with firmware (`damient/docs/protocol/lan.md:347-353`). | `wez/src/lan_api.rs:201-215` |
| `deviceName` | Optional. Seen on the H619D only. | `egold/Products/H619D.md:59` |

**Parse rules.**

- Require `device` and `sku`. damient also requires a parseable `ip` ("A reply missing `device`, `sku` or a parseable `ip` is not a device", `damient/packages/rust/src/lan/discovery.rs:76-96`); this document deliberately does not, because some models omit `ip` (quirk 1).
- Keep only SKUs that pass `isSupportedSku`.
- Drop duplicate replies from the same `device`.
- If `ip` differs from the source address, wez logs a warning and keeps `ip` (`wez/src/lan_api.rs:489-494`). For a phone on the same subnet, the source address is the safer route: this is our recommendation, the sources do not settle it.

#### 2.3.3 Replies are unicast, to port 4002

**Verdict: the lamp replies by unicast to the requester's IP, port 4002, from its own port 4002.** Confidence high.

The evidence:

- **A capture.** "One multicast request, one unicast reply per unit", from `192.0.2.10:4002` (`damient/tests/fixtures/lan-captures/H6008/scan.json:2,15`).
- **damient's documentation and code.** "Discovery (response) | unicast back to the client | 4002" (`damient/docs/protocol/lan.md:36`). The socket comment reads "Replies are unicast"; its multicast join is optional (`damient/packages/rust/src/lan/socket.rs:130-133`).
- **egold, from hardware.** "The device always replies to port 4002 on the sender's host — not back to whatever ephemeral port you sent from" (`egold/Products/H619D.md:35,196`).
- **wez's documentation.** The reply goes to the source IP, "but UDP port 4002 will be used instead of the originating port" (`wez/docs/LAN.md:33-36`).
- **A design that only works if this is true.** dreamsync listens on 4002 and never joins a group (`dreamsync/src/dreamsync/output/discovery.py:79-89`).
  - wez listens on 4002 without a join on that socket (`wez/src/lan_api.rs:457-465`), but its scan Broadcaster joins `239.255.255.250` on its sending socket (`wez/src/lan_api.rs:369-376`); on Linux, where `IP_MULTICAST_ALL` is on by default, that membership can also deliver group datagrams to the 4002 listener (platform knowledge). Weak evidence.
  - homebridge is no evidence: its 4002 receiver joins `239.255.255.250` as soon as it binds (`homebridge/lib/connection/lan.js:218-220`).
  - Caveat: `239.255.255.250` is also the SSDP group, so a host may already be a member through another service. "Works without a join" is supporting evidence, not proof (`raw/lan.md:177`). The verdict rests on the capture, egold's hardware note and damient's documentation.

**The opposing claim is weaker.** lasswellt says scan replies are multicast and that the group must be joined (`GPR:1246-1254`; `lasswellt/custom_components/govee/api/lan.py:39-45`). It is the least reliable source here, for three reasons:

- It contradicts itself: "unicast OR multicast, firmware-dependent" (`lasswellt/custom_components/govee/api/lan.py:37`) and "Devices reply unicast to our 4002 source" (`lasswellt/custom_components/govee/api/lan.py:517`).
- Its maintainer has no LAN hardware (`lasswellt/custom_components/govee/api/lan.py:7-8`).
- Its issue #57 symptom fits a Docker networking problem that the same sweep reports (`lasswellt/docs/_research/2026-06-30_30day-issue-sweep.md:1355`).

**Unicast scans work.** A scan sent straight to `<lamp-ip>:4001` gets the normal reply on 4002. Implementations rely on this on purpose:

- Galorhallen scans manual IPs (`Galorhallen/pkg/controller.py:662-679`).
- wez has `scan_ip` (`wez/src/lan_api.rs:575-597`; `wez/docs/LAN.md:52-55`).
- dreamsync probes known IPs "that may not answer multicast discovery" (`dreamsync/src/dreamsync/output/discovery.py:125-175`).
- homebridge sweeps whole configured subnets, capped at 1024 hosts (`homebridge/lib/connection/lan.js:229-261,274-279`).

#### 2.3.4 Finding the lamp from the phone

The order is cached IP, then sweep, then manual IP. On failure, fall back as in §1.4.

1. **Probe the cached IP** with `probeLamp(ip, 1500)` (`app:src/lib/govee/discovery.ts:25`).
   - Send the scan to `<cached-ip>:4001`. If no reply comes after 500 ms, send it once more, because UDP can drop it. Give up at 1500 ms.
   - dreamsync uses a 1 s window (`dreamsync/src/dreamsync/output/discovery.py:127`). damient keeps known devices for 7 days (`damient/packages/rust/src/lan/transport/options.rs:46`).
2. **Sweep the /24** with `discoverLamps`, budget 4000 ms (`app:src/lib/govee/discovery.ts:11-13`).
   - Read the phone's IPv4 address with expo-network `getIpAddressAsync()`. It gives no netmask, so assume a /24 and offer manual entry for other networks (`raw/lan.md` §0.1).
   - Send the scan to `.1`-`.254`, skipping the phone's own address. That is 253 datagrams, 3 ms apart: 759 ms of sending and 253 × 57 = 14,421 bytes.
   - Collect replies on 4002 until the budget ends, which leaves 3,241 ms after the last send. Call `onFound` for each lamp as it answers.
3. **Manual IP.** Probe it as in step 1. If the probe gets no reply, still allow the IP **write-only**: commands are accepted from any source port (`wez/src/lan_api.rs:218-225`; `dreamsync/src/dreamsync/output/govee_lan.py:109-115`), and state can come from the cloud. lasswellt has the same escape, an `ip!` address that skips discovery (`lasswellt/custom_components/govee/api/lan.py:185-205`). This covers firmware that answers only some scan forms (quirk 17).
4. **Keep it fresh.**
   - Rescan when the app comes to the foreground, and every 30-60 s while a control screen is open.
   - For comparison: Galorhallen rescans every 10 s (`Galorhallen/pkg/controller.py:48`); homebridge and damient every 60 s (`homebridge/lib/utils/constants.js:17,58`; `damient/packages/rust/src/lan/transport/options.rs:40`).
5. **The address changes.** Track the lamp by `device` and update its IP when it answers from a new address. Galorhallen saw "H6159 moving .58→.74" (`Galorhallen/pkg/controller.py:933-946`).
6. **Scan before control.** Send one unicast scan before the first command of a session.
   - In one user report an H707B accepted `turn` only after a recent scan (`lasswellt/docs/_research/2026-06-30_30day-issue-sweep.md:1348`). The scan that primed it was a subnet broadcast, and the same report says the H707B ignores the multicast scan and answers only a directed broadcast (`:1347`; `GPR:1256-1266`).
   - Whether a **unicast** scan primes such firmware: UNVERIFIED - test on the real lamp (L4). The app cannot send broadcasts (§2.2).
   - **[unknown]** for the H8076. The scan costs one datagram, so always send it. L1 and L4 record whether the lamp answers a unicast scan and whether a unicast scan primes it.

The cloud API gives no LAN IP (`JimmyJammed/docs/GETTING_STARTED.md:7`), so the sweep cannot be skipped by asking the cloud.

### 2.4 Commands

Every command goes to `<lamp-ip>:4003`. The JSON below is exactly what to send.

#### 2.4.1 `turn`: power

| Datagram | Bytes |
|---|---|
| `{"msg":{"cmd":"turn","data":{"value":1}}}` | 41 |
| `{"msg":{"cmd":"turn","data":{"value":0}}}` | 41 |

`value` is the integer 0 or 1 (`damient/docs/protocol/lan.md:78`; `Galorhallen/pkg/message.py:58-62`; captured on an H6008, `damient/tests/fixtures/lan-captures/H6008/turn.json:8-19`). Applies to the H8076: **[likely]**.

- **Power-on restores the stored state.** A lamp turned off at brightness 1 comes back at the minimum (H6022 over the cloud, `damient/devices/H6022.yaml:459-461`).
- **After `turn` 1 from off, wait about 1 s** (or until `devStatus` reads `onOff` 1) before an optimistic `ptReal`, `brightness` or `colorwc` write. A write lost to a lamp still waking is silent.
  - homebridge waits 1000-1050 ms after 'on' when the light was off before brightness, colour or colour temperature, so "the bulb is awake in time" (`homebridge/lib/device/light.js:974-980,1037-1043,1119-1126`).
  - dreamsync waits 0.8 s after power-on and 0.3 s after brightness (`dreamsync/src/dreamsync/output/govee_lan.py:576-580`).
  - Only Fefedu uses 100 ms (`Fefedu/daemon/src/govee-lan.js:137-142`).
  - lasswellt users report `devStatus` missing or echoing the old state just after power-on (`lasswellt/docs/_research/2026-06-30_30day-issue-sweep.md:1352-1353`).
  - The 20 ms / 50 ms gaps of §2.5 apply only to a lamp that is already on. The minimum safe wait for the H8076 is UNVERIFIED - test on the real lamp (L3 wait sweep).
- **Whether other writes wake an off lamp: both behaviours are reported.** homebridge: "a colour command can implicitly power a bulb back on", but "some models ignore these commands while switched off (#1277)" (`homebridge/lib/device/light.js:634-637`). **[unknown]** for the H8076; §10.2 step L3 tests it. Until then, send `turn` on first whenever the lamp is off.
- `turn` while `razer` is armed: see §5.3.

#### 2.4.2 `brightness`: master brightness

| Datagram | Bytes |
|---|---|
| `{"msg":{"cmd":"brightness","data":{"value":50}}}` | 48 |

- **Range.** An integer percent, documented as 1-100 (`damient/docs/protocol/lan.md:79`). The H8076 cloud range is also 1-100 (`disforw/h8076.json:43-51`). **[likely]**.
- **Always clamp to 1-100 in the app.** Firmware handles values outside the range differently on each model:

  | Model | Value 0 | Values above 100 | Source |
  |---|---|---|---|
  | H6022 lamp | stored; lights at the minimum, not off; `onOff` stays 1 | 101, 200 and 255 read back 100 | `damient/devices/H6022.yaml:287-290` |
  | H61A0 | clamped to 1 | | `damient/devices/H61A0.yaml:207` |
  | H6008 | stored, reads back 0 | raw byte stored: 101 reads 101, 200 reads **-56** | `damient/tests/fixtures/lan-captures/H6008/brightness.json:2,20-41` |

- **"`0` does not turn a device off"** (`damient/docs/protocol/lan.md:154-158`). Use `turn` 0 to switch off.
- **Safe with other modes.** `brightness` applies while `razer` is armed and keeps the channel (`damient/docs/protocol/lan.md:240-241`). It is also safe alongside `ptReal` segment mode (`egold/Products/H619D.md:94`).

#### 2.4.3 `colorwc`: whole-lamp colour or white

| Mode | Datagram | Bytes |
|---|---|---|
| RGB | `{"msg":{"cmd":"colorwc","data":{"color":{"r":255,"g":0,"b":0},"colorTemInKelvin":0}}}` | 85 |
| White (Kelvin) | `{"msg":{"cmd":"colorwc","data":{"color":{"r":0,"g":0,"b":0},"colorTemInKelvin":4000}}}` | 86 |

Sources: `damient/docs/protocol/lan.md:80`; `Galorhallen/pkg/message.py:72-100`; `wez/src/lan_api.rs:239-261`; captured on an H6008 (`damient/tests/fixtures/lan-captures/H6008/colorwc.json:8-29`). Applies to the H8076: **[likely]**.

- **Send both fields every time.** `r`, `g`, `b` are integers 0-255. `colorTemInKelvin` is an integer: 0, or a Kelvin value.
- **A non-zero Kelvin wins.** "The device converts the temperature to RGB itself and ignores `color`. Set it to `0` to apply the `r`/`g`/`b` values" (`damient/docs/protocol/lan.md:83-85`).
- **Never send a real colour and a Kelvin together.** Send `color` 0,0,0 with the Kelvin, or the RGB with `colorTemInKelvin` 0.
  - Galorhallen never sends both (`Galorhallen/pkg/message.py:82-93`).
  - homebridge sends both (`homebridge/lib/utils/command-builder.js:479-485`), which works only because the device ignores the RGB.
- **Colour and white exclude each other in state.** Setting a Kelvin zeroes `color` in `devStatus`, and setting RGB zeroes `colorTemInKelvin` (`damient/docs/protocol/lan.md:162-165`). A capture shows white as `color {0,0,0}, colorTemInKelvin 2700` (`damient/tests/fixtures/lan-captures/H6008/devStatus.json:16-41`). So `devStatus` shows which mode the lamp is in.
- **The Kelvin is clamped silently** to the device's range (`damient/docs/protocol/lan.md:159-160`). The H6022 and H6008 clamp to 2700-6500 (`damient/devices/H6022.yaml:292-297`).
  - The app sends 2200-6500 K by default (§8.2).
  - The H8076's real bounds are **[unknown]**; §10.2 step L5 measures them.
- **Interactions.**
  - A white `colorwc` ends `razer` streaming (§5.3).
  - On the H619D, `colorwc` locks out later `ptReal` frames. egold gives two recoveries that contradict each other: "the only recovery is a power cycle" (`turn` off then on; `egold/Products/H619D.md:104,194`), and, for a device last controlled by `colorwc`, "send one `ptReal` command per segment", 50 ms apart, which "you must also do ... after any turn off / turn on cycle" (`egold/Products/H619D.md:176-186`). So `turn` 0/1 alone may not be enough, and per-segment priming may be enough without it.
  - No lock-out is reported for the H6022 and H61A0 (`damient/devices/H6022.yaml:491-497`; `damient/devices/H61A0.yaml:499-502`); those notes do not say whether the earlier colour came from `colorwc`.
  - **[unknown]** for the H8076; UNVERIFIED - test on the real lamp: §10.2 step L10 tests it, early in the run. Until L10 clears it, send static colour as `ptReal` too when a `ptReal` program may follow (§5.4).

#### 2.4.4 `devStatus`: read the basic state

| Datagram | Bytes |
|---|---|
| `{"msg":{"cmd":"devStatus","data":{}}}` | 37 |

Reply, on 4002 (`damient/docs/protocol/lan.md:81,87-101`; `damient/tests/fixtures/lan-captures/H6008/devStatus.json:8-44`):

```json
{"msg":{"cmd":"devStatus","data":{"onOff":1,"brightness":100,"color":{"r":255,"g":0,"b":0},"colorTemInKelvin":0}}}
```

| Field | Type | Parse rule |
|---|---|---|
| `onOff` | 0 or 1 | Also accept a boolean (`wez/src/lan_api.rs:287-300`). |
| `brightness` | int | Parse as signed: the H6008 can return -56 (§2.4.2). Clamp for display. |
| `color` | `{r,g,b}` | `{0,0,0}` in white mode. |
| `colorTemInKelvin` | int | 0 in colour mode. |

**What it never reports.**

- Scenes, segments, music, gradient or DreamView: only the four fields above exist (`GPR:1330-1334`; `damient/devices/H6022.yaml:522-523`).
- `ptReal` writes. "`devStatus` can report the previous state until the next native command" (`damient/docs/protocol/lan.md:371-372`; `damient/devices/H61A0.yaml:504-505`).

So the app keeps its own state for everything it sends through `ptReal` or `razer` (§9.12).

**Reliability.**

| Behaviour | Measurement | Source |
|---|---|---|
| Stale right after a write | H6022: old value up to 330 ms, new from 400 ms (`status_settle_ms: 400`). H61A0: settles by 150 ms. | `damient/devices/H6022.yaml:262,373-378`; `damient/devices/H61A0.yaml:314,495-497` |
| Unanswered requests | H6022: 7 of 100 at rest got no answer within 500 ms | `damient/devices/H6022.yaml:378-380` |
| Round trip when idle | H61A0: median 16 ms, p95 28 ms, max 39 ms | `damient/devices/H61A0.yaml:292-296` |
| Silent while `razer` is armed | H6022 | `damient/devices/H6022.yaml:359-364` |
| Never answers at all | an unnamed model (lasswellt issue #164) | `lasswellt/custom_components/govee/api/lan.py:193-198` |
| Misses or echoes old state just after power-on | user reports | `lasswellt/docs/_research/2026-06-30_30day-issue-sweep.md:1352-1353` |

Resend an unanswered request before calling the lamp unreachable (`damient/docs/protocol/lan.md:125-126`). Support a write-only mode for lamps that never answer. Applies to the H8076: **[likely]**.

#### 2.4.5 `status`: the `razer` arm state (undocumented)

| Datagram | Bytes |
|---|---|
| `{"msg":{"cmd":"status","data":{}}}` | 34 |

The reply was captured on an H6008 (`damient/tests/fixtures/lan-captures/H6008/status.json:8-21`; `damient/docs/protocol/lan.md:172-186`):

```json
{"msg":{"cmd":"status","data":{"onOff":1,"brightness":100,"pt":"uwEAsgAI"}}}
```

- **Decoding `pt`.** `uwEAsgAI` is `bb 01 00 b2 00 08` (`vec razer.status_pt.idle_capture`). It is a `B2` frame of the `razer` dialect (§5.2) with a valid XOR.
- **A quirk in the capture.** Its length bytes read `01 00` where request frames have `00 01`. The XOR is the same either way. Parse it leniently: find `b2` at index 3 and read the byte after it.
- **What the byte means.** It is 1 while `razer` is armed (`damient/docs/protocol/lan.md:213-216`). It is the only machine-readable arm state.
- **Who uses it.** Galorhallen defines the message but never sends it (`Galorhallen/pkg/message.py:51-55`). Fefedu sends it (`Fefedu/server/lan.js:276-280`).
- **H8076: [unknown].** The probe is harmless; §10.2 step L7 tests it.

#### 2.4.6 `ptReal`: 20-byte command frames over LAN

```
{"msg":{"cmd":"ptReal","data":{"command":["<base64 frame 1>","<base64 frame 2>", ...]}}}
```

Example, power on (`vec lan.datagram.ptReal.poweron`, 76 bytes):

```
{"msg":{"cmd":"ptReal","data":{"command":["MwEBAAAAAAAAAAAAAAAAAAAAADM="]}}}
```

Sources: `damient/docs/protocol/lan.md:355-367`; `Galorhallen/pkg/message.py:103-123`; `wez/src/lan_api.rs:188,247-250`; `dreamsync/src/dreamsync/output/govee_lan.py:252-256`.

**Encoding.**

- Each array item is exactly one 20-byte frame (§3.1), in standard base64 with `=` padding: 28 characters.
- Send base64. The H619D rejects raw hex (`egold/Products/H619D.md:134,197`); egold says other devices accept raw hex, but base64 works on every model tested.

**Size.** A datagram with n frames is **45 + 31·n bytes** in compact JSON. One frame is 76 bytes. Up to 46 frames fit in a 1472-byte payload, the largest IPv4 UDP payload that is not fragmented on a 1500-byte link.

| Content | Frames | Bytes | Vectors |
|---|---|---|---|
| Power on | 1 | 76 | `vec lan.datagram.ptReal.poweron` |
| Blue + brightness 80 % | 2 | 107 | group `seq.blue_bri80` |
| Library scene Study 2461 (A3 upload + play) | 3 | 138 | `vec lan.datagram.ptReal.study_2461` |
| Seven-colour rainbow, one frame per segment | 7 | 262 | `vec lan.datagram.ptReal.rainbow7` |
| Library scene Forest 2156 | 7 | 262 | group `a3.scene.forest_2156` |
| Gradient off + 7 colours | 8 | 293 | group `seq.sunset_hard` |

**Is it supported?**

- `ptReal` is not in Govee's documented set. "Some firmwares also execute it from UDP 4003" (`damient/docs/protocol/lan.md:364-365`). homebridge: "The local api accepts `ptReal` even though it is not in the documented command set" (`homebridge/lib/utils/command-builder.js:497-503`).
- Verified over LAN, per unit:
  - H6022: segments, drawings, stored scenes (codes 42 and 40) and music; gradient was NOT established and library (`A3`) scenes were not exercised (`damient/devices/H6022.yaml:438-440,491-517`).
  - H61A0: segments, gradient (`damient/devices/H61A0.yaml:361-365`), drawings, library and stored scenes, and music (`damient/devices/H61A0.yaml:499-541`).
- Sent for scenes to the H6076 twin by driver code (`Mavrrick/Govee/v2/Mavrrick.Govee_LAN_API.groovy:360-381,653`), with no test statement. Galorhallen generates LAN scenes for the H8076 (`Galorhallen/pkg/data/model_scenes.json:352`) and maps the H8076A to none (`:353`).
- **At least two models ignore it.** The H6008 bulb ignores every frame, measured: two scenes and a plain colour frame "changed nothing", with and without `write: true` (`damient/devices/H6008.yaml:264-270`); its `razer` channel renders nothing either (`:183-187`). The H1250 ignores it for zone frames (`homebridge/lib/utils/command-builder.js:205-209`). The H6008 is a bulb without segments; the RGBIC H6022 and H61A0 accept `ptReal`.
- **An ignored `ptReal` fails silently.** There is no read-back, so the write "would resolve and count as done" (`homebridge/lib/utils/command-builder.js:205-209`) and the §1.4 fallback never fires. Hence the `ptReal` gate (§1.4 rule 3).
- **H8076: [likely] supported, unconfirmed on any H6076/H8076 hardware.** UNVERIFIED - test on the real lamp (§10.2 L2a). Each frame type still needs its own test (§10.2), because "some frames are executed and others dropped in silence" (`damient/docs/protocol/lan.md:373-374`).

**Several frames per datagram run in array order.**

- An A3 upload and the frame that plays it go in one datagram (`damient/docs/protocol/lan.md:365-367`).
- Verified up to **12 frames** in one datagram on the H61A0 (`damient/devices/H61A0.yaml:527-528`). The 11-frame H6022 drawing is a computed golden vector, "worked out from the documented layout" (`damient/tests/fixtures/golden/lan/H6022.json:162-182`); `damient/devices/H6022.yaml:507-511` ran a drawing over LAN without recording its frame count. Mavrrick's H6076 "Blossom" scene is 12 frames in one `ptReal` (`Mavrrick/Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json`).
- No source reports an upper limit.

**Policy.**

- Put at most 12 frames in one datagram for content the app builds itself.
- **Never split an A3 transfer across datagrams**: no source shows a split transfer working. A library scene whose upload needs 13 frames (the largest H6076 parameter, 196 bytes, §4.2) therefore goes as one 13-frame datagram.
- §10.2 steps L13 and L18 test 13, 15 and 46 frames.
- **Order inside a datagram:**
  - A3 header, A3 data frames, `A3 FF`, then the play frame (`damient/docs/protocol/ble.md:598-608`).
  - For painted segments, the gradient frame first and then the masked colour frames. This was verified as one datagram (`damient/devices/H6022.yaml:495-497`; `damient/devices/H61A0.yaml:505-508`).

**Nothing comes back.**

- No reply, and BLE `aa` replies are not forwarded over LAN (`damient/docs/protocol/lan.md:369-370`).
- `devStatus` does not reflect the write (§2.4.4).

**Pacing.**

- At least 5 ms between datagrams to one device (`damient/packages/rust/src/lan/transport/mod.rs:38-43`).
- The H619D drops `ptReal` sent "faster than ~20/s" (`egold/Products/H619D.md:195`).
- **App: 50 ms between `ptReal` datagrams.** Bundle frames into one datagram rather than sending faster.

#### 2.4.7 `razer`: streaming

`{"msg":{"cmd":"razer","data":{"pt":"<base64>"}}}` carries the variable-length `BB` dialect for per-zone streaming. The arm datagram is `{"msg":{"cmd":"razer","data":{"pt":"uwABsQEK"}}}` (48 bytes). Frames, behaviour and the gate on its use are in §5. H8076 support: **[unknown]**.

### 2.5 Timing, verification and retries

The policy below is built from the evidence and uses the lamp-specific H6022 numbers where they exist.

1. **One send queue per lamp, with at least 20 ms between datagrams.** Use 50 ms between consecutive `ptReal` datagrams.
   - When three commands went back to back with no gap, the third was lost in 3 of 4 tries on both the H6022 lamp and the H61A0. Two lost nothing, and any gap of 1 ms or more lost nothing (`damient/devices/H6022.yaml:366-371`; `damient/devices/H61A0.yaml:348-352`; `damient/docs/protocol/lan.md:103-113`).
   - damient's own gap is 5 ms (`damient/packages/rust/src/lan/transport/mod.rs:38-43`). 20 ms leaves a wide margin.
2. **After `turn` on from off, wait about 1 s, or until `devStatus` reads `onOff` 1** (§2.4.1). The 20 ms and 50 ms gaps are for a lamp that is already on.
3. **Fire, then verify, for documented writes** (`turn`, `brightness`, `colorwc`):
   1. wait **400 ms**, the H6022 settle time;
   2. send `devStatus` and wait up to **500 ms** for the reply (damient's timeout, `damient/packages/rust/src/lan/transport/options.rs:44-45`);
   3. if no reply comes, resend `devStatus` once;
   4. if the reply does not match, re-issue the command once and verify again;
   5. after that, mark the state **unconfirmed**, not failed: the lamp may be slow or may never answer `devStatus`.
4. **`ptReal` and `razer` writes are optimistic.** There is no read-back on LAN.
   - An idempotent write, such as a scene code or a static segment paint, may be resent once after 300-500 ms. The protocol is fire-and-forget, so a duplicate is harmless.
   - Never resend non-idempotent sequences, such as a music palette upload in the middle of a stream.
5. **Poll `devStatus` every 10-30 s** while a control screen is visible. Never poll in the background.
6. **While `razer` streams**, expect no `devStatus` replies (§5.3).

How other implementations time it, for comparison:

| Implementation | Gap between sends | Verification | Source |
|---|---|---|---|
| damient | 5 ms | status timeout 500 ms; settle 0, 150 or 400 ms per model | `damient/packages/rust/src/lan/transport/mod.rs:38-43`; `damient/packages/rust/src/lan/transport/options.rs:44-45` |
| wez | none | after a write, polls until the state matches, 5 s deadline, 100 ms sleeps | `wez/src/service/state.rs:258-282` |
| Galorhallen | none | `devStatus` to every device every 5 s | `Galorhallen/pkg/controller.py:50,692-702` |
| Fefedu daemon | 100 ms after `turn` | timeout 900 ms; verifies after 1 s; one retry | `Fefedu/daemon/config.example.json:13-15` |
| Mavrrick | n/a | `devStatus` retried every 3000 ms, at most twice | `Mavrrick/Govee/v2/Mavrrick.Govee_LAN_API.groovy:851-898` |
| egold (H619D) | about 50 ms between `ptReal` | none | `egold/Products/H619D.md:195` |

Firmware updates can change any of this, so re-run the timing tests after one (`damient/docs/protocol/lan.md:347-353`; §10.2 step L19).

### 2.6 Quirks register

| # | Quirk | Seen on | Source | H8076 |
|---|---|---|---|---|
| 1 | Scan reply omits `ip`; use the source address | R16D0, "newer devices" | `homebridge/lib/connection/lan.js:114-118`; `wez/src/lan_api.rs:482-494` | [unknown] |
| 2 | Needs a recent scan before it accepts control (the priming scan was a broadcast) | H707B, one report | `lasswellt/docs/_research/2026-06-30_30day-issue-sweep.md:1348` | [unknown] |
| 3 | Never answers `devStatus` | unnamed (issue #164) | `lasswellt/custom_components/govee/api/lan.py:193-198` | [unknown] |
| 4 | Third back-to-back command dropped | H6022 lamp, H61A0 | `damient/devices/H6022.yaml:366-371` | [likely] |
| 5 | `devStatus` stale for 150-400 ms after a write | H6022 (400 ms), H61A0 (150 ms) | `damient/devices/H6022.yaml:262` | [likely] |
| 6 | Brightness 0 lights the minimum; `onOff` stays 1 | H6022 | `damient/devices/H6022.yaml:287-290` | [likely] |
| 7 | Brightness not clamped; the byte wraps (200 reads -56) | H6008 | `damient/tests/fixtures/lan-captures/H6008/brightness.json:2,35-41` | [unknown]; clamp in the app |
| 8 | Kelvin clamped silently to the model's range | H6022, H6008 (2700-6500) | `damient/devices/H6022.yaml:292-297` | [likely]; range to be measured |
| 9 | `colorwc` locks out `ptReal`; recovery is a power cycle (`:104,194`) or per-segment priming (`:176-186`), and egold contradicts itself | H619D | `egold/Products/H619D.md:104,176-186,194` | [unknown]; L10 |
| 10 | `ptReal` faster than about 20 per second is dropped | H619D | `egold/Products/H619D.md:195` | [likely], as a safe bound |
| 11 | `ptReal` ignored over LAN | H6008 (every frame, measured), H1250 (zone frames) | `damient/devices/H6008.yaml:264-270`; `homebridge/lib/utils/command-builder.js:205-209` | [unknown]: [likely] supported, unconfirmed on any H6076/H8076 hardware; gate L2a |
| 12 | `devStatus` does not reflect `ptReal` writes | H61A0 | `damient/devices/H61A0.yaml:504-505` | [likely] |
| 13 | LAN switch missing until a power cycle plus 30 min, or a firmware update | generic | `damient/docs/lan-supported-devices.md:35-38` | [likely] possible |
| 14 | Sends refused before Local Network permission; the socket must be rebuilt | macOS (and iOS) | `damient/packages/rust/src/lan/transport/mod.rs:135-145` | n/a (phone) |
| 15 | The IP changes after a DHCP renewal; track by `device` | H6159 | `Galorhallen/pkg/controller.py:933-946` | [likely] |
| 16 | Stuck in a DreamView session; turn it off through the cloud | generic | `dreamsync/README.md:116-122` | [likely] (§5.1) |
| 17 | Ignores the multicast scan and answers only a directed broadcast (`x.x.x.255:4001`) | H707B, user report | `lasswellt/docs/_research/2026-06-30_30day-issue-sweep.md:1347`; `GPR:1256-1262` | [unknown]; manual IP write-only covers it (§2.3.4) |

`razer` quirks are in §5.3.

### 2.7 Conflicts resolved in this section

| Topic | Positions | Decision | Why |
|---|---|---|---|
| Reply addressing | Unicast to port 4002 (damient capture, egold, wez docs; the dreamsync design, and weakly wez's) against multicast, or unicast to the source port (lasswellt) | **Unicast to 4002** | Captures and hardware notes; lasswellt has no hardware and contradicts itself (§2.3.3) |
| Discovery on iOS | Multicast and broadcast (most implementations) against unicast only | **Unicast only**: cached IP, /24 sweep, manual IP (write-only if it never answers) | No multicast entitlement (`app:docs/ARCHITECTURE.md:13-14`); unicast scans are relied on by implementations (§2.3.3), not shown by a capture; one model answers only broadcast scans (quirk 17) |
| RGB and Kelvin in one `colorwc` | Galorhallen picks one; homebridge sends both | **Send one mode only** | The device lets Kelvin win (damient, measured); sending one removes the ambiguity |
| Scan `data` | `account_topic: reserve` (every implementation) against `account: IH` (one user) | **`account_topic: reserve`** | Documented and universal |
| Brightness 0 | "off" (some older writeups) against "a level, not off" (damient, measured) | **Clamp to 1; switch off with `turn`** | Measured on the H6022 |
| Frames per datagram | 12 verified; no stated limit | **12 for app content; one datagram per A3 transfer, even at 13 frames** | Splitting a transfer is untested anywhere; the limit is tested in §10.2 L18 |

## 3. Command packets (ptReal / BLE frames)

The same 20-byte frame travels three ways:

- written to the BLE characteristic `…2b11` (§6), after the link encryption if the lamp uses it;
- base64-encoded inside a LAN `ptReal` datagram (§2.4.6);
- inside Govee's own cloud channel to the lamp, which the public Platform API does not expose (§7.7).

The H8076 speaks the **H6076 grammars** (**[likely]**). These are teh-hippo's H617A command grammar plus the H6076 status and music grammars (`teh-hippo/cc/const.py:1383-1438`), because the two lamps share a firmware scene set (`Galorhallen/pkg/data/model_scenes.json:67,143,352`) and a cloud capability shape (`disforw/h8076.json:56-116`; `disforw/h6076.json:41-57`). No frame in any source was captured from an H8076. The long-form evidence is `raw/packets.md`.

In every vector table below, **hex** is the full 20-byte frame and **base64** is the string that goes into the `ptReal` `command` array.

### 3.1 Layout and checksum

```
byte:  0         1          2 .............................. 18    19
       proType   command    payload, zero-padded to byte 18       XOR of bytes 0..18
```

- **Every frame except `A5` is exactly 20 bytes.** Byte 19 is the XOR of bytes 0-18 (`damient/docs/protocol/ble.md:49-71`; `GPR:1446-1454,1569-1586`). **[likely]**: this holds for every Govee family in the sources.
- **The same code in five implementations:**
  - wez (`wez/src/ble.rs:479-492`);
  - teh-hippo (`teh-hippo/cc/transport.py:31-42`);
  - Galorhallen (`Galorhallen/pkg/message.py:103-123`);
  - homebridge, which throws above 19 body bytes (`homebridge/lib/utils/functions.js:17-44`);
  - Beshelmek (`Beshelmek/custom_components/govee-ble-lights/light.py:319-341`).
- **Padding and the checksum.** XOR with zero changes nothing, so you can compute the checksum before or after padding.
- **Worked example.** `33 ^ 01 ^ 01 = 33`, so power on is `33 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 33` (`vec frame.power.on`). That matches `GPR:1590-1600`.
- **Not this format.** The `razer` `BB` frames (§5.2) are variable-length but use the same XOR, taken over every preceding byte including `BB` (`dreamsync/src/dreamsync/output/govee_lan.py:136,155-157`). The `A5` host-colour frames (§5.5) are 4 or 7 bytes and end in an additive SUM & 0xff.

Reference TypeScript for `src/lib/govee/packets.ts`. It is pure, with no React Native imports (`app:CLAUDE.md`). It has not been run; the vectors in §9.11 are the test:

```ts
export function frame(...body: number[]): Uint8Array {
  if (body.length > 19) throw new RangeError('frame body is longer than 19 bytes');
  const f = new Uint8Array(20);
  f.set(body.map((b) => b & 0xff));
  let x = 0;
  for (let i = 0; i < 19; i++) x ^= f[i];
  f[19] = x;
  return f;
}
export const segMask = (segments: number[]): [number, number] => {
  const m = segments.reduce((acc, i) => acc | (1 << i), 0);   // bit i = segment i
  return [m & 0xff, (m >> 8) & 0xff];                          // u16 little-endian
};
```

### 3.2 First byte (`proType`)

| Byte 0 | Meaning | Sources | H8076 |
|---|---|---|---|
| `33` | single write | every source; `damient/docs/protocol/ble.md:62-66` | [likely] |
| `AA` | read request over BLE; the reply comes back on notify with the same first byte | `damient/docs/protocol/ble.md:319-337`; `GPR:1456-1465` | [likely] |
| `A3` | multi-frame upload: scene parameters, music palettes, DIY bodies (§3.5.10) | `damient/docs/protocol/ble.md:453-623` | [likely] |
| `A1` | multi-frame: `A1 11` Wi-Fi provisioning; `A1 02` DIY on old families | `damient/docs/protocol/ble.md:362-431`; `egold/Products/H6199.md:196-303` | `A1 11` [likely]; `A1 02` [unlikely] |
| `A4` | long transfers with 16-bit indices (other families) | `teh-hippo/cc/transport.py:170-188` | [unlikely] |
| `A5` | host colour stream: short frames with a SUM checksum (§5.5) | `damient/docs/protocol/ble.md:632-676` | [unknown] |
| `3A` | `multiSync` twin of a `33` command (cloud) | `GPR:1462` | [unknown], cloud only |
| `EE` | unsolicited reports | `GPR:1463` | [unknown] |
| `E7` | BLE link-encryption handshake: V1 `E7 01` / `E7 02`, encoded under the vendor base key (§6.5); V2 `E7 11`, a clear header plus an AES-GCM body (§6.6) | `damient/docs/protocol/ble.md:678-700`; `teh-hippo/cc/govee_encryption/__init__.py:63-88` | V1 [likely]; V2 [unknown] |

### 3.3 The segment mask

**The rule** (every source agrees): segment `i` (0-based) sets bit `i % 8` of mask byte `i / 8`, and mask bytes run least significant first. The mask is the little-endian integer `Σ 1 << i`.

Sources for the rule:

- `damient/docs/protocol/ble.md:190-193,211-217`;
- `homebridge/lib/utils/command-builder.js:241-256`;
- `Galorhallen/pkg/light_capabilities.py:101-117`;
- `dreamsync/src/dreamsync/output/govee_lan.py:190-198`;
- `teh-hippo/kaitai/command_write.ksy:127-135`.

The egold H6102 captures reproduce under it, including two rows that look like typos but are captures with segment 10 still selected (`egold/Products/H6102.md:20-38`; checked in `raw/packets.md` §6.2).

**Where the mask goes.**

- In colour and white frames (`33 05 15 01`) it is the u16 at bytes 12-13.
- In segment-brightness frames (`33 05 15 02`) it is the u16 at bytes 5-6.

teh-hippo pins both positions for the H6076 (`teh-hippo/tests/test_light_commands.py:177-178`).

**Masks for the H8076**, with 7 segments (§8.2):

| Segment | 0 | 1 | 2 | 3 | 4 | 5 | 6 | whole lamp |
|---|---|---|---|---|---|---|---|---|
| Mask bytes | `01 00` | `02 00` | `04 00` | `08 00` | `10 00` | `20 00` | `40 00` | `7f 00` |

- **The whole lamp is `7f 00`, not the 15-segment `ff 7f`** that generic code sends (`Beshelmek/custom_components/govee-ble-lights/light.py:270-273`; `GPR:1496`). teh-hippo builds `7f 00` for the H6076 (`teh-hippo/tests/test_light_commands.py:169`).
- **Bits beyond the segment count.**
  - damient found them inert on its units (`damient/docs/protocol/ble.md:190-200`).
  - teh-hippo's client refuses them (`teh-hippo/cc/protocol_admission.py:530`). That is a client guard, not device behaviour.
  - On the H8076 they are **[unknown]**. Send only bits 0-6. The probe in §10.2 step L8 (`vec frame.color.red.seg7probe`) checks whether bit 7 lights anything.

### 3.4 Command map

| Bytes | Meaning | Layout after the first two bytes | H8076 | Frames |
|---|---|---|---|---|
| `33 01` | power | `00` off / `01` on | [likely] | §3.5.1 |
| `33 04` | master brightness | `<pct 1-100>` | [likely] (percent) | §3.5.2 |
| `33 05 15 01` | colour or white on masked segments | `R G B <K hi> <K lo> <Rw Gw Bw> <mask lo> <mask hi>` | [likely] | §3.5.3, §3.5.4 |
| `33 05 15 02` | segment brightness | `<pct 0-100> <mask lo> <mask hi>` | [likely] | §3.5.5 |
| `33 05 15 03` | all segment levels in one frame | `<level per segment>` | [unknown] | §3.5.6 |
| `33 a3` | "gradual" zone interpolation (gradient) | `00` / `01` | [likely] | §3.5.7 |
| `33 05 04` | play a scene | `<code u16 LE> 00` | [likely] | §3.5.8, §4 |
| `33 05 0a` | play a DIY | `<code u16 LE> 00` | [likely] | §3.5.9, §4.6 |
| `33 05 0f` | music, H6076 grammar | `<mode> <sens 0-99> <settings>` | [likely] | §4.8 |
| `33 05 13` | music, "V3" grammar (H617A, H6102, H6022) | `<effect> <sens> <style> <fixed> R G B` | [unlikely]; fallback probe only | §4.8.5 |
| `33 17` | wake or release the Wi-Fi module (provisioning) | `01` / `00` | [likely], BLE only | §3.5.13 |
| `A3` | multi-frame upload | §3.5.10 | [likely] | §3.5.10 |
| `A1 11` | Wi-Fi credentials transfer | §3.5.13 | [likely], BLE only | §3.5.13 |
| `AA xx` | reads | §3.5.11 | [likely], BLE only | §3.5.11 |
| `33 09`, `33 11`, `33 12`, `33 23` | clock, sleep, wake, timers | speculative layouts from other models | [unknown] | §9.8 |

**Frames for other families, for reference only.** None has a vector here; do not send them to an H8076.

| Bytes | Family | Source | H8076 |
|---|---|---|---|
| `33 05 00` | video / DreamView sub-mode on camera devices; there is no "off" | `lasswellt/custom_components/govee/api/ble_packet.py:32-41,335-369` | [unknown]; the lamp has no camera input |
| `33 05 01` | legacy music (H6199, H6127, H6104) | `egold/Products/H6199.md:175-183` | [unlikely] |
| `33 05 02` | single-zone colour on older devices | `egold/Products/H6199.md:147-155`; `damient/docs/protocol/ble.md:168-201` | [unlikely] |
| `33 05 0b` | segment colour on the H6199 | `egold/Products/H6199.md:162-167` | [unlikely] |
| `33 05 0d` | one-colour mode on other families; the RGBIC H617E "ignores the 0x0D command" | `damient/docs/protocol/ble.md:176-182`; `homebridge/lib/utils/device-capabilities.js:84-86` | [unlikely] |
| `33 05 2c 01 03 <speed 0-100>` | ripple flow speed (H60B0; 0 stops it) | `lasswellt/custom_components/govee/api/ble_packet.py:320-332` | [unlikely] |
| `33 0e` | a "limit" boolean (H6102) | `teh-hippo/kaitai/command_write.ksy:10-14,38` | [unknown] |
| `33 14` | gradient on older families (vector kept for reference, §3.5.7) | `egold/Products/H6199.md:157-160` | [unlikely] |
| `33 30`, `33 33`, `33 36` | light zones, dual lamps, night-light heads (H1252, H60A6, H6053, H60B2) | `lasswellt/custom_components/govee/api/ble_packet.py:297-317`; `egold/Products/H6053.md:46-55`; `GPR:1502-1519` | [unlikely]; one bar, no zones (§8.1) |
| `33 41` | power-off memory (H7020, speculative) | `teh-hippo/kaitai/speculative/h7020_command_write.ksy:41,50` | [unknown] |

A wrong sub-mode is acknowledged with `00` over BLE and then does nothing (`damient/docs/protocol/ble.md:97-120,186-189`). Neither BLE nor LAN can detect that it failed.

### 3.5 Frames and test vectors

#### 3.5.1 Power (`33 01`)

| Purpose | Hex | base64 (ptReal item) | Vector |
|---|---|---|---|
| On | `33 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 33` | `MwEBAAAAAAAAAAAAAAAAAAAAADM=` | `vec frame.power.on` |
| Off | `33 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 32` | `MwEAAAAAAAAAAAAAAAAAAAAAADI=` | `vec frame.power.off` |

Sources: `damient/docs/protocol/ble.md:146-150`; `egold/Products/H6199.md:134-142`; `GPR:1590-1600`; `teh-hippo/cc/protocol_commands.py:69-84`; `dreamsync/src/dreamsync/output/govee_lan.py:233-237`. Applies to the H8076: **[likely]**.

- **Labels swapped in one source.** egold's H6102 table swaps them: On = `33 01 00` (`egold/Products/H6102.md:7-8`). Every other source, and the cloud's on = 1, say `01` is on. Trust the majority.
- **Brightness 0 is not off.** `33 04 00` dims to zero while the lamp still reports on (`damient/docs/protocol/ble.md:161-163`; `egold/Products/H6061.md:52`). Turn off with `33 01 00`.
- **Over LAN, prefer `turn`** (§2.4.1). It is documented and reads back.

#### 3.5.2 Master brightness (`33 04`)

| Purpose | Hex | base64 (ptReal item) | Vector |
|---|---|---|---|
| 100 % | `33 04 64 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 53` | `MwRkAAAAAAAAAAAAAAAAAAAAAFM=` | `vec frame.brightness.pct100` |
| 50 % | `33 04 32 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 05` | `MwQyAAAAAAAAAAAAAAAAAAAAAAU=` | `vec frame.brightness.pct50` |
| 1 % | `33 04 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 36` | `MwQBAAAAAAAAAAAAAAAAAAAAADY=` | `vec frame.brightness.pct1` |
| scale probe: 0x7f (50 % on a 0-255 scale) | `33 04 7f 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 48` | `MwR/AAAAAAAAAAAAAAAAAAAAAEg=` | `vec frame.brightness.raw127` |

- **The scale is a property of the family** (`damient/docs/protocol/ble.md:152-160`).
  - **Percent:** the H6076 grammar. teh-hippo clamps to 0-100 (`teh-hippo/cc/protocol_commands.py:86-105`), the schema checks `max: 100` (`teh-hippo/kaitai/command_write.ksy:100-105`), and the H6076 reply field is `brightness_pct` (`teh-hippo/kaitai/speculative/h6076_status_reply.ksy:55-60`). egold also captured percent on the H6102 (`egold/Products/H6102.md:9-12`).
  - **0-255:** generic defaults. homebridge's default (`homebridge/lib/utils/device-capabilities.js:256-260`), lasswellt's table (`GPR:1476,1602-1605`), dreamsync's LAN adapter (`dreamsync/src/dreamsync/output/govee_lan.py:240-249`) and Beshelmek (`Beshelmek/custom_components/govee-ble-lights/light.py:262-265`).
  - **H8076: percent, [likely]**, clamped to 1-100. The cloud range is 1-100 % (`disforw/h8076.json:43-51`), and the percent sources are captures and decoded app code, while the 0-255 ones are integration defaults.
- **Still open for LAN `ptReal`.** dreamsync uses 0-255 in its adapter but 0-100 in its diagnostic script (`dreamsync/dev/scripts/govee_ptreal_diag.py:44-48`). §10.2 step L17 sends `vec frame.brightness.pct50` against `vec frame.brightness.raw127` and looks at the lamp.
- **Over LAN, prefer `brightness`** (§2.4.2).

#### 3.5.3 Colour on segments (`33 05 15 01`, RGB)

```
idx:  0  1  2  3  4  5  6  7     8     9   10  11  12        13        14..18   19
      33 05 15 01 R  G  B  00    00    00  00  00  mask lo   mask hi   00 ...   XOR
```

| Purpose | Hex | base64 (ptReal item) | Vector |
|---|---|---|---|
| Red, whole lamp | `33 05 15 01 ff 00 00 00 00 00 00 00 7f 00 00 00 00 00 00 a2` | `MwUVAf8AAAAAAAAAfwAAAAAAAKI=` | `vec frame.color.red.all7` |
| Green, whole lamp | `33 05 15 01 00 ff 00 00 00 00 00 00 7f 00 00 00 00 00 00 a2` | `MwUVAQD/AAAAAAAAfwAAAAAAAKI=` | `vec frame.color.green.all7` |
| Blue, whole lamp | `33 05 15 01 00 00 ff 00 00 00 00 00 7f 00 00 00 00 00 00 a2` | `MwUVAQAA/wAAAAAAfwAAAAAAAKI=` | `vec frame.color.blue.all7` |
| RGB white `ffffff` (not a colour temperature) | `33 05 15 01 ff ff ff 00 00 00 00 00 7f 00 00 00 00 00 00 a2` | `MwUVAf///wAAAAAAfwAAAAAAAKI=` | `vec frame.color.rgbwhite.all7` |
| Orange `ff7f00`, segment 0 | `33 05 15 01 ff 7f 00 00 00 00 00 00 01 00 00 00 00 00 00 a3` | `MwUVAf9/AAAAAAAAAQAAAAAAAKM=` | `vec frame.color.orange.seg0` |
| Purple `8b00ff`, segments 3-6 (mask `78 00`) | `33 05 15 01 8b 00 ff 00 00 00 00 00 78 00 00 00 00 00 00 2e` | `MwUVAYsA/wAAAAAAeAAAAAAAAC4=` | `vec frame.color.purple.seg3-6` |
| Red, segment 0 | `33 05 15 01 ff 00 00 00 00 00 00 00 01 00 00 00 00 00 00 dc` | `MwUVAf8AAAAAAAAAAQAAAAAAANw=` | `vec frame.color.red.seg0` |
| Blue, segment 6 | `33 05 15 01 00 00 ff 00 00 00 00 00 40 00 00 00 00 00 00 9d` | `MwUVAQAA/wAAAAAAQAAAAAAAAJ0=` | `vec frame.color.blue.seg6` |
| Probe: red on bit 7 (mask `80 00`); should light nothing | `33 05 15 01 ff 00 00 00 00 00 00 00 80 00 00 00 00 00 00 5d` | `MwUVAf8AAAAAAAAAgAAAAAAAAF0=` | `vec frame.color.red.seg7probe` |
| Generic 15-segment form (mask `ff 7f`); reference only | `33 05 15 01 ff 00 00 00 00 00 00 00 ff 7f 00 00 00 00 00 5d` | `MwUVAf8AAAAAAAAA/38AAAAAAF0=` | `vec frame.color.red.all15` |

**Sources.**

- teh-hippo's schema: `rgb_direct`, `kelvin u2be`, `rgb_preview`, `segment_mask u2le` (`teh-hippo/kaitai/command_write.ksy:127-130,151-172`; builders `teh-hippo/cc/protocol_commands.py:113-157,253-373`).
- egold's H6053 and H6102 captures (`egold/Products/H6053.md:60`; `egold/Products/H6102.md:15-38`).
- Galorhallen (`Galorhallen/pkg/message.py:131-141`), lasswellt (`GPR:1496`) and homebridge (`homebridge/lib/utils/command-builder.js:273-308`).
- damient's LAN example `MwUVAf8AAAAAAAAAHwAAAAAAAMI=`, which is red on mask `1f` (`damient/docs/protocol/lan.md:361`).

Applies to the H8076: **[likely]**.

- **Whole-lamp colour uses this frame too**, with mask `7f 00`. homebridge sends `15 01` with a full mask for the sibling floor lamp H6072 (`homebridge/lib/utils/device-capabilities.js:44-55`). Over LAN, prefer `colorwc` (§2.4.3): it is documented and reads back.
- **One frame per distinct colour.** A 7-colour gradient is 7 frames, all in one datagram (§3.6). Group segments that share a colour into one mask to save frames, as dreamsync does (`dreamsync/src/dreamsync/output/govee_lan.py:201-230`).
- **From the cloud shape.** `segmentedColorRgb {segment:[i…], rgb}` maps straight onto this frame: `mask = Σ 1 << i`, and `rgb` splits into R, G, B.
- **Painting can change the mode.**
  - On the H6022, `33 05 15 01` enters the segment sub-mode 21, and per-zone brightness applies only there (`damient/devices/H6022.yaml:188-193,421-426`).
  - On the H619D, repainting every segment once entered segment mode after a `colorwc` (`egold/Products/H619D.md:176-186`).
  - The app should paint before it dims (§3.5.5).

#### 3.5.4 White / colour temperature (`33 05 15 01`, white)

```
33 05 15 01 FF FF FF <K hi> <K lo> <Rw Gw Bw> <mask lo> <mask hi> 00 00 00 00 00 XOR
```

- **The leading RGB is `FF FF FF`.** This follows teh-hippo for the H6076 and H617A (`teh-hippo/cc/protocol_commands.py:159-160`), lasswellt verified on an H1252 (`lasswellt/custom_components/govee/api/ble_packet.py:258-268`), and egold's captures (`egold/Products/H6053.md:66`).
- **The Kelvin is big-endian** (`teh-hippo/kaitai/command_write.ksy:158-159`; `homebridge/lib/utils/command-builder.js:278-302`).
- **`Rw Gw Bw` is the companion colour** from teh-hippo's write table. The table runs in 100 K steps from 1000 K, and "non-table values do not interpolate" (`teh-hippo/cc/protocol_commands.py:162-179,201-203`). Clamp to the lamp's range, round to the nearest 100 K with ties upward, and use that rounded value both in `Khi Klo` and for the companion lookup, so the two always agree: 3049 K is sent as 3000 K, 3050 K as 3100 K (`teh-hippo/cc/light_commands.py:179-200`, `normalize_kelvin`; `teh-hippo/tests/test_light_commands.py:181-185`). Do not use banker's rounding. Vectors: `vec frame.white.k3050.all7` equals `vec frame.white.k3100.all7`.
- **The table is only partly corroborated.** egold's H6053 captures match the write table at 9000 K (`d9 e1 ff`, `egold/Products/H6053.md:81`) but not at 2000 K, where the app sent the read alias `ff 89 12` (`egold/Products/H6053.md:75`; see §3.7). The H6199 `33 05 02` colour frame carries an unexplained constant `ff ae 54` ("not sure what the middles section is for") that equals the 2700 K entry (`egold/Products/H6199.md:150-152`); it is not a capture at 2700 K. For reference, the two teh-hippo tables give: 2000 K write `ff8d0b` / read `ff8912`; 2700 K write `ffae54` / read `ffa957`; 9000 K write `d9e1ff` / read `d6e1ff` (`teh-hippo/cc/protocol_commands.py:168-169,175,186,192`).

The companion table for the app's default range, 2200-6500 K, was parsed from teh-hippo's write table as data:

| K | `Khi Klo` | companion `Rw Gw Bw` | K | `Khi Klo` | companion `Rw Gw Bw` | K | `Khi Klo` | companion `Rw Gw Bw` | K | `Khi Klo` | companion `Rw Gw Bw` |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 2200 | `08 98` | `ff 98 29` | 3300 | `0c e4` | `ff c3 7c` | 4400 | `11 30` | `ff dd b4` | 5500 | `15 7c` | `ff ee de` |
| 2300 | `08 fc` | `ff 9d 33` | 3400 | `0d 48` | `ff c6 82` | 4500 | `11 94` | `ff df b8` | 5600 | `15 e0` | `ff ef e1` |
| 2400 | `09 60` | `ff a2 3c` | 3500 | `0d ac` | `ff c9 87` | 4600 | `11 f8` | `ff e1 bc` | 5700 | `16 44` | `ff f0 e4` |
| 2500 | `09 c4` | `ff a6 45` | 3600 | `0e 10` | `ff cb 8d` | 4700 | `12 5c` | `ff e2 c0` | 5800 | `16 a8` | `ff f1 e7` |
| 2600 | `0a 28` | `ff aa 4d` | 3700 | `0e 74` | `ff ce 92` | 4800 | `12 c0` | `ff e4 c4` | 5900 | `17 0c` | `ff f3 ea` |
| 2700 | `0a 8c` | `ff ae 54` | 3800 | `0e d8` | `ff d0 97` | 4900 | `13 24` | `ff e5 c8` | 6000 | `17 70` | `ff f4 ed` |
| 2800 | `0a f0` | `ff b2 5b` | 3900 | `0f 3c` | `ff d3 9c` | 5000 | `13 88` | `ff e7 cc` | 6100 | `17 d4` | `ff f5 f0` |
| 2900 | `0b 54` | `ff b6 62` | 4000 | `0f a0` | `ff d5 a1` | 5100 | `13 ec` | `ff e8 d0` | 6200 | `18 38` | `ff f6 f3` |
| 3000 | `0b b8` | `ff b9 69` | 4100 | `10 04` | `ff d7 a6` | 5200 | `14 50` | `ff ea d3` | 6300 | `18 9c` | `ff f7 f7` |
| 3100 | `0c 1c` | `ff bd 6f` | 4200 | `10 68` | `ff d9 ab` | 5300 | `14 b4` | `ff eb d7` | 6400 | `19 00` | `ff f8 f8` |
| 3200 | `0c 80` | `ff c0 76` | 4300 | `10 cc` | `ff db af` | 5400 | `15 18` | `ff ed da` | 6500 | `19 64` | `ff f9 fb` |

| Purpose | Hex | base64 (ptReal item) | Vector |
|---|---|---|---|
| 2200 K, whole lamp (warm end of the default range) | `33 05 15 01 ff ff ff 08 98 ff 98 29 7f 00 00 00 00 00 00 7c` | `MwUVAf///wiY/5gpfwAAAAAAAHw=` | `vec frame.white.k2200.all7` |
| 2700 K, whole lamp | `33 05 15 01 ff ff ff 0a 8c ff ae 54 7f 00 00 00 00 00 00 21` | `MwUVAf///wqM/65UfwAAAAAAACE=` | `vec frame.white.k2700.all7` |
| 3000 K, whole lamp | `33 05 15 01 ff ff ff 0b b8 ff b9 69 7f 00 00 00 00 00 00 3e` | `MwUVAf///wu4/7lpfwAAAAAAAD4=` | `vec frame.white.k3000.all7` |
| 4000 K, whole lamp | `33 05 15 01 ff ff ff 0f a0 ff d5 a1 7f 00 00 00 00 00 00 86` | `MwUVAf///w+g/9WhfwAAAAAAAIY=` | `vec frame.white.k4000.all7` |
| 5000 K, whole lamp | `33 05 15 01 ff ff ff 13 88 ff e7 cc 7f 00 00 00 00 00 00 ed` | `MwUVAf///xOI/+fMfwAAAAAAAO0=` | `vec frame.white.k5000.all7` |
| 6500 K, whole lamp (cool end of the default range) | `33 05 15 01 ff ff ff 19 64 ff f9 fb 7f 00 00 00 00 00 00 22` | `MwUVAf///xlk//n7fwAAAAAAACI=` | `vec frame.white.k6500.all7` |
| 2000 K: outside the default range, bounds test only | `33 05 15 01 ff ff ff 07 d0 ff 8d 0b 7f 00 00 00 00 00 00 0c` | `MwUVAf///wfQ/40LfwAAAAAAAAw=` | `vec frame.white.k2000.all7` |
| 9000 K: outside the default range, bounds test only | `33 05 15 01 ff ff ff 23 28 d9 e1 ff 7f 00 00 00 00 00 00 6e` | `MwUVAf///yMo2eH/fwAAAAAAAG4=` | `vec frame.white.k9000.all7` |
| 4000 K on segments 0-2 only; [unknown] on the H8076 | `33 05 15 01 ff ff ff 0f a0 ff d5 a1 07 00 00 00 00 00 00 fe` | `MwUVAf///w+g/9WhBwAAAAAAAP4=` | `vec frame.white.k4000.seg0-2` |
| teh-hippo's published 15-segment 4000 K vector; reference only | `33 05 15 01 ff ff ff 0f a0 ff d5 a1 ff 7f 00 00 00 00 00 79` | `MwUVAf///w+g/9Wh/38AAAAAAHk=` | `vec frame.white.k4000.all15` |

**Who renders the white? The sources disagree.**

- **damient:** "the kelvin value alone leaves the strip dark", so the host must send the rendering (`damient/docs/protocol/ble.md:182-186`). Measured on the H6022 and H61A0 families.
- **teh-hippo, on a physical H6076** (firmware 1.04.05): the lamp "paints its own white"; 4000 K sent with an off-table companion read back as the table's `ffd5a1` (`teh-hippo/tests/test_h617a_segment_kelvin.py:504-508`). "The lamps ignore the direct RGB of a Kelvin write" (`teh-hippo/cc/protocol_commands.py:159-160`; profile flag `teh-hippo/cc/const.py:758-760,1409`).
- **Decision: send `FF FF FF` + Kelvin + table companion.** This one frame works under both behaviours. A firmware that renders its own white ignores the companion; one that does not still lights. teh-hippo's observation is on the twin, so the H8076 probably renders its own white: **[likely]**, medium. §10.2 step L5 checks it.

**Hardware.** The H8076 has one warm-white channel of about 2200 K beside the RGB ICs. Cooler whites must mix in RGB (manual, [web]; `raw/device.md` §3.1, §7.1).

**What not to send.**

- damient zeroes the leading RGB (`damient/docs/protocol/ble.md:182-184`). homebridge does so for H60B2 models (`homebridge/lib/utils/command-builder.js:278-282`). Both are other families.
- homebridge's `FF FF FF 01 r g b` layout belongs to the older `33 05 02` family (`homebridge/lib/utils/command-builder.js:429-488`): **[unlikely]**.

**Whole-lamp white.** Over LAN use `colorwc` with the Kelvin (§2.4.3); the firmware renders it. The frame above is the `ptReal` and BLE route (§1.3).

**White on only some segments: [unknown].**

- teh-hippo does not model per-segment Kelvin for the H6076: `supports_segment_color_temperature` is false (`teh-hippo/tests/test_const.py:944`).
- If the white LEDs are one global string, the lamp may whiten everything or ignore the mask.
- **App fallback:** paint those segments with the companion colour through the RGB frame. This gives an RGB-mixed white that works everywhere.

**Read-back.**

- The H6076 static reply is `aa 05 15 <gradual> <K hi> <K lo>`, but the Kelvin is never echoed (`vec frame.reply.static.gradual_on`; `teh-hippo/tests/test_coordinator_queries.py:731-741`).
- So the app must remember whether it last sent white (`teh-hippo/cc/const.py:1408`).

#### 3.5.5 Segment brightness (`33 05 15 02`)

```
33 05 15 02 <pct 0-100> <mask lo> <mask hi> 00 ... 00 XOR      (mask at bytes 5-6)
```

| Purpose | Hex | base64 (ptReal item) | Vector |
|---|---|---|---|
| 100 %, all 7: restores full level | `33 05 15 02 64 7f 00 00 00 00 00 00 00 00 00 00 00 00 00 3a` | `MwUVAmR/AAAAAAAAAAAAAAAAADo=` | `vec frame.segbright.pct100.all7` |
| 50 %, segment 0 | `33 05 15 02 32 01 00 00 00 00 00 00 00 00 00 00 00 00 00 12` | `MwUVAjIBAAAAAAAAAAAAAAAAABI=` | `vec frame.segbright.pct50.seg0` |
| 20 %, segments 4-6 | `33 05 15 02 14 70 00 00 00 00 00 00 00 00 00 00 00 00 00 45` | `MwUVAhRwAAAAAAAAAAAAAAAAAEU=` | `vec frame.segbright.pct20.seg4-6` |
| 30 %, segments 4-6 | `33 05 15 02 1e 70 00 00 00 00 00 00 00 00 00 00 00 00 00 4f` | `MwUVAh5wAAAAAAAAAAAAAAAAAE8=` | `vec frame.segbright.pct30.seg4-6` |

**Sources:**

- teh-hippo (`teh-hippo/kaitai/command_write.ksy:173-192`; `teh-hippo/cc/protocol_commands.py:376-447`; H6076 vector `teh-hippo/tests/test_light_commands.py:176`);
- egold: "Mask is at bytes 5-6 (same bits as color)" (`egold/Products/H6061.md:103-109`);
- homebridge (`homebridge/lib/utils/command-builder.js:258-263,324-351`), lasswellt (`lasswellt/custom_components/govee/api/ble_packet.py:234-255`) and damient (`damient/docs/protocol/ble.md:203-217`).

The frame applies to the H8076: **[likely]**. The H8076 cloud has `segmentedBrightness`, so the firmware has the feature: **[confirmed]** (`disforw/h8076.json:56-83`).

- **It multiplies with master brightness.** teh-hippo: "It compounds with master brightness" (`teh-hippo/cc/const.py:1360-1363`). egold: "If the wall still looks dim at LAN 100%, leftover per-segment levels are why" (`egold/Products/H6061.md:109`).
- **The levels persist.** "A whole-device brightness write, a color write and a power cycle all keep it" (`damient/docs/protocol/state.md:37-48`). After dimming zones, restore them with `vec frame.segbright.pct100.all7`.
- **It works only in static colour mode.** Scenes and music ignore the levels (`damient/docs/protocol/ble.md:228-240`). Paint first, then dim.
- **Over LAN: [unknown].** Nobody has probed this frame inside LAN `ptReal` (`damient/docs/protocol/lan.md:308-315`). lasswellt sends it through the cloud's `ptReal` to its `PTREAL_SEGMENT_SKUS`, verified by reporters (`GPR:4766`). §10.2 step L12 tests it.
- **Level 0** blanks a zone in the cloud (`disforw/h8076.json:78-82` allows 0). Over the frame, 0 is untested; prefer level 1 or black paint.

#### 3.5.6 All segment levels in one frame (`33 05 15 03`)

| Purpose | Hex | base64 (ptReal item) | Vector |
|---|---|---|---|
| 7 levels: 100, 90, 80, 70, 60, 50, 40 % | `33 05 15 03 64 5a 50 46 3c 32 28 00 00 00 00 00 00 00 00 2e` | `MwUVA2RaUEY8MigAAAAAAAAAAC4=` | `vec frame.seglevels.ramp7` |

The frame is defined as `static_brightness_all` in the H617A grammar (`teh-hippo/kaitai/command_write.ksy:193-199`) and by damient (`damient/docs/protocol/ble.md:219-243`). No source uses it on an H6076, so it is **[unknown]**.

Until §10.2 step L12 shows it working, send one `33 05 15 02` frame per distinct level instead.

#### 3.5.7 Gradient (`33 a3`)

| Purpose | Hex | base64 (ptReal item) | Vector |
|---|---|---|---|
| Gradient on | `33 a3 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 91` | `M6MBAAAAAAAAAAAAAAAAAAAAAJE=` | `vec frame.gradient.on` |
| Gradient off | `33 a3 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 90` | `M6MAAAAAAAAAAAAAAAAAAAAAAJA=` | `vec frame.gradient.off` |
| Read the flag (BLE only) | `aa a3 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 09` | `qqMAAAAAAAAAAAAAAAAAAAAAAAk=` | `vec frame.read.gradual` |
| Older-family `33 14 01`; [unlikely], reference only | `33 14 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 26` | `MxQBAAAAAAAAAAAAAAAAAAAAACY=` | `vec frame.gradient14.on.legacy` |

- **What it is.** The firmware's "gradual" register: whether it interpolates colours between neighbouring segments. "This is not a fade over time", and it wraps from the last zone back to the first (`damient/docs/protocol/ble.md:245-262`).
  - It is one setting shared by every mode (`damient/docs/protocol/state.md:50-65`).
  - It is the H6076's only boolean control (`teh-hippo/cc/const.py:1423`). The opcode is `0xa3` (`teh-hippo/kaitai/command_write.ksy:39,81-95`; `teh-hippo/cc/protocol_settings.py:455-478`).
- **H8076.** The frame is **[likely]**. That the cloud's `gradientToggle` (`disforw/h8076.json:26-37`) maps to this register is likely but medium confidence: no capture shows the translation.
- **For the app.** Turn the gradient off for crisp 7-segment art, and on for smooth washes. With one bar, the wrap from segment 6 back to 0 can tint the ends.
- **`33 14`** is the gradient on H6199 and H6127 (`egold/Products/H6199.md:157-160`).
  - lasswellt sent it through `ptReal`: "device acknowledged but no effect" (`GPR:1516-1519`).
  - On a newer family, damient got no answer and no change (`damient/docs/protocol/ble.md:264-273`).
  - On the H8076 it is **[unlikely]**.

#### 3.5.8 Scene play (`33 05 04`)

```
33 05 04 <code lo> <code hi> 00 ... 00 XOR
```

| Purpose | Hex | base64 (ptReal item) | Vector |
|---|---|---|---|
| Firmware scene Rainbow (22) | `33 05 04 16 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 24` | `MwUEFgAAAAAAAAAAAAAAAAAAACQ=` | `vec frame.scene.rainbow.22` |
| Play an uploaded layered effect (selector 402, §4.4) | `33 05 04 92 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 a1` | `MwUEkgEAAAAAAAAAAAAAAAAAAKE=` | `vec frame.scene.layered.402` |
| lasswellt's example, code 10191 = `0x27cf`: u16 LE | `33 05 04 cf 27 00 00 00 00 00 00 00 00 00 00 00 00 00 00 da` | `MwUEzycAAAAAAAAAAAAAAAAAANo=` | `vec frame.scene.lasswellt.10191` |

- **The code is a u16, little-endian.** lasswellt's example 10191 encodes as `cf 27` (`GPR:1346-1358,1632-1640`).
  - Others: `wez/src/ble.rs:265-279,410-412`; `teh-hippo/kaitai/command_write.ksy:121-126`; `damient/docs/protocol/ble.md:606-611`.
  - Galorhallen's `SceneMessages` writes a single byte (`Galorhallen/pkg/message.py:144-151`), which breaks above 255. Always write two bytes.
- **The byte after the code.** teh-hippo's grammar has a `scene_type` byte there, but its scene path passes 0 (`teh-hippo/cc/native_scenes.py:183-188`). Mavrrick always writes `00` there; for the H6061, H6065, H6066, H6067, H6069 and H606A it adds a model tag (`2d`, or `47` for the H6065) in the next byte (`Mavrrick/Govee/v2/Mavrrick.GoveeIntegrationv2.groovy:78-84,904-907`). **Send `00`.**
- **A firmware scene plays from this frame alone.** "A scene with empty parameters is stored on the device. The last frame alone plays it" (`damient/docs/protocol/ble.md:620-621`). The nine H8076 firmware scenes are in §4.1; library scenes need an A3 upload first (§3.5.10, §4.2).
- **Applies to the H8076: [likely].** The codes themselves are [confirmed] (§4.1).

#### 3.5.9 DIY play (`33 05 0a`)

```
33 05 0a <code lo> <code hi> 00 ... 00 XOR
```

| Purpose | Hex | base64 (ptReal item) | Vector |
|---|---|---|---|
| Play a flat or combo DIY (after an A3 type 04 upload) | `33 05 0a 18 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 24` | `MwUKGAAAAAAAAAAAAAAAAAAAACQ=` | `vec frame.diy.flat.24` |
| Play a painted DIY (after an A3 type 03 upload); [unknown] | `33 05 0a 20 03 00 00 00 00 00 00 00 00 00 00 00 00 00 00 1f` | `MwUKIAMAAAAAAAAAAAAAAAAAAB8=` | `vec frame.diy.painted.800` |
| damient's H6022 drawing play frame (`… 5a 00`); reference only | `33 05 0a 20 03 5a 00 00 00 00 00 00 00 00 00 00 00 00 00 45` | `MwUKIANaAAAAAAAAAAAAAAAAAEU=` | `vec frame.diy.drawing.800.h6022` |

- **Sources.**
  - teh-hippo's `diy_selector code u2le` (`teh-hippo/kaitai/govee_common.ksy:16-19`; `teh-hippo/cc/protocol_effect_bodies.py:614-624,662-663`).
  - Code 24 for flat and combo, 800 for painted (`teh-hippo/cc/effect_catalogue_families.py:14-15`; `teh-hippo/cc/effect_diy_codec.py:132-139`).
  - damient's grid drawings end `5A 00` and strip drawings `00 00` (`damient/docs/protocol/ble.md:563-568,591-595`).
- **Applies to the H8076:** the frame is **[likely]** for code 24 and **[unknown]** for code 800. The bodies are in §4.6.3.
- **Not the cloud DIY id.** lasswellt builds `33 05 0a <4-byte LE cloud DIY id>` (`lasswellt/custom_components/govee/api/ble_packet.py:372-398`). No capture backs it, and a cloud DIY id is an account object, not a device code: **[unlikely]**.

#### 3.5.10 A3 multi-frame upload

Used for library scene parameters (§4.2), layered effects (§4.4), local DIY bodies (§4.6.3) and music palettes (§4.8.4).

```
frame 0       A3 00 01 <N> <type> <param bytes 0..13>          14 parameter bytes
frame i       A3 <i> <next 17 parameter bytes>                 i = 01 .. N-2
frame N-1     A3 FF <last 1..17 parameter bytes, zero-padded>
then          the play frame (33 05 04 …, 33 05 0a … or 33 05 0f …), not counted in N
```

**Rules.**

- **`N`** counts the A3 frames, header and closing frame included:

  `N = max(2, ceil((len(param) + 3) / 17))`

  - damient: "the number of frames in the transfer, the header and the closing frame included" (`damient/docs/protocol/ble.md:461-462`).
  - wez back-patches `num_lines + 1` (`wez/src/ble.rs:399`).
  - teh-hippo's schema requires `linecount ≥ 2` (`teh-hippo/kaitai/govee_common.ksy:8-15`; `teh-hippo/cc/transport.py:120-133`).
- **Byte 2 of the header is always `01`** (`damient/docs/protocol/ble.md:482-486`).
- **`type`** depends on what is uploaded:
  - a scene: the library's `sceneType` (§4.2), 1 or 2 (`damient/docs/protocol/ble.md:613-616`; `teh-hippo/cc/native_scenes.py:95-108`);
  - a layered effect: `02`;
  - a DIY body: `04` (flat or combo) or `03` (painted);
  - a music palette: `41`.
- **The closing frame carries the last piece of data.** It is not an empty end marker, except when the parameter fits in the header. Every piece is zero-padded to 17 bytes before the XOR (`damient/docs/protocol/ble.md:455-460,487-489`).
- **Send the play frame anyway.** "The transfer plays the scene. The last frame sets the code that the device reports back" (`damient/docs/protocol/ble.md:617-619`). Beshelmek never sends it and still works (`Beshelmek/custom_components/govee-ble-lights/light.py:285-302`). Sending it makes `aa 05` report the right code.
- **Over LAN, put the whole upload and the play frame in one datagram** (`wez/src/lan_api.rs:263-277`; §2.4.6).
- **Over BLE, the lamp acknowledges a complete upload.**
  - teh-hippo waits for the ack on the H6076 (`teh-hippo/cc/const.py:1422`; matching rules `teh-hippo/cc/protocol_effect_bodies.py:168-260`).
  - The ack shape is `A3 <type> [<sub>] <status>`, where `00` means accepted (`damient/docs/protocol/ble.md:519-521,568,595`).
- **Applies to the H8076: [likely].**

**The 14-byte edge case** (a parameter that fits in the header):

a3 00 01 02 02 01 02 03 04 05 06 07 08 09 0a 0b 0c 0d 0e ad   owABAgIBAgMEBQYHCAkKCwwNDq0=
a3 ff 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 5c   o/8AAAAAAAAAAAAAAAAAAAAAAFw=

- **Three forms exist:**
  - wez and Galorhallen send one frame, `a3 ff 01 01 02 …` (`wez/src/ble.rs:380-399`);
  - Mavrrick sends one frame, `a3 00 01 01 …`, with no `FF` frame (`Mavrrick/Govee/v2/Mavrrick.GoveeIntegrationv2.groovy:822-861`);
  - teh-hippo, Beshelmek and damient send the header plus an empty `A3 FF` (`teh-hippo/cc/transport.py:124,132`; `Beshelmek/custom_components/govee-ble-lights/govee_utils.py:21-22,52-57`; `damient/docs/protocol/ble.md:482-484`).
- **Use the terminated form.** It has three sources, damient's device-tested statement and teh-hippo's `linecount ≥ 2` schema.
- **Empty parameters.** Send the play frame alone (`Galorhallen/pkg/message.py:172`). wez's stray `a3 ff 01 01 02` frame for an empty parameter is a bug (`wez/src/ble.rs:378-397`).

**Worked upload: library scene Study (2461), 28-byte parameter, `sceneType` 2, 2 A3 frames plus the play frame:**

a3 00 01 02 02 01 1a 00 00 00 01 00 01 ff ff 01 00 32 32 b8   owABAgIBGgAAAAEAAf//AQAyMrg=
a3 ff 02 00 32 01 ff ba 1a 00 00 00 00 00 00 00 00 00 00 32   o/8CADIB/7oaAAAAAAAAAAAAADI=
33 05 04 9d 09 00 00 00 00 00 00 00 00 00 00 00 00 00 00 a6   MwUEnQkAAAAAAAAAAAAAAAAAAKY=

LAN datagram (138 bytes):

```
{"msg":{"cmd":"ptReal","data":{"command":["owABAgIBGgAAAAEAAf//AQAyMrg=","o/8CADIB/7oaAAAAAAAAAAAAADI=","MwUEnQkAAAAAAAAAAAAAAAAAAKY="]}}}
```

Longer uploads are in §4.2, including wez's FOREST vector, reproduced byte for byte.

Reference TypeScript (it restates the Python that reproduces all of these vectors; the TypeScript itself has not been run):

```ts
export function a3Upload(type: number, param: Uint8Array): Uint8Array[] {
  const stream = Uint8Array.from([0x01, 0, type, ...param]);   // bytes 2.. of frame 0
  const pieces = Math.max(2, Math.ceil(stream.length / 17));
  stream[1] = pieces;                                           // N
  const out: Uint8Array[] = [];
  for (let k = 0; k < pieces; k++) {
    const piece = Array.from(stream.subarray(k * 17, k * 17 + 17));
    const index = k === 0 ? 0x00 : k === pieces - 1 ? 0xff : k;
    out.push(frame(0xa3, index, ...piece));
  }
  return out;            // then append the play frame, all in one ptReal datagram
}
```

#### 3.5.11 Reads (`AA`) and replies

Reads exist only over BLE: the reply arrives on notify `…2b10`. Over LAN nothing comes back (`damient/docs/protocol/lan.md:369-370`). The cloud's state endpoint does not report these either (§7.4).

| Read | Hex | base64 | Reply layout; H8076 | Vector |
|---|---|---|---|---|
| Power | `aa 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 ab` | `qgEAAAAAAAAAAAAAAAAAAAAAAKs=` | `aa 01 <0/1>`; [likely] (H6076 confirmed) | `vec frame.read.power` |
| Brightness | `aa 04 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 ae` | `qgQAAAAAAAAAAAAAAAAAAAAAAK4=` | `aa 04 <pct>`; [likely] (H6076 confirmed) | `vec frame.read.brightness` |
| Mode, selector 0 | `aa 05 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 af` | `qgUAAAAAAAAAAAAAAAAAAAAAAK8=` | `aa 05 <mode> <body>` (below); [likely] (H6076 confirmed) | `vec frame.read.mode` |
| Mode, selector 1 | `aa 05 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 ae` | `qgUBAAAAAAAAAAAAAAAAAAAAAK4=` | same; "Direct H617A queries answered both AA0500 and AA0501" | `vec frame.read.mode_sel1` |
| Firmware version | `aa 06 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 ac` | `qgYAAAAAAAAAAAAAAAAAAAAAAKw=` | `aa 06 <ASCII, NUL-terminated>`; [likely] (H6076 confirmed) | `vec frame.read.firmware` |
| Hardware version | `aa 07 03 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 ae` | `qgcDAAAAAAAAAAAAAAAAAAAAAK4=` | `aa 07 03 <ASCII>`; the `03` selector is required; [likely] (H6076 confirmed) | `vec frame.read.hardware` |
| Gradient flag | `aa a3 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 09` | `qqMAAAAAAAAAAAAAAAAAAAAAAAk=` | `aa a3 <0/1>`; [likely] | `vec frame.read.gradual` |
| Segments 0-3 | `aa a5 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 0e` | `qqUBAAAAAAAAAAAAAAAAAAAAAA4=` | `aa a5 01 [L R G B]×4`; [likely] | `vec frame.read.segments_page1` |
| Segments 4-6 | `aa a5 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 0d` | `qqUCAAAAAAAAAAAAAAAAAAAAAA0=` | `aa a5 02 [L R G B]×3` + one empty slot; [likely] (H6076 confirmed) | `vec frame.read.segments_page2` |
| Segment count | `aa 0f 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 a5` | `qg8AAAAAAAAAAAAAAAAAAAAAAKU=` | one byte; [unknown] (other families) | `vec frame.read.segment_count` |
| IC count | `aa 40 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 ea` | `qkAAAAAAAAAAAAAAAAAAAAAAAOo=` | u16 BE; [unknown] (other families) | `vec frame.read.ic_count` |
| Hard version | `aa 20 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 8a` | `qiAAAAAAAAAAAAAAAAAAAAAAAIo=` | ASCII; [unknown] | `vec frame.read.hard_version` |
| Soft version | `aa 21 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 8b` | `qiEAAAAAAAAAAAAAAAAAAAAAAIs=` | ASCII; [unknown] | `vec frame.read.soft_version` |
| Pact (protocol generation) | `aa ef 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 45` | `qu8AAAAAAAAAAAAAAAAAAAAAAEU=` | [unknown] | `vec frame.read.pact` |
| Wi-Fi MAC | `aa 14 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 be` | `qhQAAAAAAAAAAAAAAAAAAAAAAL4=` | 6 bytes; [unknown] | `vec frame.read.wifi_mac` |
| Sleep register | `aa 11 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 bb` | `qhEAAAAAAAAAAAAAAAAAAAAAALs=` | layout [unknown] (§9.8) | `vec frame.read.sleep` |
| Wake register | `aa 12 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 b8` | `qhIAAAAAAAAAAAAAAAAAAAAAALg=` | layout [unknown] (§9.8) | `vec frame.read.wake` |
| All timers | `aa 23 ff 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 76` | `qiP/AAAAAAAAAAAAAAAAAAAAAHY=` | layout [unknown] (§9.8) | `vec frame.read.timers_all` |
| Provisioning API type and hidden-network flag | `aa ab 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01` | `qqsAAAAAAAAAAAAAAAAAAAAAAAE=` | `aa ab <type 1/2> <hidden flag>`; [likely] (§6.9) | `vec frame.read.api_type` |

**Sources.**

- The domain list: `teh-hippo/kaitai/status_query.ksy:43-57`.
- Selectors: `aa 05` takes selector 0 or 1 (`teh-hippo/kaitai/status_query.ksy:10-12,82-91`); `aa 07` needs `03` (`:109-116`).
- The H6076's confirmed read domains are `01 04 05 06 07 a3 a5` (`teh-hippo/kaitai/speculative/h6076_status_reply.ksy:9-53`).
- Owner logs confirm `aa 01`, `aa 04`, `aa 05 15`, `aa 06`, `aa 07` and `aa a5` page 2 on H6076 hardware (`teh-hippo/kaitai/speculative/h6076_status_reply.ksy:15-17`).
- Reads for other families: `damient/docs/protocol/ble.md:319-360`; `GPR:1526-1542`.

**`aa 05` reply bodies** (H6076 grammar):

| Mode | Reply | Source |
|---|---|---|
| Static colour or white | `aa 05 15 <gradual flag> <K hi> <K lo> …`. In a reply the byte after `15` is the gradient flag, not a sub-command | `teh-hippo/kaitai/speculative/h6102_status_reply.ksy:103-111` |
| Scene | `aa 05 04 <code u16 LE> …` | `teh-hippo/kaitai/speculative/h6102_status_reply.ksy:112-117` |
| DIY | `aa 05 0a <code u16 LE> …` | `teh-hippo/kaitai/speculative/h6102_status_reply.ksy:118-123` |
| Music | `aa 05 0f <mode> <sens> <settings>` | `teh-hippo/kaitai/speculative/h6076_status_reply.ksy:74` |

The scene code in a reply records what the play frame set; it does not prove the scene is playing (`damient/docs/protocol/ble.md:617-619`).

**Reply vectors:**

| Reply | Hex | base64 | Meaning | Vector |
|---|---|---|---|---|
| Segments, page 1 (capture) | `aa a5 01 14 ff d6 64 27 ff d6 64 27 ff d6 64 14 ff d6 64 0e` | `qqUBFP/WZCf/1mQn/9ZkFP/WZA4=` | segments 0-3 at levels 20, 39, 39, 20 %, colour `ffd664` (`GPR:1563-1566`) | `vec frame.reply.segpage1.capture` |
| Segments, page 2 (capture) | `aa a5 02 14 ff d6 64 14 ff d6 64 27 ff d6 64 00 00 00 00 67` | `qqUCFP/WZBT/1mQn/9ZkAAAAAGc=` | segments 4-6 at levels 20, 20, 39 %; slot 4 empty | `vec frame.reply.segpage2.capture` |
| Static mode after a Kelvin write | `aa 05 15 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 bb` | `qgUVAQAAAAAAAAAAAAAAAAAAALs=` | gradient on; the Kelvin is not echoed (H6076 firmware 1.04.05, `teh-hippo/tests/test_coordinator_queries.py:731-741`) | `vec frame.reply.static.gradual_on` |
| Scene mode | `aa 05 04 16 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 bd` | `qgUEFgAAAAAAAAAAAAAAAAAAAL0=` | scene 22 (layout example) | `vec frame.reply.scene.rainbow` |
| Power (capture, H6008) | `aa 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 aa` | `qgEBAAAAAAAAAAAAAAAAAAAAAKo=` | on | `vec frame.reply.power.on.h6008` |
| Firmware (capture, H6008) | `aa 06 31 2e 30 31 2e 32 35 00 00 00 00 00 00 00 00 00 00 9b` | `qgYxLjAxLjI1AAAAAAAAAAAAAJs=` | "1.01.25" | `vec frame.reply.firmware.h6008` |

**Segment pages hold 4 records on the H8076** (**[likely]**).

- 4 records per page: the H6076 (2 pages for 7 segments; `teh-hippo/kaitai/govee_segment_page.ksy:18-45`), the H6061 (`egold/Products/H6061.md:127-135`), homebridge (`homebridge/lib/device/light.js:105-127`) and lasswellt (`GPR:1552-1567`).
- 3 records per page: the 15-segment H617A and H6102 family (`teh-hippo/kaitai/speculative/h6102_status_reply.ksy:12-17`; `damient/docs/protocol/ble.md:242,337`).
- Caveats:
  - Pages are 1-based.
  - "`aa a5` reports the stored color sub-mode, not the live render" (`damient/docs/protocol/ble.md:349-351`).
  - Page contents are not a segment count. Under 4 records per page, page 2 holds segments 4-7, so page-3 data means 9 or more segments; under 3 per page, page-3 data is normal for 7. teh-hippo keeps unused slots and never infers them "from black or off records" (`teh-hippo/tools/ble/kaitai/govee_segment_page.ksy:7-10`). A non-empty 4th record on page 2, or any page-3 record, only says the lamp does not fit the 7-segment, 4-per-page model. Take the count from `aa 0f` (`vec frame.read.segment_count`).

**`aa 07` is a version read, not a sleep timer.**

- lasswellt labels `07` "Sleep timer" (`GPR:834,1535`).
- teh-hippo (H6076 owner logs) and damient show that `aa 07 03` returns a version string. damient also found that "`aa 07 11` gets no reply at all" (`teh-hippo/kaitai/speculative/h6076_status_reply.ksy:16,46`; `damient/docs/protocol/ble.md:335,352-354`).
- Trust the captures. lasswellt's labels for `11`, `12` and `23` ("Settings", "Extended settings", "Segment config", `GPR:1536-1539`) are guesses of the same kind. Those registers are timer blocks on other models (§9.8).

#### 3.5.12 Acknowledgements and keep-alive (BLE)

| Purpose | Hex | base64 | Vector |
|---|---|---|---|
| Ack of a power write: `33 01 <status>`, here status `00` | `33 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 32` | `MwEAAAAAAAAAAAAAAAAAAAAAADI=` | `vec frame.ack.power.off` |
| Keep-alive: the power read `aa 01` | `aa 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 ab` | `qgEAAAAAAAAAAAAAAAAAAAAAAKs=` | `vec frame.read.power` |

- **An ack proves receipt, not effect.** The lamp answers a `33` write on notify as `33 <cmd> <status>`. Status `00` means accepted, not applied: a sub-mode the firmware lacks is still acknowledged with `00` (`damient/docs/protocol/ble.md:97-120`).
  - The ack bytes above equal the power-off frame. They arrive on notify, never as a write, so the two cannot be confused.
- **Keep-alive: poll `aa 01` every 2-5 s while connected.**
  - The Govee app sends `aa 01` "every 2 seconds" (`egold/Products/H6199.md:128-133`).
  - It is a plain power read (`egold/Products/H6061.md:52`), so it doubles as state polling. lasswellt sends none and drops idle links after 120 s (`GPR:1467-1469,1642-1644`).
  - Not needed over LAN.
- **Never send `33 01 01` as a keep-alive.** egold's H6072 page lists it as "Keep Alive — Send every second" (`egold/Products/H6072.md:28-29`). It is the power-on frame and would switch the lamp back on every second. That page is low-trust anyway: it is titled "# H6199" (`egold/Products/H6072.md:1`).

#### 3.5.13 Wi-Fi provisioning frames (BLE only)

| Purpose | Hex | base64 | Vector |
|---|---|---|---|
| Wake the Wi-Fi module: `33 17 01` | `33 17 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 25` | `MxcBAAAAAAAAAAAAAAAAAAAAACU=` | `vec frame.provision.wifi_on` |
| Release the module: `33 17 00` | `33 17 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 24` | `MxcAAAAAAAAAAAAAAAAAAAAAACQ=` | `vec frame.provision.wifi_off` |
| Read the API type and hidden-network flag: `aa ab` | `aa ab 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01` | `qqsAAAAAAAAAAAAAAAAAAAAAAAE=` | `vec frame.read.api_type` |

**The `A1 11` credentials transfer** cuts the payload into 16-byte pieces:

```
A1 11 00 <nb_packets> 00 …       start
A1 11 <i> <16 bytes>             i = 1 .. nb_packets
A1 11 FF 00 …                    end
payload = [len_ssid][ssid utf8][len_pwd][pwd utf8][runMode][tz_h][iotVer][tz_min] [optional API block]
```

damient's worked example (SSID `Test`, password `abc`, UTC+2, no API block), reproduced byte for byte (`damient/docs/protocol/ble.md:415-419`):

a1 11 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 b1   oREAAQAAAAAAAAAAAAAAAAAAALE=
a1 11 01 04 54 65 73 74 03 61 62 63 00 02 00 00 00 00 00 e2   oREBBFRlc3QDYWJjAAIAAAAAAOI=
a1 11 ff 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 4f   oRH/AAAAAAAAAAAAAAAAAAAAAE8=

- **Order:** `33 17 01`, wait 3 s, the `A1 11` transfer at **300 ms between frames**, then `33 17 00`. "Step 1 is not optional" (`damient/docs/protocol/ble.md:369-378,422-425`).
- **The reply** comes on notify as `A1 11 <status>`, where `0` means accepted. It comes once, after the end frame, and does not prove the lamp joined the network (`damient/docs/protocol/ble.md:427-431`).
- **Security.** The transfer is plaintext on a plaintext link: anyone in Bluetooth range sees the Wi-Fi password (`damient/docs/protocol/ble.md:364-365`).
- **Applies to the H8076: [likely].** The procedure is in §6.9.

### 3.6 Worked LAN sequences

Each sequence is one `ptReal` datagram, with the frames in this order.

**Seven-colour rainbow, one segment each** (`seq.rainbow7`: red, orange, yellow, green, blue, indigo `4b0082`, violet `8b00ff`; 262 bytes):

```
33 05 15 01 ff 00 00 00 00 00 00 00 01 00 00 00 00 00 00 dc   MwUVAf8AAAAAAAAAAQAAAAAAANw=
33 05 15 01 ff 7f 00 00 00 00 00 00 02 00 00 00 00 00 00 a0   MwUVAf9/AAAAAAAAAgAAAAAAAKA=
33 05 15 01 ff ff 00 00 00 00 00 00 04 00 00 00 00 00 00 26   MwUVAf//AAAAAAAABAAAAAAAACY=
33 05 15 01 00 ff 00 00 00 00 00 00 08 00 00 00 00 00 00 d5   MwUVAQD/AAAAAAAACAAAAAAAANU=
33 05 15 01 00 00 ff 00 00 00 00 00 10 00 00 00 00 00 00 cd   MwUVAQAA/wAAAAAAEAAAAAAAAM0=
33 05 15 01 4b 00 82 00 00 00 00 00 20 00 00 00 00 00 00 cb   MwUVAUsAggAAAAAAIAAAAAAAAMs=
33 05 15 01 8b 00 ff 00 00 00 00 00 40 00 00 00 00 00 00 16   MwUVAYsA/wAAAAAAQAAAAAAAABY=

{"msg":{"cmd":"ptReal","data":{"command":["MwUVAf8AAAAAAAAAAQAAAAAAANw=","MwUVAf9/AAAAAAAAAgAAAAAAAKA=","MwUVAf//AAAAAAAABAAAAAAAACY=","MwUVAQD/AAAAAAAACAAAAAAAANU=","MwUVAQAA/wAAAAAAEAAAAAAAAM0=","MwUVAUsAggAAAAAAIAAAAAAAAMs=","MwUVAYsA/wAAAAAAQAAAAAAAABY="]}}}
```

**Hard-edged sunset: gradient off first, then 7 colours** (`seq.sunset_hard`; 293 bytes):

```
33 a3 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 90   M6MAAAAAAAAAAAAAAAAAAAAAAJA=
33 05 15 01 ff 40 00 00 00 00 00 00 01 00 00 00 00 00 00 9c   MwUVAf9AAAAAAAAAAQAAAAAAAJw=
33 05 15 01 ff 60 00 00 00 00 00 00 02 00 00 00 00 00 00 bf   MwUVAf9gAAAAAAAAAgAAAAAAAL8=
33 05 15 01 ff 80 10 00 00 00 00 00 04 00 00 00 00 00 00 49   MwUVAf+AEAAAAAAABAAAAAAAAEk=
33 05 15 01 ff a0 30 00 00 00 00 00 08 00 00 00 00 00 00 45   MwUVAf+gMAAAAAAACAAAAAAAAEU=
33 05 15 01 dc 50 78 00 00 00 00 00 10 00 00 00 00 00 00 c6   MwUVAdxQeAAAAAAAEAAAAAAAAMY=
33 05 15 01 78 28 a0 00 00 00 00 00 20 00 00 00 00 00 00 f2   MwUVAXgooAAAAAAAIAAAAAAAAPI=
33 05 15 01 28 14 78 00 00 00 00 00 40 00 00 00 00 00 00 26   MwUVASgUeAAAAAAAQAAAAAAAACY=

{"msg":{"cmd":"ptReal","data":{"command":["M6MAAAAAAAAAAAAAAAAAAAAAAJA=","MwUVAf9AAAAAAAAAAQAAAAAAAJw=","MwUVAf9gAAAAAAAAAgAAAAAAAL8=","MwUVAf+AEAAAAAAABAAAAAAAAEk=","MwUVAf+gMAAAAAAACAAAAAAAAEU=","MwUVAdxQeAAAAAAAEAAAAAAAAMY=","MwUVAXgooAAAAAAAIAAAAAAAAPI=","MwUVASgUeAAAAAAAQAAAAAAAACY="]}}}
```

**Blue on the whole lamp plus brightness 80 % in one datagram** (`seq.blue_bri80`; 107 bytes):

```
33 05 15 01 00 00 ff 00 00 00 00 00 7f 00 00 00 00 00 00 a2   MwUVAQAA/wAAAAAAfwAAAAAAAKI=
33 04 50 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 67   MwRQAAAAAAAAAAAAAAAAAAAAAGc=

{"msg":{"cmd":"ptReal","data":{"command":["MwUVAQAA/wAAAAAAfwAAAAAAAKI=","MwRQAAAAAAAAAAAAAAAAAAAAAGc="]}}}
```

**Segment-order test: segment 0 red, segment 6 blue** (`seq.order_test`; §10.2 step L9; 107 bytes):

```
33 05 15 01 ff 00 00 00 00 00 00 00 01 00 00 00 00 00 00 dc   MwUVAf8AAAAAAAAAAQAAAAAAANw=
33 05 15 01 00 00 ff 00 00 00 00 00 40 00 00 00 00 00 00 9d   MwUVAQAA/wAAAAAAQAAAAAAAAJ0=

{"msg":{"cmd":"ptReal","data":{"command":["MwUVAf8AAAAAAAAAAQAAAAAAANw=","MwUVAQAA/wAAAAAAQAAAAAAAAJ0="]}}}
```

### 3.7 Conflicts resolved in this section

| Topic | Positions | Decision | Why |
|---|---|---|---|
| Segment count | 15 (`raw/lan.md` §4.6.5, the app docs) against 7 (the cloud's `size.max`, lasswellt's rule, teh-hippo) | **7** | `elementRange` 0-14 is generic. `size.max` tracks the physical count: "H6076 (7)" (`GPR:5201`). Details in §8.2. |
| Master brightness scale | percent (teh-hippo, egold) against 0-255 (lasswellt, homebridge default, dreamsync, Beshelmek) | **percent, clamped 1-100** | Captures and decoded app code against integration defaults. The `ptReal` case is tested in L17. |
| Leading RGB of a white frame | `FF FF FF` (teh-hippo, lasswellt, egold) against `00 00 00` (damient, homebridge H60B2) | **`FF FF FF`** | The H6076 grammar; the others are different families |
| Who renders the white | the host (damient) against the firmware (teh-hippo, on the H6076) | **Send the table companion; expect the firmware to render** | One frame satisfies both; tested in L5 |
| Companion at 2000 K | `ff8d0b` (write table) against `ff8912` (egold H6053 capture of the Govee app, teh-hippo's read-back alias) | **write table** [likely] | On the H6076 the firmware ignores the sent companion and reports teh-hippo's write-table value on read-back (4000 K: `ffcda6` sent, `ffd5a1` read; `teh-hippo/tests/test_h617a_segment_kelvin.py:504-508`), so the companion is probably cosmetic. The Govee app was captured sending `ff8912` at 2000 K on an H6053 (`egold/Products/H6053.md:75`). UNVERIFIED - test on the real lamp: L5 settles it (write 2000 K, then read `aa a5 01`/`02`) |
| Gradient opcode | `33 a3` (teh-hippo, damient) against `33 14` (egold H6199, homebridge, lasswellt) | **`33 a3`** | `33 14` showed no effect on newer families |
| Scene code width | u16 LE (everyone) against one byte (Galorhallen `SceneMessages`) | **u16 LE** | One byte fails above 255 |
| A3 type byte | always `02` (wez, Galorhallen, Beshelmek) against the library's `sceneType` (teh-hippo, damient) | **`sceneType`** | damient played type-1 scenes with type 1 on hardware (`damient/devices/H61A0.yaml:529-530`). For every H6076 parameterised scene the two agree (type 2). |
| A3 small parameter | one `a3 ff 01 01` frame (wez, Galorhallen); `a3 00 01 01` alone (Mavrrick); header plus empty `A3 FF` (teh-hippo, Beshelmek, damient) | **header + `A3 FF`** | Three sources, a device-tested statement, and a schema rule |
| Play frame after an upload | sent (most) against not sent (Beshelmek) | **send it** | The upload plays; the play frame sets the reported code |
| DIY code | u16 device code (teh-hippo, damient, egold) against the 4-byte cloud id (lasswellt) | **u16** | lasswellt's form has no capture |
| `aa a5` page size | 4 records (H6076, H6061, homebridge, lasswellt) against 3 (damient, H6102 and H617A) | **4** | Owner-confirmed H6076 page 2 |
| `aa 07` | sleep timer (lasswellt) against hardware version with selector `03` (teh-hippo, damient) | **version** | Captures on the target family |
| Keep-alive | `aa 01` every 2 s (egold H6199) against `33 01 01` every 1 s (egold H6072 page) against none (lasswellt) | **`aa 01`, BLE only** | `33 01 01` is power-on |
| Power labels | `01` = on (everyone) against swapped labels (egold H6102) | **`01` = on** | Majority and the cloud mapping |

## 4. Scenes, DIY, snapshots and music modes

This section covers what the lamp can play, beyond a static colour:

- **firmware scenes:** 9 codes stored in the lamp;
- **library scenes:** 101 parameterised scenes uploaded by the app;
- **custom layered effects** that the app generates;
- **DIY:** the Govee app's, and the app's own;
- **snapshots;**
- **music modes** driven by the lamp's own microphone.

Phone-microphone music is a streaming feature and lives in §5.6.

**Where the data lives.**

- The full scene list, 113 entries with base64 parameters and cloud ids, is `docs/research/h8076_scenes.json` (format in `raw/scenes.md` §2.6).
- The profile's `sceneCodes` (§8.3) carries the same codes with their tags.

The long-form evidence is `raw/scenes.md`.

### 4.1 Firmware scenes

**The nine codes are [confirmed] for the H8076.** Galorhallen generated this set, `c7c91e18`, from Govee's own scene library for the SKU `H8076` (`Galorhallen/pkg/data/model_scenes.json:67,352`; `Galorhallen/SUPPORTED_DEVICES.md:274`). The set has no parameters: the frame alone plays it (§3.5.8). The frames are **[likely]**: the form is universal, but no source captured one from an H8076.

| Scene (code) | Hex | base64 (ptReal item) | H6076 cloud `id` / `paramId` | Vector |
|---|---|---|---|---|
| Night Light (2) | `33 05 04 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 30` | `MwUEAgAAAAAAAAAAAAAAAAAAADA=` | 1245 / 1320 | `vec frame.scene.night_light.2` |
| Rainbow (22) | `33 05 04 16 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 24` | `MwUEFgAAAAAAAAAAAAAAAAAAACQ=` | 1256 / 1331 | `vec frame.scene.rainbow.22` |
| Ripple (35) | `33 05 04 23 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 11` | `MwUEIwAAAAAAAAAAAAAAAAAAABE=` | 1261 / 1336 | `vec frame.scene.ripple.35` |
| Stacking (36) | `33 05 04 24 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 16` | `MwUEJAAAAAAAAAAAAAAAAAAAABY=` | 1253 / 1328 | `vec frame.scene.stacking.36` |
| Bouncing Ball (38) | `33 05 04 26 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 14` | `MwUEJgAAAAAAAAAAAAAAAAAAABQ=` | 1254 / 1329 | `vec frame.scene.bouncing_ball.38` |
| Bubble (40) | `33 05 04 28 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 1a` | `MwUEKAAAAAAAAAAAAAAAAAAAABo=` | 1255 / 1330 | `vec frame.scene.bubble.40` |
| Fireworks (41) | `33 05 04 29 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 1b` | `MwUEKQAAAAAAAAAAAAAAAAAAABs=` | 1247 / 1322 | `vec frame.scene.fireworks.41` |
| Meteor (50) | `33 05 04 32 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00` | `MwUEMgAAAAAAAAAAAAAAAAAAAAA=` | 1257 / 1332 | `vec frame.scene.meteor.50` |
| White Light (99) | `33 05 04 63 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 51` | `MwUEYwAAAAAAAAAAAAAAAAAAAFE=` | 17289 / 27444 | `vec frame.scene.white_light.99` |

LAN datagram for Night Light: `{"msg":{"cmd":"ptReal","data":{"command":["MwUEAgAAAAAAAAAAAAAAAAAAADA="]}}}`.

**Checks and notes.**

- **Same codes in two other sources.**
  - They are exactly the nine `sceneType 0` effects in teh-hippo's H6076 catalogue (`teh-hippo/cc/scene_catalogues/H6076.json:15,17,23,37-39,42,44,48`).
  - Mavrrick's H6076 file plays the same codes as single frames (`Mavrrick/Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json:16-18` for Rainbow, byte-identical; `:64-65` for Night Light, byte-identical). A second Night Light entry, `:40-41`, is `33 05 04 02 00 00 47 00 … 77`, with `47` in byte 6; its meaning is unknown (compare the model tags of §3.5.8). Send the zero-padded frame, which egold's H6072 capture also uses (`egold/Products/H6072.md:38`).
- **Cloud ids.** The `id` / `paramId` pairs are the H6076's; the H8076's own ids are **[unknown]** (§4.5).
- **Night light is scene 2.** There is no night-light toggle: the H8076 capability list has none (`disforw/h8076.json:7-267`).
  - The sibling H6072 plays "Nightlight" from the same captured frame (`egold/Products/H6072.md:38`).
  - lasswellt describes a night light that turns on by a quick off-on with `33 36` (`GPR:1503-1522`). That belongs to other device types: **[unlikely]** here.
- **White Light (99) is a scene, not the Kelvin mode.** The manual's energy test uses "2200K, 'White Light'" ([web], `raw/device.md` §7.4), so it is probably the pure warm-white LED: a useful "most efficient warm white" preset.
- **Rainbow has two library variants.** Variant A is firmware code 22; variant B is the parameterised code 10188 (`teh-hippo/cc/scene_catalogues/H6076.json:42-43`).
- **Use the SKU `H8076`, not `H8076A`.** Galorhallen found no scenes under `H8076A` (`Galorhallen/pkg/data/model_scenes.json:353`).

### 4.2 Library scenes

**Which library applies: [likely], medium.**

- **The same firmware set, shared with no one else.** The set `c7c91e18` belongs only to the H6076 and the H8076 (`Galorhallen/pkg/data/model_scenes.json:67,143,352`).
- **Govee pairs H60xx and H80xx floor lamps elsewhere too.** H6072 and H8072 share a set (`:141,351`), and so do H607C and H807C (`:147,354`).
- **The same cloud capability set.** Both fixtures list the same capabilities (`disforw/h8076.json:8-266`; `disforw/h6076.json:80-125`).
- **What is not proven** is that the H8076 library carries the same 101 parameterised scenes. One unauthenticated `GET` settles it (§4.3; §10.1).

**The H6076 library** (`teh-hippo/cc/scene_catalogues/H6076.json:13-122`):

| Property | Value |
|---|---|
| Parameterised scenes | 101, all `sceneType 2` |
| Categories | Life, Funny, Natural, Emotion, Festival, Art Styles (`teh-hippo/cc/scene_catalogues/H6076.json:4-11`) |
| Codes | 2143-15392 |
| Parameter size | 28-196 bytes, median 85 |
| Layers per parameter | 1-5 |
| A3 frames per upload | 2-12 |
| Scenes with speed metadata | known for 32 of the 49 scenes that appear in Beshelmek's older dump (`Beshelmek/custom_components/govee-ble-lights/jsons/H6076.json:1`); unknown for the other 52 until the live library is fetched (§10.1). teh-hippo's catalogue carries no speed data for the H6076 (it is not in `_SPEED_METADATA_SKUS`, `teh-hippo/tools/ble/refresh_scene_catalogues.py:38-63,371-381`) |

**How to play a library scene**, over LAN or BLE (**[likely]**, high confidence for the format):

1. Take the effect's `scenceParam` (base64) and `sceneCode` from the cached library (§4.3).
2. Apply any `specialEffect` override for `H8076` (§4.3).
3. Upload the stored parameter as it is. Apply a speed position only when the user picks one and `speedInfo` is known for the scene (§4.3).
4. Build the A3 upload with type = `sceneType` (§3.5.10), then the play frame `33 05 04 <code u16 LE> 00`.
5. Send every frame in one `ptReal` datagram (LAN), or write them in order (BLE, waiting for the upload ack).

**Worked upload: Forest, code 2156, 88 bytes, 3 layers** (`teh-hippo/cc/scene_catalogues/H6076.json:51`). It has 6 A3 frames plus play.

- These are byte-identical to all three Mavrrick entries for code 2156 (`Mavrrick/Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json:3-6`).
- One Mavrrick entry calls it "Ocean/Deep Sea": names drift between library versions, so **key every scene by code**.

```
a3 00 01 06 02 03 1a 00 00 00 01 00 01 ff 00 00 80 14 14 c0   owABBgIDGgAAAAEAAf8AAIAUFMA=
a3 01 00 80 14 01 00 ff 00 00 00 80 00 00 80 00 1d 00 00 d5   owEAgBQBAP8AAACAAACAAB0AANU=
a3 02 00 01 02 01 ff 00 00 80 14 14 00 db 64 02 ff ff 00 61   owIAAQIB/wAAgBQUANtkAv//AGE=
a3 03 00 ff 00 00 00 80 00 00 80 00 1d 00 00 00 01 02 01 40   owMA/wAAAIAAAIAAHQAAAAECAUA=
a3 04 ff 00 02 80 14 14 00 db 64 02 00 ff 00 ff ff 00 00 98   owT/AAKAFBQA22QCAP8A//8AAJg=
a3 ff 00 80 00 00 80 00 00 00 00 00 00 00 00 00 00 00 00 5c   o/8AgAAAgAAAAAAAAAAAAAAAAFw=
33 05 04 6c 08 00 00 00 00 00 00 00 00 00 00 00 00 00 00 56   MwUEbAgAAAAAAAAAAAAAAAAAAFY=
```

LAN datagram (262 bytes):

```
{"msg":{"cmd":"ptReal","data":{"command":["owABBgIDGgAAAAEAAf8AAIAUFMA=","owEAgBQBAP8AAACAAACAAB0AANU=","owIAAQIB/wAAgBQUANtkAv//AGE=","owMA/wAAAIAAAIAAHQAAAAECAUA=","owT/AAKAFBQA22QCAP8A//8AAJg=","o/8AgAAAgAAAAAAAAAAAAAAAAFw=","MwUEbAgAAAAAAAAAAAAAAAAAAFY="]}}}
```

**Worked upload: Movie, code 2143, 67 bytes, 2 layers** (5 A3 frames plus play):

```
a3 00 01 05 02 02 20 00 00 00 01 00 01 ff ff 00 80 14 14 07   owABBQICIAAAAAEAAf//AIAUFAc=
a3 01 00 e1 14 03 00 00 ff 06 92 fe 8b 00 ff 00 00 80 00 35   owEA4RQDAAD/BpL+iwD/AACAADU=
a3 02 00 80 00 20 00 02 0a 01 00 01 24 24 00 80 14 14 00 89   owIAgAAgAAIKAQABJCQAgBQUAIk=
a3 03 80 14 03 ff 06 fe ff 7f 00 ff ff 00 10 00 f8 00 00 58   owOAFAP/Bv7/fwD//wAQAPgAAFg=
a3 ff 80 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 dc   o/+AAAAAAAAAAAAAAAAAAAAAANw=
33 05 04 5f 08 00 00 00 00 00 00 00 00 00 00 00 00 00 00 65   MwUEXwgAAAAAAAAAAAAAAAAAAGU=
```

**wez's FOREST unit-test vector**, code 212, 103 bytes, reproduced byte for byte (`wez/src/ble.rs:583-617`). This is a different library's scene; it is shown to prove the encoder.

```
a3 00 01 07 02 03 26 00 01 00 0a 02 01 ff 19 01 b4 0a 0a d9   owABBwIDJgABAAoCAf8ZAbQKCtk=
a3 01 02 c8 14 05 ff ff 00 00 ff ff ff ff ff 00 ff ff 94 12   owECyBQF//8AAP//////AP//lBI=
a3 02 ff 00 14 01 96 00 00 00 00 23 00 02 0f 05 02 01 ff 0a   owL/ABQBlgAAAAAjAAIPBQIB/wo=
a3 03 14 01 fb 00 00 01 fa 0a 04 04 ff 00 b4 ff 00 47 ff b3   owMUAfsAAAH6CgQE/wC0/wBH/7M=
a3 04 ff e3 ff 00 00 00 00 00 00 00 00 1a 00 00 00 01 02 5d   owT/4/8AAAAAAAAAABoAAAABAl0=
a3 05 01 ff 05 01 c8 14 14 02 ee 14 01 00 ff 00 00 00 00 92   owUB/wUByBQUAu4UAQD/AAAAAJI=
a3 ff 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 5c   o/8AAAAAAAAAAAAAAAAAAAAAAFw=
33 05 04 d4 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 e6   MwUE1AAAAAAAAAAAAAAAAAAAAOY=
```

**The Govee app sends the same shape, captured on the H6076 itself.**

- homebridge's Tap-to-Run fixture ("Shapes taken from a real tap-to-run response", `homebridge/lib/utils/ttr-rule.test.js:5`) holds an H6076 user rule for Work (2460): its 3 frames are byte-identical to this encoder applied to the library parameter (`homebridge/lib/utils/ttr-rule.test.js:27-46,150-160`; check `vec a3.ttr.work_2460_h6076.1of3`). **The library-scene encoder is [confirmed] on the H6076 and [likely] on the H8076.**
- A Tap-to-Run rule for "Sunrise" on an H6072 stores 8 A3 frames, then the play frame for 2099 (`wez/test-data/undoc-one-click.json:63-67`). The same encoder rebuilds all 9 frames from the library parameter (`raw/scenes.md` §3.2).

**Mavrrick cross-check.**

- Of 47 distinct parameterised codes in Mavrrick's H6076 file, 45 are byte-identical to this encoder.
- The other two, Fight 2149 and Wave 2154, are the same scenes at a different speed position (below; `raw/scenes.md` §4.5).

**Size.**

- New Years (13545, 196 bytes) is the only scene that needs 13 frames: 12 A3 frames plus play. 12 frames in one datagram, play frame included, is the verified maximum: "from 34 to 175 bytes of parameters: up to 12 frames in one datagram" (`damient/devices/H61A0.yaml:526-528`). A 175-byte parameter is 11 A3 frames plus play.
- Send it as one datagram anyway (§2.4.6). §10.2 step L13 tests it; hide the scene if it fails.

**Legacy codes: [unknown], low.**

| Name | Code | Where it appears | Status |
|---|---|---|---|
| Leisure | 34 | an older H6076 dump (`Beshelmek/custom_components/govee-ble-lights/jsons/H6076.json:1`); Mavrrick (`Mavrrick/Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json:59-61`) | gone from the current library; `vec frame.scene.leisure.34` |
| Spring | 10231 | Mavrrick only (`Mavrrick/Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json:44-45`) | parameter rebuilt from Mavrrick's frames, 109 bytes |
| Summer | 10232 | Mavrrick only (`Mavrrick/Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json:48-49`) | parameter rebuilt, 109 bytes |

Hide them unless §10.2 step L13 shows they play.

### 4.3 The scene-library endpoint

**Request** (**[confirmed]** endpoint, high):

```http
GET https://app2.govee.com/appsku/v1/light-effect-libraries?sku=H8076
AppVersion: 7.6.20
```

- **No account and no API key.** "The request carries neither" (`damient/docs/protocol/cloud.md:188-190`).
  - The same bare request is used by `damient/packages/rust/src/scenes/fetch.rs:5-8,28-31`, `teh-hippo/tools/ble/refresh_scene_catalogues.py:33-34,74-81`, `wez/src/undoc_api.rs:348-381` and `Galorhallen/scripts/fetch_scene_library.py:45-49,70-86`.
  - The request carries only the SKU and a version string, so no user data leaves the phone.
- **`AppVersion` is required.** "Without an AppVersion header the endpoint answers with an empty library" (`Galorhallen/scripts/fetch_scene_library.py:46`). damient saw the same answer for `5.6.01`, `7.0.0` and `7.6.20` (`damient/docs/protocol/cloud.md:191-192`). Send `7.6.20`.
- **Errors.** Treat a body `status` other than 200, or an empty scene list, as a failure (`Galorhallen/scripts/fetch_scene_library.py:77-78`; `damient/packages/rust/src/scenes/fetch.rs:39-43`).
- **The endpoint is undocumented.** It can change or start requiring a login. The bundled `h8076_scenes.json` keeps the app working if it does.

**Response**, a real H6076 answer with the parameter and icon URLs shortened (`Beshelmek/custom_components/govee-ble-lights/jsons/H6076.json:1`):

```json
{"message":"success","status":200,"data":{"categories":[{"categoryId":146,"categoryName":"Life","scenes":[
  {"sceneId":1242,"sceneName":"Movie","sceneType":2,"sceneCode":0,"iconUrls":["…"],
   "rule":{"minSoftVersion":"","maxSoftVersion":"","minHardVersion":"","maxHardVersion":"", "…":""},
   "lightEffects":[{"scenceParamId":1317,"scenceName":"","scenceParam":"AiAAAAABAAH//wCAFBQA4RQD…",
     "sceneCode":2143,"specialEffect":[],"cmdVersion":0,"sceneType":2,"diyEffectCode":[],
     "speedInfo":{"config":"","speedIndex":0,"supSpeed":false}}]}]}],"supportSpeed":1}}
```

| Field | Meaning |
|---|---|
| `sceneId` | the cloud `lightScene` `id` (§4.5) |
| `lightEffects[]` | one entry per variant; `scenceName` holds the variant letter |
| `lightEffects[].sceneCode` | the u16 code for `33 05 04`. The scene-level `sceneCode` is always 0 in real dumps (`Galorhallen/scripts/fetch_scene_library.py:93-95`). |
| `scenceParamId` | the cloud `lightScene` `paramId` |
| `scenceParam` | base64 parameter; empty means a firmware scene (`damient/docs/protocol/cloud.md:196-198`) |
| `sceneType` | 0 firmware; 1 or 2 the A3 type; other values, such as 5, use other carriers (`teh-hippo/cc/native_scenes.py:103-108`) |
| `cmdVersion` | never sent to the lamp; the H6076 profile filters nothing on it (`teh-hippo/cc/scenes.py:280-283`) |
| `specialEffect[]` | per-SKU override (below) |
| `speedInfo` | speed slider (below) |
| `rule` | firmware and hardware version bounds; empty in both floor-lamp dumps |

Newer answers also carry `createTime` (`wez/src/undoc_api.rs:537-553`). Parse leniently and ignore unknown fields.

**Resolve `specialEffect` first** (`teh-hippo/tools/ble/refresh_scene_catalogues.py:84-106`; the same rule at `damient/docs/protocol/cloud.md:199-200`):

```
special = first entry of effect.specialEffect whose supportSku contains "H8076"
if special:
    sceneCode     = special.sceneCode      if special.sceneCode > 0
    scenceParam   = special.scenceParam    if special.scenceParam
    scenceParamId = special.scenceParamId  if special.scenceParamId != 0
    sceneType     = special.sceneType      if special.sceneCode > 0 or (special.sceneType > 0 and special.scenceParam)
```

None of the floor-lamp dumps has a `specialEffect` entry. Implement the rule anyway.

**Speed (`speedInfo`): format [likely], medium; the upload policy [unknown], low.**

- When `supSpeed` is true, `config` is a JSON list of pages. Each page has a layer index `page`, a `defaultIndex`, and per-position arrays `moveIn[]`, `moveAll[]`, `color[]` and `bright[{brightPage, brightValue[]}]`.
- **Applying position k** rewrites, in layer `page`:
  - the selected-area movement speed with `moveIn[k]`;
  - the overall movement speed with `moveAll[k]`;
  - the colour speed with `color[k]`;
  - the speed of brightness block `brightPage` with `brightValue[k]`.

  Sources: `teh-hippo/tests/test_scenes.py:288-325`; `teh-hippo/tools/ble/refresh_scene_catalogues.py:215-262`.
- **What the data shows.**
  - Speed metadata for the H6076 comes only from Beshelmek's older 58-scene dump (`Beshelmek/custom_components/govee-ble-lights/jsons/H6076.json:1`), which covers 49 of the 101 library scenes; 32 of those have `speedInfo`. For the other 52 speed support is unknown, not absent. The app reads `speedInfo` from the live library answer (§10.1) and falls back to the stored parameter when it is missing.
  - Fight: `moveIn [239, 247, 252, 254]` on layers 0 and 1, `defaultIndex` 3. The library stores position 0 (239) at offsets 26 and 56; Mavrrick's frames carry 254, which is position 3.
  - Wave: Mavrrick's frames are position 0 (`moveIn` 237 at parameter offsets 29, 62 and 95, against the stored 245/246/246, `Mavrrick/Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json:153`), while `defaultIndex` 1 would give 245/246.
  - In the other 31 speed scenes in the dump (Wave included), the stored parameter already holds the `defaultIndex` values (`raw/scenes.md` §4.5).
- **Example: Tunnel (2144).** Position 0 writes 249 at offset 11, 244 at offset 15 and 234 at offset 80 of the 85-byte parameter.
- **The sources disagree on the upload policy.** Mavrrick's Fight frames favour rewriting to `defaultIndex`; its Wave frames are position 0. teh-hippo uploads the stored body: when the stored body does not reproduce the default-speed metadata it drops Speed and keeps the body, and rewrites to the default only for an allow-list of SKUs and scenes (`teh-hippo/tools/ble/refresh_scene_catalogues.py:64-71,296-325`).
- **Rule ([unknown], low; UNVERIFIED - test on the real lamp, L13): upload the stored parameter.** It is byte-identical to the library and to the Govee app's own Tap-to-Run frames for 45 of 47 scenes (§4.2). Apply a speed position only when the user picks one, from a 3-5 step control shown only where `speedInfo` is known. L13 tests Fight with the stored and the `defaultIndex` bodies.

**Cache.**

- Ship `h8076_scenes.json`.
- Refresh in the background at most daily, and keep the last good answer. For comparison, wez caches for one day soft and a week hard (`wez/src/undoc_api.rs:351-358`).
- Swap in a new answer only if `status` is 200, `categories` is non-empty, and every parameter decodes as layer records (§4.4).

### 4.4 Layer format and custom effects (scene 402)

**A scene parameter is a list of 1-5 layers.** The format is from teh-hippo's specs (`teh-hippo/kaitai/scene_body.ksy:8-38`; `teh-hippo/kaitai/workshop_body.ksy:8-30`; `teh-hippo/kaitai/govee_shared.ksy:85-129,130-207,266-283`). An independent decoder written from it reads all 101 H6076 parameters with no leftover bytes (`raw/scenes.md` §5.1).

```
num_layers                      u8
repeat num_layers:
  len                           u8   length of the layer body that follows
  applied_area                  u8   high nibble: width in tenths (0 = full), low nibble: start in tenths
  select_type                   u8   0 segment, 1 ICs continuously, 2 ICs randomly, 3 custom segment
  select_p1, select_p2          u8×2 types 0/1: quantity = p1<<8 | p2; type 2: random max, min; type 3: piece, gap
  layer_flags                   u8   high nibble brightness algorithm (0-2), low nibble brightness type (0-3); bit 1 gradient
  n_brightness                  u8
  repeat n_brightness:          u8×6 scope_start, scope_end, order, speed, brightest_retention, darkest_retention
  direction_distribution        u8   bit 7 backwards; low nibble distribution method
  colour_speed                  u8
  colour_retention              u8
  n_palette                     u8
  palette                       n_palette × (R, G, B)
  selected_area_movement        u8×3 packed flags (bit 4 enabled, bit 2 enter/exit, bits 0-1 direction), interval, speed
  overall_movement              u8×3 same layout
  priority                      u8
```

- **Study (2461)** is one layer: a full-width static warm amber `ffba1a`.
- **Movie (2143)** is two layers: a cycling blue and violet palette, plus randomly picked ICs with movement on.

**A custom effect** (**[likely]**, medium-high confidence: the Govee app does this on the H6076).

- teh-hippo uploads a user-built layered effect as an A3 type `02` "Workshop" body. It plays the effect as **scene** code 402, the H6076's `advanced_diy_selector` (`teh-hippo/cc/const.py:1421`; `teh-hippo/cc/effect_compiler.py:1024-1043`).
- On the H617A the equivalent code is 401 (`teh-hippo/cc/effect_catalogue_families.py:705-706`).
- **The Govee app does the same on the H6076.** homebridge's fixture has a Govee preset Tap-to-Run, "Meditation", for two H6076 lamps (`homebridge/lib/utils/ttr-rule.test.js:48-57,72-82`). It uploads a 66-byte, 2-layer A3 type-02 body (marker `01`, 5 lines) that decodes with the layer grammar below with no excess bytes, and plays it with `33 05 04 92 01 …` = `vec frame.scene.layered.402`. The body is not the library Meditation (13507): it is a custom layered body played as scene 402, exactly the AI path.

**Captured worked example: the Govee app's "Meditation" preset on the H6076** (`homebridge/lib/utils/ttr-rule.test.js:48-57`). This encoder rebuilds all 6 frames byte for byte from the 66-byte body (checked in `synth_vectors.py`):

```
a3 00 01 05 02 02 23 00 02 08 03 02 01 ff 96 00 00 00 00 e7   owABBQICIwACCAMCAf+WAAAAAOc=
a3 01 00 fa 32 04 00 00 78 00 32 78 00 00 ff 00 7b ff 03 24   owEA+jIEAAB4ADJ4AAD/AHv/AyQ=
a3 02 00 80 00 00 00 00 20 00 01 00 32 02 01 ff 32 00 00 fc   owIAgAAAAAAgAAEAMgIB/zIAAPw=
a3 03 32 00 00 fa 32 03 00 00 78 00 00 50 07 07 ff 03 00 8d   owMyAAD6MgMAAHgAAFAHB/8DAI0=
a3 ff 80 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 dc   o/+AAAAAAAAAAAAAAAAAAAAAANw=
33 05 04 92 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 a1   MwUEkgEAAAAAAAAAAAAAAAAAAKE=
```

**Constructed worked example**, not captured: Study recoloured from `ffba1a` to `ff4000`. It is the first test of the AI path (§10.2 step L13).

```
a3 00 01 02 02 01 1a 00 00 00 01 00 01 ff ff 01 00 32 32 b8   owABAgIBGgAAAAEAAf//AQAyMrg=
a3 ff 02 00 32 01 ff 40 00 00 00 00 00 00 00 00 00 00 00 d2   o/8CADIB/0AAAAAAAAAAAAAAANI=
33 05 04 92 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 a1   MwUEkgEAAAAAAAAAAAAAAAAAAKE=

{"msg":{"cmd":"ptReal","data":{"command":["owABAgIBGgAAAAEAAf//AQAyMrg=","o/8CADIB/0AAAAAAAAAAAAAAANI=","MwUEkgEAAAAAAAAAAAAAAAAAAKE="]}}}
```

**Rules for the AI program generator.**

1. Start from a decoded library layer that looks right, and change only the palette, speeds, retention and movement.
2. Keep to what the library itself uses:
   - 1-5 layers;
   - at most 175 bytes of parameter, i.e. 11 A3 frames plus the play frame = 12 frames, the verified datagram size (`damient/devices/H61A0.yaml:526-528`). Allow up to 196 bytes (12 A3 frames plus play) only after §10.2 L13 passes with New Years (UNVERIFIED - test on the real lamp);
   - every `len` byte equal to the body that follows.
3. Validate with the decoder before sending. No source shows a malformed body failing safely.
4. Play with `vec frame.scene.layered.402`. "The transfer plays the scene" (`damient/docs/protocol/ble.md:617`), so the code mainly sets what a BLE read reports.

Selections address the 7 segments or the 14 ICs (`teh-hippo/cc/const.py:1411-1412`).

### 4.5 Cloud `lightScene`

**List the scenes** (Platform API, §7):

```http
POST https://openapi.api.govee.com/router/api/v1/device/scenes
Govee-API-Key: <user's key>
Content-Type: application/json

{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>"}}
```

A real answer, from an H6072 (`wez/test-data/scenes.json:1-27`):

```json
{"requestId":"uuid","msg":"success","code":200,"payload":{"sku":"H6072","device":"AA:BB:CC:DD:EE:AA:BB:FF","capabilities":[
 {"type":"devices.capabilities.dynamic_scene","instance":"lightScene",
  "parameters":{"dataType":"ENUM","options":[{"name":"Sunrise","value":{"paramId":1681,"id":1606}}]}}]}}
```

**Play one.** Send the option's `value` object unchanged:

```json
{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>",
 "capability":{"type":"devices.capabilities.dynamic_scene","instance":"lightScene","value":{"id":1242,"paramId":1317}}}}
```

Sources: `GPR:210-218,529-601`; `wez/src/platform_api.rs:100-127,188-226,347-358`; `disforw/custom_components/goveelife/light.py:466-471`.

**Facts and caveats.**

- **The cloud ids are the library ids.** All 65 options of the real H6072 answer matched a (`sceneId`, `scenceParamId`) pair of the H6072 library (`raw/scenes.md` §3.3).
  - So the app can play any library scene through the cloud as `{id: sceneId, paramId: scenceParamId}`, even one that `/device/scenes` leaves out. wez does this "to workaround a bug where Govee aren't returning the full list of scenes" (`wez/src/undoc_api.rs:383-412`).
  - **[confirmed]** for the H6072; **[likely]** for the H8076.
- **The value is an object, not an integer.** Fefedu sends an integer (`Fefedu/server/cloud.js:224-235`); the real answer and four other clients use the object. Trust the object.
- **Two-variant scenes** (Rainbow, Karst Cave): presumably `{id, paramId of that variant}`. No source shows how they are listed: **[unknown]**.
- **No read-back.** The state endpoint returns `""` for `lightScene` (`GPR:405-416`).
- **A `success` answer is not proof** that the lamp acted (`GPR:5197`).
- Rate limits are in §7.5.

### 4.6 DIY

#### 4.6.1 Three things called DIY

| What | Where it lives | How to play it | H8076 |
|---|---|---|---|
| A DIY the user built in the Govee app | the user's Govee account | cloud `diyScene` with an integer value (§4.6.2) | [confirmed] capability (`disforw/h8076.json:229-236`) |
| A DIY body uploaded by Lamp Studio | the lamp's DIY slot | A3 type `04` or `03`, then `33 05 0a <code>` (§4.6.3) | [likely] flat; [unknown] painted |
| A layered custom effect | the lamp's scene slot | A3 type `02`, then scene 402 (§4.4) | [likely], medium-high (Govee app on the H6076) |

#### 4.6.2 Cloud DIY

**List them:**

```http
POST https://openapi.api.govee.com/router/api/v1/device/diy-scenes
Govee-API-Key: <user's key>
Content-Type: application/json

{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>"}}
```

A real answer (H601F, `GPR:603-641`):

```json
{"requestId":"diy-scenes-001","msg":"success","code":200,"payload":{"sku":"H601F","device":"03:9C:DC:06:75:4B:10:7C","capabilities":[
 {"type":"devices.capabilities.dynamic_scene","instance":"diyScene",
  "parameters":{"dataType":"ENUM","options":[{"name":"tj diy","value":21104832}]}}]}}
```

**Play one:**

```json
{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>",
 "capability":{"type":"devices.capabilities.dynamic_scene","instance":"diyScene","value":21104832}}}
```

Sources: `wez/src/platform_api.rs:150-186`; `disforw/custom_components/goveelife/light.py:455-459`.

- The value is an account object id. It is **not** the lamp's DIY code (§3.5.9).
- **No local equivalent** exists for a Govee-app DIY, except the Tap-to-Run export (§4.6.4).

#### 4.6.3 DIYs that Lamp Studio makes itself

These come from teh-hippo's H6076 profile and were not captured on an H8076.

**Flat DIY, one effect: [likely], low confidence.**

- An A3 type `04` body: `<family> <variant> <speed 1-100> <3·n> <R G B>×n` (`teh-hippo/kaitai/diy_type04.ksy:8-49`; `teh-hippo/cc/protocol_effect_bodies.py:500-518`).
- Played with code 24: `vec frame.diy.flat.24`.

Families listed for the H6076, taken from the H6072 lists (`teh-hippo/cc/effect_catalogue_families.py:612-640`):

| Family | Number | Variants |
|---|---|---|
| fade | 0 | 1, 0 |
| breathe | 5 | 1, 0, 2 |
| jumping | 1 | 2, 0 |
| stacking | 24 | 0 |
| chase | 10 | 0 |
| flow | 9 | 13, 14 |
| spray | 25 | 0 |
| music | 4 | 8, 17, 18, 11, 16 |

Palettes hold up to 8 colours. For the music family, the rate is the sensitivity.

**Breathe** (family 5, variant 1, speed 50, red/green/blue). The body is 13 bytes, so it is the header plus an empty `A3 FF`:

```
a3 00 01 02 04 05 01 32 09 ff 00 00 00 ff 00 00 00 ff 00 64   owABAgQFATIJ/wAAAP8AAAD/AGQ=
a3 ff 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 5c   o/8AAAAAAAAAAAAAAAAAAAAAAFw=
33 05 0a 18 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 24   MwUKGAAAAAAAAAAAAAAAAAAAACQ=

{"msg":{"cmd":"ptReal","data":{"command":["owABAgQFATIJ/wAAAP8AAAD/AGQ=","o/8AAAAAAAAAAAAAAAAAAAAAAFw=","MwUKGAAAAAAAAAAAAAAAAAAAACQ="]}}}
```

**Fade** (family 0, variant 1, speed 30, `ff5000` / `0050ff`):

```
a3 00 01 02 04 00 01 1e 06 ff 50 00 00 50 ff 00 00 00 00 bd   owABAgQAAR4G/1AAAFD/AAAAAL0=
a3 ff 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 5c   o/8AAAAAAAAAAAAAAAAAAAAAAFw=
33 05 0a 18 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 24   MwUKGAAAAAAAAAAAAAAAAAAAACQ=
```

**Combo DIY: [likely], low.** Family `FF`, variant `00`, speed, palette length, palette, `2k`, then `k` (family, variant) pairs for 1-4 effects (`teh-hippo/kaitai/diy_type04.ksy:50-74`; `teh-hippo/cc/effect_commands.py:189-208`). Played with code 24.

**Painted DIY: [unknown], low.**

- An A3 type `03` body (`teh-hippo/kaitai/diy_type03.ksy`): `<effect> <speed> <brightness> <background RGB> <n_groups>`, then per group `<n_idx> <fill RGB> <index…>`.
- The effect is one of cycle `02`, clockwise `09`, counter-clockwise `0a`, twinkle `0f`, gradient `13`, breathe `14`.
- Indices address the 14 physical ICs (`teh-hippo/cc/effect_catalogue_registry.py:974-981`).
- Played with code 800: `vec frame.diy.painted.800`. No H6076 capture exists.

**Over LAN nothing is acknowledged.** teh-hippo waits for the BLE upload ack on the H6076 (`teh-hippo/cc/const.py:1422`). Put each upload and its play frame in one datagram.

#### 4.6.4 Bringing Govee-app DIYs onto the LAN (Tap-to-Run export)

The Govee app stores every Tap-to-Run action with the exact `ptReal` frames it sends. Two shapes exist, and the app must parse both (`homebridge/lib/utils/response-parser.js:353-370,398-420`):

- **User-built rules** (`iotRules[].rule[]`): the frames are in `iotMsg.msg.data.command`.
- **Govee preset rules** (`execRules[].devices[].rule`): `iotMsg` is empty and the frames are in `effectCommand.data.command`, with no `msg` wrapper (`homebridge/lib/utils/ttr-rule.test.js:58-70`).

A `cmdVal` names the choice. A real H6076 user scene rule has `{"name","scenesCode"}` and no `scenesStr` (`homebridge/lib/utils/ttr-rule.test.js:30`), so identify scenes by `scenesCode` or `scenesStr`:

| `cmdVal` key | Meaning |
|---|---|
| `scenesStr` or `scenesCode` (with `name`) | a scene |
| `diyName` | a DIY |
| `snapshotName` | a snapshot |
| `startBri` | a sleep timer |

Sources: `Mavrrick/Govee/v2/Mavrrick.GoveeIntegrationv2.groovy:550-572`; `wez/src/undoc_api.rs:640-672`.

**The endpoint** needs the account token:

```http
GET https://app2.govee.com/bff-app/v1/exec-plat/home
Authorization: Bearer <account token>
appVersion: <app version>
clientId: <client id>
clientType: 1
iotVersion: 0
timestamp: <ms>
User-Agent: GoveeHome/<app version> …
```

Sources: `Mavrrick/Govee/v2/Mavrrick.GoveeIntegrationv2.groovy:520-525`; `wez/src/undoc_api.rs:430-445`. Both clients send the extra headers.

**Two different logins, and it is unknown which token the app needs** (UNVERIFIED - test on the real account):

- wez logs in to `community-api.govee.com/os/v1/login` with email and password, no emailed code, and uses that token for `exec-plat` (`wez/src/undoc_api.rs:290-305,432-442`).
- Mavrrick requests an emailed code (`/account/rest/account/v1/verification`) and then logs in on `app2.govee.com` `/account/rest/account/v2/login` with email, password and code (`Mavrrick/Govee/v2/Mavrrick.GoveeIntegrationv2.groovy:1452-1490`).

**Workflow.**

1. The user makes a Tap-to-Run in Govee Home containing "lamp: DIY X".
2. The app fetches `exec-plat/home` and finds the rule.
3. It stores `iotMsg.msg.data.command`, or `effectCommand.data.command` for a preset rule.
4. It replays that array as one LAN `ptReal` datagram.

**Verdict: [unknown].**

- It needs the user's Govee password (and, on the app2 route, an emailed code), which is a real privacy and UX cost.
- No captured DIY or snapshot rule exists in any repo; captured scene rules exist for the H6076 (`homebridge/lib/utils/ttr-rule.test.js:27-82`).
- Lamp Studio does not ship it in phase 1.

`GET https://app2.govee.com/appsku/v1/diys/groups-diys?sku=H8076&…` (Bearer token) returns DIY codes in an unconfirmed shape, not frames (`lasswellt/custom_components/govee/api/auth.py:228,448-480,877-915`): **[unknown]**.

**Only the Govee app can create, edit or delete account DIYs and snapshots.** No source shows a write API.

### 4.7 Snapshots

**Cloud snapshots: [confirmed], cloud only.**

- The options come inside `GET /user/devices`. Scenes and DIYs, by contrast, have their own endpoints. The H8076 fixture holds one: `{"name":"br red","value":2952134}` (`disforw/h8076.json:237-249`).
- Apply one with:

  ```json
  {"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>",
   "capability":{"type":"devices.capabilities.dynamic_scene","instance":"snapshot","value":2952134}}}
  ```

  goveelife sends exactly this (`disforw/custom_components/goveelife/select.py:21-24,142-147`).
- Read-back is `""` (`GPR:2883`).
- No source shows what a snapshot contains, and no LAN or BLE snapshot frame is captured in any repo. But Mavrrick's Tap-to-Run extractor admits snapshot rules only as `ptReal` rules and takes their `iotMsg.msg.data.command` (`Mavrrick/Govee/v2/Mavrrick.GoveeIntegrationv2.groovy:550-572`), so the one source that handles them expects a frame sequence. LAN replay of a Govee snapshot: **[unknown]**, reachable through the Tap-to-Run export (§4.6.4).

**App snapshots** are the primary feature (§1.3).

- Store the app's own `LampState`: power, brightness, colour or Kelvin, the 7 segment colours and levels, gradient, and the active scene, DIY or music with its parameters.
- Replay it over LAN as the equivalent commands.
- Fefedu does the same for power, brightness, colour and Kelvin (`Fefedu/server/hub.js:347-372`).
- Offer Govee-app snapshots only as a secondary list for users with an API key.

### 4.8 Music modes (the lamp's own microphone)

**The feature is [confirmed].** The H8076 cloud has `musicMode` with six modes, sensitivity 0-100, `autoColor` and `rgb` (`disforw/h8076.json:153-228`). Its sensitivity drives the lamp's microphone: "The device listens on its own microphone" (`damient/docs/protocol/cloud.md:150-152`).

#### 4.8.1 The local frame `33 05 0f` (H6076 grammar)

```
33 05 0f <mode> <sensitivity 00..63> <settings, 14 bytes> XOR
  settings, Rhythm (04):         <dynamic: 01 Dynamic / 00 Calm> <fixed colour 00|01> [R G B if fixed] 00 …
  settings, the other 5 modes:   <fixed colour 00|01> [R G B if fixed] 00 …
  settings, companion modes:     14 × 00 (the palette comes from an A3 type 41 upload, §4.8.4)
```

**Sources:**

- the schema `teh-hippo/kaitai/speculative/h6076_music_write.ksy:24-108` (mode bytes at `:37-49`, sensitivity range at `:56-58`);
- the builder `teh-hippo/cc/protocol_commands.py:974-999` (`sub = 0x0f` at `:980`, `dynamic = int(not calm)` at `:992`);
- teh-hippo maps both the H6076 and H6072 floor lamps to this grammar (`teh-hippo/cc/music_protocol.py:83-84,146-147`).

**H8076: the grammar is [likely]; the mode mapping is medium to low confidence.**

- The evidence is one unreviewed reporter on an H6076 (hardware 3.05.00, software 1.04.05, V1-encrypted BLE; `teh-hippo/kaitai/speculative/h6076_music_write.ksy:9-12`).
- It also rests on second-hand owner reports that all twelve effects react when replayed over LAN (`teh-hippo/kaitai/speculative/h6076_music_body.ksy:23-26`).

#### 4.8.2 Cloud modes to frame bytes

**How the pairs were found.**

- The H8076's six cloud modes (`disforw/h8076.json:162-187`) match the H6072's list (`wez/test-data/list_devices_2.json:166-189`) and teh-hippo's six legacy H6076 modes, in the same order (`teh-hippo/cc/const.py:1427-1434`).
- The newer 13-entry H6076 cloud list (`disforw/h6076.json:88-102`) lines up position by position with teh-hippo's twelve modes (`teh-hippo/cc/const.py:1367-1380`), once Dynamic and Calm are folded into Rhythm.
- That alignment pairs Strike with `beat` and Vibrate with `spray`. Those two rest on position alone: low confidence.

| Cloud mode (H8076 id) | H6076 mode | Byte | Confidence |
|---|---|---|---|
| Energic (1) | energetic | `00` | medium |
| Rhythm (2) | rhythm | `04` | medium |
| Bounce (3) | bounce | `08` | medium |
| Hopping (4) | hopping | `02` | medium |
| Strike (5) | beat | `06` | low |
| Vibrate (6) | spray | `07` | low |

| Frame | Hex | base64 (ptReal item) | Vector |
|---|---|---|---|
| Energic, auto colour, sensitivity 99 | `33 05 0f 00 63 00 00 00 00 00 00 00 00 00 00 00 00 00 00 5a` | `MwUPAGMAAAAAAAAAAAAAAAAAAFo=` | `vec frame.music.energic.auto.s99` |
| Energic, fixed red (needs firmware ≥ 1.02.00) | `33 05 0f 00 63 01 ff 00 00 00 00 00 00 00 00 00 00 00 00 a4` | `MwUPAGMB/wAAAAAAAAAAAAAAAKQ=` | `vec frame.music.energic.red.s99` |
| Rhythm Dynamic, auto colour, 99 | `33 05 0f 04 63 01 00 00 00 00 00 00 00 00 00 00 00 00 00 5f` | `MwUPBGMBAAAAAAAAAAAAAAAAAF8=` | `vec frame.music.rhythm_dynamic.auto.s99` |
| Rhythm Calm, auto colour, 99 | `33 05 0f 04 63 00 00 00 00 00 00 00 00 00 00 00 00 00 00 5e` | `MwUPBGMAAAAAAAAAAAAAAAAAAF4=` | `vec frame.music.rhythm_calm.auto.s99` |
| Rhythm Dynamic, fixed red, 99 | `33 05 0f 04 63 01 01 ff 00 00 00 00 00 00 00 00 00 00 00 a1` | `MwUPBGMBAf8AAAAAAAAAAAAAAKE=` | `vec frame.music.rhythm_dynamic.red.s99` |
| Bounce, auto colour, 99 | `33 05 0f 08 63 00 00 00 00 00 00 00 00 00 00 00 00 00 00 52` | `MwUPCGMAAAAAAAAAAAAAAAAAAFI=` | `vec frame.music.bounce.auto.s99` |
| Bounce, fixed red, 99 | `33 05 0f 08 63 01 ff 00 00 00 00 00 00 00 00 00 00 00 00 ac` | `MwUPCGMB/wAAAAAAAAAAAAAAAKw=` | `vec frame.music.bounce.red.s99` |
| Bounce, auto colour, 50 | `33 05 0f 08 32 00 00 00 00 00 00 00 00 00 00 00 00 00 00 03` | `MwUPCDIAAAAAAAAAAAAAAAAAAAM=` | `vec frame.music.bounce.auto.s50` |
| Hopping, auto colour, 99 | `33 05 0f 02 63 00 00 00 00 00 00 00 00 00 00 00 00 00 00 58` | `MwUPAmMAAAAAAAAAAAAAAAAAAFg=` | `vec frame.music.hopping.auto.s99` |
| Hopping, fixed red, 99 | `33 05 0f 02 63 01 ff 00 00 00 00 00 00 00 00 00 00 00 00 a6` | `MwUPAmMB/wAAAAAAAAAAAAAAAKY=` | `vec frame.music.hopping.red.s99` |
| Hopping, fixed `ff8c00`, 75 | `33 05 0f 02 4b 01 ff 8c 00 00 00 00 00 00 00 00 00 00 00 02` | `MwUPAksB/4wAAAAAAAAAAAAAAAI=` | `vec frame.music.hopping.ff8c00.s75` |
| Strike, auto colour, 99 (low confidence byte) | `33 05 0f 06 63 00 00 00 00 00 00 00 00 00 00 00 00 00 00 5c` | `MwUPBmMAAAAAAAAAAAAAAAAAAFw=` | `vec frame.music.strike.auto.s99` |
| Strike, fixed red, 99 | `33 05 0f 06 63 01 ff 00 00 00 00 00 00 00 00 00 00 00 00 a2` | `MwUPBmMB/wAAAAAAAAAAAAAAAKI=` | `vec frame.music.strike.red.s99` |
| Vibrate, auto colour, 99 (low confidence byte) | `33 05 0f 07 63 00 00 00 00 00 00 00 00 00 00 00 00 00 00 5d` | `MwUPB2MAAAAAAAAAAAAAAAAAAF0=` | `vec frame.music.vibrate.auto.s99` |
| Vibrate, fixed red, 99 | `33 05 0f 07 63 01 ff 00 00 00 00 00 00 00 00 00 00 00 00 a3` | `MwUPB2MB/wAAAAAAAAAAAAAAAKM=` | `vec frame.music.vibrate.red.s99` |

#### 4.8.3 From the app's `MusicOptions` to the frame

- **`mode`:** the cloud id 1-6 maps to the byte in the table, which the profile stores as `musicModes[].packetCode` (§8.3).
- **`sensitivity`:** the cloud field is 0-100 and the lamp byte is 0-99 (`teh-hippo/kaitai/speculative/h6076_music_write.ksy:56-58`; `teh-hippo/cc/const.py:726-727`). Clamp to 99.
- **Colour:**
  - `autoColor` = 1, or no colour given, sends `00`;
  - a fixed colour sends `01 R G B` (`teh-hippo/kaitai/speculative/h6076_music_write.ksy:100-108`).
- **Rhythm** has one extra byte before the colour flag: 1 Dynamic, 0 Calm. The cloud has no such field, so default to Dynamic.
- **Energic is auto-colour only on legacy firmware.** "Pre-1.02.00 firmware (legacy music mode) supports the 6 selector-only modes; Energetic is auto-colour only" (`teh-hippo/cc/music_semantics.py:1460-1473`). The H8076's six-mode list looks like that legacy screen, so hide Energic's colour picker.

#### 4.8.4 Companion modes (A3 type `41`): [unknown]

**What they are.**

- H6076 software 1.02.00 grew the music screen to twelve effects: "Companion music modes need software 1.02.00+" (`teh-hippo/cc/const.py:1382`; `teh-hippo/kaitai/speculative/h6076_music_write.ksy:13-16`).
- The six companion modes need an A3 type `41` palette upload before the selector (`teh-hippo/kaitai/speculative/h6076_music_body.ksy:31-63`; `teh-hippo/cc/const.py:1440-1449`).

**Why unknown here.** The H8076 cloud lists only the six legacy modes. Offer the companion modes only if the lamp's cloud list grows, or if §10.2 step L15 shows them playing.

**Rules.**

- **Order:** upload `A3 … 41 <mode> <n> <R G B>×n [tail]`, then send the selector `33 05 0f <mode> <sens> 00…`. Over BLE, wait for the ack `a3 41 <mode> 00` (`teh-hippo/kaitai/speculative/h6076_music_ack.ksy:7-39`).
- **Default palette:** `ff0000 ff7f00 ffff00 00ff00 0000ff 00ffff 8b00ff` (`teh-hippo/cc/music_semantics.py:1453-1457`).
- **Palette sizes:** torch 1-8, skittles 2-8, candy_crush 3-8, fusion 2-8, shiny 4-8 (`teh-hippo/cc/music_semantics.py:1509-1527`).
- **Separation's tail** is `02 00 61`: point 2, gradient off, speed `0x61`, for fewer than 30 ICs (`teh-hippo/cc/music_semantics.py:1492`).
- **Two sources agree on the body.** damient's separation example builds the same header (`damient/docs/protocol/ble.md:494-531`).

**Torch** (byte `50`):

```
a3 00 01 02 41 50 07 ff 00 00 ff 7f 00 ff ff 00 00 ff 00 36   owABAkFQB/8AAP9/AP//AAD/ADY=
a3 ff 00 00 ff 00 ff ff 8b 00 ff 00 00 00 00 00 00 00 00 d7   o/8AAP8A//+LAP8AAAAAAAAAANc=
33 05 0f 50 63 00 00 00 00 00 00 00 00 00 00 00 00 00 00 0a   MwUPUGMAAAAAAAAAAAAAAAAAAAo=
```

**Separation** (byte `32`):

```
a3 00 01 02 41 32 07 ff 00 00 ff 7f 00 ff ff 00 00 ff 00 54   owABAkEyB/8AAP9/AP//AAD/AFQ=
a3 ff 00 00 ff 00 ff ff 8b 00 ff 02 00 61 00 00 00 00 00 b4   o/8AAP8A//+LAP8CAGEAAAAAALQ=
33 05 0f 32 63 00 00 00 00 00 00 00 00 00 00 00 00 00 00 68   MwUPMmMAAAAAAAAAAAAAAAAAAGg=
```

**Selectors for the other companion modes**, each sent after its own palette upload:

| Mode | Hex | base64 (ptReal item) | Vector |
|---|---|---|---|
| Skittles (`4d`) | `33 05 0f 4d 63 00 00 00 00 00 00 00 00 00 00 00 00 00 00 17` | `MwUPTWMAAAAAAAAAAAAAAAAAABc=` | `vec frame.music.skittles.selector.s99` |
| Candy Crush (`4e`) | `33 05 0f 4e 63 00 00 00 00 00 00 00 00 00 00 00 00 00 00 14` | `MwUPTmMAAAAAAAAAAAAAAAAAABQ=` | `vec frame.music.candy_crush.selector.s99` |
| Fusion (`4f`) | `33 05 0f 4f 63 00 00 00 00 00 00 00 00 00 00 00 00 00 00 15` | `MwUPT2MAAAAAAAAAAAAAAAAAABU=` | `vec frame.music.fusion.selector.s99` |
| Shiny / Luminous (`51`), low confidence | `33 05 0f 51 63 00 00 00 00 00 00 00 00 00 00 00 00 00 00 0b` | `MwUPUWMAAAAAAAAAAAAAAAAAAAs=` | `vec frame.music.shiny.selector.s99` |

#### 4.8.5 The `33 05 13` fallback probe: [unlikely]

The "music V3" grammar `33 05 13 <effect> <sens> <style> <fixed> R G B` is used by the H617A, H6102 and H6022 families. It played over LAN on the H6022 and H61A0 (`damient/docs/protocol/ble.md:275-317`; `damient/devices/H6022.yaml:519-523`; `lasswellt/custom_components/govee/api/ble_packet.py:120-178`).

`raw/lan.md` §4.6.7 proposed it for the H8076. The H6076-family evidence says `0f` instead. Send `13` only as a probe in §10.2 step L15, if `0f` does nothing:

| Probe | Hex | base64 (ptReal item) | Vector |
|---|---|---|---|
| Effect 4, sensitivity 99, fixed blue (damient golden) | `33 05 13 04 63 00 01 00 00 ff 00 00 00 00 00 00 00 00 00 bc` | `MwUTBGMAAQAA/wAAAAAAAAAAALw=` | `vec frame.musicv3.effect4.s99.blue` |
| Effect 0, sensitivity 99, firmware colours | `33 05 13 00 63 01 00 00 00 00 00 00 00 00 00 00 00 00 00 47` | `MwUTAGMBAAAAAAAAAAAAAAAAAEc=` | `vec frame.musicv3.effect0.s99.auto` |

A wrong sub-mode is acknowledged and then plays nothing (`damient/docs/protocol/ble.md:283-287`).

#### 4.8.6 Cloud `musicMode`

```json
{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>",
 "capability":{"type":"devices.capabilities.music_setting","instance":"musicMode",
               "value":{"musicMode":2,"sensitivity":60,"autoColor":1}}}}
```

A fixed colour, red: `"value":{"musicMode":3,"sensitivity":60,"autoColor":0,"rgb":16711680}`.

- **The fields** (`disforw/h8076.json:153-228`):
  - `musicMode` (required): 1-6;
  - `sensitivity` (required): 0-100;
  - `autoColor` (optional): 0 or 1;
  - `rgb` (optional): 0-16777215.
- **The enum is per model.** It holds list positions, not frame bytes (`damient/docs/protocol/cloud.md:158-162`). The H8076 counts from 1.
- **A declared field may not be applied.** "Send each optional field and watch the device." No music state reads back (`damient/docs/protocol/cloud.md:166-172`).
- **The cloud can be accepted and do nothing.** On the H6022 and H612F, "an accepted `musicMode` reaches the light as a zeroed `33 05 01` frame" (`GPR:4762,5189`). **[unknown]** for the H8076: §10.4 tests it.

**Route order: LAN `33 05 0f` first, then BLE, then cloud (§1.3).**

- `raw/scenes.md` §6.6 recommends the cloud first, because its mapping is documented.
- This specification puts LAN first:
  - it needs no API key and no round trip;
  - the profile's per-feature route order already falls back to the cloud;
  - the cloud has its own unverified failure mode (above).
- Until §10.2 step L15 confirms the bytes, the UI labels Strike and Vibrate "experimental" on LAN.

### 4.9 Read-back

| Channel | What comes back | Source |
|---|---|---|
| BLE `aa 05` | `aa 05 04 <code>` scene; `aa 05 0a <code>` DIY; `aa 05 0f <mode> <sens> …` music; `aa 05 15 …` static (§3.5.11) | `teh-hippo/kaitai/speculative/h6076_status_reply.ksy:74`; `teh-hippo/kaitai/speculative/h6102_status_reply.ksy:103-123` |
| LAN | nothing for `ptReal`; `devStatus` has no scene or music field | `damient/docs/protocol/lan.md:369-372` |
| Cloud state | `""` for `lightScene`, `diyScene`, `snapshot` and `musicMode` | `GPR:405-416,2883`; `damient/docs/protocol/cloud.md:171-172` |

Even a BLE code is not proof that the scene plays (`damient/docs/protocol/ble.md:617-619`). **The app keeps the active effect as its own state** (§9.12).

### 4.10 Conflicts resolved in this section

| Topic | Positions | Decision | Why |
|---|---|---|---|
| Music sub-mode | `0f` (teh-hippo, H6076 and H6072) against `13` (`raw/lan.md`, from damient's other families) | **`0f`; `13` only as a probe** | Only `0f` is tied to this lamp family. A wrong sub-mode fails silently. |
| Music route order | cloud first (`raw/scenes.md` §6.6) against LAN first | **LAN `0f`, then BLE, then cloud** | No key and no latency; the cloud's effect on this lamp is itself unverified |
| Strike and Vibrate bytes | not stated anywhere; position alignment gives `06` and `07` | **`06` / `07`, low confidence** | Inferred; tested in L15 |
| `lightScene` value | `{id, paramId}` (real answer, lasswellt, wez, goveelife, Beshelmek) against an integer (Fefedu) | **object** | A real API answer and four clients |
| Library answer shape | scene-level `sceneCode` (lasswellt's sample, `GPR:1171-1208`) against per-effect codes (every real dump) | **real dumps** | lasswellt's sample is schematic |
| Fight and Wave bytes | library against Mavrrick | **both right** | They are different speed positions. Mavrrick's Fight is `defaultIndex`, its Wave is position 0; teh-hippo keeps the stored body. Upload the stored body ([unknown], low; L13) |
| Name of code 2156 | "Forest" against "Ocean/Deep Sea" | **key by code** | Names are labels only |
| DIY play code | 4-byte cloud id (lasswellt) against u16 device codes (teh-hippo, damient, egold) | **u16** | No capture backs the 4-byte form |
| Beshelmek as a scene player | plays only `specialEffect[]`, with no play frame (`Beshelmek/custom_components/govee-ble-lights/light.py:221-238,285-303`) | **do not copy** | Floor-lamp libraries have no `specialEffect` entries |
| wez with firmware scenes over LAN | sends a stray `a3 ff 01 01 02` frame first (`wez/src/ble.rs:377-399`) | **send the play frame alone** | Galorhallen and damient |

## 5. DreamView / razer streaming

Three different things carry the name "DreamView" or "streaming". Keep them apart.

| Name | What it is | Transport | H8076 |
|---|---|---|---|
| `dreamViewToggle` | A cloud toggle that Govee's Movie and Music **DreamView sync centers** advertise. A Scenic DreamView is a separate virtual cloud device, `DreamViewScenic` (`dreamsync/src/dreamsync/output/govee_cloud.py:3-6`) | cloud only (§5.1) | exists: [confirmed]; effect: [unknown] |
| `razer` | The LAN per-zone streaming channel: a host paints zones many times per second | LAN only (§5.2-§5.3) | [unknown] |
| `A5` host colour | A short BLE frame the Govee app streams in phone-microphone mode | BLE only (§5.5) | [unknown] |

When none of them is available, the app animates with ordinary `ptReal` colour frames (§5.4). Phone-microphone music is built on whichever streaming path works (§5.6).

### 5.1 `dreamViewToggle` (cloud)

**What it is.**

- The H8076 cloud exposes `devices.capabilities.toggle` / `dreamViewToggle` (`disforw/h8076.json:251-262`); so does the H6076 (`disforw/h6076.json:119-129`). Read-back is `""` (`GPR:3229`).
- dreamsync: "Movie and Music sync centers advertise a `dreamViewToggle` capability"; it ends a session with `dreamViewToggle` = 0 (`dreamsync/src/dreamsync/output/govee_cloud.py:1-6,46-51,165-170`). The same file says "The LAN and BLE protocols do not expose a way to exit an active Scenic DreamView" (`dreamsync/src/dreamsync/output/govee_cloud.py:2-4`).
- lasswellt treats it as the screen-sync switch, and documents SKUs where Govee "answers HTTP 200 and the light never enters screen sync" (`lasswellt/custom_components/govee/const.py:610-636`).
- teh-hippo implements DreamView grammars only for the H6099, H6199 and H607C (`teh-hippo/cc/dreamview.py:22-27`). The H6076 profile has none (`teh-hippo/cc/const.py:1383-1436`).

**Reading.**

- It starts or stops the lamp's membership in a cloud sync group. It is **not** a local streaming API.
- With no group set up in Govee Home, what it does on an H8076 is **[unknown]**; it may do nothing.

**Cloud body:**

```json
{"type":"devices.capabilities.toggle","instance":"dreamViewToggle","value":0}
```

**App rules.**

- Do not show a DreamView switch.
- **Preflight before local streaming**, if a key is stored. A device can stay locked to a DreamView session after the Govee app closes; dreamsync "exits every account-visible Scenic DreamView and every Movie or Music DreamView sync center" first (`dreamsync/README.md:118-122`; `dreamsync/src/dreamsync/output/govee_lan.py:585-592`). Copy both halves:
  1. `GET /user/devices`. For every device whose `sku` is `DreamViewScenic` and that has `powerSwitch`, send `{"type":"devices.capabilities.on_off","instance":"powerSwitch","value":1}`: on that virtual device, 1 dismisses the active scene (`dreamsync/src/dreamsync/output/govee_cloud.py:45-51,155-162`). homebridge also sees `DreamViewScenic` arrive as a group SKU (`homebridge/lib/utils/device-merge.js:20-24`).
  2. Send `dreamViewToggle` 0 to the lamp (`dreamsync/src/dreamsync/output/govee_cloud.py:165-170`).
- **An HTTP 200 is not proof the session ended.** On the H605B, `dreamViewToggle` OFF is answered with HTTP 200 but the light stays in video mode (`lasswellt/custom_components/govee/const.py:631-637`). Confirm by looking at the lamp. Effect on the H8076: **[unknown]**. UNVERIFIED - test on the real lamp (C7).

### 5.2 The `razer` protocol

```
LAN datagram:  {"msg":{"cmd":"razer","data":{"pt":"<base64 of the frame>"}}}
frame:         BB <len hi> <len lo> <opcode> <payload ...> <XOR of every preceding byte>
```

Sources: `damient/docs/protocol/lan.md:188-222`; `dreamsync/src/dreamsync/output/govee_lan.py:122-175`; `damient/devices/families/lan-razer.yaml:13-34`.

- **The length.** `len` is a big-endian u16 that counts the payload only: not `BB`, not the length bytes, not the opcode, not the checksum. A frame with an inconsistent length is dropped silently (`damient/docs/protocol/lan.md:201-202`).
- **Not the 20-byte format.** The dialect is variable-length and does not port to the `33` frames (`damient/docs/protocol/lan.md:194-195`).

| Opcode | Role | Payload |
|---|---|---|
| `B1` | arm (1) or disarm (0) the channel | `<0/1>` |
| `B0` | per-zone colours | `<gradient 0/1> <n> (R G B) × n`; `len` = 2 + 3n |
| `B4` | zoned variant, some models only | `<gradient> <n> (R G B zone) × n` |
| `B2` | the armed flag, inside the `status` reply (§2.4.5) | `<0/1>` |

Table source: `damient/docs/protocol/lan.md:204-209`.

**Vectors.** The arm, disarm, 3-zone and 2-zone frames reproduce damient's goldens byte for byte (`damient/tests/fixtures/golden/lan/H6022.json:76-99`; `damient/tests/fixtures/golden/lan/H61A0.json:66-104`).

| Frame | Hex | base64 (`pt`) | Vector |
|---|---|---|---|
| Arm (`B1 01`) | `bb 00 01 b1 01 0a` | `uwABsQEK` | `vec razer.arm` |
| Disarm (`B1 00`) | `bb 00 01 b1 00 0b` | `uwABsQAL` | `vec razer.disarm` |
| 3 zones red, green, blue; gradient 0 | `bb 00 0b b0 00 03 ff 00 00 00 ff 00 00 00 ff fc` | `uwALsAAD/wAAAP8AAAD//A==` | `vec razer.b0.zones3_rgb` |
| 2 zones red, green; gradient 0 | `bb 00 08 b0 00 02 ff 00 00 00 ff 00 01` | `uwAIsAAC/wAAAP8AAQ==` | `vec razer.b0.zones2` |
| 7 zones rainbow (the H8076 segment count) | `bb 00 17 b0 00 07 ff 00 00 ff 7f 00 ff ff 00 00 ff 00 00 00 ff 4b 00 82 94 00 d3 ea` | `uwAXsAAH/wAA/38A//8AAP8AAAD/SwCClADT6g==` | `vec razer.b0.zones7_rainbow` |
| 14 zones alternating red and blue (the H8076 IC count) | `bb 00 2c b0 00 0e ff 00 00 00 00 ff ff 00 00 00 00 ff ff 00 00 00 00 ff ff 00 00 00 00 ff ff 00 00 00 00 ff ff 00 00 00 00 ff ff 00 00 00 00 ff 29` | `uwAssAAO/wAAAAD//wAAAAD//wAAAAD//wAAAAD//wAAAAD//wAAAAD//wAAAAD/KQ==` | `vec razer.b0.zones14_redblue` |
| `B4`: zone 0 red, zone 14 blue; [unknown] which models take it | `bb 00 0a b4 00 02 ff 00 00 00 00 00 ff 0e 09` | `uwAKtAAC/wAAAAAA/w4J` | `vec razer.b4.zone0red_zone14blue` |
| `B2` as captured in a `status` reply (H6008): flag 00 | `bb 01 00 b2 00 08` | `uwEAsgAI` | `vec razer.status_pt.idle_capture` |

LAN datagrams:

```
arm:        {"msg":{"cmd":"razer","data":{"pt":"uwABsQEK"}}}
7 zones:    {"msg":{"cmd":"razer","data":{"pt":"uwAXsAAH/wAA/38A//8AAP8AAAD/SwCClADT6g=="}}}
14 zones:   {"msg":{"cmd":"razer","data":{"pt":"uwAssAAO/wAAAAD//wAAAAD//wAAAAD//wAAAAD//wAAAAD//wAAAAD//wAAAAD/KQ=="}}}
disarm:     {"msg":{"cmd":"razer","data":{"pt":"uwABsQAL"}}}
```

**Misnamed "variant" bytes.** dreamsync's diagnostic script tries "variants" `0xFA`, `0x0E` and `0x20`, but writes them into the length-low position (`dreamsync/dev/scripts/govee_diag.py:39-51`). Those are malformed frames, not protocol variants. Ignore them.

### 5.3 `razer` behaviour, and the gate on using it

**Support differs by model, and nobody tested an H8076 or H6076.**

| Unit | `razer` | Source |
|---|---|---|
| H6022 table lamp | works | `damient/devices/H6022.yaml:11,262-273` |
| H61A0 rope light | works | `damient/devices/H61A0.yaml:11,329` |
| H6008 bulb | "renders nothing"; the `B2` flag stays `00` | `damient/devices/H6008.yaml:183-187` |
| H6076 / H8076 | no data | none |

**H8076: [unknown].** The gate (§1.4 rule 3): use a `lan:razer` route only when the profile's `razerStreaming` feature is `confirmed` or `likely`. It ships as `unknown`, so the app animates through `ptReal` (§5.4) until §10.2 step L14 passes.

**Session rules** (measured on the H6022 and H61A0 unless a rule says otherwise):

1. **Arm, wait, stream.** Send `turn` 1, then arm `B1 01`, **wait**, then stream `B0` (`damient/docs/protocol/lan.md:211`).
   - On the H61A0, 0 ms after arming rendered nothing in 4 of 4 tries, 20 ms worked once in 2, and 50 ms and 100 ms each rendered in 1 of 1 tries; 20-50 ms was not bisected (`damient/devices/H61A0.yaml:309-312,481-489`). damient records 50 ms. No arm-settle value exists for the H6022.
   - **App: wait at least 100 ms after arming.**
2. **Keep it alive.** Unverified: "The device reverts to its previous mode if no LED data is received within 60 seconds" comes from a dreamsync docstring (`dreamsync/src/dreamsync/output/govee_lan.py:163-164`) that credits "OpenRGB / SignalRGB reverse engineering" (`:128`), a secondary source. damient, which measured, reports no timeout (`damient/docs/protocol/lan.md:231-234`). UNVERIFIED - test on the real lamp (L14 step 8).
   - Colours hold only while armed, and a disarm ends them (`damient/docs/protocol/lan.md:231-234`).
   - For a static look, resend the last frame at least every 30 s anyway: it is a cheap precaution.
3. **What ends the channel** (`damient/docs/protocol/lan.md:236-250`):
   - a white `colorwc` (`damient/devices/H6022.yaml:330-333`);
   - a `ptReal` colour frame (`damient/docs/protocol/lan.md:375-376`; `damient/devices/H61A0.yaml:501-503`);
   - `turn`, on some models: yes on the H61A0 (`damient/devices/H61A0.yaml:342-346`), no on the H6022 lamp (`damient/devices/H6022.yaml:343-345`);
   - any BLE or cloud command (`damient/docs/protocol/state.md:67-75`).
4. **What does not end it.** `brightness` does not (`damient/docs/protocol/lan.md:240-241`).
5. **One stream owner** (§1.4 rule 4). While streaming, drive the lamp from nothing else.
6. **No `devStatus` while armed** on the H6022 (`damient/devices/H6022.yaml:359-364`). On the H61A0 the `status` reply's `B2` byte reads `01` while armed (`damient/devices/H61A0.yaml:472-474`), the only such observation. damient's generic note says such a unit can leave "the status request" unanswered from the arming frame to the disarm (`damient/docs/protocol/lan.md:252-256`), so on an H6022-class unit `status` may go silent too; the H6022's raw status request is "not captured" (`damient/tests/fixtures/golden/lan/H6022.json:70-74`). damient also disagrees with itself on whether the `status` pt is static (`damient/docs/protocol/lan.md:180-183` against `:213-216`). If `status` is silent, treat the arm as optimistic and confirm it by eye (L14). **[unknown]** for the H8076.
7. **Arming after a white** leaves the lamp dark until the first `B0` frame (`damient/devices/H6022.yaml:332-333`).
8. **The gradient byte.** 1 interpolates between zones and wraps the last zone back to the first; 0 gives hard edges (`damient/docs/protocol/lan.md:259-267`). dreamsync defaults to 1 (`dreamsync/src/dreamsync/output/govee_lan.py:122-125`).

**Resolution.**

- `n` can be 1-255 (`damient/docs/protocol/lan.md:269-272`).
- The H6022 renders up to 132 zones, its LED count, and draws nothing from 133 (`damient/devices/H6022.yaml:256-257,308-312`). "The real ceiling is the number of individually addressable LEDs" (`damient/docs/protocol/lan.md:269-272`).
- On both measured units the native resolution is the addressable LED/IC count, not the BLE segment count: the H6022 renders 132 zones (one per LED) but has 15 BLE zones (`damient/devices/H6022.yaml:256-257,274-276,308-316`); the H61A0 is native 42 with 15 BLE zones (`damient/devices/H61A0.yaml:285,290,307`).
- **H8076: expected native resolution is the IC count, 14** ([likely]; UNVERIFIED - test on the real lamp, L14; from teh-hippo's `physical_ic_count`, `teh-hippo/cc/const.py:1411-1412`), or more if the ICs are subdivided. The 7 BLE segments are not a `razer` unit on any measured device.
- Firmware differs above the native count: the H6022 draws nothing above 132, while the H61A0 regroups up to at least 120 zones (`damient/devices/H61A0.yaml:316-321`). So a 14-zone frame on a lamp with fewer native zones could go dark. Measure it with damient's changepoint sweep (`damient/docs/protocol/lan.md:269-291`): §10.2 step L14.

**Frame rate falls as the zone count rises.** "A frame sent is not a frame shown" (`damient/docs/protocol/lan.md:330-342`).

| Model | Zones | Clean rate | Source |
|---|---|---|---|
| H6022 lamp | 12 | 25 Hz | `damient/devices/H6022.yaml:268-273` |
| H6022 lamp | 33 | 20 Hz | same |
| H6022 lamp | 44 | 8 Hz | same |
| H6022 lamp | 66 | 6 Hz | same |
| H6022 lamp | 132 | 3 Hz | same |
| H61A0 | 20 | 40 Hz | `damient/devices/H61A0.yaml:316-321` |
| H61A0 | 60 | 25 Hz | same |
| H61A0 | 120 | 20 Hz | same |

- The H6022 shows a frame about 400 ms after it is sent (`damient/devices/H6022.yaml:354-357`).
- **App: `maxFps` 20 for `razer` at 7-14 zones** if L14 confirms the channel; tune by eye.

### 5.4 Animation through `ptReal` (the default path)

Until `razer` is confirmed, every animated program, AI program and phone-microphone effect goes out as `ptReal` colour frames.

- **One animation frame is one datagram.** It holds one `33 05 15 01` frame per distinct colour, at most 7 on this lamp (§3.5.3). A full 7-colour frame is 262 bytes (`vec lan.datagram.ptReal.rainbow7`).
- **Pacing.** Leave at least 50 ms between datagrams; the H619D drops faster `ptReal` (`egold/Products/H619D.md:195`). **LAN `maxFps` is 10.**
- **Send the gradient frame once** when the program starts, with the setting it wants (§3.5.7), not in every animation frame.
- **Diff the frames.** Send only segments that changed, grouped by colour. If nothing changed, send nothing, except the 30 s keep-fresh resend for static output.
- **Drop, don't queue.** The player already drops a frame while a send is in flight (`app:docs/ARCHITECTURE.md:130-133`). "A frame sent is not a frame shown" applies here too.
- **Mode changes.** A `ptReal` colour frame takes the lamp out of a scene or music mode (§3.5.3). Pausing an animation leaves the last frame showing.
- **Over BLE**, `maxFps` is 4: a 7-colour frame is up to 7 writes, under the 20-30 writes per second ceiling in §6.8.

- **Never mix in `colorwc`.** Until §10.2 L10 clears the H619D-style lock-out, do not send `colorwc` before or between `ptReal` animation frames, and send static colour as `ptReal` too (§2.4.3; quirk 9 of §2.6). Otherwise a program could animate into nothing.
- **The `ptReal` gate applies** (§1.4 rule 3): without `lanPtReal` confirmed or likely, animation has no LAN route.

H8076: **[likely]**, subject to L2a and L10. Colour frames over LAN `ptReal` are verified on the H6022 and H61A0 (`damient/devices/H6022.yaml:491-497`; `damient/devices/H61A0.yaml:499-508`).

### 5.5 The `A5` host-colour channel (BLE)

```
a5 02 83 R G B <SUM>       colour        SUM = (sum of the preceding bytes) & 0xff
a5 02 90 <SUM>             probe: does the channel exist?
```

| Frame | Hex | base64 | Vector |
|---|---|---|---|
| Probe | `a5 02 90 37` | `pQKQNw==` | `vec a5.probe` |
| Red | `a5 02 83 ff 00 00 29` | `pQKD/wAAKQ==` | `vec a5.color.red` |

Sources: `damient/docs/protocol/ble.md:632-676`; `teh-hippo/kaitai/music_stream.ksy`. Red renders as captured on an H6008 (`damient/tests/fixtures/ble-captures/H6008/color.txt:12`).

- **Not a 20-byte frame.** It is 4 or 7 bytes and ends in a SUM, not an XOR.
- **It stays in the clear on encrypted links** (`damient/docs/protocol/ble.md:634-641,682-683`; `damient/devices/H6008.yaml:220`).
  - The H6008 answers the probe base-encoded: `cd ec 50 5e b7` (`vec ble.v1.a5answer.wire`) decodes under the V1 base key, not the session seed, to `a5 02 10 01 b6` (`vec ble.v1.a5answer.plain`), whose last byte is an XOR (`damient/packages/rust/src/ble/encode.rs:274-279`; §6.5).
  - Implementations must therefore send it raw, but decode the probe's answer.
- **What it does.** The render is temporary, lights even a lamp that is off, and is not reported by reads (`damient/docs/protocol/ble.md:632-676`).
- **Timing on the H6008:** probe round trip 49 ms (`damient/devices/H6008.yaml:157`); a write needs 25 ms to drain before a disconnect (`damient/devices/H6008.yaml:163-165`).
- **H8076: [unknown].** No floor-lamp source uses it. §10.3 step B6 probes it. It is a phase-2 BLE feature in any case.

### 5.6 Phone-microphone music (the pipeline)

This is the app's own sound-reactive mode, separate from the lamp's microphone modes (§4.8). It works only while the app runs in the foreground; the phone side is **[confirmed]** platform knowledge from `raw/rn.md` §6.

1. **Capture** with expo-audio `useAudioStream({ sampleRate: 48000, channels: 1, encoding: 'float32', onBuffer })` (`npm:expo-audio@58.0.12/build/AudioStream.types.d.ts:4-41`).
   - Each `onBuffer` brings **about** 100 ms (4,800 samples, 19,200 bytes in float32 at 48 kHz), but that is a request: iOS installs a tap with a requested `bufferSize` of `sampleRate × 0.1` on the hardware format and then converts (`npm:expo-audio@58.0.12/ios/AudioStream.swift:67-74`), and "the actual rate may differ" (`npm:expo-audio@58.0.12/build/AudioStream.types.d.ts:5-10,35-36`).
   - Derive each buffer's duration from `data.byteLength / (4 × channels × buffer.sampleRate)`; do not assume 100 ms.
2. **Window.** Take the newest 2,048 samples (42.7 ms) and apply a Hann window.
3. **FFT.** 2,048 points at 48 kHz gives 23.44 Hz bins:

   | Band | Range | Bins |
   |---|---|---|
   | bass | 20-250 Hz | 1-10 |
   | mid | 250-2,000 Hz | 11-85 |
   | treble | 2,000-8,000 Hz | 86-341 |

4. **Map.**
   - Loudness from −60..0 dBFS maps to brightness 1-100 %.
   - Bass drives hue or saturation; treble drives sparkle on the top segments.
   - Use attack and decay smoothing, plus a slow running maximum as automatic gain, so quiet rooms still move the lamp.
5. **Send** from a fixed timer, not one datagram per buffer: at most **10 per second**, each carrying the latest analysis:
   - `ptReal` colour frames by default (§5.4);
   - `razer` `B0` frames if L14 confirms the channel;
   - over BLE, at most 4 per second (§6.8).
6. **Latency: [unknown].** The H6022's `razer` render lag alone is about 400 ms ("shows a frame about 400 ms after it is sent", `damient/devices/H6022.yaml:354-357`), plus up to about 100 ms of capture buffering (`npm:expo-audio@58.0.12/ios/AudioStream.swift:72-74`). Estimate, not a measurement: expect 200-500 ms. UNVERIFIED - test on the real lamp (§10.2 L15).

**Permissions and config** (`raw/rn.md` §6.4):

- `NSMicrophoneUsageDescription`, written by the expo-audio plugin.
- Call `requestRecordingPermissionsAsync()` before `start()`.
- Set the plugin's `enableBackgroundPlayback: false` and `enableBackgroundRecording: false` (§9.9). Otherwise the plugin adds background audio modes the app does not need (`npm:expo-audio@58.0.12/plugin/build/withAudio.js:22-34`).

**The upgrade path** for tighter beat sync is `react-native-audio-api`, which has an analyser node and smaller buffers (`raw/rn.md` §6.2). It is not needed for phase 1.

## 6. Bluetooth LE transport

BLE is **phase 2**. Until it ships, `AUTO_ORDER` is `['lan', 'cloud', 'demo']` (§1.2). No source has any BLE data from an H8076 (`raw/ble.md` §1.3): every verdict below comes from siblings or from protocol-wide behaviour. The frames are those of §3; this section is about how they reach the lamp. The long-form evidence is `raw/ble.md`.

**Quick reference:**

| Item | Value | H8076 | Section |
|---|---|---|---|
| Service | `00010203-0405-0607-0809-0a0b0c0d1910` | [likely] | §6.3 |
| Write characteristic | `…2b11`, write **without** response only | [likely] | §6.3 |
| Notify characteristic | `…2b10`: acks, read replies, handshake replies | [likely] | §6.3 |
| Encryption marker | `…2b12`, read only; it counts only under service `…1910` | [unknown]: present on some lights, absent on the encoded H6008 | §6.4 |
| Advertised name | `Govee_`, `ihoment_`, `GBK_`, `Minger_` or `GVH_` + `H8076` + `_XXXX`; or `GVH8076XXXX`; or `H8076_XXXX` | one of these [likely]; which one [unknown] | §6.2.1 |
| Manufacturer data | `flags, 88 EC, pactType (u16 BE), pactCode, …`; flag `0x40` = encrypted frames only | layout [likely]; value [unknown] | §6.2.2 |
| Frame | the 20-byte frame of §3.1; the XOR is computed on the plaintext, before encryption | [likely] | §6.3 |
| Link mode | plaintext, V1 (AES-128-ECB + RC4) or V2 (AES-128-GCM) | V1 [likely]; V2 [unknown]; plaintext-only [unlikely] | §6.1, §6.4 |
| ATT MTU | 23 is enough for plaintext and V1; V2 needs 53 with a 16-byte tag | [likely] fine on iOS | §6.7 |
| Keep-alive | `aa 01` every 2 s while a control screen is open | [likely] harmless | §6.8 |
| Pairing, bonding | none | [likely] | §6.10 |
| Concurrency | one central at a time; a connected lamp stops advertising | [likely] | §6.2.3 |

UUID sources: `teh-hippo/cc/transport.py:6-9`; `damient/docs/protocol/ble.md:37-39`; `homebridge/lib/utils/ble-protocol.js:59-64`; `lasswellt/custom_components/govee/api/ble_crypto.py:35-36`.

### 6.1 Status: does the lamp need link encryption?

**Plaintext is dropped silently on many current lights.** Several Govee lights accept only encrypted frames on the same GATT service and ignore plaintext completely: no reply, no error, no state change.

- damient's H6008 bulb: "Two sweeps, 512 frames, one every 180 ms, with the notify characteristic subscribed throughout. No notification arrived and no write raised an error" (`damient/tests/fixtures/ble-captures/H6008/silence.txt:5-6`). The same frames work once encoded (`damient/tests/fixtures/ble-captures/H6008/encoded.txt:27-36`).
- damient's rule: a device that sets flag bit `0x40` "takes encoded frames only. A plaintext frame … gets no answer at all" (`damient/docs/protocol/ble.md:680-683`).
- lasswellt issue #59: the H6072 floor lamp, the H61E1, the H60B0 floor uplighter and the H612A "advertise BLE but silently drop our writes" (`lasswellt/custom_components/govee/api/ble.py:98-99`). The H1270 "accepts commands only over the encrypted protocol" (`lasswellt/custom_components/govee/api/ble.py:109-112`).
- homebridge's H3001 "appears to accept every command and then does nothing at all" (`homebridge/lib/utils/ble-crypto.js:4-6`).

**Some lights are still plaintext:** damient's H61A0 rope (`damient/devices/H61A0.yaml:328-334`), lasswellt's H6199 (`lasswellt/custom_components/govee/api/ble.py:106-108`), and an H6076 in a teh-hippo test whose advertisement lacks `0x40` (`teh-hippo/tests/test_govee_encryption.py:1518-1546`). The app must therefore detect the link mode at connect time (§6.4), never assume it.

**Verdicts for the H8076:**

| Question | Verdict | Confidence | Evidence |
|---|---|---|---|
| It speaks the Govee GATT service and the 20-byte frames | **[likely]** | high | every light in the sources |
| Plaintext frames alone control it | **[unlikely]**; UNVERIFIED - test on the real lamp (B3) | low-medium | The H6076 sibling "negotiated V1" on a reporter's unit, hardware 3.05.00, software 1.04.05 (`teh-hippo/tests/test_govee_encryption.py:2071-2135`). The H6022 table lamp is encoded (`damient/devices/H6022.yaml:385-391`). The H60B2 floor lamp requires V1 (`teh-hippo/cc/const.py:2011-2015`). Firmware can raise the flag later (`damient/docs/protocol/ble.md:137-140`). Against: the H6076 has also been seen advertising plaintext (§6.12 row 16). Not evidence: lasswellt's writes were ignored on the H6072 and H60B0, but the cause was not established ("Advertises BLE but doesn't accept our command frames"; the frames may have been the wrong grammar), and the same note says its library was "likely" validated against the H6072 (`lasswellt/docs/_research/2026-04-13_ble-demotion-issue-59.md:21,64-71`). teh-hippo supports both lamps with no fixed encryption requirement (`teh-hippo/cc/const.py:1452-1457,2068-2071`); `requires_legacy_encryption` is set only for the H60B2 (`teh-hippo/cc/const.py:2015`). |
| It uses V1 | **[likely]** | medium | the H6076 owner report (V1), the H6022 (encoded) and the H60B2 (requires V1); one H6076 unit has also been seen advertising plaintext (§6.12 row 16) |
| It uses V2 | **[unknown]** | low | V2 evidence exists only for the H1270 (`lasswellt/custom_components/govee/api/ble_crypto.py:9-12`) and the H3001 string lights (`homebridge/lib/utils/ble-crypto.test.js:9-19`) |
| The app can implement the encryption | **[likely]**, in effect confirmed for both schemes | high | two independent implementations per scheme; their hardware vectors reproduce byte for byte in our script (§6.5, §6.6) |

**No secret is needed.** No account, cloud call, OS pairing or per-user key is involved. The keys are vendor-wide constants: "fixed constants compiled into the vendor app and shipped in every device. They are not user secrets and grant nothing beyond talking to a light you are already next to" (`lasswellt/custom_components/govee/api/ble_crypto.py:14-16`; `homebridge/lib/utils/ble-crypto.js:34-35`).

**So:** implement plaintext, V1 and V2; choose at connect time (§6.4). Before writing BLE code, run the no-code probe in §10.3 (steps B1-B5) with a generic BLE app. It settles which mode the lamp uses in about ten minutes.

### 6.2 Discovery

#### 6.2.1 Advertised names

| Name family | Example | Source |
|---|---|---|
| `Govee_<SKU>_<4 hex>` | `Govee_H6022_646E`, `Govee_H617A_325A` | `damient/devices/H6022.yaml:386-387`; `homebridge/lib/connection/ble.js:435`; `lasswellt/custom_components/govee/ble_advertisement.py:48-61` |
| `ihoment_<SKU>_<4 hex>` | `ihoment_H6008_F409` | `homebridge/lib/connection/ble.test.js:59` |
| `GBK_<SKU>_<4 hex>` | `GBK_H0004_6BAF` | `damient/docs/protocol/ble.md:80`; `damient/packages/rust/src/ble/scan.rs:150` |
| `Minger_<SKU>…`, `GVH_<SKU>…` | | `damient/docs/protocol/ble.md:82`; `teh-hippo/cc/const.py:98-101` |
| `GV<SKU><4 hex>` | `GVH600812E5` (an H6008) | `damient/docs/protocol/ble.md:81,85-88`; `damient/devices/H6008.yaml:205-207` |
| `GV<4 digits>…`, `H<SKU>_<4 hex>` | `GV6076…`, `H6076_…` | `teh-hippo/cc/const.py:98-101`; the H6076 matchers in `teh-hippo/cc/manifest.json:297-315` |

- **Match the union of the prefixes.** Each source knows a subset: lasswellt `Govee_`, `ihoment_`, `GBK_` (`lasswellt/custom_components/govee/ble_advertisement.py:45`); dreamsync `Govee_`, `ihoment_` (`dreamsync/src/dreamsync/output/govee_ble.py:58`); damient `GBK_`, `GOVEE`, `GVH`, `GVR`, `IHOMENT_`, `MINGER_` (`damient/packages/rust/src/ble/scan.rs:16`).
- **"A name family is not a dialect":** the name says nothing about encryption (`damient/docs/protocol/ble.md:93-95`).
- **The matcher**, case-insensitive, tested on 20 names by the `raw/ble.md` script. It is split over four lines for reading; join the lines without whitespace:

```
^(?:(?:ihoment|Govee|Minger|GBK|GVH)_(H[0-9A-Z]{4}A?)(?:_([0-9A-F]{4}))?
|GV(H[0-9A-Z]{4}A?)([0-9A-F]{4})?
|GV([0-9]{4})([0-9A-F]{4})?
|(H[0-9A-Z]{4}A?)_([0-9A-F]{4}))$
```

  - In the third branch the SKU is `H` plus the digits.
  - The optional `A` accepts a lamp that calls itself `H8076A`. Galorhallen keys both `H8076` and `H8076A` (`Galorhallen/pkg/light_capabilities.py:546-547`); teh-hippo's own regex does not allow the `A` (`teh-hippo/cc/const.py:98-101`).
- **H8076:** that it uses one of these families is **[likely]**; which one is **[unknown]** (§10.3 B1). The 2023-era H6022 lamp uses `Govee_…` (`damient/devices/H6022.yaml:386`).

**The four-digit suffix, and binding to the lamp the app already knows** (**[likely]**):

- The suffix is the last two bytes of the BLE address: "Govee_H617A_325A for …:32:5A" (`homebridge/lib/connection/ble.js:433-436`). An owner's H6022 at `de:b6:41:06:13:73` advertises `Govee_H6022_1373` (`homebridge/lib/connection/ble-scan.test.js:18-20,42`).
- egold reports the BLE address as the Wi-Fi MAC plus one (`egold/Products/H6004.md:37-38`). damient finds the four hex digits of a `GV`-form **name** carry the Wi-Fi MAC's last two bytes with the final byte one higher, which "held on the two units measured" (`damient/docs/protocol/ble.md:85-88`), but finds no relation between the Bluetooth address and the Wi-Fi MAC: "Nothing observed relates the two" (`damient/docs/protocol/ble.md:90-92`).
- The cloud and LAN `device` id carries a MAC with two extra leading octets (`lasswellt/custom_components/govee/ble_advertisement.py:64-74`). wez hedges: "For some devices the device ID is a superset of the BLE MAC" (`wez/docs/FAQ.md:68-70`).
- **Rule:** compare the suffix with the last two octets of `DiscoveredLamp.device` (`app:src/lib/govee/types.ts:138-146`; §2.3.2). Compare 16-bit values, so the carry is handled: accept `suffix == low16(mac)` or `suffix == (low16(mac) + 1) & 0xFFFF` (a MAC ending `xx:FF` gives a suffix ending `00` with the byte before it one higher). Confirm after connecting (§6.8.4).

#### 6.2.2 Manufacturer data

```
byte 0     flags      bit 0x40 = encoded (encrypted) frames only; low nibble = layout version (0 is invalid)
bytes 1-2  88 EC      signature
bytes 3-4  pactType   u16 big-endian (firmware protocol generation)
byte 5     pactCode
bytes 6..  opaque tail
```

Sources: `damient/docs/protocol/ble.md:122-140`; `damient/packages/rust/src/ble/scan.rs:57-102`; `teh-hippo/cc/advertisement.py:17-39`; `teh-hippo/kaitai/speculative/govee_encryption.ksy:25-39`.

The records below are shown as iOS delivers them, company-ID bytes included:

| Record | Hex | base64 | Parsed | Vector |
|---|---|---|---|---|
| H6022 table lamp (`damient/devices/H6022.yaml:388-389`) | `43 88 ec 00 02 02` | `Q4jsAAIC` | encrypted only; version 3; pact 2/2 | `vec ble.adv.h6022` |
| H6008 bulb (`damient/tests/fixtures/ble-captures/H6008/encoded.txt:6-8`) | `43 88 ec 00 01 01 01 00` | `Q4jsAAEBAQA=` | encrypted only; version 3; pact 1/1 | `vec ble.adv.h6008` |
| teh-hippo test (`teh-hippo/tests/test_govee_encryption.py:1411,1423`) | `01 88 ec 00 01 01` | `AYjsAAEB` | no `0x40`: plaintext evidence; version 1; pact 1/1 | `vec ble.adv.plain_v1` |
| teh-hippo test (`teh-hippo/tests/test_govee_encryption.py:1422,1427-1435`) | `40 88 ec 00 01 01 00` | `QIjsAAEBAA==` | version 0 is invalid, but `0x40` still counts as encryption evidence | `vec ble.adv.invalid_v0` |

- **The OS splits this field.** It reads bytes 0-1 as a little-endian "company ID", so the ID changes with the flags byte: `0x8843`, `0x8801`, `0x8803` and so on (`damient/docs/protocol/ble.md:135-137`; `teh-hippo/cc/advertisement.py:24`).
  - **Never filter on one company ID.** lasswellt matches only 34819 = `0x8803` (`lasswellt/custom_components/govee/manifest.json:9`), which misses every encrypted advertisement. Match bytes 1-2 = `88 EC` instead.
  - **With react-native-ble-manager on iOS,** read `advertising.manufacturerRawData.bytes`: it is the whole field, company-ID bytes included (`npm:react-native-ble-manager@13.0.2/ios/Helper.swift:119-131`). `advertising.manufacturerData` is keyed by the little-endian company ID (here `8843`), which changes with the flags, so do not key on it.
- **Keep the flag sticky.** "It is read live at each scan, because a firmware update can raise the encoding bit on a device that shipped without it" (`damient/docs/protocol/ble.md:137-140`).
  - teh-hippo keeps any `0x40` it ever saw (`teh-hippo/tests/test_govee_encryption.py:1406-1413`), and counts `0x40` with an invalid version 0 as encryption evidence (`teh-hippo/cc/advertisement.py:30-34`).
  - iOS merges the advertisement and the scan response, so OR the bit across every callback.
- **H8076:** layout **[likely]**; flag value **[unknown]** (§10.3 B1).

#### 6.2.3 Scanning on iOS

- **Scan with no service filter**, in the foreground only, and match by name or by the `88 EC` signature.
  - No source filters on a service UUID. teh-hippo has hundreds of `local_name` matchers and none for services (`teh-hippo/cc/manifest.json`).
  - Beshelmek's "service" matcher `…2b11` is a characteristic UUID: a mistake (`Beshelmek/custom_components/govee-ble-lights/manifest.json:9-11`).
  - *Platform knowledge:* iOS cannot scan in the background without a service filter. This foreground app does not need to.
- **A connected lamp is invisible.** "One connection at a time. A connected device stops advertising, so a scan returns nothing while another controller holds the link" (`damient/docs/protocol/ble.md:41-43`). If Govee Home on any phone holds the link, this app cannot see the lamp. Say so in the status line.
- **After a drop it is silent** "for some seconds before it advertises again" (`damient/docs/protocol/ble.md:45-47`). Keep scanning for about 10 s.
- **No MAC on iOS.** CoreBluetooth gives a per-phone UUID: "CoreBluetooth never exposes MAC addresses" (`homebridge/lib/connection/ble.js:433-436`). Store the peripheral UUID after the first successful bind, and re-bind by name suffix if it changes.
- **Time budget:** 3 s or less for the start-up probe (§1.4); about 10 s when the user starts a BLE search.

### 6.3 GATT, write type, notifications

| Attribute | UUID | Properties | Use | Sources |
|---|---|---|---|---|
| Service | `00010203-0405-0607-0809-0a0b0c0d1910` | | light control | `teh-hippo/cc/transport.py:6`; `damient/docs/protocol/ble.md:37`; `homebridge/lib/utils/ble-protocol.js:59`; `GPR:1436` |
| Write | `00010203-0405-0607-0809-0a0b0c0d2b11` | read, write without response | every frame | `teh-hippo/cc/transport.py:7`; `egold/Products/H6004.md:44` |
| Notify | `00010203-0405-0607-0809-0a0b0c0d2b10` | read, notify | acks, read replies, handshake replies | `teh-hippo/cc/transport.py:8`; `egold/Products/H6004.md:45` |
| Encryption marker | `00010203-0405-0607-0809-0a0b0c0d2b12` | read | link version (§6.4) | `teh-hippo/cc/transport.py:9`; `lasswellt/custom_components/govee/api/ble_crypto.py:35-36` |

All four are **[likely]** on the H8076. Two exceptions do not apply (**[unlikely]**):

- the H615B writes to `…2b10` (`homebridge/lib/utils/device-capabilities.js:143-144`);
- the H6104 uses a legacy UART service, and its `…2b12` belongs to the OTA service `…1912`. So only a `2b12` **under `1910`** counts (`lasswellt/custom_components/govee/api/ble.py:79-82,538-546`; `teh-hippo/tests/test_govee_encryption.py:1538-1545`).

**Write without response, always** (**[likely]**).

- The H6004 refuses a write with response ("Write not permitted"), a firmware rule reproduced on two adapters (`egold/Products/H6004.md:47-63`). damient says the same (`damient/docs/protocol/ble.md:110-113`). The H6005 accepts both kinds (`egold/Products/H6004.md:58-63`).
- Every implementation writes without response: `teh-hippo/cc/govee_encryption/session.py:213`; `lasswellt/custom_components/govee/api/ble.py:591`; `homebridge/lib/connection/ble.js:540-545`; `dreamsync/src/dreamsync/output/govee_ble.py:576`; `Beshelmek/custom_components/govee-ble-lights/light.py:303`.
- **So nothing at the GATT level proves delivery.** "A link that goes down too soon after a write loses it. Nothing reports the loss" (`damient/docs/protocol/ble.md:113-116`). Hold the link at least 100 ms after the last write (§6.8.3).

**Notifications** (**[likely]**).

- **Subscribe to `…2b10` before the first write**, handshake included. "`replies` must already be subscribed: the device answers within milliseconds, and a reply that arrives before the subscription is lost" (`damient/packages/rust/src/ble/session.rs:14-15`; `damient/packages/rust/src/ble/link.rs:57-110`). lasswellt: the device "is only known to honour encrypted writes with notifications subscribed" (`lasswellt/custom_components/govee/api/ble_crypto.py:180-182`). One report of a hanging subscription is settled in §6.12, row 5.
- **What arrives on notify:**

| First bytes | Meaning | Section |
|---|---|---|
| `33 <cmd> <status>` | Ack of a `33` write. Status `00` means accepted, **not** applied (`damient/docs/protocol/ble.md:101-108`). egold: "The ack is identical whether the bulb acts on the frame or ignores it" (`egold/Products/H6004.md:170-186`). In damient's capture, power on is acknowledged `33 01 00`: byte 2 is a status, not the new state (`damient/tests/fixtures/ble-captures/H6008/encoded.txt:35-36`). | §3.5.12 |
| `aa <cmd> …` | read reply | §3.5.11 |
| `a3 …` | one ack after each A3 upload, status at byte 3 (H6076 owner report: `teh-hippo/kaitai/speculative/h6076_music_ack.ksy:9-12`) | §3.5.10 |
| `a1 11 <status>` | once, after a Wi-Fi credentials transfer | §6.9 |
| `e7 01`, `e7 02`, `e7 11` | link handshake replies | §6.5, §6.6 |

- **Under V1 or V2 every notification is encrypted.** Decode it, then check the length (20) and the XOR, before parsing (`damient/docs/protocol/ble.md:685-687`; `teh-hippo/cc/govee_encryption/session.py:305-320`).
- **Timing.** Replies normally arrive "within 100 ms" (`teh-hippo/cc/const.py:260-261`); in about 60 ms in damient's capture (`damient/tests/fixtures/ble-captures/H6008/encoded.txt:10-11`); "in about 30ms" per homebridge (`homebridge/lib/utils/ble-protocol.js:79`). Wait up to 500 ms.

**Frames.** BLE carries exactly the frames of §3: the 20 bytes the LAN carries inside `ptReal`, written raw, with no JSON and no base64. Under encryption the XOR is computed on the plaintext, before encrypting (`damient/docs/protocol/ble.md:685-686`). The `A5` host-colour frames are the exception: short, SUM-terminated and always in the clear (§5.5).

### 6.4 Choosing the link mode, and failing closed

**Evidence the app has at connect time:**

| Evidence | Meaning | Source |
|---|---|---|
| any advertisement with flag `0x40` | encrypted frames only (V1 or higher) | `damient/docs/protocol/ble.md:130-132,680-683`; `teh-hippo/cc/govee_encryption/session.py:83-84` |
| advertisements without `0x40` | positive plaintext evidence | `teh-hippo/cc/advertisement.py:35-36` |
| `…2b12` present under `…1910` | read it (below) | `teh-hippo/cc/govee_encryption/session.py:86-111` |
| `…2b12` absent | **not** proof of plaintext: the encoded H6008 has none | `damient/devices/H6008.yaml:208-209` |
| a stored requirement | once encryption was required, keep requiring it: "required encryption takes precedence" | `teh-hippo/cc/govee_encryption/session.py:83-84,149-150`; `teh-hippo/CONTRIBUTING.md:77` |

**The `2b12` marker** (`teh-hippo/kaitai/speculative/govee_encryption.ksy:40-56`):

```
format 1:  01 <version> [tail]
format 2:  02 <version> <flag> <pactType u16 BE> <pactCode> [tail]
version:   0 = plaintext, 1 = V1, 2 = V2
```

teh-hippo accepts format 1 or 2 and version 0, 1 or 2; anything else is an invalid marker (`teh-hippo/cc/govee_encryption/session.py:109-111`). Its selection matrix (`teh-hippo/tests/test_govee_encryption.py:1137-1150`):

| Advertisement `0x40` seen | Marker | Mode |
|---|---|---|
| no | absent | 0 (plaintext) |
| yes | absent | 1 |
| no | `01 00` | 0 |
| yes | `01 00` | 1: the advertisement wins |
| no | `01 01` | 1 |
| yes | `01 02` | 2 |
| no | `02 02 00 01 02 03` | 2 |
| no | `02 01 00 01 02 03` | 1 |

- **lasswellt's rule is rejected.** It reads only byte 1 and treats `2` as encrypted (`lasswellt/custom_components/govee/api/ble_crypto.py:42-46,163-167`). Its H1270 marker `01 02 00` (`lasswellt/tests/test_ble_crypto.py:162-168`) fits format 1, version 2. But the rule would drive a V1 lamp (`01 01`), or a lamp with no marker, in plaintext (`lasswellt/custom_components/govee/api/ble_crypto.py:152-154,163-165`), and both would fail silently.
- **A failed marker read is not plaintext.** In a teh-hippo test the read fails with "Not permitted" on an H6076, and plaintext is chosen only because the advertisement said plaintext (`teh-hippo/tests/test_govee_encryption.py:1535-1537`). lasswellt lets a failed read propagate rather than "answering plaintext" (`lasswellt/custom_components/govee/api/ble_crypto.py:156-161`).

**The algorithm.** This is teh-hippo's policy plus a probe for when there is no evidence at all, with one app choice on a failed marker read: when the `2b12` read fails (ERROR) and there is encryption evidence (an advertisement flag or a stored requirement), teh-hippo re-raises and fails selection (`teh-hippo/cc/govee_encryption/session.py:115-140`); it continues in plaintext only with positive plaintext evidence and no encryption evidence. The app instead tries the required mode's handshake and fails closed if that handshake fails. Both end with no plaintext control frame sent. teh-hippo itself never probes: "absence alone never causes a read or probe" (`teh-hippo/cc/govee_encryption/session.py:86`).

```
required := stored for this lamp (0 if never seen); raise it to 1 if any advertisement had flag 0x40
marker   := read 2b12 under service 1910 if present  ->  a version 0/1/2, or ERROR, or ABSENT
if marker is a valid version v:   mode := max(v, required)
else (ABSENT or ERROR):           mode := required    if required > 0   (app choice on ERROR; teh-hippo aborts)
                                  mode := 0           if an advertisement without 0x40 was seen
                                  mode := PROBE       otherwise
PROBE, only when nothing says "encrypted":
  1. plaintext aa 01; any reply within 500 ms                  -> mode 0
  2. V1 step 1 (§6.5); an E7 01 reply within 2 s                -> mode 1
  3. V2 request (§6.6), if the MTU allows it (§6.7);
     an E7 11 00 reply within 2 s                               -> mode 2
  4. otherwise fail, and send no control frame
store max(required, mode) as the lamp's requirement; never lower it automatically
```

- **Why the probe is safe.** `aa 01` is a read with no side effect, and an encrypted lamp ignores it silently (`damient/tests/fixtures/ble-captures/H6008/silence.txt:14-25`). The handshake frames carry nothing but random padding or keys (`damient/docs/protocol/ble.md:697`).
- **Fail closed.** If the handshake fails, disconnect. Never send the command in plaintext to a lamp that asked for encryption.
  - lasswellt drops the link: "Keeping it would send the next command as plaintext, which an encrypted device discards without raising" (`lasswellt/custom_components/govee/api/ble.py:554-559`).
  - teh-hippo raises `encrypted_setup_failed` (`teh-hippo/cc/coordinator.py:1514-1523`) and has a test named `test_failed_negotiation_never_sends_control_plaintext` (`teh-hippo/tests/test_govee_encryption.py:1899-1900`).
  - In the app, the BLE transport rejects with `LampError('unreachable')` and a message that names the handshake. The lamp service then moves to the next route (§1.4).
- **Re-check after a firmware change.** When `aa 06` or `aa 07 03` reports a new version, read the marker again. damient warns that a firmware update can raise the encoding bit on a device that shipped without it (`damient/docs/protocol/ble.md:137-140`). The H6008's BLE firmware did change between sessions (`damient/devices/H6008.yaml:216-218`).

### 6.5 V1: the "encoded link" (AES-128-ECB + RC4)

**Status.** Verified on hardware by damient (H6008 capture, H6022 lamp) and by a teh-hippo owner report from an H6076. Implemented by teh-hippo (`teh-hippo/cc/govee_encryption/__init__.py:50-78`) and damient (`damient/packages/rust/src/ble/encode.rs`, `session.rs`). H8076: **[likely]**.

**The key** is a vendor-wide constant, the ASCII string `MakingLifeSmarte`:

| Key | Hex | base64 | Vector |
|---|---|---|---|
| V1 base key | `4d 61 6b 69 6e 67 4c 69 66 65 53 6d 61 72 74 65` | `TWFraW5nTGlmZVNtYXJ0ZQ==` | `vec ble.key.v1_base` |

Sources: `teh-hippo/cc/govee_encryption/__init__.py:22` (`KEY_COMMUNICATION`); damient stores it as four base64 pieces (`damient/packages/rust/src/ble/encode.rs:22-37`). teh-hippo: "V1 is the vendor's unauthenticated AES-ECB/RC4 scheme … The vendor-global constants are not per-device secrets" (`teh-hippo/cc/govee_encryption/__init__.py:3-4`).

**The transform keeps the length:**

```
encode(frame, key):
    n    = floor(len(frame) / 16) * 16
    out  = AES-128-ECB-encrypt(key, frame[0:n])       # whole blocks only, no padding
    out += RC4(key).keystream XOR frame[n:]           # RC4 restarted from the key for every frame
decode(frame, key): the same with AES-ECB-decrypt; the RC4 tail is its own inverse
```

- Sources: `teh-hippo/cc/govee_encryption/__init__.py:50-60`; `damient/packages/rust/src/ble/encode.rs:102-150`.
- The AES key and the RC4 key are the same 16 bytes.
- A 20-byte frame gets AES on bytes 0-15 and RC4 on bytes 16-19. A frame shorter than 16 bytes gets RC4 only: "A frame shorter than one block takes the stream stage alone" (`damient/packages/rust/src/ble/encode.rs:274-279`).
- RC4 restarts for every frame, so identical plaintexts give identical ciphertexts, and bytes 16-18 encode the same way in every frame where they are zero. **It is obfuscation, not security.**

**The handshake**, once per connection, after notifications are on and before any command:

| Step | Phone writes: plaintext, encoded under the **base** key | Lamp notifies: decode under the **base** key |
|---|---|---|
| 1 | `E7 01 <17 random bytes> <XOR>` | `E7 01 <16-byte session seed> <1 opaque byte> <XOR>` |
| 2 | `E7 02 <17 random bytes> <XOR>` | the same frame, echoed |

Sources: `damient/docs/protocol/ble.md:688-697`; `damient/packages/rust/src/ble/session.rs:22-49`; `teh-hippo/cc/govee_encryption/__init__.py:63-78`; the reply layout `magic, opcode, body[16], unknown_padding[1], checksum` in `teh-hippo/kaitai/speculative/govee_encryption.ksy:57-68`.

- Check that each reply is 20 bytes, decodes under the base key, starts `E7`, has opcode 1 or 2, and has a valid XOR (`teh-hippo/cc/govee_encryption/__init__.py:71-78`).
- Take the seed only from an `E7 01` reply, and the confirmation only from an `E7 02` reply: "A duplicate key response is not confirmation of the next phase" (`teh-hippo/cc/govee_encryption/session.py:297-300`). Skip unrelated notifications while waiting (`damient/packages/rust/src/ble/session.rs:52-55`).
- Step 2 is encoded under the **base** key, not under the new seed (capture below).
- Timeout per step: 2 s (`damient/packages/rust/src/ble/transport/options.rs:61`); teh-hippo allows 6 s (`teh-hippo/cc/govee_encryption/session.py:26`). The H6008 answered in about 60 ms (`damient/tests/fixtures/ble-captures/H6008/encoded.txt:10-11`). The app uses 2 s, and one retry at 5 s when the mode is already known (§6.12, row 11).

**The real H6008 handshake** (`damient/tests/fixtures/ble-captures/H6008/encoded.txt:19-25`), reproduced by our script:

| Step | Hex | base64 | Vector |
|---|---|---|---|
| Step 1, plaintext | `e7 01 40 3c 92 24 d5 0c 2f 34 5c 71 ee 3b 8a 91 93 48 0d db` | `5wFAPJIk1QwvNFxx7juKkZNIDds=` | `vec ble.v1.capture.step1.plain` |
| Step 1, on the air (base key) | `62 50 d9 65 7e 67 28 e3 d9 84 b1 78 90 23 de 6e fb a6 4d 84` | `YlDZZX5nKOPZhLF4kCPebvumTYQ=` | `vec ble.v1.capture.step1.wire` |
| Step 1 reply, on the air | `86 de b2 b9 88 89 88 3f cd 9f 73 9b d9 08 8c c8 23 97 4d e8` | `ht6yuYiJiD/Nn3Ob2QiMyCOXTeg=` | `vec ble.v1.capture.reply1.wire` |
| Step 1 reply, decoded with the base key; bytes 2-17 are the seed | `e7 01 d1 ff 2c 59 86 b4 e1 0e 3c 69 96 c4 f1 1e 4b 79 0d b7` | `5wHR/yxZhrThDjxplsTxHkt5Dbc=` | `vec ble.v1.capture.reply1.plain` |
| Session seed | `d1 ff 2c 59 86 b4 e1 0e 3c 69 96 c4 f1 1e 4b 79` | `0f8sWYa04Q48aZbE8R5LeQ==` | `vec ble.v1.capture.seed` |
| Step 2, plaintext | `e7 02 cd a8 74 1a 5f 8d ff ee 6a 00 84 3c 88 d6 6c 67 11 bb` | `5wLNqHQaX43/7moAhDyI1mxnEbs=` | `vec ble.v1.capture.step2.plain` |
| Step 2, on the air (base key); the lamp echoes these bytes | `e4 02 cb 2f 06 35 3a ca cb dc 02 ef b4 6b 8d fc 04 89 51 e4` | `5ALLLwY1OsrL3ALvtGuN/ASJUeQ=` | `vec ble.v1.capture.step2.wire` |

**A deterministic handshake for unit tests.** The padding is `01` to `11`. Real code uses random padding, for example from `expo-crypto`'s `getRandomBytes`:

| Step | Hex | base64 | Vector |
|---|---|---|---|
| Step 1, plaintext | `e7 01 01 02 03 04 05 06 07 08 09 0a 0b 0c 0d 0e 0f 10 11 e7` | `5wEBAgMEBQYHCAkKCwwNDg8QEec=` | `vec ble.v1.det.step1.plain` |
| Step 1, on the air | `77 d9 a9 97 f4 36 1d 19 7d 5d d8 22 e1 ab 5d 60 67 fe 51 b8` | `d9mpl/Q2HRl9Xdgi4atdYGf+Ubg=` | `vec ble.v1.det.step1.wire` |
| Step 2, plaintext | `e7 02 01 02 03 04 05 06 07 08 09 0a 0b 0c 0d 0e 0f 10 11 e4` | `5wIBAgMEBQYHCAkKCwwNDg8QEeQ=` | `vec ble.v1.det.step2.plain` |
| Step 2, on the air | `23 ad 54 c1 cf a7 da eb 13 0c 55 58 f6 51 f3 4f 67 fe 51 bb` | `I61Uwc+n2usTDFVY9lHzT2f+Ubs=` | `vec ble.v1.det.step2.wire` |

**After the handshake:**

- Every `33`, `aa`, `a1` and `a3` frame is encoded under the **session seed**, and every notification is decoded under it, then checked for length 20 and XOR (`teh-hippo/cc/govee_encryption/session.py:309-313`). Reads work the same way: the H6008 answered `aa 06` with "1.01.25" (`damient/tests/fixtures/ble-captures/H6008/encoded.txt:30-31`).
- The seed is new on every connection (`damient/tests/fixtures/ble-captures/H6008/encoded.txt:15-16`). Never store it.
- `A5` frames stay in the clear (`damient/docs/protocol/ble.md:682-683`; `damient/devices/H6008.yaml:220`); the probe's answer comes back encoded under the base key (§5.5).
- Wi-Fi provisioning runs inside the V1 link and needs no extra layer (`damient/tests/fixtures/ble-captures/H6008/provision.txt:6-8`; `damient/devices/H6008.yaml:244-252`).

**H8076 frames under V1.** These use the H6008 capture's seed as a stand-in; a real session has its own seed. The power-off row equals the capture (`damient/tests/fixtures/ble-captures/H6008/encoded.txt:32-34`):

| Plaintext (§3) | Hex on the air | base64 | Vector |
|---|---|---|---|
| Power on | `34 c5 ec 7b 78 e9 3e 98 b4 5b fa 82 38 ca 95 8a 46 03 93 b7` | `NMXse3jpPpi0W/qCOMqVikYDk7c=` | `vec ble.v1.seedH6008.poweron.wire` |
| Power off (the captured frame) | `56 09 fb 54 ae 00 14 77 61 7a 47 b3 4b 10 11 0f 46 03 93 b6` | `Vgn7VK4AFHdhekezSxARD0YDk7Y=` | `vec ble.v1.capture.poweroff.wire` |
| Brightness 50 % | `40 18 02 99 e7 9f e2 30 37 4f c3 5a 28 1e d3 a7 46 03 93 81` | `QBgCmeef4jA3T8NaKB7Tp0YDk4E=` | `vec ble.v1.seedH6008.brightness50.wire` |
| Red on all 7 segments, mask `7f 00` | `63 d3 f7 51 e1 e4 b7 40 cf 7e 10 e3 5a bb 38 4f 46 03 93 26` | `Y9P3UeHkt0DPfhDjWrs4T0YDkyY=` | `vec ble.v1.seedH6008.red7.wire` |
| `aa 01`, the keep-alive read | `e1 10 ed e1 e5 40 fb 5b fa 37 c5 39 a4 e8 c1 2a 46 03 93 2f` | `4RDt4eVA+1v6N8U5pOjBKkYDky8=` | `vec ble.v1.seedH6008.read_power.wire` |
| `aa 06`, the firmware read | `57 c4 8e 4f 7b 05 22 ec c9 e3 72 4e a4 58 5f 74 46 03 93 28` | `V8SOT3sFIuzJ43JOpFhfdEYDkyg=` | `vec ble.v1.seedH6008.read_firmware.wire` |

### 6.6 V2: the AES-128-GCM link

**Status.** Implemented by lasswellt, "confirmed against a real H1270 (power, brightness and colour all verified on hardware)" (`lasswellt/custom_components/govee/api/ble_crypto.py:9-12`); by homebridge, with "real frames seen on the wire with an H3001" (`homebridge/lib/utils/ble-crypto.test.js:9-19`); and by teh-hippo (`teh-hippo/cc/govee_encryption/__init__.py:81-125`; `teh-hippo/cc/govee_encryption/session.py:228-249,282-288,314-320`). H8076: **[unknown]**.

**Keys.** Two vendor-wide constants, identical in all three codebases (`teh-hippo/cc/govee_encryption/__init__.py:23-24`; `lasswellt/custom_components/govee/api/ble_crypto.py:39-40`; `homebridge/lib/utils/ble-crypto.js:36-37`):

| Key | Hex | base64 | Vector |
|---|---|---|---|
| `KEY_HANDSHAKE` | `fc 03 78 3c 7c 42 cb 83 e2 02 a1 64 36 48 af f6` | `/AN4PHxCy4PiAqFkNkiv9g==` | `vec ble.key.v2_handshake` |
| `KEY_DEVICE` | `ae 02 8b 63 0b ae 6e cc 4b ff 1b 24 9e 22 f9 55` | `rgKLYwuubsxL/xskniL5VQ==` | `vec ble.key.v2_device` |

**Handshake request**, phone to lamp, 40 bytes with a 16-byte tag:

```
e7 11 01 | nonce (12, random) | tagLen (1) | AES-GCM(KEY_HANDSHAKE, nonce, plaintext = txIvKey (8, random), AAD = bytes 0-15)
```

- Sources: `lasswellt/custom_components/govee/api/ble_crypto.py:120-123`; `teh-hippo/cc/govee_encryption/__init__.py:81-88`; `homebridge/lib/utils/ble-crypto.js:8-13,76-85`.
- The AAD is the whole 16-byte header, tag-length byte included (`lasswellt/tests/test_ble_crypto.py:101-116`).

**Handshake reply**, lamp to phone, 50 bytes with a 16-byte tag:

```
e7 11 <status 00> | nonce (12) | AES-GCM(KEY_HANDSHAKE, nonce, AAD = bytes 0-14)
      -> plaintext (19) = rxIvKey (8) | SKU (5, ASCII) | MAC (6, reversed)
deviceKey = AES-128-ECB-encrypt(KEY_DEVICE, SKU | MAC reversed | 00 x 5)
```

- Sources: `lasswellt/custom_components/govee/api/ble_crypto.py:68-79,112-117`; `homebridge/lib/utils/ble-crypto.js:91-122`; `teh-hippo/cc/govee_encryption/__init__.py:91-104`; `teh-hippo/kaitai/speculative/govee_encryption.ksy:83-102`.
- Reject a non-zero status before decrypting (`homebridge/lib/utils/ble-crypto.js:95-97`). Non-zero values have no documented meaning.
- **The reply proves the lamp's identity:** it "decrypts to its own SKU and MAC" (`lasswellt/custom_components/govee/api/ble_crypto.py:11-12`). iOS has no MAC to compare it with (§6.2.3), so use it the other way round: **bind the peripheral to the LAN or cloud lamp** by comparing the MAC with `DiscoveredLamp.device` (§6.8.4).
- On the H8076 the SKU field most likely reads `H8076`, because it is 5 bytes long (`teh-hippo/kaitai/speculative/govee_encryption.ksy:99-100`). **Never hard-code it:** take the 11 bytes from the reply.

**Data frames**, both directions:

```
phone -> lamp:  ctr (4, big-endian) | AES-GCM(deviceKey, nonce = txIvKey | ctr, AAD = ctr, plaintext = the 20-byte frame)
lamp -> phone:  the same layout, with nonce = rxIvKey | ctr
```

- Sources: `lasswellt/custom_components/govee/api/ble_crypto.py:95-109`; `homebridge/lib/utils/ble-crypto.js:17-21,132-144`; `teh-hippo/cc/govee_encryption/__init__.py:107-125`.
- Counters are per direction and restart on every connection, so every connection needs a handshake (`homebridge/lib/utils/ble-crypto.js:26-27`; `lasswellt/custom_components/govee/api/ble_crypto.py:86-88`).
- **The phone's first counter is 1.** lasswellt and homebridge start at 1 (`lasswellt/custom_components/govee/api/ble_crypto.py:93-98`; `homebridge/lib/utils/ble-crypto.js:129`), and the real H3001 app frame carries counter 1 (`homebridge/lib/utils/ble-crypto.test.js:18`). teh-hippo's first frame uses 2 (`teh-hippo/cc/govee_encryption/session.py:48,286-287`). See §6.12, row 2.
- Reject a received counter that is not greater than the last one (`teh-hippo/cc/govee_encryption/session.py:316-319`). Log and skip notifications that do not decrypt: "The device also emits frames we have no counter context for" (`lasswellt/custom_components/govee/api/ble_crypto.py:203-205`).
- A 20-byte frame becomes 40 bytes with a 16-byte tag, or 36 bytes with a 12-byte tag.

**teh-hippo's request vector** (16-byte tag; `teh-hippo/tests/test_govee_encryption.py:1630-1634`), reproduced. Vectors `vec ble.v2.tehhippo.txivkey`, `vec ble.v2.tehhippo.nonce`, `vec ble.v2.tehhippo.request`:

```
txIvKey   fe 33 2c 0e ca 3e b7 01
nonce     38 fa b5 47 fc ce 6a 69 2d d0 93 c7
request   e7 11 01 38 fa b5 47 fc ce 6a 69 2d d0 93 c7 10 71 2d 82 54 24 fe 25 63 68 b0 20 83 d7 b3 67 f3 6b 85 95 c1 2c 60 cd 92
base64    5xEBOPq1R/zOamkt0JPHEHEtglQk/iVjaLAgg9ezZ/NrhZXBLGDNkg==
```

**A real H1270 identity** (`lasswellt/tests/test_ble_crypto.py:24-26,39-48`): "H1270" plus the MAC C0:EB:32:C1:19:FC, reversed.

| Item | Hex | base64 | Vector |
|---|---|---|---|
| devInfo (11 bytes) | `48 31 32 37 30 fc 19 c1 32 eb c0` | `SDEyNzD8GcEy68A=` | `vec ble.v2.h1270.devinfo` |
| deviceKey | `61 80 f1 95 66 de dc 80 a3 ad ef 2f 8b 93 61 84` | `YYDxlWbe3ICjre8vi5NhhA==` | `vec ble.v2.h1270.devicekey` |

**The real H3001 capture, with a 12-byte tag** (`homebridge/lib/utils/ble-crypto.test.js:14-19`). Every line is reproduced by our script. Vectors `vec ble.v2.h3001.*`:

```
txIvKey        63 6a 4c 22 84 6b bc f8
request (36)   e7 11 01 0e 02 e7 99 09 b3 31 d0 60 1c 9d 37 0c fa 8a 05 bc 90 a0 ff 90 95 c6 58 d6 9f 9c 03 c6 3a 5f 6d 5d
reply (46)     e7 11 00 4b 42 36 51 99 78 34 77 c7 0e 12 fd 47 c4 b5 50 a8 f9 03 b7 54 15 18 1a fb e4 00 44 fd 3c cc cf 0a 5d 5d 87 8c 04 77 4f 32 d1 de
rxIvKey        c9 b1 b0 0c 6f 5f c6 6a
devInfo        48 33 30 30 31 0f 97 df c1 c4 fb      "H3001" + MAC fb:c4:c1:df:97:0f reversed
deviceKey      ed 17 b5 7f 7b 4a 30 ed 02 e7 d6 bf 42 f4 52 be
command plain  33 09 0b 01 0c 07 01 fc 00 02 08 ea 07 b8 5b 6f 6a 00 00 c7
command wire   00 00 00 01 a9 91 94 e7 88 eb ea f1 d3 1d 16 00 c0 5f 61 29 8b 38 e2 1d cf a0 fd b0 97 6c b5 7c 9a 10 f1 1a
command base64 AAAAAamRlOeI6+rx0x0WAMBfYSmLOOIdz6D9sJdstXyaEPEa
```

**Demo vectors for the H8076**, for parser and round-trip tests only. They assume the identity `H8076` with MAC 11:22:33:44:55:66, a 16-byte tag, the phone nonce `00 01 … 0b` and the lamp nonce `0c 0d … 17`. Vectors `vec ble.v2.demo.*`:

```
txIvKey             00 11 22 33 44 55 66 77
rxIvKey             88 99 aa bb cc dd ee ff
request (40)        e7 11 01 00 01 02 03 04 05 06 07 08 09 0a 0b 10 56 48 70 b2 6a 24 6b 2a 6c 2b c9 c2 45 bb e9 15 26 e7 87 9d 27 b5 50 fc
reply (50)          e7 11 00 0c 0d 0e 0f 10 11 12 13 14 15 16 17 50 d3 04 f4 58 74 73 93 f0 3c 04 7e be 54 fa 3a 47 67 d7 cf d5 e3 9a 9b 52 a2 fa e5 27 c1 2f d7 1a 2c ae
devInfo             48 38 30 37 36 66 55 44 33 22 11
deviceKey           b6 b3 ee cf 6f b3 5c 43 57 35 65 aa 3b 34 44 59
ctr 1, power on     00 00 00 01 43 e7 30 51 6d c0 c7 12 ee 24 e9 4c 22 3d 3f 12 65 8f d6 e9 70 e1 00 4e 1f 76 79 f4 ad 7a 58 70 d8 97 86 21
ctr 2, power off    00 00 00 02 9f f0 4b 4f 98 56 85 6f 53 1f fa fd 18 7e 04 7e e3 9a 89 18 e9 64 01 04 99 34 41 65 f2 80 f5 ad fd e3 7a 53
ctr 3, bright 50 %  00 00 00 03 dc 75 5e 32 37 96 2e 3f 3b ae 0f 51 8c 62 2f 23 da 96 1d 20 7e 3b 17 28 76 f7 fe 74 86 83 7d 39 3c 5f 21 3d
ctr 4, red, all 7   00 00 00 04 00 77 ad 82 2d 84 16 ae 14 7a 83 61 6d 9d 81 f1 61 66 f8 b1 af 11 75 7f 7c 16 e7 2f 50 17 66 08 0b 9e ae 1c
lamp ack, ctr 1     00 00 00 01 08 60 36 30 dd a9 91 a0 06 ea 81 dd 68 80 d4 0b e0 8e a0 1f 50 a2 7f 50 e3 6f fd 00 de 09 3e 1e 9b f9 0a 12
```

The lamp ack opens with `rxIvKey` and the device key to the plaintext ack `33 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 32` (`vec frame.ack.power.off`).

**Tag length: declare 16, fall back to 12.** Which one the H8076 takes is **[unknown]**.

| Source | Tag | Evidence |
|---|---|---|
| lasswellt | 16 | "Public write-ups of this protocol say 12; with a 12-byte tag the device accepts the write at GATT level and then ignores it completely" (`lasswellt/custom_components/govee/api/ble_crypto.py:57-60`). Hardware: H1270. |
| teh-hippo | 16 only | refuses 12 (`teh-hippo/cc/govee_encryption/__init__.py:25,81-83`); its reply layout fixes the sealed size at 35 = 19 + 16 (`teh-hippo/kaitai/speculative/govee_encryption.ksy:93-94`) |
| homebridge | 12 | the H3001 app's request declares `0c` in byte 15 and gets a 46-byte reply (`homebridge/lib/utils/ble-crypto.js:39`; `homebridge/lib/utils/ble-crypto.test.js:14-19`) |

- **Reconciliation** (ours, consistent with both sets of hardware, untested on one device): byte 15 declares the tag length and the AAD covers it, so the lamp most likely keeps the declared length for the whole session. lasswellt's failure with 12 was then probably a mismatch between the declaration and the frames.
- **GCM tags truncate.** The H3001 12-byte-tag frame equals the 16-byte-tag frame minus its last 4 bytes; our script checks this.
- **Rule:** declare 16. If no `E7 11 00` reply comes within 2 s, retry once declaring 12. Store what worked.
- **Checking a 12-byte tag** with a library that only produces 16-byte tags (`@noble/ciphers`' `gcm` has a fixed `tagLength` of 16: `npm:@noble/ciphers@2.4.0/aes.js:800,806`): decrypt with AES-CTR from the counter block `nonce | 00 00 00 02`, re-seal the plaintext to get the full tag, and compare its first 12 bytes in constant time (§6.11).

**Unknown corners.** Fragmented `E7 19` / `E7 1A` layouts exist for short MTUs, and nobody implements them: "Short-MTU fragmented E719/E71A layouts are not implemented" (`teh-hippo/kaitai/speculative/govee_encryption.ksy:10`). They do not matter while the MTU is large enough (§6.7).

### 6.7 MTU and write size

| Payload | Bytes | Minimum ATT MTU (payload + 3) |
|---|---|---|
| plaintext or V1 frame | 20 | 23, the BLE default |
| V2 request, 16-byte tag | 40 | 43 |
| V2 reply, 16-byte tag | 50 | **53** |
| V2 data, 16-byte tag | 40 | 43 |
| V2 request / reply / data, 12-byte tag | 36 / 46 / 36 | 39 / 49 / 39 |

- damient: "There is no MTU negotiation", which holds for 20-byte frames (`damient/docs/protocol/ble.md:51`).
- teh-hippo requires 53 for V2: "The 50-byte handshake reply must fit ATT's MTU minus 3" (`teh-hippo/cc/govee_encryption/__init__.py:26`). It fails before writing when the MTU is unknown or too small (`teh-hippo/tests/test_govee_encryption.py:1660-1668`).
- **iOS negotiates the MTU itself** and has no API to request one (*platform knowledge*). In react-native-ble-manager, `requestMTU` is Android-only (`npm:react-native-ble-manager@13.0.2/dist/esm/index.d.ts:243-249`) and answers "Not supported" on iOS (`npm:react-native-ble-manager@13.0.2/ios/SwiftBleManager.swift:2252-2258`).
  - Read `getMaximumWriteValueLengthForWithoutResponse(id)` instead (`npm:react-native-ble-manager@13.0.2/dist/esm/index.d.ts:308`). It returns CoreBluetooth's `maximumWriteValueLength(for: .withoutResponse)` (`npm:react-native-ble-manager@13.0.2/ios/SwiftBleManager.swift:1221-1240`), which is the ATT MTU minus 3.
  - V2 with a 16-byte tag needs 50 or more; with a 12-byte tag, 46 or more.
- **Never let the library split a frame.** ble-manager's `writeWithoutResponse(…, maxByteSize = 20, queueSleepTime = 10)` cuts anything longer than `maxByteSize` into separate writes (`npm:react-native-ble-manager@13.0.2/dist/esm/index.d.ts:82`; `npm:react-native-ble-manager@13.0.2/ios/SwiftBleManager.swift:1034-1056`).
  - A 40-byte V2 frame sent with the default arrives as two writes, and the lamp drops it.
  - Pass `maxByteSize` equal to the frame length: 20, 36 or 40.
  - This corrects `raw/rn.md` §5.3, which says to keep 20 (§6.12, row 19).
- H8076: **[likely]** no MTU problem on a current iPhone.

### 6.8 Connection lifecycle, pacing and keep-alive

#### 6.8.1 What the sources do

| Source | Hold and release | Keep-alive |
|---|---|---|
| teh-hippo | idle timeout of 1.5 s or 3 s per profile (`teh-hippo/cc/const.py:256-258`); `DISCONNECT_DELAY = 15` (`teh-hippo/cc/coordinator.py:155`) | a power query every 5 s; disconnect when no notification came for 20 s (`teh-hippo/cc/coordinator.py:155-158,5501-5566`) |
| lasswellt | released after 120 s idle (`lasswellt/custom_components/govee/api/ble.py:124-128`) | none (`GPR:1467-1469`) |
| homebridge | one connection per command: write, wait 100 ms, disconnect (`homebridge/lib/connection/ble.js:319-337`) | none |
| damient | hold at least `write_drain_ms` after the last write (`damient/docs/protocol/ble.md:116-120`) | none documented |
| egold (H6004, Govee app behaviour) | the bulb "hangs up an idle link after roughly 15 s, and **only a write resets that timer**" (`egold/Products/H6004.md:165-168`) | the app sends `aa 01` "about every 2 s" (`egold/Products/H6004.md:156-163`) |
| dreamsync | "Govee BLE devices disconnect after ~2-4 seconds of inactivity" (`dreamsync/src/dreamsync/output/govee_ble.py:116-120`) | `aa 01` every 2 s (`dreamsync/src/dreamsync/output/govee_ble.py:483-496`) |

#### 6.8.2 Measured limits (siblings, not the H8076)

| Measure | Value | Source |
|---|---|---|
| Read round trip | 63 ms over BLE against 16 ms over LAN (H61A0); 49 ms (H6008, `A5` probe) | `damient/devices/H61A0.yaml:301`; `damient/devices/H6008.yaml:157` |
| Sustained writes | 130 per second held; transport budget 100 per second | `damient/devices/H61A0.yaml:302-303` |
| Burst failure | about 100 frames in one burst stall the firmware for about 20 s | `damient/devices/H61A0.yaml:305-306`; `damient/docs/protocol/ble.md:436-438` |
| Drain before a disconnect | 50 ms (10 ms loses the frame, 25 ms carries it); 25 ms on the H6008 `A5` channel | `damient/devices/H61A0.yaml:304,490-494`; `damient/devices/H6008.yaml:163-165` |
| Provisioning pace | 300 ms between `A1 11` frames; 25 ms failed | `damient/docs/protocol/ble.md:422-425`; `damient/tests/fixtures/ble-captures/H6008/provision.txt:33-34` |
| Upload ack wait | 2 s | `teh-hippo/cc/coordinator.py:152` |
| Reply wait | 0.5 s ("normally arrive within 100 ms") | `teh-hippo/cc/const.py:260-261` |

#### 6.8.3 The app's lifecycle

**[likely]**; tune it on the lamp (§10.3 B7).

1. **Scan** (§6.2.3). Stop scanning before connecting.
2. **Connect** with a 10 s timeout, up to 3 attempts. Pick the peripheral by its stored UUID, else by name suffix.
3. **Discover** service `…1910`. Require `…2b11` and `…2b10`.
4. **Subscribe** to `…2b10` before any write (§6.3).
5. **Choose the link mode** (§6.4) and run the handshake (§6.5 or §6.6).
6. **Read identity and state**, waiting at most 500 ms for each reply (§3.5.11):
   - `aa 06` and `aa 07 03`, the versions (confirmed on the H6076: `teh-hippo/kaitai/speculative/h6076_status_reply.ksy:15-16`);
   - `aa 01`, `aa 04`, `aa 05`, `aa a5 01`, `aa a5 02`, the state;
   - optionally `aa 14`, the Wi-Fi MAC for binding (answered by the H6008: `damient/devices/H6008.yaml:240-242`), and `aa 0f`, the segment count. Both are **[unknown]** on the H8076.
7. **Ready.**
   - One serial write queue, never parallel.
   - Normal control: at most 20-30 writes per second, well under the 100 per second budget.
   - Animation: `maxFps` is 4. A frame with 7 distinct colours costs 7 writes (§3.5.3), so 4 frames per second is 28 writes per second. dreamsync caps colour updates at 5 per second (`dreamsync/src/dreamsync/output/govee_ble.py:227`).
   - Wait for the ack or reply (at most 500 ms) before a frame that depends on it. After an A3 upload, wait for its ack (up to 2 s) before the play frame.
8. **Keep-alive.** While a control screen is open and nothing was written for 2 s, write `aa 01`, encrypted if the link is. It is a read with no effect, it doubles as state polling, and a write is what resets the H6004's idle timer (`egold/Products/H6004.md:165-168`). Never use the power-on frame (§3.5.12).
9. **Release** after 15-30 s without user activity, or at once when the app goes to the background. Wait at least 100 ms after the last write before disconnecting (homebridge waits 100 ms; damient's drain is 25-50 ms). Releasing lets the Govee app or another phone connect.
10. **On any disconnect:**
    - drop the session: seed, counters and keys;
    - expect the lamp to stay silent for a few seconds (`damient/docs/protocol/ble.md:45-47`);
    - reconnect lazily on the next command, with a full handshake.

#### 6.8.4 Binding check after connecting

- **V2:** compare the SKU and MAC from the handshake reply with `DiscoveredLamp.device` (§6.6).
- **V1 or plaintext:** read `aa 14` (Wi-Fi MAC). The name suffix should equal its last two bytes as a 16-bit value plus one, carry included (§6.2.1). Whether the H8076 answers `aa 14` is **[unknown]**.
- **Neither works:** bind by the name suffix alone, with the 16-bit rule of §6.2.1, and show "matched by name" in Studio.

### 6.9 Wi-Fi (re)provisioning (BLE only)

**What it is for:** moving the lamp to a new router or password without Govee Home. Only BLE can do it (`damient/docs/protocol/ble.md:362-431`). H8076: **[likely]**. Joining a *different* network was shown on the H6008, not on the H6022 (`damient/devices/H6022.yaml:442-446`; `damient/devices/H6008.yaml:244-252`).

**The payload** (`damient/docs/protocol/ble.md:379-403`):

```
[len_ssid][ssid UTF-8][len_pwd][pwd UTF-8][runMode][tz_h][iotVer][tz_min]          then optionally
[len_api_hi][len_api_lo][api URL UTF-8]                                             then, if aa ab said so,
[hidden flag]
```

- An empty password is the single byte `00`. `runMode` and `iotVer` are `0` in production. `tz_h` and `tz_min` are separate bytes, hours and minutes (`damient/docs/protocol/ble.md:391-394`).
- The API block is sent when `aa ab` answers with a type: type 2 means `https://device.govee.com`, type 1 means `http://app.govee.com` (`damient/docs/protocol/ble.md:396-397`).
- `aa ab` answers a second byte, the hidden-network flag. A device that answers `1` takes one more byte at the end of the payload: `1` for a hidden network, `0` for a visible one. With no API block, that byte is the third of `00 00 <flag>`. "Nobody provisioned a hidden network" (`damient/docs/protocol/ble.md:399-403`).
- The transfer cuts the payload into 16-byte pieces inside `A1 11` frames. The frame layouts and damient's worked example (SSID `Test`, password `abc`, UTC+2) are in §3.5.13.

**The procedure:**

1. Connect and run the link handshake (§6.8.3, steps 1-5). On an encoded lamp the transfer runs inside the V1 link (`damient/tests/fixtures/ble-captures/H6008/provision.txt:6-8`).
2. Read `aa ab` for the API type and the hidden-network flag (§3.5.11).
3. Write `33 17 01` to wake the Wi-Fi module, then wait 3 s. "Step 1 is not optional. A transfer sent on its own left the unit off the network" (`damient/docs/protocol/ble.md:370-377`).
4. Write the `A1 11` start frame, the data frames and the end frame, **300 ms apart**. 25 ms between frames failed, and the unit stayed off the network (`damient/docs/protocol/ble.md:422-425`; `damient/tests/fixtures/ble-captures/H6008/provision.txt:33-34`).
5. Write `33 17 00` to release the module.
6. Wait for `A1 11 <status>` on notify. It comes once, after the end frame; `00` means accepted (`damient/docs/protocol/ble.md:427-431`). It does **not** prove that the lamp joined the network.
7. Confirm with a LAN scan (§2.3.4) until the lamp answers, then store its new IP. Giving up after one minute and telling the user is an app choice, not a measured value.

**Security.** The password travels in the clear on a plaintext link, and under the public V1 key on an encoded one: "anything within Bluetooth range during provisioning sees the network password" (`damient/docs/protocol/ble.md:364-365`). Provision at home, and only when needed.

### 6.10 What BLE adds, pairing and security

| Capability | BLE | LAN | H8076 |
|---|---|---|---|
| Works with no Wi-Fi, router or internet | yes: "the device does not need to be on the network" (`damient/docs/protocol/ble.md:6-8`) | no | [likely] |
| Wi-Fi (re)provisioning | yes, only here (§6.9) | no | [likely] |
| Real state reads: segments, mode, versions | yes (§3.5.11) | `devStatus` only: power, brightness, colour, Kelvin (§2.4.4) | [likely] for `aa 01`, `04`, `05`, `06`, `07 03`, `a3`, `a5` |
| Per-write acknowledgement | `33 <cmd> <status>`, which proves receipt only | none | [likely] |
| Segment brightness, `33 05 15 02` | carried per zone and by mask on siblings (`damient/docs/compatibility.md:105-107,125-126`) | never probed (`damient/docs/protocol/lan.md:308-315`) | BLE [likely]; LAN [unknown] |
| Discovery without knowing the IP | yes, by name; but BLE does not reveal the IP | the /24 sweep (§2.3.4) | [likely] |
| Several controllers at once | no: one central, and it locks out the Govee app | yes | |
| Range | one room (*platform knowledge*) | the whole home | |
| Latency | 50-60 ms per read; at most 100 writes per second; bursts stall the firmware | about 16 ms per read | |
| Fast streaming | none (`A5` is [unknown], §5.5) | `ptReal`; `razer` [unknown] (§5) | |
| Set-up per session | connect, discover and handshake: about 1-3 s (*estimate*) | none | |

**Pairing and bonding: none** (**[likely]**).

- No light source pairs or bonds; every implementation connects and writes at once: `teh-hippo/cc/coordinator.py:1430-1501`; `lasswellt/custom_components/govee/api/ble.py:501-561`; `homebridge/lib/connection/ble.js:258-337`; `damient/packages/rust/src/ble/link.rs:57-110`.
- lasswellt's overview table labels BLE authentication "Pairing" (`GPR:45`), but its code pairs nothing. Trust the code.
- *Platform knowledge:* iOS shows a pairing dialog only when a characteristic demands encryption or authentication at the ATT level. Nothing here suggests one.
- App-level keys exist only on some non-light devices. The H5080 plug gets a per-device key from `aa b1` while its button is held, and presents it with `33 b2 <key>` on every connection (`egold/Products/H5080.md:56-70,116-135`). **[unlikely]** on the H8076.
- A marker read refused with "Not permitted" is an ATT error, not a pairing request. Treat it as "no marker evidence" (§6.4).

**Security for the owner.**

- V1 is "unauthenticated" with global keys (`teh-hippo/cc/govee_encryption/__init__.py:3-4`). Anyone in radio range who knows them can drive the lamp, and can read the Wi-Fi password during provisioning.
- damient: "an SDK that ships it lets anyone who reads the code drive any device of this generation in range" (`damient/docs/protocol/ble.md:699-700`).
- Shipping the constants in this private, sideloaded app adds no exposure: they are already public in four repositories.

### 6.11 Reference codec (TypeScript)

Proposed `src/lib/govee/bleLink.ts`. It is pure, with no React Native imports (`app:CLAUDE.md`), uses `@noble/ciphers@2.4.0` (`ecb`, `ctr`, `gcm` from `@noble/ciphers/aes.js`: `npm:@noble/ciphers@2.4.0/aes.d.ts:49,79,153`) and `frame()` from §3.1. It has not been run; the vectors in §6.5 and §6.6 are its test (§9.11).

```ts
import { ctr, ecb, gcm } from '@noble/ciphers/aes.js';
import { frame } from './packets';

export const SERVICE = '00010203-0405-0607-0809-0a0b0c0d1910';
export const WRITE   = '00010203-0405-0607-0809-0a0b0c0d2b11';
export const NOTIFY  = '00010203-0405-0607-0809-0a0b0c0d2b10';
export const MARKER  = '00010203-0405-0607-0809-0a0b0c0d2b12';

const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map((b) => parseInt(b, 16)));
export const KEY_V1_BASE   = hex('4d616b696e674c696665536d61727465'); // "MakingLifeSmarte"
export const KEY_HANDSHAKE = hex('fc03783c7c42cb83e202a1643648aff6');
export const KEY_DEVICE    = hex('ae028b630bae6ecc4bff1b249e22f955');

const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const be32 = (n: number) => Uint8Array.of(n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
export const xorOk = (f: Uint8Array) => f.length === 20 && f.reduce((a, b) => a ^ b, 0) === 0;

function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 0xff;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = new Uint8Array(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 0xff;
    j = (j + s[i]) & 0xff;
    [s[i], s[j]] = [s[j], s[i]];
    out[n] = data[n] ^ s[(s[i] + s[j]) & 0xff];
  }
  return out;
}

/** V1: AES-128-ECB on the whole 16-byte blocks, then RC4 restarted from the key on the tail. */
export function v1(data: Uint8Array, key: Uint8Array, encrypt: boolean): Uint8Array {
  const whole = data.length - (data.length % 16);
  const aes = ecb(key, { disablePadding: true });
  const blocks = data.subarray(0, whole);
  const head = whole === 0 ? new Uint8Array(0) : encrypt ? aes.encrypt(blocks) : aes.decrypt(blocks);
  return cat(head, rc4(key, data.subarray(whole)));
}
export const v1Handshake = (step: 1 | 2, noise17: Uint8Array) => v1(frame(0xe7, step, ...noise17), KEY_V1_BASE, true);
/** The session seed from a step-1 reply, or null. */
export function v1Seed(wire: Uint8Array): Uint8Array | null {
  const p = v1(wire, KEY_V1_BASE, false);
  return xorOk(p) && p[0] === 0xe7 && p[1] === 0x01 ? p.slice(2, 18) : null;
}

/** GCM open that also accepts a 12-byte tag: CTR-decrypt, re-seal, compare the tag prefix. */
function gcmOpen(key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, body: Uint8Array, tagLen: 12 | 16) {
  if (tagLen === 16) return gcm(key, nonce, aad).decrypt(body); // throws on a bad tag
  const ct = body.subarray(0, body.length - 12);
  const pt = ctr(key, cat(nonce, Uint8Array.of(0, 0, 0, 2))).decrypt(ct);
  const tag = gcm(key, nonce, aad).encrypt(pt).subarray(ct.length, ct.length + 12);
  let diff = 0;
  for (let i = 0; i < 12; i++) diff |= tag[i] ^ body[ct.length + i];
  if (diff) throw new Error('GCM tag mismatch');
  return pt;
}

export function v2Request(txIvKey: Uint8Array, nonce12: Uint8Array, tagLen: 12 | 16 = 16) {
  const header = cat(Uint8Array.of(0xe7, 0x11, 0x01), nonce12, Uint8Array.of(tagLen));
  return cat(header, gcm(KEY_HANDSHAKE, nonce12, header).encrypt(txIvKey).subarray(0, 8 + tagLen));
}
export function v2Reply(reply: Uint8Array, tagLen: 12 | 16 = 16) {
  if (reply[0] !== 0xe7 || reply[1] !== 0x11 || reply[2] !== 0x00) return null; // non-zero status: reject
  const pt = gcmOpen(KEY_HANDSHAKE, reply.subarray(3, 15), reply.subarray(0, 15), reply.subarray(15), tagLen);
  const devInfo = pt.slice(8, 19); // SKU (5 ASCII) | MAC reversed (6)
  const deviceKey = ecb(KEY_DEVICE, { disablePadding: true }).encrypt(cat(devInfo, new Uint8Array(5)));
  return { rxIvKey: pt.slice(0, 8), devInfo, deviceKey };
}
export function v2Seal(frame20: Uint8Array, ivKey: Uint8Array, deviceKey: Uint8Array, counter: number, tagLen: 12 | 16 = 16) {
  const c = be32(counter);
  return cat(c, gcm(deviceKey, cat(ivKey, c), c).encrypt(frame20).subarray(0, frame20.length + tagLen));
}
export function v2Open(wire: Uint8Array, ivKey: Uint8Array, deviceKey: Uint8Array, tagLen: 12 | 16 = 16) {
  const c = wire.subarray(0, 4);
  const counter = ((c[0] << 24) | (c[1] << 16) | (c[2] << 8) | c[3]) >>> 0;
  return { counter, frame: gcmOpen(deviceKey, cat(ivKey, c), c, wire.subarray(4), tagLen) };
}

/** Manufacturer data as iOS gives it, company-ID bytes included (manufacturerRawData). */
export function parseGoveeAdvert(raw: Uint8Array) {
  if (raw.length < 6 || raw[1] !== 0x88 || raw[2] !== 0xec) return null;
  return {
    encryptedOnly: (raw[0] & 0x40) !== 0, // counts even when the version is 0
    version: raw[0] & 0x0f,               // 0 = invalid record
    pactType: (raw[3] << 8) | raw[4],
    pactCode: raw[5],
  };
}
```

**Unit tests that must pass** (golden values from `test_vectors.json`):

- `v1(ble.v1.capture.step1.plain, KEY_V1_BASE, true)` equals `ble.v1.capture.step1.wire`; `v1Seed(ble.v1.capture.reply1.wire)` equals `ble.v1.capture.seed`; `v1(frame.power.off, seed, true)` equals `ble.v1.capture.poweroff.wire`.
- `v1(ble.v1.a5answer.wire, KEY_V1_BASE, false)` equals `ble.v1.a5answer.plain` (the 5-byte, RC4-only path).
- `v2Request(txivkey, nonce)` equals `ble.v2.tehhippo.request`; the H1270 `devInfo` gives `ble.v2.h1270.devicekey`.
- `v2Reply(ble.v2.h3001.reply, 12)` gives `ble.v2.h3001.rxivkey`, `.devinfo` and `.devicekey`; `v2Seal(ble.v2.h3001.cmd.plain, ble.v2.h3001.txivkey, deviceKey, 1, 12)` equals `ble.v2.h3001.cmd.wire`.
- `v2Open(ble.v2.demo.reply_from_lamp.ctr1, ble.v2.demo.rxivkey, ble.v2.demo.devicekey)` gives counter 1 and `frame.ack.power.off`.
- `parseGoveeAdvert` on the four `ble.adv.*` vectors gives the "Parsed" column of §6.2.2.

### 6.12 Conflicts and how they are settled

| # | Topic | Positions | Settled | Why |
|---|---|---|---|---|
| 1 | V2 tag length | 16: lasswellt, teh-hippo. 12: homebridge (§6.6) | declare 16, retry once with 12 | each side matches its own hardware or capture; byte 15 declares the length |
| 2 | First V2 phone counter | 1: lasswellt, homebridge, the H3001 capture. 2: teh-hippo (`teh-hippo/cc/govee_encryption/session.py:48`) | **1** | 1 is what the vendor app sent, and what works on the H1270; teh-hippo's 2 is tied to no capture |
| 3 | Does an absent `2b12` mean plaintext? | yes: lasswellt (`lasswellt/custom_components/govee/api/ble_crypto.py:152-154`). No: damient's encoded H6008 has none (`damient/devices/H6008.yaml:208-209`) | **no** | a hardware capture beats an inference |
| 4 | What the marker means | lasswellt: byte 1 = 2 means encrypted. teh-hippo: format byte and version byte | **teh-hippo** | lasswellt never handles V1, so a V1 lamp would get plaintext and fail silently |
| 5 | Subscribe before the V2 handshake? | homebridge: "we deliberately do NOT subscribe … Calling subscribeAsync() here makes the descriptor write hang and the light then drops the connection" (H3001 on noble, `homebridge/lib/connection/ble.js:355-362`). Everyone else subscribes, lasswellt on the V2 H1270 included (`lasswellt/custom_components/govee/api/ble_crypto.py:207`) | **subscribe**; if the descriptor write hangs for more than 2 s, carry on and watch whether notifications arrive | iOS delivers no notifications without a subscription (*platform knowledge*); the homebridge report is one device on one stack |
| 6 | Keep-alive frame | `aa 01` every 2 s (egold H6004 capture; dreamsync). `33 01 01` every second (`egold/Products/H6072.md:28`). None (lasswellt, homebridge). `aa 01` every 5 s (teh-hippo) | **`aa 01` every 2 s** while a control screen is open | a read has no effect; the H6072 page is low-trust (titled "H6199") and its frame would switch the lamp on |
| 7 | Idle timeout | about 15 s, reset only by writes (egold H6004, measured). "~2-4 seconds" (dreamsync, unmeasured) | **[unknown]** on the H8076 | a 2 s keep-alive satisfies both; measure it (§10.3 B7) |
| 8 | Write type | refused with response (H6004; damient). Accepted (H6005) | **without response, always** | it works everywhere |
| 9 | Name prefixes | 2 to 8 forms per source | **the union** | names are not exclusive |
| 10 | Manufacturer-ID filter | lasswellt matches only `0x8803` | **match `88 EC` at bytes 1-2** | the company ID contains the flags byte |
| 11 | Handshake timeout | 2 s (damient), 5 s (homebridge `homebridge/lib/utils/ble-protocol.js:82`; lasswellt `lasswellt/custom_components/govee/api/ble_crypto.py:175`), 6 s (teh-hippo) | **2 s per step**; one retry at 5 s when the mode is already known | replies arrive in 30-60 ms |
| 12 | Is provisioning plaintext? | "Plaintext. No encoding" (`damient/docs/protocol/ble.md:364`) against "over the encoded link" (`damient/devices/H6008.yaml:244`) | **both are true** | no extra layer protects the credentials; on an encoded lamp the V1 link, with its public key, wraps them |
| 13 | BLE "Pairing" | lasswellt's overview (`GPR:45`) against no pairing in any code | **the code** | |
| 14 | Origin of the name suffix | BLE address low bytes (homebridge); Wi-Fi MAC + 1 (damient); LAN identity low bytes (`damient/devices/H6022.yaml:386-388`) | **consistent**: BLE = Wi-Fi + 1 (`egold/Products/H6004.md:37`) | accept an exact match or a last byte off by one |
| 15 | Cloud id and BLE MAC | the last 6 octets (lasswellt) against "for some devices" (wez) | **[likely]**; verify | confirm with the V2 identity or `aa 14` |
| 16 | H6076: plaintext or V1? | a teh-hippo test with advertisement `0x8801` (`teh-hippo/tests/test_govee_encryption.py:1518-1546`) against the owner report of V1 (`:2071-2135`) | **both are possible** across units and firmware | the selector handles both |
| 17 | Beshelmek's service UUID | `…2b11` used as a service UUID | **ignore** | `2b11` is a characteristic |
| 18 | BLE library | `raw/ble.md` §13.1: react-native-ble-plx. `raw/rn.md` §5.1: react-native-ble-manager@13.0.2 | **react-native-ble-manager** | a New-Architecture TurboModule, published 2026-11-23, with the exact `writeWithoutResponse` the lamp needs; ble-plx 3.5.1 is an old-bridge module "Tested against Expo SDK 49" (`npm:react-native-ble-plx@3.5.1/README.md:50,76`) |
| 19 | `maxByteSize` | keep 20 (`raw/rn.md` §5.3) | **the frame length** (20, 36 or 40) | the default splits a 40-byte V2 frame into two writes (§6.7) |
| 20 | BLE `maxFps` | 5-10 (`raw/ble.md` §13.5); dreamsync 5 | **4** | a 7-colour frame is 7 writes; 4 fps is 28 writes per second, the top of the 20-30 range; bursts stall the firmware |

## 7. Cloud Platform API v2

The cloud is the third route (§1.2). It works only when the user has stored their own API key. It has seconds of latency, a budget of about 10 requests per minute per device, and no proof that the lamp acted. Its value is reach: it works away from home and when LAN Control is off.

The H8076's capability list in this section is the lamp's own, captured from the Platform API (`disforw/h8076.json:7-267`): **[confirmed]** for what the cloud accepts. What the lamp does with each accepted write is a separate question, answered per capability below.

The device list is the whole of discovery here: "there is no scan, and a device the account does not own is unreachable" (`damient/docs/protocol/cloud.md:42-44`).

### 7.1 Authentication and endpoints

| Item | Value | Source |
|---|---|---|
| API key | requested by the user in Govee Home: profile, settings, "Apply for API key" | `damient/docs/protocol/cloud.md:16-17` |
| Header | `Govee-API-Key: <key>`, plus `Content-Type: application/json` | `GPR:79-83`; `damient/docs/protocol/cloud.md:18` |
| Base URL | `https://openapi.api.govee.com/router/api/v1` | `GPR:81`; `damient/docs/protocol/cloud.md:19,36-40` |

| Method | Path | Body | Purpose | Source |
|---|---|---|---|---|
| GET | `/user/devices` | none | every device of the account, with its capability list | `GPR:89,251-300` |
| POST | `/device/state` | `{"requestId","payload":{"sku","device"}}` | current state (§7.4) | `GPR:90,351-416` |
| POST | `/device/control` | `{"requestId","payload":{"sku","device","capability":{…}}}` | one write (§7.3) | `GPR:91,95-112` |
| POST | `/device/scenes` | `{"requestId","payload":{"sku","device"}}` | the `lightScene` options (§4.5) | `GPR:92,529-582` |
| POST | `/device/diy-scenes` | `{"requestId","payload":{"sku","device"}}` | the user's Govee-app DIYs (§4.6.2) | `GPR:93,603-641` |

- **The key is optional.** "It is never required to use `lan` or `ble` mode, and the SDK must start fine without one" (`damient/docs/protocol/cloud.md:21-22`). Store it in `expo-secure-store` (§9.5). "The key is never logged and never written to the device cache" (`damient/docs/protocol/cloud.md:24-28`).
- **No push for this lamp.** Govee's official event push (`mqtts://mqtt.openapi.govee.com:8883`, the API key as user name and password) "carries ONLY edge-triggered `devices.capabilities.event` pushes" (`lasswellt/custom_components/govee/api/openapi_events.py:1-17`). The H8076 list has no event capability (`disforw/h8076.json:7-267`), so the app polls. **[confirmed]**

### 7.2 Envelopes, responses and errors

**Request.** Every POST carries:

```json
{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>","capability":{"type":"<type>","instance":"<instance>","value":<value>}}}
```

- `requestId`: a fresh UUID per request; Fefedu uses `crypto.randomUUID()` (`Fefedu/server/cloud.js:107-119`). The answer echoes it, but "Nothing correlates on it here: one request gets one answer on the same connection" (`damient/docs/protocol/cloud.md:74-75`).
- `sku`: `H8076`, exactly as the device list gives it (`disforw/h8076.json:3`).
- `device`: the 8-octet id from the device list, for example `AA:BB:CC:DD:EE:FF:00:82` (redacted, `disforw/h8076.json:4`). The LAN scan reports the same id format, so the app links a cloud device to a LAN lamp by comparing the normalised hex (§2.3.2). **[likely]**
- `/device/state`, `/device/scenes` and `/device/diy-scenes` take the same body without `capability`.

**Device list answer** (`GET /user/devices`; a real H601F answer, `GPR:259-300`):

```json
{"code":200,"message":"success","data":[{"sku":"H601F","device":"03:9C:DC:06:75:4B:10:7C","deviceName":"Master F Left","type":"devices.types.light","capabilities":[{"type":"devices.capabilities.on_off","instance":"powerSwitch","parameters":{"dataType":"ENUM","options":[{"name":"on","value":1},{"name":"off","value":0}]}}]}]}
```

(One capability shown; the H8076's full list is in §7.3.) Keep entries whose `sku` is `H8076` (or an alias, §8.1). Groups have numeric ids and only `powerSwitch`, and `/device/state` answers 400 for them (`GPR:5205`): skip them.

**The two answers have different shapes.** `GPR:114-143` is only a generic template; the real answers differ.

**Control answer** (`/device/control`): a top-level singular `capability` with `state: {"status":"success"}` and the echoed `value` (`GPR:440-451,515-525`; `wez/src/platform_api.rs:595-613`):

```json
{"requestId":"<uuid>","msg":"success","code":200,"capability":{"type":"devices.capabilities.on_off","instance":"powerSwitch","state":{"status":"success"},"value":1}}
```

**State answer** (`/device/state`): `payload.capabilities[].state.value` (`GPR:366-412`):

```json
{"requestId":"<uuid>","code":200,"msg":"success","payload":{"sku":"H8076","device":"<device id>","capabilities":[{"type":"devices.capabilities.on_off","instance":"powerSwitch","state":{"value":1}}]}}
```

For a write, check `code` and `capability.state.status`. Never parse a control answer as state.

**Errors.** Check the HTTP status first, then the JSON `code`:

| Answer | Meaning | App mapping | Source |
|---|---|---|---|
| HTTP 401, often an empty body | invalid API key; every write fails until the key is replaced | `LampError('auth')` | `lasswellt/custom_components/govee/api/client.py:441`; `GPR:5195` |
| HTTP 429 | over the limit. `Retry-After` is seconds or an HTTP date; lasswellt caps it at 3600 s | `LampError('rate_limited')`; pause the device queue | `damient/docs/protocol/cloud.md:108-109`; `lasswellt/custom_components/govee/api/client.py:75-78,86-100,444` |
| HTTP 400, `devices not support this instance` | the instance is not in this device's list; "That refusal is explicit, so it is evidence" | `LampError('unsupported')` | `damient/docs/protocol/cloud.md:83-87` |
| HTTP 400, message containing `not exist` | unknown device (expected for groups) | `LampError('not_configured')` | `lasswellt/custom_components/govee/api/client.py:462-468`; `GPR:227` |
| HTTP 400 or JSON code, message containing `offline` | the lamp is offline in the cloud | `LampError('unreachable')` | `lasswellt/custom_components/govee/api/client.py:110-112,469,483` |
| HTTP 200 with JSON `code` 401 | auth failure reported inside a 200 | `LampError('auth')` | `lasswellt/custom_components/govee/api/client.py:479-481` |
| HTTP 200 with a JSON `code` other than 200 and a message containing `offline` | offline, inside a 200 | `LampError('unreachable')` | `lasswellt/custom_components/govee/api/client.py:482-483` |
| HTTP 200 with any other JSON `code` other than 200, for example `Parameter value out of range` | refused inside a 200 | `LampError('unsupported')` | `lasswellt/custom_components/govee/api/client.py:478-485`; `GPR:5189` |
| network error, no answer | | `LampError('timeout')` or `'unreachable'` | |

The message is in `msg` or in `message`; read both (`lasswellt/custom_components/govee/api/client.py:464`).

### 7.3 Capability bodies (the H8076 list)

| `instance` | `type` (prefix `devices.capabilities.`) | `value` | Declared range | Source | Effect on the H8076 |
|---|---|---|---|---|---|
| `powerSwitch` | `on_off` | `1` on, `0` off | ENUM | `disforw/h8076.json:8-24` | [confirmed] list; [likely] effect |
| `brightness` | `range` | integer percent | 1-100 | `disforw/h8076.json:42-54` | [likely] |
| `colorRgb` | `color_setting` | one integer, `(R << 16) + (G << 8) + B`; red = 16711680 (`GPR:187`) | 0-16777215 | `disforw/h8076.json:121-132` | [likely] |
| `colorTemperatureK` | `color_setting` | integer Kelvin | declared 2000-9000; **send 2200-6500** (§8.2) | `disforw/h8076.json:133-144` | [likely]; bounds [unknown] |
| `segmentedColorRgb` | `segment_color_setting` | `{"segment":[0,…,6],"rgb":<int>}`: one colour for 1-7 segments | `size` 1-7; `elementRange` 0-14 | `disforw/h8076.json:88-120` | [likely] |
| `segmentedBrightness` | `segment_color_setting` | `{"segment":[…],"brightness":0-100}` | as above | `disforw/h8076.json:55-87` | [likely] |
| `gradientToggle` | `toggle` | `1` / `0` | ENUM | `disforw/h8076.json:25-41` | [likely] (§3.5.7) |
| `lightScene` | `dynamic_scene` | `{"id":<n>,"paramId":<n>}`, the option value from `/device/scenes` | options empty in the device list | `disforw/h8076.json:145-152` | [likely] (§4.5) |
| `diyScene` | `dynamic_scene` | integer from `/device/diy-scenes` | options empty in the device list | `disforw/h8076.json:229-236` | [confirmed] exists (§4.6.2) |
| `snapshot` | `dynamic_scene` | integer from the device list's own options, e.g. `{"name":"br red","value":2952134}` | ENUM | `disforw/h8076.json:237-249` | [confirmed] exists (§4.7) |
| `musicMode` | `music_setting` | `{"musicMode":1-6,"sensitivity":0-100,"autoColor":0/1,"rgb":<int>}`; the last two optional | Energic 1, Rhythm 2, Bounce 3, Hopping 4, Strike 5, Vibrate 6 | `disforw/h8076.json:153-228` | exists [confirmed]; effect [unknown] (§4.8.6) |
| `dreamViewToggle` | `toggle` | `1` / `0` | ENUM | `disforw/h8076.json:250-266` | exists [confirmed]; effect [unknown] (§5.1) |

**Full examples:**

```json
{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>","capability":{"type":"devices.capabilities.on_off","instance":"powerSwitch","value":1}}}
{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>","capability":{"type":"devices.capabilities.range","instance":"brightness","value":50}}}
{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>","capability":{"type":"devices.capabilities.color_setting","instance":"colorRgb","value":16711680}}}
{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>","capability":{"type":"devices.capabilities.color_setting","instance":"colorTemperatureK","value":2700}}}
{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>","capability":{"type":"devices.capabilities.segment_color_setting","instance":"segmentedColorRgb","value":{"segment":[0,1,2],"rgb":255}}}}
{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>","capability":{"type":"devices.capabilities.segment_color_setting","instance":"segmentedBrightness","value":{"segment":[3,4,5,6],"brightness":40}}}}
{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>","capability":{"type":"devices.capabilities.toggle","instance":"gradientToggle","value":1}}}
{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>","capability":{"type":"devices.capabilities.music_setting","instance":"musicMode","value":{"musicMode":2,"sensitivity":60,"autoColor":1}}}}
```

Each line is one request body. Shapes: `GPR:159-220` (power, brightness, colour, Kelvin, segment colour, scene); `raw/scenes.md` §6.1 (music); `damient/docs/protocol/cloud.md:121-131` (segment brightness is "The same capability, under a second instance").

**Rules for the values:**

- **Segments 0-6 only ([likely]).** The H8076's own `size.max` is 7 (`disforw/h8076.json:63-71`) and the H6076's is 7 too, but `size.max` is defined as the "max array length per command", and the same paragraph lists models where it is not the physical count (`H7076`, `H7075`, `H1A42` need overrides) (`GPR:5201`). `elementRange` 0-14 is generic. UNVERIFIED - test on the real lamp: §10.4 C9 probes indices 7-13; keep 0-6 until then. The cloud answers `success` even for "phantom segment indices" (`GPR:5197`), so a wrong index fails silently.
- **One colour per `segmentedColorRgb` call.** Seven distinct colours cost seven calls, 42 s at the throttle of §7.5. Group segments by colour, and do not animate through the cloud (`damient/docs/protocol/cloud.md:141-142`: "There is no segment stream").
- **A declared range is the API's, not the lamp's.** "The device can apply narrower bounds and clamp in silence, and the call still answers `success`" (`damient/docs/protocol/cloud.md:89-92`). damient's H6008 declares 2000-9000 K and applies 2700-6500 K (`damient/devices/H6008.yaml:194-197`).
- **Brightness 0 is not a value.** The range starts at 1. Turn the lamp off with `powerSwitch`.
- **Music modes are per model.** Option sets "differ per model and are not contiguous … Never assume `0` or `1` exists" (`GPR:5202`). The H8076 counts 1-6; the H6076 counts 0-12 (`GPR:3219`). Read the options from the device list; never hard-code them across models.
- **Send `lightScene` as the object.** Fefedu sends an integer (`Fefedu/server/cloud.js:224-235`); the real answer and four other clients use the object (§4.5).
- **A capability in the state answer is not proof that control writes it** (`damient/docs/protocol/cloud.md:77-81`). The device list is what counts.

### 7.4 State

```json
{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>"}}
```

`POST /device/state` answers a list of capabilities, each with `state.value` (`GPR:351-416`). A real H601F answer, abridged:

```json
{"requestId":"state-001","msg":"success","code":200,"payload":{"sku":"H601F","device":"03:9C:DC:06:75:4B:10:7C","capabilities":[
 {"type":"devices.capabilities.online","instance":"online","state":{"value":true}},
 {"type":"devices.capabilities.on_off","instance":"powerSwitch","state":{"value":0}},
 {"type":"devices.capabilities.range","instance":"brightness","state":{"value":20}},
 {"type":"devices.capabilities.color_setting","instance":"colorRgb","state":{"value":0}},
 {"type":"devices.capabilities.color_setting","instance":"colorTemperatureK","state":{"value":0}},
 {"type":"devices.capabilities.segment_color_setting","instance":"segmentedColorRgb","state":{"value":""}},
 {"type":"devices.capabilities.dynamic_scene","instance":"lightScene","state":{"value":""}}]}}
```

**What reads back on the H6076 twin** (`GPR:3229`; **[likely]** the same on the H8076):

| Real value | Empty string `""` |
|---|---|
| `online`, `powerSwitch`, `brightness`, `colorRgb`, `colorTemperatureK` | `diyScene`, `dreamViewToggle`, `gradientToggle`, `lightScene`, `musicMode`, `segmentedBrightness`, `segmentedColorRgb`, `snapshot` |

- So the cloud cannot report segments, scenes, music or the gradient. The app keeps those as its own state (§9.12).
- A colour write clears the white temperature and the other way round; a device holds one of the two, and "A zero temperature means color mode" (`damient/docs/protocol/state.md:20-26`). The cloud reported a real `colorTemperatureK` (2700) for an H6076 (`lasswellt/docs/device-catalog.md:853`).
- `online: false` means the cloud has lost the lamp. Show it, and stop sending writes for that lamp.
- **When to read.** When the screen opens, and then at most once a minute while it stays visible. State reads count against the same budget as writes (§7.5).

### 7.5 Rate limits and the throttle

**What the sources say:**

| Limit | Source | Status |
|---|---|---|
| 10 requests a minute **per device** | Govee's documentation, as quoted by damient (`damient/docs/protocol/cloud.md:99-102`) | documented; "Neither was confirmed against a live account here" |
| 10,000 requests a day per account | `damient/docs/protocol/cloud.md:101`; `GPR:149` | documented; no daily counter is ever returned, so count locally |
| 100 requests a minute per account, in `X-RateLimit-Limit` / `-Remaining` / `-Reset` headers | lasswellt: "every submitted diagnostic shows 100" (`GPR:145-157`) | observed by lasswellt; damient saw "Quota headers returned: none" (`damient/docs/protocol/cloud.md:103-106`) |

The two observations are not contradictory: the headers may appear only on some answers or some accounts. **Budget for the stricter figure.**

**The app's throttle:**

1. **One request per 6 s per device.** That is exactly 10 a minute. State reads count.
2. **Coalesce.** Keep only the newest pending value per instance. A brightness slider sends its final value, not every tick: "do not relay a brightness slider on every tick" (`damient/docs/protocol/cloud.md:111-112`).
3. **Fail rather than queue forever.** "A command that must wait longer than `max_wait` fails rather than sit in a queue nobody can see" (`damient/docs/protocol/cloud.md:113-115`). Lamp Studio uses `max_wait` = 15 s, and rejects with `LampError('rate_limited')`.
4. **Order.** Power first, then the newest user action. Drop a pending state read when a write is waiting.
5. **Back off on 429.** Pause the device queue for `Retry-After` (at most 3600 s, as lasswellt caps it), or 60 s when the header is missing.
6. **Read the headers when present.** If `X-RateLimit-Remaining` reaches 0, pause until `X-RateLimit-Reset`, which comes either as an epoch time or as seconds to wait (`lasswellt/custom_components/govee/api/client.py:376-397`).
7. **Count the day.** Keep a local daily count; stop at 10,000 per account.

`maxFps` for the cloud transport is about 0.1, and `frameStreaming` is false (§9.10).

### 7.6 What a cloud answer means

- **`success` means accepted, not applied.** "This API answers `success` for a capability it accepts, and acceptance is not application" (`damient/docs/protocol/cloud.md:79-81`). lasswellt: Govee "answered `200 success` to everything, including commands the device then ignored … A `success` body is not evidence the device acted" (`GPR:5197`).
- **damient sends no state read after a write:** "The answer is the verification … A second request would spend the quota to learn what the first one already said" (`damient/docs/protocol/cloud.md:117-119`). That holds for acceptance only. Lamp Studio therefore keeps optimistic state after a `success` (§9.12) and re-reads state on the next screen open, not after every write.
- **`musicMode` may reach the lamp as nothing.** On the H6022 and H612F, "an accepted `musicMode` reaches the H6022/H612F as a zeroed `33 05 01` frame" (`GPR:5189`). **[unknown]** for the H8076; §10.4 tests it.
- **Out-of-range values come back inside HTTP 200.** The H6022 answered `Parameter value out of range` for an undeclared music mode (`GPR:5189`). Always read the JSON `code`.

### 7.7 Outside the Platform API

| Channel | What it carries | Needs | Use in Lamp Studio |
|---|---|---|---|
| Scene library `GET https://app2.govee.com/appsku/v1/light-effect-libraries?sku=H8076` | scene parameters for the A3 uploads | nothing but the `AppVersion` header (`damient/docs/protocol/cloud.md:186-200`) | **yes**, §4.3 |
| AWS IoT MQTT (`aqm3wd1qlc3dy-ats.iot.us-east-1.amazonaws.com:8883`) | the Govee app's own channel: the LAN JSON commands and `ptReal` frames, published to a `GD/` device topic; state pushes on a `GA/` account topic (`GPR:686-760,912-935`) | the account e-mail and password, an e-mailed verification code on some logins since March 2026 (the login answers `{"status":454}`; `GPR:1028-1031`), then client certificates (`GPR:702-725`) | **no**: it needs the user's Govee password. [likely] it works for the H8076 (`raw/scenes.md` §3.4) |
| Account endpoints on `app2.govee.com` (`/bff-app/v1/exec-plat/home` for Tap-to-Run export, `groups-diys`) | the exact frames of the user's DIYs and snapshots | an account token (§4.6.4) | **not in phase 1** |
| Official event push `mqtt.openapi.govee.com` | `devices.capabilities.event` only | the API key | **no**: the H8076 has no events (§7.1) |

The frames §3 describes travel inside the AWS IoT channel as `ptReal`, which is why the same 20-byte frames appear in lasswellt's captures (`GPR:954-964`).

### 7.8 Conflicts and how they are settled

| Topic | Positions | Settled | Why |
|---|---|---|---|
| Rate limit | 10 a minute per device and 10,000 a day (Govee docs, via damient) against 100 a minute per account in headers (lasswellt) | **1 request per 6 s per device**; honour headers and `Retry-After` when present | the stricter figure is safe under both; each side reports what it saw |
| Quota headers | present (lasswellt) against "none" (damient, live probe) | **optional**: read them if present, never require them | both observations are real |
| `lightScene` value | object (real answer, lasswellt, wez, goveelife, Beshelmek) against integer (Fefedu) | **object** | a real answer beats one client |
| Kelvin range | 2000-9000 declared (`disforw/h8076.json:138-142`) against 2200-6500 on the twin (`GPR:3215`) and a 2200 K white LED (`raw/device.md` §6) | **send 2200-6500** | a declared range is the API's (`damient/docs/protocol/cloud.md:89-92`) |
| Segment count | `elementRange` 0-14 against `size.max` 7 | **7** | `size.max` tracks the physical count (`GPR:5201`) |
| Read state after a write? | no: "The answer is the verification" (damient) against "success is not evidence" (lasswellt) | **no read after each write**; optimistic state; read on screen open | both are true: the answer proves acceptance only |
| Music route | cloud first (`raw/scenes.md` §6.6) against LAN first | **LAN `0f` first** (§4.8.6) | no key, no latency; the cloud's effect on this lamp is itself unverified |

## 8. H8076 profile and capability matrix

This section fixes the lamp's numbers and lists every feature with its verdict. The numbers feed `docs/research/h8076_profile.json` and the app's `H8076_PROFILE` (§8.6). The long-form evidence is `raw/device.md`.

### 8.1 Identity and hardware

**Names** (**[confirmed]**, high):

| Name | Where | Source |
|---|---|---|
| `H8076`, type `devices.types.light` | Govee Platform API v2, the SKU the lamp reports | `disforw/h8076.json:3,6` |
| "Govee Floor Lamp (H8076A)", "listed, not verified" | Govee's official LAN list | `damient/docs/lan-supported-devices.md:310`; `damient/devices/listed/govee-lan.yaml:289` |
| "H8076 RGBICW Floor Lamp Lite" | user manual | [web] |
| "Govee Floor Lamp Basic": Matter 1.2, Extended Color Light, hardware 4.01.00, certified 2025-01-16; the listing names H6076A as the other certified version of the design | Matter listing | [web] |
| H8076 in the plain RGB light list | homebridge | `homebridge/lib/utils/constants.js:631` |
| H8076 and H8076A with basic capabilities, no segments configured | Galorhallen | `Galorhallen/pkg/light_capabilities.py:546-547` |

- **SKU matching.** The lamp reports `H8076`; the "A" is the retail name. Accept both, as the app does (`app:src/lib/govee/profile.ts:14,32-36`). Which one the LAN scan reply carries is **[unknown]** (§10.2 L1).
- **Scene library lookups use `H8076`.** Galorhallen found no scenes under `H8076A` (`Galorhallen/pkg/data/model_scenes.json:353`).
- **`deviceName` is not product data.** The H8076 fixture's name is "Smart Sensor" (`disforw/h8076.json:5`): a user label.

**The H6076 twin** (**[likely]**, medium-high). Treat the H8076 as a hardware revision of the H6076 with the same command, status and scene grammars.

| Evidence | Source |
|---|---|
| The same firmware scene set `c7c91e18`, shared with no other SKU | `Galorhallen/pkg/data/model_scenes.json:67,143,352` |
| The same cloud shape: segments `size` 1-7 with `elementRange` 0-14, brightness 1-100, only `gradientToggle` and `dreamViewToggle` as toggles | `disforw/h8076.json:25-41,63-71,96-104,250-266`; `disforw/h6076.json:19-29,45,56,119-129` |
| The same family name in Govee's LAN list | `damient/docs/lan-supported-devices.md:130,310` |
| The Matter listing names H6076A as a version of the H8076 design | [web] |
| Govee re-SKUs floor lamps the same way elsewhere: H8072 = H6072, H807C = H607C, each pair with one scene set | `Galorhallen/pkg/data/model_scenes.json:141,147,351,354` |

| Difference | H8076 | H6076 |
|---|---|---|
| Cloud Kelvin declaration | 2000-9000 (`disforw/h8076.json:138-142`) | 2200-6500 (`disforw/h6076.json:74`) |
| Cloud music list | 6 modes, ids 1-6 (`disforw/h8076.json:162-187`) | 13 modes, ids 0-12 (`disforw/h6076.json:88-102`) |
| Hardware version | 4.01.00 [web] | 3.05.00 on teh-hippo's reporter unit (`teh-hippo/tests/test_govee_encryption.py:2096`) |

Firmware behaviour that teh-hippo pins to H6076 software versions may differ on hardware 4.x. Log the versions from every scan reply (§2.3.2).

**Hardware:**

| Item | Value | H8076 | Source |
|---|---|---|---|
| Light engine | RGBICW: RGB IC LEDs plus **one warm-white channel rated 2200 K**; no cool-white channel | [likely], medium | manual: "Colors: RGB and Warm White, Color Temperature: 2200K" [web] |
| Light sources | **one bar**; no zone or light-source switches | [confirmed], high | only two toggles in the capability list (`disforw/h8076.json:25-41,250-266`); compare H607C `pillarLightToggle` / `baseLightToggle` (`lasswellt/docs/device-catalog.md:875-878`) |
| Segments and ICs | 7 segments of 2 ICs, 14 ICs | [likely], high | §8.2 |
| Output, power | 1000 lm; 24 V DC 1 A | [confirmed] | manual [web] |
| Control box | press: power; long press: steps through 6 brightness levels | [confirmed] | manual [web] |
| Radios | Wi-Fi 2.4 GHz only; Bluetooth LE | [confirmed] | manual [web] |
| LAN API | on Govee's list; the user must turn on "LAN Control" in Govee Home | [confirmed] (listed); [likely] (works) | `damient/docs/lan-supported-devices.md:310`; `damient/docs/protocol/lan.md:26-29` |
| Microphone | implied by `musicMode` with a sensitivity field | [likely] | `disforw/h8076.json:153-228`; "The device listens on its own microphone" (`damient/docs/protocol/cloud.md:150-152`) |
| Matter | certified, Matter over Wi-Fi | [confirmed] [web] | not used by Lamp Studio |

### 8.2 The numbers the app uses

| Field | Value | H8076 | Confidence | Settled by |
|---|---|---|---|---|
| Segments | **7** | [likely] | high | §10.2 L8; §10.3 B8 |
| Segment order | index 0 at the **bottom** | [unknown] | low | §10.2 L9 |
| Whole-lamp mask | `7f 00` (u16 little-endian, bit i = segment i) | [likely] | medium | §10.2 L8 |
| ICs | 14 | [likely] | high | §10.2 L14 (razer zones) |
| Master brightness | 1-100 % | [confirmed] | high | n/a |
| Segment level | 0-100 %, multiplies with master, survives power cycles | [likely] | medium | §10.2 L12 |
| Kelvin, sent | **2200-6500 K** | [unknown] bounds | medium | §10.2 L5 |
| Kelvin, cloud declaration | 2000-9000 K, precision 1 | [confirmed] as declared | high | n/a |
| White LED | 2200 K, warm | [likely] | medium | §10.2 L5 |
| Music modes | 6, cloud ids 1-6, frame bytes `00 04 08 02 06 07` | [confirmed] modes; bytes [likely] / [unknown] | medium / low | §10.2 L15 |
| Music sensitivity | cloud 0-100; frame 0-99 | [likely] | medium | §10.2 L15 |
| Night light | firmware scene 2 | [confirmed] code | high | §10.2 L13 |

#### 8.2.1 Segments

**Count: 7, not 15** (**[likely]**, high).

- **For 7:**
  - the cloud's per-request array size: `segmentedBrightness` and `segmentedColorRgb` both have `size` max 7 (`disforw/h8076.json:63-66,96-99`);
  - lasswellt: "`elementRange` is `0–14` on almost every RGBIC model regardless of how many segments it has, while `size.max` varies per model and tracks the physical count" (`GPR:5201`); and for the H6076, "the count is clamped to 7" (`GPR:3230`);
  - wez derives the count from `size` because "the data reported by Govee can be bogus" (`wez/src/platform_api.rs:707-736`);
  - teh-hippo's H6076: 14 ICs, 7 segments, groups of 4 (`teh-hippo/cc/const.py:1411-1413`), pinned by a test with mask `0x007F` (`teh-hippo/tests/test_const.py:945-946`);
  - Galorhallen gives the H6076 7 segments (`Galorhallen/pkg/light_capabilities.py:325-327`).
- **For 15:** only `elementRange` 0-14 (`disforw/h8076.json:68-71`), which is generic, and the app's docs, which read it as a count (§8.6).
- **Why 7 wins.** A non-default `size.max` is deliberate. The cloud's 15 is its lazy default: on the H60B0 it says 15 (`disforw/tests/fixtures/device_responses/h60b0_2026-01-03.json:48`) where teh-hippo models 9 (`teh-hippo/cc/const.py:2107`).

**ICs.** Govee's H6076 page advertises "14 Segmented Color Controls" [web]. DIY painted effects address the 14 ICs: teh-hippo sizes painted content by `physical_ic_count` (`teh-hippo/cc/effect_catalogue.py:192`; `teh-hippo/cc/effect_catalogue_models.py:542-544`), which is 14 for the H6076 (`teh-hippo/cc/const.py:1411`); `razer`, if it works, may reach 14 zones (§5.3).

**Order: [unknown], default bottom-to-top.** No source states which end of an H6076 or H8076 holds segment 0. Siblings put zone 0 at the power entry: the H6022 lamp "at the base" (`damient/devices/H6022.yaml:259`), the H61A0 rope "at the controller" (`damient/devices/H61A0.yaml:287-289`), the H60B2 floor lamp "bottom first" (`homebridge/lib/device/light-h60b2.test.js:9-11`). damient warns not to carry the answer between units (`damient/docs/protocol/cloud.md:138-140`). Keep `segmentOrder: 'bottom-to-top'` (`app:src/lib/govee/profile.ts:17`) and run the two-frame test (§3.6, `seq.order_test`; §10.2 L9).

**Masks.** The table is in §3.3. Bits 7-14 are **[unknown]**: send only bits 0-6.

**Read-back** of segment colours and levels exists only over BLE (`aa a5 01`, `aa a5 02`; §3.5.11). LAN and cloud cannot read segments (§2.4.4, §7.4).

#### 8.2.2 Brightness

- **Master:** 1-100 % (`disforw/h8076.json:42-54`). Keep it at 1 or more and use power for off: what 0 does is **[unknown]**. The H6022 renders its minimum at 0 (`damient/devices/H6022.yaml:288-289`); the H607C turns off (`teh-hippo/cc/const.py:3341`).
- **Per segment:** 0-100 % (`disforw/h8076.json:78-82`). It "compounds with master brightness" (`teh-hippo/cc/const.py:1360-1363`), and on other units a whole-device brightness write, a colour write and a power cycle all keep it (`damient/docs/protocol/state.md:37-48`). So after dimming zones, restore 100 % with `vec frame.segbright.pct100.all7` (§3.5.5) and keep the levels in the app's state (§9.12).
- **Hardware button:** 6 steps on a long press [web]. Changes made there are seen only by a read (§9.12).

#### 8.2.3 Colour temperature and white

**Send 2200-6500 K.** The cloud's 2000-9000 K (`disforw/h8076.json:138-142`) is the least trustworthy number:

| Source | Range | Kind | Source lines |
|---|---|---|---|
| H8076 cloud | 2000-9000 | declaration | `disforw/h8076.json:138-142` |
| H6076 cloud | 2200-6500 | declaration | `disforw/h6076.json:74` |
| teh-hippo, H6076 | 2200-6500 on pact 1/1, else 2700-6500 | model with tests | `teh-hippo/cc/const.py:5146-5148`; `teh-hippo/tests/test_const.py:1006-1024` |
| Galorhallen, H6076 | 2700-6500, "range confirmed in the Govee app" | user check | `Galorhallen/pkg/light_capabilities.py:325-327` |
| Galorhallen, H8076 | 2000-9000 | fallback default, not a measurement | `Galorhallen/pkg/light_capabilities.py:14,546` |
| H8076 manual | white LED 2200 K | vendor spec | [web] |
| H6008 (other SKU) | declares 2000-9000, applies 2700-6500, and the cloud answered "success" for both bounds | measured precedent | `damient/devices/H6008.yaml:194-197` |

- **Clamp in the app.** Expect no error for an out-of-range value: LAN never acknowledges a write (§2.1), and on the H6008 the cloud answered "success" for both out-of-range bounds (`damient/devices/H6008.yaml:194-197`).
- **Calibrate** with damient's anchor method (`damient/devices/H6022.yaml:292-297`): anchor at 4000 K, request a bound, read back; a clamp reads as the bound, a refusal reads as the anchor (§10.2 L5).
- **The floor may be 2700 K** on units whose pact is not 1/1 (`teh-hippo/cc/const.py:5146-5148`). If L5 shows 2700, set `kelvin.min` to 2700 for that unit.

**How white is made** (**[likely]**, medium):

- The firmware renders white itself from the Kelvin value and ignores the companion RGB, on the H6076: "The lamp shows its own warm white rather than the companion colour" (`teh-hippo/cc/const.py:758-760`, set for the H6076 at `:1409`; hardware observation in `teh-hippo/tests/test_h617a_segment_kelvin.py:504-508`).
- damient found the opposite on other families: "the kelvin value alone leaves the strip dark" (`damient/docs/protocol/ble.md:183-186`).
- **So send `FF FF FF` + Kelvin + table companion** (§3.5.4), which works under both behaviours.
- The warm end is the 2200 K LED. Cooler whites must mix in RGB; the mix is **[unknown]**.
- **White Light (scene 99)** is probably the pure warm-white LED (§4.1).
- **Colour and white exclude each other** (`damient/docs/protocol/state.md:20-26`), and the H6076's BLE status does not echo Kelvin (`teh-hippo/tests/test_coordinator_queries.py:731-741`). The app must remember whether it last sent white (§9.12).
- **White on some segments only: [unknown]** (§3.5.4; §10.2 L16). teh-hippo does not model per-segment Kelvin for the H6076 (`teh-hippo/tests/test_const.py:944`). Fallback: paint those segments with the companion RGB.

#### 8.2.4 Music modes

| Cloud mode | Cloud id | Frame byte (`packetCode`) | Confidence | Frame |
|---|---|---|---|---|
| Energic | 1 | `00` | medium | `vec frame.music.energic.auto.s99` |
| Rhythm | 2 | `04` | medium | `vec frame.music.rhythm_dynamic.auto.s99` |
| Bounce | 3 | `08` | medium | `vec frame.music.bounce.auto.s99` |
| Hopping | 4 | `02` | medium | `vec frame.music.hopping.auto.s99` |
| Strike | 5 | `06` | low | `vec frame.music.strike.auto.s99` |
| Vibrate | 6 | `07` | low | `vec frame.music.vibrate.auto.s99` |

The modes are the lamp's own (`disforw/h8076.json:162-187`). The pairing with bytes and its evidence are in §4.8.2; the field mapping is in §4.8.3. Label Strike and Vibrate "experimental" until §10.2 L15 confirms them.

#### 8.2.5 Scenes, night light and settings

- **9 firmware scenes, [confirmed]** codes: 2, 22, 35, 36, 38, 40, 41, 50, 99 (§4.1).
- **101 library scenes, [likely]**: the H6076 library (§4.2).
- **Night light** is scene 2; there is no night-light toggle (`disforw/h8076.json:7-267`).
- **Gradient** is the firmware's zone-blending register, `33 a3` (§3.5.7). Turn it off for crisp 7-segment art and on for smooth washes; it wraps from segment 6 back to 0 (`damient/docs/protocol/ble.md:245-258`).
- **Timers, sleep and wake** almost certainly exist in the firmware: the H6076 pushes `aa11`, `aa12` and `aa23` blocks (`lasswellt/docs/device-catalog.md:857`). Their layouts are **[unknown]** (§9.8).
- **Not present** (**[unlikely]**, medium): power-on behaviour and low blue light (§8.4).

### 8.3 `h8076_profile.json`

`docs/research/h8076_profile.json` is the machine-readable form of this section. `synth_vectors.py` writes it; do not edit it by hand.

**Top-level fields:**

| Field | Value | Meaning | Spec |
|---|---|---|---|
| `sku`, `aliases` | `H8076`, `["H8076A"]` | SKU matching | §8.1 |
| `segments`, `segmentOrder` | 7, `bottom-to-top` | addressable segments; position of index 0 | §8.2.1 |
| `brightness` | 1-100 | master brightness | §8.2.2 |
| `segmentBrightness` | 0-100 | per-segment level | §8.2.2 |
| `kelvin` | 2200-6500 | what the app sends | §8.2.3 |
| `kelvinCloudDeclared` | 2000-9000 | what the cloud declares; never sent | §8.2.3 |
| `whiteLedKelvin` | 2200 | the warm-white LED | §8.2.3 |
| `icCount` | 14 | LEDs behind the segments (painted DIY, `razer`) | §8.2.1 |
| `segmentMaskAll` | `7f00` | whole-lamp mask (u16 LE): bytes 12-13 in `33 05 15 01` colour/white frames, bytes 5-6 in `33 05 15 02` segment-brightness frames | §3.3 |
| `musicSensitivityFrameMax` | 99 | clamp for the frame's sensitivity byte | §4.8.3 |
| `musicModes[]` | `{name, id, packetCode}` | cloud id and frame byte per mode | §8.2.4 |
| `transports` | per-transport limits (below) | | |
| `features` | 41 entries (below) | | §8.4 |
| `sceneCodes[]` | 113 entries (below) | | §4 |
| `unverifiedOnDevice[]` | 11 names (below) | items still waiting for the lamp | §10 |

**`transports`:**

| Key | Value | Source |
|---|---|---|
| `autoOrder` | `lan, ble, cloud, demo` | §1.2 |
| `autoOrderUntilBleShips` | `lan, cloud, demo` (today's `AUTO_ORDER`, `app:src/lib/lamp/connection.ts:28`) | §1.2 |
| `lan.maxFps`, `lan.maxFpsRazer` | 10; 20 once `razer` is confirmed (the H6022 held 33 zones at 20 Hz, `damient/devices/H6022.yaml:262-273`) | §5.3, §5.4 |
| `lan.datagramGapMs`, `lan.ptRealGapMs` | 20; 50 | §2.5 |
| `lan.maxFramesPerPtReal` | 12 for app content | §2.4.6 |
| `ble.maxFps`, `ble.maxWritesPerSecond` | 4; 30 | §6.8.3 |
| `ble.keepAliveMs`, `ble.idleReleaseMs` | 2000; 20000 (inside the 15-30 s window) | §6.8.3 |
| `ble.replyTimeoutMs`, `ble.handshakeStepTimeoutMs` | 500; 2000 | §6.4, §6.8.3 |
| `ble.provisionGapMs` | 300 | §6.9 |
| `cloud.maxFps` | about 0.1 | §7.5 |
| `cloud.minIntervalMs`, `cloud.maxWaitMs`, `cloud.dailyLimit` | 6000; 15000; 10000 | §7.5 |
| `demo.maxFps` | 30 (`app:src/lib/govee/demo.ts:22`) | §9.10 |

**`features`.** One entry per row of the matrix in §8.4: `{supported, transport[], confidence}`.

- `supported` is one of the four tags: `confirmed`, `likely`, `unknown`, `unlikely`.
- `transport` lists the routes **in priority order**. `lan:<cmd>` is a LAN command (`turn`, `brightness`, `colorwc`, `devStatus`, `status`, `scan`, `ptReal`, `razer`); `ble` is a GATT write; `cloud:<instance>` is a Platform API capability instance, or `cloud:state`. An empty list means the app has no route. The three transport flags `lanControl`, `lanPtReal` and `cloudControl` use the same grammar: their lists name the commands that prove the transport (`lanControl`: `lan:turn`, `lan:brightness`, `lan:colorwc`, `lan:devStatus`; `cloudControl`: `cloud:powerSwitch`, `cloud:state`), and `lanUnicastDiscovery` uses `lan:scan` sent to one address.
- `confidence` rates the command reference: `high`, `medium` or `low`.
- The lamp service uses the list as in §1.4: the first route the active transport carries wins; a `lan:razer` route counts only when `razerStreaming` is `confirmed` or `likely`, and a `lan:ptReal` route only when `lanPtReal` is `confirmed` or `likely`.

**`sceneCodes[]`.** 113 entries: 9 `firmware` ([confirmed], high), 101 `library` ([likely], medium) and 3 `legacy` ([unknown], low).

| Field | Meaning |
|---|---|
| `code` | the u16 for `33 05 04 <lo> <hi>` |
| `name`, `kind` | display name; `firmware`, `library` or `legacy` |
| `sceneType` | 0 = no parameter; 2 = A3 type 2 upload before the play frame (§3.5.10) |
| `a3Frames` | A3 frames in the upload; 0 for firmware scenes, 12 at most (New Years, which makes 13 frames with the play frame, §4.2) |
| `h8076`, `confidence` | the tag and confidence for this scene |
| `cloud` | `{id, paramId, source}` for cloud `lightScene`. `source` is `H6076 library ids` on all 111 entries that have one: the H8076's own ids are **[unknown]** (§4.5) |
| `variant` | `A` or `B` for two-variant scenes: Rainbow (22, 10188) and Karst Cave (2451, 13501) |

The parameters themselves are in `docs/research/h8076_scenes.json`, keyed by code (§4.2).

**`unverifiedOnDevice[]`** names what only the lamp can settle, with the test that settles it:

| Item | Test |
|---|---|
| `segments`, `segmentOrder` | §10.2 L8, L9; §10.3 B8 |
| `kelvin`, `whiteRendering` | §10.2 L5 |
| `icCount`, `razerStreaming` | §10.2 L14 |
| `lanPtReal` | §10.2 L2a (and L10) |
| `bleLinkMode`, `bleName` | §10.3 B1-B5 |
| `musicPacketCodes` | §10.2 L15 |
| `libraryScenes` | §10.1 (library `GET`); §10.2 L13 |

**Keeping it current.** When a test settles an item: change the value in `synth_vectors.py` (the profile dictionary and, if it changes a frame, the vectors), re-run it and `render_protocol.py`, remove the item from `unverifiedOnDevice`, and copy the value into `app:src/lib/govee/profile.ts`.

### 8.4 Capability matrix

One row per `features` key. "Command" names the vectors (all in `test_vectors.json`) or the body. "Test" is the §10 step that settles the verdict.

| `features` key | What | H8076 | Conf. | Evidence | Command | Spec | Test |
|---|---|---|---|---|---|---|---|
| `power` | on, off | [confirmed] | high | `disforw/h8076.json:9-23` | `vec lan.datagram.turn.on`; `vec frame.power.on` | §2.4.1, §3.5.1 | L2 |
| `brightness` | master 1-100 % | [confirmed] | high | `disforw/h8076.json:42-54` | `vec lan.datagram.brightness.50`; `vec frame.brightness.pct50` | §2.4.2, §3.5.2 | L2, L17 |
| `colorRgb` | whole-lamp colour | [confirmed] | high | `disforw/h8076.json:121-132` | `vec lan.datagram.colorwc.red`; `vec frame.color.red.all7` | §2.4.3, §3.5.3 | L6 |
| `colorTemperature` | whole-lamp white | [confirmed]; bounds [unknown] | medium | `disforw/h8076.json:133-144` | `vec lan.datagram.colorwc.white4000`; `vec frame.white.k2700.all7` | §2.4.3, §3.5.4 | L5 |
| `segmentColor` | colour per segment (7) | [confirmed] | medium | `disforw/h8076.json:88-120` | one frame per colour, e.g. `vec frame.color.red.seg0` | §3.5.3 | L8, L9 |
| `segmentBrightness` | level per segment | [confirmed]; LAN path [unknown] | medium | `disforw/h8076.json:55-87`; H6076 vector `teh-hippo/tests/test_light_commands.py:176` | `vec frame.segbright.pct30.seg4-6` | §3.5.5 | L12 |
| `segmentLevelsAll` | 7 levels in one frame | [unknown] | low | no H6076 source | `vec frame.seglevels.ramp7` | §3.5.6 | L12 |
| `segmentWhite` | white on some segments | [unknown] | low | `teh-hippo/tests/test_const.py:944` | `vec frame.white.k4000.seg0-2` | §3.5.4 | L16 |
| `gradient` | zone blending | [confirmed] (cloud); frame [likely] | medium | `disforw/h8076.json:25-41`; `teh-hippo/cc/const.py:1423` | `vec frame.gradient.on`; `vec frame.gradient.off` | §3.5.7 | L11 |
| `firmwareScenes` | 9 built-in scenes | [confirmed] | high | `Galorhallen/pkg/data/model_scenes.json:67,352` | `vec frame.scene.rainbow.22` and the other eight | §4.1 | L13 |
| `libraryScenes` | 101 parameterised scenes | [likely]; encoder [confirmed] on the H6076 | medium | `teh-hippo/cc/scene_catalogues/H6076.json:13-122`; H6076 Tap-to-Run capture `homebridge/lib/utils/ttr-rule.test.js:27-46` | A3 upload + play, e.g. `vec lan.datagram.ptReal.study_2461` | §4.2 | §10.1; L13 |
| `customLayeredEffects` | app-made layered effects (scene 402) | [likely] | medium | §4.4; Govee app on the H6076, `homebridge/lib/utils/ttr-rule.test.js:48-57,72-82` | `vec a3.custom.study_ff4000_402.1of3`: 3 frames, the last plays scene 402 (`vec frame.scene.layered.402`) | §4.4 | L13 |
| `nightLight` | night light | [confirmed] (scene 2) | high | `Galorhallen/pkg/data/model_scenes.json:67`; `egold/Products/H6072.md:38` | `vec frame.scene.night_light.2` | §4.1 | L13 |
| `diyCloud` | Govee-app DIYs | [confirmed] | medium | `disforw/h8076.json:229-236` | cloud `diyScene` with an id from `/device/diy-scenes` | §4.6.2 | C3 |
| `diyLocalFlat` | app-made flat DIY | [likely] | low | §4.6.3 | `vec a3.diy.breathe.1of3`: 3 frames, the last is `vec frame.diy.flat.24` | §4.6.3 | L13 |
| `diyLocalPainted` | app-made painted DIY (14 ICs) | [unknown] | low | §4.6.3 | `vec frame.diy.painted.800` | §4.6.3 | L13 |
| `snapshotsCloud` | Govee-app snapshots | [confirmed] | high | `disforw/h8076.json:237-249` | cloud `snapshot` with the option's value | §4.7 | C1 |
| `musicDeviceMic` | 6 modes on the lamp's microphone | [confirmed]; bytes medium / low | medium | `disforw/h8076.json:153-228` | `vec frame.music.energic.auto.s99` (§8.2.4) | §4.8 | L15, C4 |
| `musicCompanionModes` | 6 newer modes (A3 type `41`) | [unknown] | low | §4.8.4 | `vec a3.music.torch.1of3`: 3 frames, the last is the selector `vec frame.music.torch.selector.s99` | §4.8.4 | L15 |
| `musicPhoneMic` | the app listens, the lamp follows | [likely]; phone side [confirmed] | medium | `raw/rn.md` §6 | colour frames (§5.4) | §5.6 | L15 |
| `animation` | app programs | [likely] | medium | `damient/devices/H6022.yaml:491-497` | `vec lan.datagram.ptReal.rainbow7` | §5.4 | L14, L18 |
| `razerStreaming` | LAN streaming channel | [unknown] | low | works on H6022, H61A0; nothing on H6008 (`damient/devices/H6008.yaml:183-187`) | `vec razer.arm`; `vec razer.b0.zones7_rainbow` | §5.2, §5.3 | L14 |
| `hostColourA5` | BLE `A5` colour channel | [unknown] | low | §5.5 | `vec a5.probe`; `vec a5.color.red` | §5.5 | B6 |
| `dreamViewToggle` | cloud DreamView session | [confirmed] exists; effect [unknown] | low | `disforw/h8076.json:250-266` | cloud `dreamViewToggle` 0 or 1 | §5.1 | C7 |
| `stateBasic` | read power, brightness, colour, Kelvin | [likely] | medium | `GPR:3229` | `vec lan.datagram.devStatus`; `vec frame.read.power` | §2.4.4, §7.4 | L2, C2 |
| `stateSegmentsAndMode` | read segments, levels, mode, scene | [likely] | medium | `teh-hippo/kaitai/speculative/h6076_status_reply.ksy:37,49-53` | `vec frame.read.segments_page1`; `vec frame.read.mode` | §3.5.11 | B8 |
| `firmwareVersions` | software and hardware versions | [likely] | medium | `teh-hippo/tests/test_govee_encryption.py:2095-2098` | LAN scan reply; `vec frame.read.firmware`; `vec frame.read.hardware` | §2.3.2, §3.5.11 | L1, B8 |
| `razerArmedRead` | `razer` armed flag | [unknown] | low | `damient/docs/protocol/lan.md:204-209` | `vec lan.datagram.status` | §2.4.5 | L7 |
| `timers` | on-device timers | [likely] exist; protocol [unknown] | low | `lasswellt/docs/device-catalog.md:857` | read only: `vec frame.read.timers_all` | §9.8 | B8 |
| `sleepWake` | sleep and wake-up | [likely] exist; protocol [unknown] | low | `lasswellt/docs/device-catalog.md:857` | read only: `vec frame.read.sleep`; `vec frame.read.wake` | §9.8 | B8 |
| `powerOnBehaviour` | power-on state setting | [unlikely] | medium | no `aa41` in the H6076 pushes (`lasswellt/docs/device-catalog.md:857`), against the H607C (`:884`); teh-hippo sets it for the H607C (`teh-hippo/cc/const.py:3383`), not the H6076 (`:1383-1436`) | none | n/a | none |
| `lowBlueLight` | low blue light | [unlikely] | medium | present on the H6072 (`lasswellt/docs/device-catalog.md:828`), absent on the H6076 (`:857`) | none | n/a | none |
| `wifiProvisioning` | move the lamp to a new network | [likely] | medium | `damient/docs/protocol/ble.md:362-431` | `vec frame.provision.wifi_on`, `A1 11` frames, `vec frame.provision.wifi_off` | §3.5.13, §6.9 | B8 (optional) |
| `lanControl` | LAN API | [confirmed] (Govee's list) | high | `damient/docs/lan-supported-devices.md:310` | §2 | §2 | L1, L2 |
| `lanPtReal` | the lamp executes `ptReal` over LAN (gate for every `lan:ptReal` route) | [unknown]: [likely] supported, unconfirmed on H6076/H8076 hardware | medium | the H6008 ignores it (`damient/devices/H6008.yaml:264-270`); H6022/H61A0 accept it | `vec frame.color.green.all7` alone after `turn` 0/1 | §1.4, §2.4.6 | L2a |
| `lanUnicastDiscovery` | scan by unicast | [likely] | medium | §2.3.3 | `vec lan.datagram.scan` | §2.3 | L1 |
| `bleControl` | control over BLE | [likely] | medium | §6.1 | §6 | §6 | B1-B5 |
| `bleEncryptionV1` | V1 link | [likely] | medium | the H6076 "negotiated V1" (`teh-hippo/tests/test_govee_encryption.py:2071-2072`) | `vec ble.v1.det.step1.wire` | §6.5 | B4 |
| `bleEncryptionV2` | V2 link | [unknown] | low | H1270 and H3001 only (§6.1) | `vec ble.v2.demo.request` | §6.6 | B5 |
| `cloudControl` | Platform API v2 | [confirmed] | high | `disforw/h8076.json:7-267` | §7.3 | §7 | C1 |
| `matter` | Matter over Wi-Fi | [confirmed] certified [web] | medium | Matter listing [web] | not used | §8.1 | none |

**Also [unlikely]**, so not in the feature list: zone or light-source switches (`33 30`, `33 33`, `33 36`; §3.4), the H6072's 66-IC layout, and lasswellt's power-cycle night light (§4.1).

### 8.5 Siblings: what transfers

| SKU | What it is | Shape | Borrow for the H8076 | Do not borrow | Source |
|---|---|---|---|---|---|
| **H6076** | Floor Lamp Basic, the twin | 7 segments / 14 ICs; cloud 2200-6500 K; 13 cloud music modes | everything: grammar, segment model, scene library, BLE V1 | its 13-mode cloud list (the H8076 lists 6) | `teh-hippo/cc/const.py:1383-1436`; `disforw/h6076.json:45,74,88-102` |
| H6072 / H8072 | Lyra corner lamp, RGBICWW | 8 segments / 66 ICs; reads back real Kelvin; low blue light | the night-light frame capture (`egold/Products/H6072.md:38`); the six-mode cloud list shape | 2000-9000 K, low blue light, its own grammar `H6072` | `teh-hippo/cc/const.py:1457,1491-1499,1544-1545`; `lasswellt/docs/device-catalog.md:812-828` |
| H607C / H807C | Floor Lamp 2: pole + base | 13 modelled segments; power-on setting; Music DreamView sync centre | what a richer `dreamViewToggle` device does (§5.1) | its zone toggles, power-on, DreamView grammar | `teh-hippo/cc/const.py:3344-3348,3378-3396`; `lasswellt/docs/device-catalog.md:866-884` |
| H601F | ceiling downlight | 6 ring segments + main light = 7 | nothing: its 7 is a coincidence | "main = segment 6" | `lasswellt/docs/device-catalog.md:594-612`; `homebridge/lib/utils/constants.js:903-919` |
| H60B0 | uplighter floor lamp | cloud says 15, modelled 9 | proof that the cloud's 15 is a default | its light toggles | `disforw/tests/fixtures/device_responses/h60b0_2026-01-03.json:48`; `teh-hippo/cc/const.py:2107` |
| H6022 | table lamp, damient's measured unit | V1; `razer` 12 zones at 25 Hz | methods: LAN timing, Kelvin anchor, `razer` changepoint sweep | its numbers | `damient/devices/H6022.yaml:262-273,292-297,366-371,385-391` |
| H61A0 | rope light, measured | plaintext BLE; `razer` works | LAN and BLE timing methods | its plaintext link | `damient/devices/H61A0.yaml:301-306,328-334` |
| H6008 | bulb, measured | V1, flag raised by a firmware update; `razer` paints nothing | the warning that the cloud Kelvin declaration and `razer` support can both be false | its bulb-only behaviour | `damient/devices/H6008.yaml:183-187,194-197,216-218` |

### 8.6 Changes the app needs

These are the app files that encode the old 15-segment, 2000-9000 K picture. This research does not edit app files; the list is for the implementing task.

#### 8.6.1 Profile and types

| File:line | Now | Change to |
|---|---|---|
| `app:src/lib/govee/profile.ts:4-7` | "15 segments (indexes 0-14) … 2000-9000 K" | "7 segments (14 ICs), 1-100 %, 2200-6500 K (the cloud declares 2000-9000)", citing PROTOCOL.md §8 |
| `app:src/lib/govee/profile.ts:16` | `segments: 15` | `segments: 7` |
| `app:src/lib/govee/profile.ts:19` | `kelvin: { min: 2000, max: 9000 }` | `kelvin: { min: 2200, max: 6500 }` |
| `app:src/lib/govee/profile.ts:20-27` | `{ id, name }` | add `packetCode` (§8.2.4) |
| `app:src/lib/govee/types.ts:15-19` | `MusicModeInfo { id; name }` | add optional `packetCode?: number`, the `33 05 0f` mode byte; absent means cloud only |
| `app:src/lib/govee/types.ts:25` | "(H8076: 15)" | "(H8076: 7)" |
| `app:src/lib/govee/types.ts:72-85` | no per-segment level | add `segmentLevels: (number \| null)[] \| null` to `LampState`, so levels can be restored and snapshotted (§9.12) |
| `app:src/lib/govee/types.ts:149-160` | no permission code | add `'permission_denied'` to `LampError` codes for Local Network, Bluetooth and microphone refusals; the UI then says what to allow (§9.2) |

Adding optional fields keeps every current user compiling; `ARCHITECTURE.md` asks to update every user when a shape changes (`app:docs/ARCHITECTURE.md:46`).

#### 8.6.2 Other source files

| File:line | Now | Change to |
|---|---|---|
| `app:src/lib/lamp/actions.ts:22` | white `'2000 (warm) - 9000 (cool)'` | build the text from the profile: `2200 (warm) - 6500 (cool)` |
| `app:src/lib/lamp/actions.ts:27` | "Up to 15 entries" | "Up to 7 entries", from `profile.segments` |
| `app:src/lib/lamp/actions.ts:31` | "Segment indexes 0-14" | "0-6", from the profile |
| `app:src/lib/ai/prompt.ts:4` | comment "15 segments … 2000-9000 K" | the new values; the prompt body already reads the profile (`app:src/lib/ai/prompt.ts:49-52`) |
| `app:src/lib/ai/prompt.ts:68` | "real white from separate white LEDs: {min} K … to {max} K" | keep, but the LED is warm only: cooler whites are mixed by the firmware (§8.2.3) |
| `app:src/lib/engine/program.ts:15` | "14 the TOP (H8076 has 15 segments)" | "6 the top (H8076 has 7 segments)" |
| `app:src/components/lamp/LampPreview.tsx:10` | "(H8076: 15 segments)" | "(H8076: 7 segments)" |
| `app:src/lib/govee/scenes.ts:16-26` | 9 hand-written firmware scenes | generate from `sceneCodes` (§9.6) |

#### 8.6.3 Docs and tests

| File:line | Change |
|---|---|
| `app:docs/ARCHITECTURE.md:4` | "RGBICW: 7 segments (14 ICs) + warm-white LEDs" |
| `app:docs/ARCHITECTURE.md:51` | "(7 segments, 1-100 %, 2200-6500 K, 6 music modes)" |
| `app:docs/ARCHITECTURE.md:192,195` | "lamp preview (7 segments)", "paint 7 segments" |
| `app:docs/ARCHITECTURE.md:198` | no DreamView switch (§5.1); show "Streaming" only once `razerStreaming` is confirmed (§5.3) |
| `app:docs/ARCHITECTURE.md:216-217` | "every effect renders `profile.segments` (7) valid colors" |
| `app:docs/ARCHITECTURE.md:244` | `AUTO_ORDER` becomes `['lan','ble','cloud','demo']` when BLE ships (§1.2) |
| `app:docs/ARCHITECTURE.md:15-16` | add `NSMicrophoneUsageDescription` when phone-microphone sync ships (§9.9) |
| `app:src/lib/ai/prompt.test.ts:61-63` | expects "15 segments" and 2000 / 9000 K: update |
| `app:src/lib/engine/player.test.ts:231-233`, `app:src/lib/lamp/service.test.ts:417-432` | profile-driven counts of 15: update to 7 |

Tests that pass a segment count explicitly (for example `app:src/components/color/geometry.test.ts:92-104`) can stay: they test generic code.

#### 8.6.4 Recommended `H8076_PROFILE`

```ts
// src/lib/govee/profile.ts
/**
 * Govee H8076 / H8076A floor lamp ("Floor Lamp Lite / Basic"): RGBICW, one bar.
 * Source: docs/research/PROTOCOL.md §8 and docs/research/h8076_profile.json.
 * Items marked * are not yet measured on the lamp (PROTOCOL.md §10).
 */
export const H8076_PROFILE: LampProfile = {
  sku: 'H8076',
  aliases: ['H8076A'],
  displayName: 'Govee Floor Lamp',
  segments: 7,                       // cloud size.max 7; 14 ICs behind them
  segmentOrder: 'bottom-to-top',     // * convention only (§10.2 L9)
  brightness: { min: 1, max: 100 },
  kelvin: { min: 2200, max: 6500 },  // * calibrate (§10.2 L5); the cloud declares 2000-9000
  musicModes: [
    { id: 1, name: 'Energic', packetCode: 0x00 },
    { id: 2, name: 'Rhythm', packetCode: 0x04 },
    { id: 3, name: 'Bounce', packetCode: 0x08 },
    { id: 4, name: 'Hopping', packetCode: 0x02 },
    { id: 5, name: 'Strike', packetCode: 0x06 },   // * low confidence
    { id: 6, name: 'Vibrate', packetCode: 0x07 },  // * low confidence
  ],
};
```

## 9. Phone implementation notes (React Native / Expo)

How the protocol maps onto Lamp Studio's code: Expo SDK 58, React Native 0.88, TypeScript strict, iOS sideloaded with a free Apple ID (`app:CLAUDE.md:6-7`). The platform evidence and package versions are in `raw/rn.md`. Platform rules here are **[confirmed]** unless marked; lamp behaviour keeps the tags of the earlier sections.

### 9.1 Modules and packages

**Code layout.** Pure modules have no React Native imports, so they run under jest in Node (`app:CLAUDE.md:10`; `app:docs/ARCHITECTURE.md:43-44`).

| Module | Pure | What it holds | Spec |
|---|---|---|---|
| `src/lib/govee/packets.ts` | yes | `frame`, `segMask`, one builder per frame type, `a3Upload`, `ptRealJson`, `razer`, `a5`, its own base64 | §3, §4, §5 |
| `src/lib/govee/bleLink.ts` | yes | plaintext / V1 / V2 link codec, advert parser | §6.11 |
| `src/lib/govee/lanClient.ts` | yes, with the socket injected | send queue, pacing, reply matching, verification | §2, §9.3 |
| `src/lib/govee/cloudClient.ts` | yes, with `fetch` injected | requests, error mapping, throttle | §7, §9.5 |
| `src/lib/govee/sceneCatalog.ts` | yes | scene list built from the profile data | §9.6 |
| `src/lib/govee/discovery.ts` | no | `discoverLamps`, `probeLamp`, `isLanAvailable` (the contract exists: `app:src/lib/govee/discovery.ts:11-32`) | §2.3.4 |
| `src/lib/govee/lan.ts`, `ble.ts`, `cloud.ts` | no | the three `LampTransport`s | §9.3-§9.5 |
| `src/lib/govee/register.ts` | no | registers their factories (`app:docs/ARCHITECTURE.md:106-108`) | §1.2 |
| `modules/govee-udp/` | native | the UDP socket | §9.2 |
| `src/lib/audio/bands.ts` | yes | window, FFT, band energies, gain, mapping to a `Frame` | §9.7 |

**Packages** (exact versions in `raw/rn.md` §14; install with `EXPO_OFFLINE=1 npx expo install <pkg>` in the sandbox, `app:CLAUDE.md:9`):

| When | Package | Why |
|---|---|---|
| LAN phase | local module `modules/govee-udp` (`npx create-expo-module@58.0.5 --local`), `expo-dev-client@58.0.22` | UDP needs native code and a development build; Expo Go cannot load it |
| music sync | `expo-audio@58.0.12` | `useAudioStream` |
| schedules | `expo-notifications@58.1.10` | local notifications only |
| BLE phase | `react-native-ble-manager@13.0.2`, `@noble/ciphers@2.4.0` | GATT; AES for V1 and V2 |
| already installed | `expo-network`, `expo-secure-store`, `expo-keep-awake` | phone IP; keys; screen on while playing |

`app:docs/ARCHITECTURE.md:20` asks for no dependencies without need: each one above is added with the feature that needs it.

### 9.2 The UDP module

A local Expo module, copied in shape from the MIT-licensed `@isvend/expo-udp@0.1.0` (`raw/rn.md` §4.3-§4.4). Its TypeScript surface:

```ts
// modules/govee-udp/src/index.ts
export type UdpMessage = { data: Uint8Array; host: string; port: number };
export type UdpErrorCode = 'LOCAL_NETWORK_DENIED' | 'BIND_FAILED' | 'SEND_FAILED' | 'CLOSED';
export interface GoveeUdp {
  open(port?: number): Promise<{ address: string; port: number }>; // 0.0.0.0:4002, SO_REUSEADDR + SO_REUSEPORT
  send(data: Uint8Array, host: string, port: number): Promise<void>; // unicast only
  reopen(): Promise<void>;                                          // close and bind again
  close(): Promise<void>;
  addListener(ev: 'message', cb: (m: UdpMessage) => void): { remove(): void };
  addListener(ev: 'error', cb: (e: { code: UdpErrorCode; message: string }) => void): { remove(): void };
}
```

- **iOS side:** BSD sockets, `SO_REUSEADDR` and `SO_REUSEPORT` before `bind`, `sendto`, a `DispatchSource` read source, `onMessage` events with the source address (`npm:@isvend/expo-udp@0.1.0/ios/ExpoUdpModule.swift:170,202-208,286-291,356`).
- **Map `EHOSTUNREACH` and `EPERM` on send to `LOCAL_NETWORK_DENIED`** (§2.2). The LAN transport turns it into `LampError('permission_denied')` (§8.6.1), and the UI says "Allow Local Network for Lamp Studio in Settings, then tap Retry".
- **First use.** The first send may be refused before the user answers the Local Network alert (TN3179, `raw/rn.md` §4.5). After a refusal, `reopen()` and retry once the app is active again.
- **No broadcast, no multicast** in the iOS build: they need the entitlement a free Apple ID cannot carry (`app:docs/ARCHITECTURE.md:13-14`; `raw/rn.md` §4.5).
- **One socket for the whole app.** Never run a second library that binds 4002 (§2.2).
- **Bytes stay bytes:** `Uint8Array` in and out; JSON is encoded and decoded in JS. Drop datagrams that are not JSON (`Fefedu/server/lan.js:391-397`).
- **Web and tests:** `isLanAvailable()` stays false on web (`app:src/lib/govee/discovery.ts:29-32`). `lanClient.ts` takes a `GoveeUdp`-shaped object, so jest drives it with a fake socket.

### 9.3 LAN transport: method by method

Every send goes through one queue per lamp with the pacing of §2.5: at least 20 ms between datagrams and 50 ms between `ptReal` datagrams.

| `LampTransport` call | What it sends | Then |
|---|---|---|
| `connect()` | `open(4002)`; one scan to the cached IP (`vec lan.datagram.scan`), retried at 500 ms, given up at 1500 ms | resolve on the reply; else `LampError('unreachable')`. The sweep belongs to discovery (§2.3.4), not to `connect()` |
| `power(on)` | `turn` (`vec lan.datagram.turn.on`) | wait 100 ms before the next command (§2.4.1); verify with `devStatus` after 400 ms |
| `brightness(p)` | `brightness`, clamped to 1-100 | verify |
| `color(rgb)` | `colorwc` with `colorTemInKelvin` 0 | verify |
| `white(k)` | `colorwc` with colour 0,0,0 and Kelvin clamped to `profile.kelvin` | verify; whether `devStatus` echoes the Kelvin on this lamp is checked in §10.2 L5 |
| `segmentColors(groups)` | one `33 05 15 01` frame per distinct colour, mask from the indexes; at most 12 frames per datagram (§2.4.6) | optimistic (§9.12) |
| `segmentBrightness(segs, p)` | one `33 05 15 02` frame | optimistic; the LAN path is **[unknown]** until §10.2 L12 |
| `scene(s)` | firmware: `33 05 04 <code>`; library: A3 frames plus the play frame in **one** datagram (`vec lan.datagram.ptReal.study_2461`) | optimistic; a scene with no local data → next route (§1.4) |
| `music(o)` | `33 05 0f <packetCode> <sensitivity ≤ 99> …` (§4.8.3) | optimistic |
| `gradient(on)` | `33 a3 01` or `33 a3 00` | optimistic |
| `frame(f)` | diff against the last frame sent; one colour frame per changed colour group; all in one datagram | drop the frame if the previous send is still in flight (§5.4) |
| `startStreaming()`, `stopStreaming()` | `razer` arm and disarm (§5.2) | only when `razerStreaming` is confirmed or likely (§1.4 rule 3); otherwise leave them undefined |
| `raw(frames)` | one `ptReal` datagram | refuse more than 12 frames |
| `queryState()` | `devStatus` (`vec lan.datagram.devStatus`) | return `on`, `brightness`, `color`, `kelvin` only (§9.12) |
| `disconnect()` | `close()` | also on `AppState` `background` (§9.8) |

**Before the first command of a session,** send one scan to the lamp (§2.3.4, step 6). **Keep the lamp's address fresh:** rescan on foreground and every 30-60 s while a control screen is open, and track the lamp by `device`, not by IP (§2.3.4).

### 9.4 BLE transport (phase 2)

**Calls**, all from `react-native-ble-manager@13.0.2` (`npm:react-native-ble-manager@13.0.2/dist/esm/index.d.ts`, line numbers below):

| Step (§6.8.3) | Call | Line |
|---|---|---|
| start | `start({ showAlert: false })`; `checkState()` must be `on` | `:161`, `:156` |
| scan | `scan({ seconds: 3, allowDuplicates: true })` with no service filter; listen with `onDiscoverPeripheral` | `:177`, `:318`; options `dist/esm/types.d.ts:114-137` |
| match | name regex (§6.2.1) or `advertising.manufacturerRawData.bytes` through `parseGoveeAdvert` (§6.2.2, §6.11); OR the `0x40` flag across callbacks | `dist/esm/types.d.ts:36-45` |
| connect | `stopScan()`, then `connect(id)` under the app's own 10 s timeout, 3 attempts | `:181`, `:88` |
| discover | `retrieveServices(id, [SERVICE])`; require `…2b11` and `…2b10` | `:59` |
| subscribe | `startNotification(id, SERVICE, NOTIFY)`; replies arrive through `onDidUpdateValueForCharacteristic` | `:128`, `:340` |
| marker | `read(id, SERVICE, MARKER)` when `…2b12` exists | `:14` |
| write size | iOS: `getMaximumWriteValueLengthForWithoutResponse(id)`; Android: `requestMTU(id, 517)` | `:308`, `:249` |
| write | `writeWithoutResponse(id, SERVICE, WRITE, Array.from(bytes), bytes.length)`: `maxByteSize` equal to the frame length (20, 36 or 40) | `:82` |
| drop | `onDisconnectPeripheral`: clear the session (seed, counters, keys) | `:334` |
| release | `disconnect(id)` at least 100 ms after the last write | `:117` |

**What to persist per lamp,** as an optional field of `LampConnection` (`app:src/lib/store/types.ts:43-50`):

```ts
export interface BleLampRecord {
  peripheralId: string;              // iOS: CoreBluetooth UUID, per phone; Android: MAC
  localName: string | null;          // e.g. "Govee_H8076_ABCD"
  nameSuffix: string | null;         // the 4 hex digits, for re-binding (§6.2.1)
  requiredLink: 0 | 1 | 2;           // plaintext / V1 / V2; never lowered automatically (§6.4)
  v2TagLen: 12 | 16 | null;          // learned at the first V2 handshake (§6.6)
  lastFirmware: { soft: string | null; hard: string | null } | null; // aa 06, aa 07 03; re-read the marker on change
}
```

- **Never persist** the V1 seed, V2 keys or counters: they live for one connection (§6.8.3 step 10).
- **One serial write queue**, at most 30 writes per second; `maxFps` 4 (§6.8.3).
- **Keep-alive** `aa 01` every 2 s while a control screen is open; **release** after 20 s idle or on background (profile `transports.ble`, §8.3).
- **Fail closed** with `LampError('unreachable')` if the handshake fails (§6.4).
- **Permissions:** iOS needs only `NSBluetoothAlwaysUsageDescription`, written by the plugin (§9.9); no entitlement, no background mode (`raw/rn.md` §5.2).

### 9.5 Cloud transport and the key

- **The key** is the user's own Govee API key, stored with `setSecret('goveeApiKey', …)` (`app:src/lib/store/secrets.ts:9`). Native builds keep it in the Keychain through `expo-secure-store`; web falls back to `localStorage` (`app:src/lib/store/secrets.ts:18-23`). Never log it (§7.1).
- **The factory returns `null` without a key,** so `'auto'` moves on (`app:src/lib/lamp/connection.ts:7-8`).
- **`cloudClient.ts`** builds the bodies of §7.3 with `requestId` from `newId('req')` (`app:src/lib/ids.ts:4`), maps answers to `LampError` codes as in §7.2, and runs the throttle of §7.5: one request per 6 s per device, coalesced, at most 15 s of waiting, `Retry-After` honoured.
- **Device id.** After `GET /user/devices`, store the H8076's `device` in `LampConnection.device` (`app:src/lib/store/types.ts:46-47`).
- **Scenes.** `POST /device/scenes` and `/device/diy-scenes` give the H8076's own `{id, paramId}` (§4.5, §4.6.2). Cache them for a day; until then use the H6076 ids in `sceneCodes[].cloud` only as a fallback.
- **State.** Read on screen open and at most once a minute (§7.4).

### 9.6 Scene catalogue

- **Bundle** `h8076_profile.json` and `h8076_scenes.json` with the app, for example as copies under `src/lib/govee/data/`. JSON imports work because Expo's base config sets `resolveJsonModule` (`node_modules/expo/tsconfig.base.json:15`, extended by `app:tsconfig.json:2`).
- **Build `SCENE_CATALOG` from `sceneCodes`** (§8.3) and replace the hand-written nine (`app:src/lib/govee/scenes.ts:16-26`). Show scenes tagged `confirmed` or `likely`; hide `legacy` ones until §10.2 L13 shows they play.
- **UI:** a few firmware scenes on Home, the full searchable list in Studio (`app:docs/ARCHITECTURE.md:192-197`). Simple first (`app:CLAUDE.md:11`).
- **Live refresh, optional.** The library `GET` of §4.3 needs no key and sends only the SKU. Fetch it at most once a week, accept it only with `status` 200 and a non-empty list, merge by code, and keep the bundled data on any failure.
- **Playing a library scene** needs its parameter: A3 frames from `a3Upload(2, param)` (§3.5.10), then `33 05 04 <code>`, all in one datagram.

### 9.7 Phone-microphone sync

The pipeline is in §5.6. On the app side:

- **Split it.** `src/lib/audio/bands.ts` is pure: Hann window, 2,048-point FFT, band energies, smoothing, gain and the mapping to a `Frame`. A small hook owns `useAudioStream` and feeds it.
- **Golden test** for `bands.ts`, from `raw/rn.md` §6.3 step 4: 80 Hz at amplitude 0.6 plus 4 kHz at 0.2, 48 kHz, gives energy shares bass 0.900, mid 0.000, treble 0.100, and RMS 0.451 (−6.9 dBFS).
- **Send through `lamp.sendFrame`** (`app:docs/ARCHITECTURE.md:81-82`), so the transport's diffing and frame-dropping apply. Send from a fixed 100 ms timer with the latest analysis, 10 per second, the LAN `maxFps`; buffer sizes are requested, not guaranteed (§5.6).
- **Web build:** `useAudioStream` is a stub there (`npm:expo-audio@58.0.12/build/AudioStream.web.js:1-6`); use `getUserMedia` with a Web Audio `AnalyserNode`.
- **Foreground only.** Stop when the app goes to the background (`app:docs/ARCHITECTURE.md:130-133`). The lamp's own music modes (§4.8) work with the phone asleep: offer them first.

### 9.8 Background, schedules and on-device timers

**What iOS allows** (`raw/rn.md` §7.1):

- No JS runs at a chosen time while the app is closed. `expo-background-task` runs at most opportunistically, minimum 15 minutes, and stops if the user kills the app (`npm:expo-background-task@58.0.13/build/BackgroundTask.types.d.ts:34-41`).
- A local notification fires on time but runs no JS until the user taps it.

**So "lamp on at 07:00" has four options, best first:**

1. **The lamp's own timers.** Nothing on the phone needs to run. The firmware almost certainly has them (§8.2.5), but the frame layouts are **[unknown]** (below). Until they are mapped, the user sets them in Govee Home.
2. **A local notification with an action** ("Start Sunrise"). The tap opens the app, which runs the program in the foreground. `expo-notifications` has `DAILY` and `WEEKLY` triggers (`npm:expo-notifications@58.1.10/build/Notifications.types.d.ts:258-375`). List the plugin with `enableRemoteNotifications: false` (§9.9).
3. **The app open as a night stand,** with `expo-keep-awake`; the player runs the schedule.
4. **A Shortcuts automation** that opens `lampstudio://…` (scheme at `app:app.json:8`). Whether it runs without unlocking is **[unknown]** (§10.1).

**Lifecycle rules:**

- On `AppState` `background`: close the UDP socket, release BLE, stop the player and polling (`app:docs/ARCHITECTURE.md:130-133`; §2.5 rule 5; §6.8.3 step 9).
- On `active`: reopen the socket, scan the lamp, re-read state.

**On-device timers: what is known.**

- **They exist** (**[likely]**): the H6076 pushes `aa11`, `aa12` and `aa23` blocks (`lasswellt/docs/device-catalog.md:857`), which lasswellt names `sleepValue`, `wakeupValue` and `timerValue` (`GPR:954-964`). The same three blocks appear in 26 of the 30 catalogued devices with push data, segmentless bulbs included (`lasswellt/docs/device-catalog.md:554,573`).
- **The cloud API has no timer capability** for this lamp (`disforw/h8076.json:7-267`).
- **The layouts are [unknown].** The only candidates are hypotheses for other models:

| Block | Candidate layout | Source |
|---|---|---|
| timer `0x23` | `slot, enable_and_action (0x80 enabled, 0x01 turns on), hour, minute, repeat_mask (0x80 one-time, 0 every day, 0x80 \| days)` | `teh-hippo/kaitai/speculative/h6179_schedule_write.ksy:55-81` |
| sleep `0x11` | `state, start_brightness, duration_minutes, remaining_minutes` | `teh-hippo/kaitai/speculative/h6179_schedule_write.ksy:82-96` |
| wake `0x12` | `state, target_brightness, hour, minute, repeat_mask, duration_minutes` | `teh-hippo/kaitai/speculative/h6179_schedule_write.ksy:97-123` |
| clock `0x09` | `hour, minute, second, weekday, format_marker, timezone_hours, timezone_minutes` | `teh-hippo/kaitai/speculative/h6179_schedule_write.ksy:31-48` |
| timers, H6099 | `0x23` with read-all index `0xff` and four 4-byte records | `teh-hippo/kaitai/speculative/h6099_onboard_timer_payload.ksy:5-12,31-32` |

teh-hippo says of its own H6179 file: "no exact-model evidence verifies the operation bytes … or XOR checksum byte" (`teh-hippo/kaitai/speculative/h6179_schedule_write.ksy:9-11`). lasswellt's labels for `aa 07` and `aa 23` are rejected in §3.5.11.

**How to map them safely** (§10.3 B8):

1. In Govee Home, set one timer, a sleep and a wake.
2. Over BLE, read `vec frame.read.timers_all`, `vec frame.read.sleep` and `vec frame.read.wake`, and save the replies.
3. Change one field at a time in Govee Home (hour, minute, days, on/off action) and read again. Diff the replies.
4. Only when every field is explained, try the matching `33 23`, `33 11` or `33 12` write, and read back.

Writes stay **[unknown]**, low, until step 4 works. Reads are harmless. Replies come back only over BLE, never over LAN (§3.5.11).

### 9.9 `app.json`

Proposed target, not applied (app files belong to the implementing task). Existing keys stay (`app:app.json:1-39`).

```json
{
  "expo": {
    "plugins": [
      "expo-router",
      ["expo-splash-screen", { "backgroundColor": "#07070B", "image": "./assets/images/splash-icon.png", "imageWidth": 76 }],
      "expo-secure-store",
      ["expo-audio", {
        "microphonePermission": "Lamp Studio listens to music so your lamp can move with it. Audio never leaves your phone.",
        "enableBackgroundPlayback": false,
        "enableBackgroundRecording": false
      }],
      ["expo-notifications", { "enableRemoteNotifications": false }],
      ["react-native-ble-manager", {
        "isBleRequired": false,
        "neverForLocation": true,
        "bluetoothAlwaysPermission": "Lamp Studio uses Bluetooth to reach your Govee lamp when Wi-Fi control is off."
      }]
    ]
  }
}
```

| Entry | Why | Source |
|---|---|---|
| `expo-audio` | writes `NSMicrophoneUsageDescription`. `enableBackgroundPlayback` defaults to **true** and would add `UIBackgroundModes: audio` to an app that never plays audio | `npm:expo-audio@58.0.12/plugin/build/withAudio.js:22-34` |
| `expo-notifications` | prebuild applies this plugin with its defaults whenever the package is installed, and the default `enableRemoteNotifications = true` writes the `aps-environment` entitlement, which a free Apple ID cannot provision | `npm:expo-notifications@58.1.10/plugin/build/withNotificationsIOS.js:45-55`; `raw/rn.md` §7.3 |
| `react-native-ble-manager` | add **only when BLE ships**; writes `NSBluetoothAlwaysUsageDescription` | `raw/rn.md` §5.2, §15 |
| `NSLocalNetworkUsageDescription` | already present; LAN needs nothing more | `app:app.json:14`; `raw/rn.md` §4.5 |
| UDP module plugin | if `@isvend/expo-udp` is vendored, pass the same `localNetworkUsageDescription` and `multicast: false`, or it overwrites the string above | `npm:@isvend/expo-udp@0.1.0/app.plugin.js:31-63` |

**Never add** the multicast entitlement, push, app groups or iCloud (`app:docs/ARCHITECTURE.md:13`). No `UIBackgroundModes` are needed. Android is not a target (`app:docs/ARCHITECTURE.md:11`); its extra entries are in `raw/rn.md` §15.

### 9.10 `TransportCapabilities` per transport

| Field (`app:src/lib/govee/types.ts:87-105`) | `lan` | `ble` (phase 2) | `cloud` | `demo` |
|---|---|---|---|---|
| `power`, `brightness`, `color`, `white` | true | true | true | true |
| `segmentColors` | true | true | true: one colour per request, throttled | true |
| `segmentBrightness` | true; false if §10.2 L12 fails | true | true | true |
| `scenes` | true for scenes with local data | true | true for scenes with a cloud id | true |
| `music`, `gradient` | true | true | true | true |
| `frameStreaming` | false until `razerStreaming` is confirmed or likely | false | false | true |
| `rawPackets` | true (`ptReal`) | true | false | true |
| `readState` | true: power, brightness, colour, Kelvin | true: also segments, levels, mode, scene | true: power, brightness, colour, Kelvin | true |
| `maxFps` | 10 (20 with `razer`) | 4 | 0.1 | 30 (`app:src/lib/govee/demo.ts:22`) |

The LAN transport implements `frame()` with `ptReal` even while `frameStreaming` is false; the player's tick is `min(program.fps ?? 10, settings.maxFps, transport.capabilities.maxFps)` (`app:docs/ARCHITECTURE.md:130-131`).

### 9.11 Unit tests from the golden vectors

`app:docs/ARCHITECTURE.md:216` requires packet tests against `docs/research/test_vectors.json`. Each entry is `{name, description, hex, base64}`; `hex` is lowercase and contiguous, and `description` names the inputs.

```ts
// src/lib/govee/packets.vectors.test.ts  (sketch)
import vectors from '../../../docs/research/test_vectors.json';
import * as P from './packets';

type Vec = { name: string; description: string; hex: string; base64: string };
const all = vectors as Vec[];
const byName = new Map(all.map((v) => [v.name, v]));
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const want = (name: string) => {
  const v = byName.get(name);
  if (!v) throw new Error(`no vector ${name}`);
  return v.hex;
};

test.each(all.map((v) => [v.name, v] as const))('%s is self-consistent', (_, v) => {
  const bytes = P.fromBase64(v.base64);
  expect(hex(bytes)).toBe(v.hex);
  if (bytes.length === 20 && /^(frame|a3|seq)\./.test(v.name)) {
    expect(bytes.subarray(0, 19).reduce((a, b) => a ^ b, 0)).toBe(bytes[19]);
  }
});

test('builders', () => {
  expect(hex(P.power(true))).toBe(want('frame.power.on'));
  expect(hex(P.segColor({ r: 255, g: 0, b: 0 }, [0]))).toBe(want('frame.color.red.seg0'));
  expect(hex(P.white(2700, [0, 1, 2, 3, 4, 5, 6]))).toBe(want('frame.white.k2700.all7'));
  expect(hex(P.scene(22))).toBe(want('frame.scene.rainbow.22'));
});
```

**Which builder each vector family tests:**

| Vectors | Builder | Spec |
|---|---|---|
| `frame.power.*`, `frame.brightness.pct*` | `power(on)`, `brightness(pct)` | §3.5.1, §3.5.2 |
| `frame.color.*` | `segColor(rgb, segments)` | §3.5.3 |
| `frame.white.*` | `white(kelvin, segments)` with the companion table | §3.5.4 |
| `frame.segbright.*`, `frame.seglevels.ramp7` | `segLevel(pct, segments)`, `segLevels(levels)` | §3.5.5, §3.5.6 |
| `frame.gradient.on`, `frame.gradient.off` | `gradient(on)` | §3.5.7 |
| `frame.scene.*`, `frame.diy.flat.24`, `frame.diy.painted.800` | `scene(code)`, `diy(code)` | §3.5.8, §3.5.9 |
| `a3.*` | `a3Upload(type, param)`; parameters from `h8076_scenes.json` | §3.5.10 |
| `frame.music.*` | `music(packetCode, sensitivity, colour)` | §4.8.3 |
| `frame.read.*` | `read(cmd, arg)` | §3.5.11 |
| `seq.*`, `lan.datagram.*` | `ptRealJson(frames)` and the JSON builders: compare the UTF-8 bytes | §2.4 |
| `razer.*`, `a5.*` | `razer(op, payload)`, `a5(…)` | §5.2, §5.5 |
| `ble.*` | `bleLink.ts` | §6.11 |

- **Reference-only vectors** stay out of the builder tests: `frame.color.red.all15`, `frame.white.k4000.all15`, `frame.gradient14.on.legacy`, `frame.diy.drawing.800.h6022`, `frame.musicv3.*`, `a3.scene.wez_forest_212.*`. They still pass the self-consistency test.
- **`packets.ts` carries its own base64** (encode and decode). It then behaves the same under Hermes, Node and the browser.
- **JSON vectors** (`lan.datagram.*`) are compact `JSON.stringify` output with keys in the order shown in §2; compare bytes, not parsed objects.
- **Keep the copy current.** The tests read the file in `docs/research/`; when `synth_vectors.py` changes, re-run it and the tests.

### 9.12 The app's own state

The lamp reports only part of what it shows, so `LampState` is the app's record and reads only correct it.

| Field | LAN `devStatus` | Cloud state | BLE | Else |
|---|---|---|---|---|
| `on`, `brightness` | yes | yes | yes | |
| `color`, `kelvin` | yes | yes | colour yes; Kelvin not echoed on the H6076 (§8.2.3) | |
| `segments`, segment levels | no | no (`""`) | yes (`aa a5`) | app record |
| `scene`, `music` | no | no (`""`) | mode and code (`aa 05`) | app record |
| `gradient` | no | no (`""`) | yes (`aa a3`) | app record |

Sources: §2.4.4; `GPR:3229`; §3.5.11.

- **Return only what was read.** The service merges defined fields only (`app:src/lib/lamp/service.ts:409-425,806-808`), so `queryState()` leaves the rest `undefined`. A `null` would erase the app's record.
- **Optimistic first.** Every control updates the state before the transport call (`app:docs/ARCHITECTURE.md:90-91`); `source` is `'optimistic'` until a read confirms it.
- **Exclusive modes.** A colour write clears `kelvin` and the reverse (`damient/docs/protocol/state.md:20-26`). A colour frame leaves a scene or music mode (§3.5.3), so clear `scene` and `music`. A scene or music write makes `segments` unknown: set it to `null`.
- **Segment levels persist** through power cycles and colour writes (§8.2.2). Keep them as `segmentLevels` (§8.6.1), and restore 100 % when a program that dimmed segments ends.
- **Someone else changed the lamp.** The control box, Govee Home or a voice assistant can change the lamp behind the app's back. If a read disagrees with the record on power, brightness, colour or Kelvin, clear `scene`, `music` and `segments` instead of trusting them.
- **Static output goes stale.** For a static look sent through `ptReal`, resend it every 30 s while a control screen is open (§5.4).
- **Snapshots** are this record plus `segmentLevels`, replayed over LAN (§4.7).

## 10. On-device test checklist and open questions

No source captured an H8076, so every **[likely]** and **[unknown]** above waits on these tests. Each step names what it settles: a field of `h8076_profile.json` (§8.3) or a section. Record the lamp's firmware versions (L1) with every result, because firmware changes behaviour (§2.5).

**General rules:**

- **Start with §10.0**, the short ordered list. The full steps follow.
- **LAN first** (L1-L19), BLE second (B1-B8), cloud last (C1-C9).
- **Run L2a and L10 straight after L2**, before L3. Every later `ptReal` step depends on them. If L10 finds a lock-out, start each later `ptReal` step with the recovery that L10 found (power cycle, priming, or both), because L3, L5, L6, L8 and L9 send `colorwc` before their `ptReal` frames and would otherwise misread a lock-out as "ptReal ignored", "writes while off do nothing" or a wrong segment count.
- **One datagram at a time,** at least 50 ms apart (§2.5). Read `devStatus` about 400 ms after a documented write.
- **Eyes on the lamp.** LAN acknowledges nothing, and `devStatus` does not see `ptReal` (§2.4.4). "Nothing happened" is a result: write it down.
- **Before the app's LAN code exists,** a laptop on the same Wi-Fi can run the LAN steps: listen with `nc -u -l 4002` in one terminal, and send with `printf '%s' '<datagram>' | nc -u -w1 <lamp-ip> 4003` in another (port 4001 for the scan). Flags differ between `nc` variants; this is the macOS form (platform knowledge). Nothing else on the laptop may bind 4002 (§2.2).
- **Close Govee Home** during the BLE steps: one central at a time (§6.2.3).

### 10.0 First session with the lamp: the short ordered list

Do these first, in this order. Each one unblocks a group of features; the full steps are below.

1. **Find it (L1).** Unicast scan to the lamp's IP, port 4001. Record `sku`, `ip`, `device` and the four firmware versions. No reply: try the manual IP write-only with `turn` (quirk 17).
2. **Basic control and read-back (L2).** `turn` 0, `turn` 1, `brightness` 50, each followed by `devStatus` after 400 ms.
3. **`ptReal` acceptance gate (L2a).** `turn` 0/1, wait 1 s, no `colorwc`, then the whole-lamp green `ptReal` frame alone. Green or nothing decides whether every segment, scene, music, DIY and animation feature can use LAN at all.
4. **`colorwc` lock-out (L10).** `colorwc` red, then `ptReal` blue; if blue fails, try per-segment priming, then a power cycle, then both. This decides whether the app may ever mix the two.
5. **Waking and waits (L3).** Do writes wake an off lamp? Run the 100/300/600/1000 ms post-power-on sweep.
6. **Segments (L8, L9).** Seven blocks? Bit 7 dark? Which end is segment 0?
7. **White (L5).** Kelvin bounds by the anchor method, and whether the lamp's white is the warm LED or an RGB mix.
8. **Scenes and the AI path (L13).** One firmware scene, Study, then the recoloured Study as scene 402, then New Years (13 frames).
9. **Gradient and segment levels (L11, L12).**
10. **Music (L15)** with the six lamp-microphone modes.
11. **`razer` (L14)** last on LAN: arm, paint 7 and 14 zones, idle 90 s.
12. **Cloud (C1, C3, C9, C7)** once a key is stored: device list, scene ids, the phantom-segment probe, DreamView.
13. **BLE (B1-B5)** with a generic BLE app, when BLE work starts.

### 10.1 Checks without the lamp

**In the repository:**

1. **Vectors and this file.** `python3 -I /home/user/scratch-scripts/final/synth/synth_vectors.py` must report all 478 checks passing; then `python3 -I /home/user/scratch-scripts/final/synth/render_protocol.py` rewrites this file and fails on any unknown vector, bad checksum or changed heading.
2. **App tests.** `npm run typecheck` and `npm test` (`app:CLAUDE.md:8`), with the golden-vector tests of §9.11.
3. **The H8076's own scene library.** One `GET https://app2.govee.com/appsku/v1/light-effect-libraries?sku=H8076` with `AppVersion: 7.6.20` (§4.3). No key and no account. Compare it with `h8076_scenes.json`, which holds the H6076's library:
   - same codes and parameters → `libraryScenes` becomes **[confirmed]** for the data (whether each scene plays is still L13), and the `sceneId` / `scenceParamId` pairs replace the H6076 ids in `sceneCodes[].cloud`;
   - different → rebuild `h8076_scenes.json` from this answer;
   - record any non-empty `rule` (firmware bounds) and how the two-variant scenes are listed.

**On the phone, without the lamp:**

| # | Check | Settles | Source |
|---|---|---|---|
| P1 | First LAN sweep after install: does the first send fail before "Allow"? How long after "Allow" until a `reopen()` plus sweep works? | the retry logic of §9.2 | `raw/rn.md` §4.5, §13 |
| P2 | After a 7-day Sideloadly refresh, is the Govee key (and the Anthropic key) still in the Keychain? Does Sideloadly keep the bundle id? | whether to prompt for keys after a refresh | `raw/rn.md` §8.1 |
| P3 | Can a Shortcuts time-of-day automation open `lampstudio://…` without unlocking? | option 4 of §9.8 | `raw/rn.md` §7.1 |
| P4 | Real `useAudioStream` buffer size and sample rate on the iPhone | the FFT window of §5.6 | `raw/rn.md` §6.3 |
| P5 | The web build with the demo lamp shows 7 segments after the §8.6 changes | §8.6 | `app:docs/ARCHITECTURE.md:17-18` |

### 10.2 LAN checks (L1-L19)

**L1. Identify.** Send `{"msg":{"cmd":"scan","data":{"account_topic":"reserve"}}}` to `<lamp-ip>:4001` (or run the sweep).

- Record from the reply: `sku` (`H8076` or `H8076A`), `ip` (does it equal the source address?), `device`, `bleVersionHard`, `bleVersionSoft`, `wifiVersionHard`, `wifiVersionSoft`.
- Record whether the lamp answers the **unicast** scan at all. If it does not, try the manual IP write-only (§2.3.4 step 3) with `turn` and judge by eye.
- Settles: SKU matching (§8.1); the `ip` field (§2.3.2); `lanUnicastDiscovery`; quirk 17.

**L2. Documented writes and `devStatus`.** Send, one at a time, each followed by `{"msg":{"cmd":"devStatus","data":{}}}` 400 ms later:

```
{"msg":{"cmd":"turn","data":{"value":0}}}
{"msg":{"cmd":"turn","data":{"value":1}}}
{"msg":{"cmd":"brightness","data":{"value":50}}}
```

- Then brightness 1 and 100 the same way. Is 1 % visible?
- Note any request with no answer within 500 ms, and how long after a write the reply shows the new value.
- Settles: `stateBasic`; the 400 ms settle time (§2.5).

**L2a. `ptReal` acceptance gate.** Run it right after L2. Send `turn` 0, then `turn` 1, wait 1 s, and send **no `colorwc`** in between. Then send the whole-lamp green frame alone: `{"msg":{"cmd":"ptReal","data":{"command":["MwUVAQD/AAAAAAAAfwAAAAAAAKI="]}}}`.

- Judge by eye. Green means the lamp executes `ptReal` over LAN: set `lanPtReal` to `confirmed`, which opens every `lan:ptReal` route (§1.4 rule 3).
- Nothing means `ptReal` is ignored here, as on the H6008 (`damient/devices/H6008.yaml:264-270`). Try once more with `turn` 0/1 and the per-segment priming of L10 (a); if still nothing, set `lanPtReal` to `unlikely` and route segment and scene features to BLE or cloud (§1.3).
- Settles: `lanPtReal` (§2.4.6, quirk 11).

**L3. Writes while off.** Turn the lamp off with `turn` 0, then send one write; repeat for each:

```
{"msg":{"cmd":"colorwc","data":{"color":{"r":255,"g":0,"b":0},"colorTemInKelvin":0}}}
{"msg":{"cmd":"ptReal","data":{"command":["MwUVAf8AAAAAAAAAfwAAAAAAAKI="]}}}
{"msg":{"cmd":"ptReal","data":{"command":["MwUEFgAAAAAAAAAAAAAAAAAAACQ="]}}}
```

- Does any of them turn the lamp on?
- **Post-power-on wait sweep.** From off, send `turn` 1, then after 100, 300, 600 and 1000 ms (one trial each, lamp off between trials) send `{"msg":{"cmd":"ptReal","data":{"command":["MwUVAf8AAAAAAAAAfwAAAAAAAKI="]}}}` (or `colorwc` red if L2a failed). Note the shortest wait at which the colour applies, and how long until `devStatus` reads `onOff` 1.
- Settles: whether the app must send `turn` 1 first (§2.4.1); the post-power-on wait (default 1 s).

**L4. Scan before control.** After the lamp has had no traffic for 10 minutes, send `turn` without a scan first. Then repeat with one scan first.

- Is the first command ignored without a scan? Does a **unicast** scan (the only kind the app can send) prime it?
- Settles: §2.3.4 step 6.

**L5. Kelvin bounds and white rendering.**

1. Anchor: `{"msg":{"cmd":"colorwc","data":{"color":{"r":0,"g":0,"b":0},"colorTemInKelvin":4000}}}`, then `devStatus`. Does `colorTemInKelvin` read 4000 or 0?
2. Request 2000 K: `{"msg":{"cmd":"colorwc","data":{"color":{"r":0,"g":0,"b":0},"colorTemInKelvin":2000}}}`, then `devStatus`. 2200 or 2700 means a clamp (that is the floor); 4000 means the request was refused (damient's anchor method, `damient/devices/H6022.yaml:292-297`).
3. Anchor again, then request 9000 K the same way. 6500 is the expected ceiling.
4. If `devStatus` reads 0 or nothing useful, judge by eye with the frames `vec frame.white.k2200.all7`, `vec frame.white.k2700.all7`, `vec frame.white.k6500.all7` and `vec frame.white.k9000.all7`.
5. White source. Compare, side by side in time: `colorwc` at 2200 K; the RGB companion colour `{"msg":{"cmd":"colorwc","data":{"color":{"r":255,"g":152,"b":41},"colorTemInKelvin":0}}}`; and the White Light scene `{"msg":{"cmd":"ptReal","data":{"command":["MwUEYwAAAAAAAAAAAAAAAAAAAFE="]}}}`. A white LED looks visibly whiter than the RGB mix (`raw/device.md` §18).

- Settles: `kelvin`, `whiteRendering`; whether `devStatus` echoes Kelvin.

**L6. Whole-lamp colour both ways.** Send `{"msg":{"cmd":"colorwc","data":{"color":{"r":255,"g":0,"b":0},"colorTemInKelvin":0}}}`, then `devStatus`; then `{"msg":{"cmd":"ptReal","data":{"command":["MwUVAQD/AAAAAAAAfwAAAAAAAKI="]}}}`, then `devStatus`.

- Both colours should show. The second `devStatus` is expected to still say red (`damient/docs/protocol/lan.md:371-372`).
- Settles: `colorRgb` over `ptReal`; the staleness rule of §9.12.

**L7. `status`.** Send `{"msg":{"cmd":"status","data":{}}}`.

- A reply whose `pt` decodes to `bb … b2 <flag> <xor>`, like the H6008's `bb 01 00 b2 00 08` (`uwEAsgAI`), means the command exists.
- Settles: `razerArmedRead`.

**L8. Segment count and spare mask bits.** One datagram per row: black first, then red on one segment at a time, then the bit-7 probe.

| Frame | Hex | base64 | Vector |
|---|---|---|---|
| All black | `33 05 15 01 00 00 00 00 00 00 00 00 7f 00 00 00 00 00 00 5d` | `MwUVAQAAAAAAAAAAfwAAAAAAAF0=` | `vec frame.color.black.all7` |
| Red, segment 0 | `33 05 15 01 ff 00 00 00 00 00 00 00 01 00 00 00 00 00 00 dc` | `MwUVAf8AAAAAAAAAAQAAAAAAANw=` | `vec frame.color.red.seg0` |
| Red, segment 1 | `33 05 15 01 ff 00 00 00 00 00 00 00 02 00 00 00 00 00 00 df` | `MwUVAf8AAAAAAAAAAgAAAAAAAN8=` | `vec frame.color.red.seg1` |
| Red, segment 2 | `33 05 15 01 ff 00 00 00 00 00 00 00 04 00 00 00 00 00 00 d9` | `MwUVAf8AAAAAAAAABAAAAAAAANk=` | `vec frame.color.red.seg2` |
| Red, segment 3 | `33 05 15 01 ff 00 00 00 00 00 00 00 08 00 00 00 00 00 00 d5` | `MwUVAf8AAAAAAAAACAAAAAAAANU=` | `vec frame.color.red.seg3` |
| Red, segment 4 | `33 05 15 01 ff 00 00 00 00 00 00 00 10 00 00 00 00 00 00 cd` | `MwUVAf8AAAAAAAAAEAAAAAAAAM0=` | `vec frame.color.red.seg4` |
| Red, segment 5 | `33 05 15 01 ff 00 00 00 00 00 00 00 20 00 00 00 00 00 00 fd` | `MwUVAf8AAAAAAAAAIAAAAAAAAP0=` | `vec frame.color.red.seg5` |
| Red, segment 6 | `33 05 15 01 ff 00 00 00 00 00 00 00 40 00 00 00 00 00 00 9d` | `MwUVAf8AAAAAAAAAQAAAAAAAAJ0=` | `vec frame.color.red.seg6` |
| Red, bit 7 (probe) | `33 05 15 01 ff 00 00 00 00 00 00 00 80 00 00 00 00 00 00 5d` | `MwUVAf8AAAAAAAAAgAAAAAAAAF0=` | `vec frame.color.red.seg7probe` |

- Send each as `{"msg":{"cmd":"ptReal","data":{"command":["<base64>"]}}}`, with black before each red.
- Expect 7 distinct blocks that together cover the bar, each about one seventh of it, and nothing new for bit 7.
- If bit 7 lights something, the lamp has more than 7 segments: probe bits 8-14 the same way.
- Settles: `segments`, `segmentMaskAll`.

**L9. Segment order.** Send `{"msg":{"cmd":"ptReal","data":{"command":["MwUVAf8AAAAAAAAAAQAAAAAAANw=","MwUVAQAA/wAAAAAAQAAAAAAAAJ0="]}}}` (107 bytes; §3.6).

- Red at the floor means `bottom-to-top`; red at the top means `top-to-bottom`.
- Settles: `segmentOrder`.

**L10. Does `colorwc` lock out `ptReal`?** Send `{"msg":{"cmd":"colorwc","data":{"color":{"r":255,"g":0,"b":0},"colorTemInKelvin":0}}}`, then `{"msg":{"cmd":"ptReal","data":{"command":["MwUVAQAA/wAAAAAAfwAAAAAAAKI="]}}}`.

- Run it right after L2a. If blue does not show, try each recovery in turn, sending `colorwc` red again before each:
  - (a) one `ptReal` per segment, 50 ms apart: `vec frame.color.red.seg0` to `vec frame.color.red.seg6`, one datagram each, then the blue frame;
  - (b) `turn` 0, `turn` 1, wait 1 s, then the single blue frame;
  - (c) `turn` 0, `turn` 1, wait 1 s, then the per-segment priming of (a), then the blue frame.
- egold's two recoveries contradict each other: a power cycle (`egold/Products/H619D.md:104,194`) against per-segment priming, also needed after any off/on (`egold/Products/H619D.md:176-186`).
- Settles: §2.4.3 and quirk 9. If the lock-out exists, the app must never mix `colorwc` and `ptReal` in one session, and uses whichever recovery worked.

**L11. Gradient.** Send the hard-edged sunset, then toggle:

```
{"msg":{"cmd":"ptReal","data":{"command":["M6MAAAAAAAAAAAAAAAAAAAAAAJA=","MwUVAf9AAAAAAAAAAQAAAAAAAJw=","MwUVAf9gAAAAAAAAAgAAAAAAAL8=","MwUVAf+AEAAAAAAABAAAAAAAAEk=","MwUVAf+gMAAAAAAACAAAAAAAAEU=","MwUVAdxQeAAAAAAAEAAAAAAAAMY=","MwUVAXgooAAAAAAAIAAAAAAAAPI=","MwUVASgUeAAAAAAAQAAAAAAAACY="]}}}
{"msg":{"cmd":"ptReal","data":{"command":["M6MBAAAAAAAAAAAAAAAAAAAAAJE="]}}}
{"msg":{"cmd":"ptReal","data":{"command":["M6MAAAAAAAAAAAAAAAAAAAAAAJA="]}}}
```

- With gradient on, do the boundaries blend? Does segment 6 bleed into segment 0 (the wrap, `damient/docs/protocol/ble.md:245-258`)?
- Settles: the `gradient` frame mapping (§3.5.7).

**L12. Segment levels over LAN.** Paint all red first. Then send one at a time, restoring with `{"msg":{"cmd":"ptReal","data":{"command":["MwUVAmR/AAAAAAAAAAAAAAAAADo="]}}}` after each:

```
{"msg":{"cmd":"ptReal","data":{"command":["MwUVAh5wAAAAAAAAAAAAAAAAAE8="]}}}
{"msg":{"cmd":"ptReal","data":{"command":["MwUVAgAIAAAAAAAAAAAAAAAAACk="]}}}
{"msg":{"cmd":"ptReal","data":{"command":["MwUVA2RaUEY8MigAAAAAAAAAAC4="]}}}
```

- Does the top dim to 30 %? Does level 0 blank segment 3 or show its minimum? Does the `15 03` ramp dim from bottom to top?
- Then power-cycle with a level set: does it persist (§8.2.2)?
- Settles: `segmentBrightness` over LAN (§3.5.5); `segmentLevelsAll` (§3.5.6); level 0.

**L13. Scenes and DIY.**

1. The nine firmware scenes, one datagram each: `vec frame.scene.night_light.2`, `vec frame.scene.rainbow.22`, `vec frame.scene.ripple.35`, `vec frame.scene.stacking.36`, `vec frame.scene.bouncing_ball.38`, `vec frame.scene.bubble.40`, `vec frame.scene.fireworks.41`, `vec frame.scene.meteor.50`, `vec frame.scene.white_light.99`. Name what plays.
2. Library scenes, each upload and its play frame in one datagram: Study (`vec lan.datagram.ptReal.study_2461`), Forest (`vec a3.scene.forest_2156.1of7`, 7 frames) and Movie (`vec a3.scene.movie_2143.1of6`, 6 frames).
3. The largest upload, New Years, 13 frames in one datagram of 448 bytes. It is the first test of a datagram above 12 frames (§2.4.6):

   ```
   {"msg":{"cmd":"ptReal","data":{"command":["owABDAIFKUEAAAMCAf8zA/IUFPw=","owED9BQG/wAA/38AB3P/AP8A/7M=","owI8B///ABQA8gAAgAUpRgAAA5U=","owMCAf8zA/IUFAP0FAb/AAD/fwQ=","owQAB3P/AP8A/zwH//8AFADyAPE=","owUAgAUpUAEABQIB/zID8hQUAGE=","owbyFAb/AAD//wAAAP+LAP//f7E=","owcA/zwHFgDyAACABSlVAQAFAns=","owgB/zID8hQUAPIUBv8AAP//AIk=","owkAAP+LAP//fwD/PAcWAPIAAIE=","owqAARoAAAABAAH/MwH3FBQA//c=","o/8UAf83KQAAgAAAgAEAAAAAAKk=","MwUE6TQAAAAAAAAAAAAAAAAAAO8="]}}}
   ```

4. The AI path: the recoloured Study as a layered effect, `vec a3.custom.study_ff4000_402.1of3` (3 frames, the last plays scene 402). Does it show orange-red instead of Study's colour (§4.4)?
5. A flat DIY: `vec a3.diy.breathe.1of3` (3 frames, the last plays DIY code 24).
6. A painted DIY (code 800) only once the type-03 builder exists (§4.6.3).
7. The legacy code `vec frame.scene.leisure.34`.

- Settles: `firmwareScenes` frames; `libraryScenes`; `customLayeredEffects`; `diyLocalFlat`; the 13-frame datagram; legacy codes.

**L14. `razer`.**

1. `{"msg":{"cmd":"status","data":{}}}` (armed flag before).
2. Arm: `{"msg":{"cmd":"razer","data":{"pt":"uwABsQEK"}}}`. Wait 500 ms (§5.3).
3. Seven zones: `{"msg":{"cmd":"razer","data":{"pt":"uwAXsAAH/wAA/38A//8AAP8AAAD/SwCClADT6g=="}}}`.
4. `status` again: does `pt` now carry `b2 01`?
5. Fourteen zones, red and blue alternating: `{"msg":{"cmd":"razer","data":{"pt":"uwAssAAO/wAAAAD//wAAAAD//wAAAAD//wAAAAD//wAAAAD//wAAAAD//wAAAAD/KQ=="}}}`. Fourteen distinct stripes mean the native resolution is the 14 ICs. Mixed blocks mean the firmware regroups (as the H61A0 does above its native count); nothing at all can mean the lamp has fewer native zones and draws nothing, as the H6022 does above 132 (§5.3). The 7 BLE segments are not a `razer` unit on any measured device.
6. Stream the 7-zone frame with a moving offset at 10, 20 and 25 per second for 30 s. Count stalls.
7. `devStatus` while armed (expected silent, `damient/devices/H6022.yaml:359-364`).
8. Inactivity: arm, paint once, then send nothing for 90 s. Does the lamp revert by itself near 60 s (dreamsync's unverified claim, §5.3)?
9. Arm settle: repeat step 2-3 with waits of 20, 30, 50 and 100 ms, three tries each.
10. Disarm: `{"msg":{"cmd":"razer","data":{"pt":"uwABsQAL"}}}`.

- If B2 stays `00` and nothing paints, `razer` does not work here, as on the H6008 (`damient/devices/H6008.yaml:183-187`).
- To find the real resolution, run damient's changepoint sweep (`damient/docs/protocol/lan.md:274-291`).
- Settles: `razerStreaming`, `icCount`, `lan.maxFpsRazer`.

**L15. Music.**

1. The six lamp-microphone modes, one at a time, with music playing near the lamp: `vec frame.music.energic.auto.s99`, `vec frame.music.rhythm_dynamic.auto.s99`, `vec frame.music.bounce.auto.s99`, `vec frame.music.hopping.auto.s99`, `vec frame.music.strike.auto.s99`, `vec frame.music.vibrate.auto.s99`. Match each to the mode names in Govee Home.
2. Rhythm Calm (`vec frame.music.rhythm_calm.auto.s99`); a fixed colour (`vec frame.music.hopping.red.s99`); a lower sensitivity (`vec frame.music.bounce.auto.s50`); Energic with a fixed colour (`vec frame.music.energic.red.s99`, ignored on legacy firmware, §4.8.3).
3. Companion mode Torch: `vec a3.music.torch.1of3` (3 frames, the last is the selector).
4. Only if the `0f` frames do nothing: the `33 05 13` probe `vec frame.musicv3.effect0.s99.auto` (§4.8.5).
5. Phone-microphone sync (§5.6): film the lamp and a hand clap; count the frames between them. Repeat over `razer` if L14 passed.

- Settles: `musicPacketCodes`; `musicCompanionModes`; the music-sync latency.

**L16. White on some segments.** Paint all blue, then send `{"msg":{"cmd":"ptReal","data":{"command":["MwUVAf///w+g/9WhBwAAAAAAAP4="]}}}`.

- Do segments 0-2 alone turn white? Does the whole lamp turn white? Does nothing change?
- Settles: `segmentWhite` (§3.5.4).

**L17. `ptReal` brightness scale.** Send `{"msg":{"cmd":"ptReal","data":{"command":["MwQyAAAAAAAAAAAAAAAAAAAAAAU="]}}}`, then `{"msg":{"cmd":"ptReal","data":{"command":["MwR/AAAAAAAAAAAAAAAAAAAAAEg="]}}}`.

- On a percent lamp, the first is half brightness and the second is out of range (ignored or full).
- Settles: the scale of `33 04` inside `ptReal` (§3.5.2).

**L18. Frames per datagram.** One datagram of 15 frames: the rainbow on all seven segments, then gradient off and the sunset (510 bytes):

```
{"msg":{"cmd":"ptReal","data":{"command":["MwUVAf8AAAAAAAAAAQAAAAAAANw=","MwUVAf9/AAAAAAAAAgAAAAAAAKA=","MwUVAf//AAAAAAAABAAAAAAAACY=","MwUVAQD/AAAAAAAACAAAAAAAANU=","MwUVAQAA/wAAAAAAEAAAAAAAAM0=","MwUVAUsAggAAAAAAIAAAAAAAAMs=","MwUVAYsA/wAAAAAAQAAAAAAAABY=","M6MAAAAAAAAAAAAAAAAAAAAAAJA=","MwUVAf9AAAAAAAAAAQAAAAAAAJw=","MwUVAf9gAAAAAAAAAgAAAAAAAL8=","MwUVAf+AEAAAAAAABAAAAAAAAEk=","MwUVAf+gMAAAAAAACAAAAAAAAEU=","MwUVAdxQeAAAAAAAEAAAAAAAAMY=","MwUVAXgooAAAAAAAIAAAAAAAAPI=","MwUVASgUeAAAAAAAQAAAAAAAACY="]}}}
```

- If the whole lamp shows the sunset, all 15 frames ran. If segments 4-6 keep rainbow colours, the lamp stopped after the 12th frame.
- Grow the datagram towards 46 frames (1472 bytes) the same way, keeping the visible change in the last frames.
- Settles: `lan.maxFramesPerPtReal` (§2.4.6).

**L19. Timing.**

1. Three `turn` or `brightness` datagrams back to back with no gap, then with 1, 5 and 20 ms gaps. Which ones are lost (`damient/docs/protocol/lan.md:103-113`)?
2. The settle time of `devStatus` after a write: 100, 200, 400 ms.
3. `ptReal` colour frames at 5, 10 and 20 datagrams per second for 30 s: how many are skipped?
4. Re-run 1-3 after every firmware update (`damient/docs/protocol/lan.md:347-353`).

- Settles: `lan.datagramGapMs`, `lan.ptRealGapMs`, `lan.maxFps`.

### 10.3 BLE checks (B1-B8)

**B1-B5 need no app code:** a generic BLE app (for example nRF Connect or LightBlue) can scan, read, subscribe and write hex. Together they take about ten minutes and settle the link mode (§6.1).

**B1. Advertisement.** Scan.

- Record the name (which family of §6.2.1), the whole manufacturer data, the flags byte (`0x40`?), `pactType` and `pactCode` (§6.2.2). Compare with `vec ble.adv.h6022` and `vec ble.adv.plain_v1`.
- Compare the name suffix with the Wi-Fi MAC from L1's `device`: the suffix should be the last two bytes of the MAC plus one (§6.2.1).
- Settles: `bleName`; the advertised encryption flag; the BLE-MAC link.

**B2. GATT.** Connect. List the services.

- Confirm service `…1910` with `…2b11` (write without response) and `…2b10` (notify).
- Is `…2b12` present? Read it and decode it with the table in §6.4.
- Subscribe to `…2b10`. Does the descriptor write hang (§6.12 row 5)?
- Settles: the GATT layout; the marker.

**B3. Plaintext.** Write `aa 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 ab` (`aa 01`) without response.

- A notification within 500 ms means a plaintext link (mode 0). Stop here.
- Silence means encrypted: go on.

**B4. V1.** Write the deterministic step 1, `77 d9 a9 97 f4 36 1d 19 7d 5d d8 22 e1 ab 5d 60 67 fe 51 b8` (§6.5).

- Any notification within 2 s means V1. Save its 20 bytes: decoded with `v1Seed` (§6.11), it should start `e7 01`.
- Settles: `bleLinkMode` = 1.

**B5. V2,** only if B3 and B4 stayed silent. Write the 40-byte request `e7 11 01 00 01 02 03 04 05 06 07 08 09 0a 0b 10 56 48 70 b2 6a 24 6b 2a 6c 2b c9 c2 45 bb e9 15 26 e7 87 9d 27 b5 50 fc` (§6.6). iOS negotiates a large enough MTU on its own (§6.7).

- A reply that starts `e7 11 00` means V2. Its length tells the tag: 50 bytes for 16, 46 for 12.
- If all three stay silent: power-cycle the lamp, close every Govee app, and repeat once. Then report the lamp as unreachable over BLE.
- Settles: `bleLinkMode` = 2; `v2TagLen`.

**B6. The `A5` channel.** On the connected link, write `a5 02 90 37`, then `a5 02 83 ff 00 00 29` (§5.5). They go in the clear on every link.

- Record the answer; on a V1 link it arrives base-encoded, like the H6008's `cd ec 50 5e b7`.
- Does the lamp turn red?
- Settles: `hostColourA5`.

**B7. Lifecycle and limits** (needs the app's BLE code).

1. Connect and write nothing: how long until the lamp drops the link? Then with `aa 01` every 2 s: is the link held?
2. Sustained writes at 10, 20, 30 and 50 per second for 30 s, then a burst of 50: any stall or drop (`damient/devices/H61A0.yaml:302-306`)?
3. Drain: after a write, wait 10, 25, 50 and 100 ms before disconnecting. Does the last write apply (`damient/devices/H61A0.yaml:490-494`)?
4. The handshake time from connect to the first command.

- Settles: `ble.keepAliveMs`, `ble.idleReleaseMs`, `ble.maxWritesPerSecond`, `ble.maxFps`.

**B8. Reads and registers** (needs the app's BLE code, because the replies come inside the encrypted session).

1. Identity: `vec frame.read.firmware`, `vec frame.read.hardware`, `vec frame.read.pact`, `vec frame.read.wifi_mac`.
2. State: `vec frame.read.mode`, `vec frame.read.gradual`, `vec frame.read.segments_page1`, `vec frame.read.segments_page2`. Then `vec frame.read.segments_page3`, `vec frame.read.segment_count` and `vec frame.read.ic_count`. Take the count from `aa 0f`, not from page contents: a non-empty 4th record on page 2, or any page-3 record, only says the lamp does not fit the 7-segment, 4-records-per-page model (§3.5.11).
3. Timers: read `vec frame.read.timers_all`, `vec frame.read.sleep` and `vec frame.read.wake`; set a timer, a sleep and a wake in Govee Home; read again; then change one field at a time and diff (§9.8).
4. Optional, at home only: Wi-Fi provisioning to the same network (§6.9). It sends the Wi-Fi password over the air.

- Settles: `segments` (second source); `firmwareVersions`; the timer, sleep and wake layouts; `aa 14` binding (§6.8.4); `wifiProvisioning`.

### 10.4 Cloud checks (C1-C9)

These need the owner's Govee API key. Keep to one request per 6 s (§7.5); the whole list is about 22 requests. Bodies are in §7.3.

| # | Request | Look for | Settles |
|---|---|---|---|
| C1 | `GET /user/devices` | the H8076 entry: `size` max 7, `elementRange` 0-14, Kelvin 2000-9000, the music list (still 6 modes?), snapshot options, `device` | the cloud view today; the `device` id against L1's `device` and B1's name suffix |
| C2 | `POST /device/state` after L2 and L5 | real values for power, brightness, colour and Kelvin; `""` for the rest (`GPR:3229`) | cloud read-back on this lamp |
| C3 | `POST /device/scenes`, `POST /device/diy-scenes` | the H8076's `{id, paramId}` pairs against the H6076's in `sceneCodes[].cloud`; how Rainbow and Karst Cave list their two variants | cloud scene ids; `diyCloud` |
| C4 | `musicMode` `{"musicMode":1,"sensitivity":50,"autoColor":1}` | does the lamp enter Energic? On the H6022 and H612F an accepted `musicMode` arrived as a zeroed frame (`GPR:5189`) | whether the cloud music route works (§4.8.6) |
| C5 | `colorTemperatureK` 4000, then 2000, then 9000, each followed by a state read | clamps, compared with L5 | Kelvin bounds, second source |
| C6 | the headers of every answer | `X-RateLimit-Limit`, `-Remaining`, `-Reset`; `Retry-After` on a 429 | the throttle of §7.5 |
| C7 | `dreamViewToggle` 1, then 0, with no DreamView group set up | any visible effect; does LAN control still work afterwards? | `dreamViewToggle` (§5.1) |
| C8 | `lightScene` with Night Light's id from C3 | the same effect as `vec frame.scene.night_light.2` over LAN | the id mapping |
| C9 | `segmentedColorRgb` `{"segment":[7,8,9,10,11,12,13],"rgb":255}` after painting the lamp black | does anything turn blue? The cloud answers success for phantom indices (`GPR:5197`), so judge by eye | `segments` (cloud second source; §7.3) |

### 10.5 Open questions

Every item below is unresolved by the sources. The app ships with the default, and the test replaces it.

| # | Question | Default until tested | Test |
|---|---|---|---|
| 1 | Is the lamp 7 segments? What do mask bits 7-14 do? | 7; send bits 0-6 only | L8, B8, C9 |
| 2 | Which end is segment 0? | bottom | L9 |
| 3 | Kelvin bounds | 2200-6500 K | L5, C5 |
| 4 | Does the firmware render white itself, and does `devStatus` echo Kelvin? | send `FF FF FF` + Kelvin + companion; remember white in the app | L5 |
| 5 | White on some segments | RGB-mixed white per segment | L16 |
| 6 | `33 05 15 02` inside LAN `ptReal` | send it; fall back to BLE or cloud if L12 fails | L12 |
| 7 | `33 05 15 03` (all levels in one frame) | one `15 02` frame per level | L12 |
| 8 | What segment level 0 does | do not use 0 to blank a segment; paint it black | L12 |
| 9 | The scale of `33 04` inside `ptReal` | percent | L17 |
| 10 | Does `colorwc` lock out later `ptReal`? Which recovery works? | no `colorwc` before or between `ptReal` frames; static colour as `ptReal` when a program may follow | L10 |
| 11 | Do writes wake an off lamp? How long after `turn` 1 is a write safe? | send `turn` 1 first; wait 1 s or for `onOff` 1 | L3 |
| 12 | Does the lamp need a recent scan before commands? Does it answer, and is it primed by, a unicast scan? | scan once per session; manual IP write-only if it never answers | L1, L4 |
| 13 | Scan reply: `H8076` or `H8076A`; is `ip` present? | accept both; use the source address | L1 |
| 14 | Music bytes for Strike and Vibrate; `0f` against `13` | `06`, `07` labelled experimental; `0f` | L15 |
| 15 | Companion music modes | hidden | L15 |
| 16 | Does cloud `musicMode` do anything? | LAN first | C4 |
| 17 | Does `razer` work, at what resolution and rate? | off; animate through `ptReal` | L14 |
| 18 | Does the `status` command exist? | not used | L7 |
| 19 | What `dreamViewToggle` does on a lone lamp | no switch in the UI | C7 |
| 20 | Datagrams of 13, 15 and more frames | at most 12 for app content; one datagram per A3 transfer | L13, L18 |
| 21 | Is the H8076 library the H6076's? Its cloud ids? Two-variant listing? | the H6076 library and ids | §10.1, C3 |
| 22 | Do DIY codes 24 and 800, scene 402 and the legacy codes play? | 24 and 402 offered as experimental; 800 and legacy hidden | L13 |
| 23 | Timer, sleep and wake layouts | Govee Home only; reads only | B8 |
| 24 | BLE link mode, name family, V2 tag length | detect at connect (§6.4) | B1-B5 |
| 25 | Does subscribing hang the link (CCCD)? | subscribe; carry on after 2 s | B2 |
| 26 | BLE idle timeout and write limits | keep-alive 2 s; 30 writes/s; release after 20 s | B7 |
| 27 | Answers to `aa 0f`, `aa 40`, `aa 14`, `aa a5 03` | not relied on | B8 |
| 28 | The `A5` channel | not used | B6 |
| 29 | Is the cloud `device` id the Wi-Fi MAC, and the BLE suffix MAC + 1? | bind by name suffix with the 16-bit +1 rule (§6.2.1, §6.8.4) | C1, B1 |
| 30 | Cloud quota headers | optional | C6 |
| 31 | Keychain after the 7-day re-sign | a quick "paste your key" path | P2 |
| 32 | First-sweep permission behaviour | retry after `reopen()` | P1 |
| 33 | Music-sync latency | unknown; expect 200-500 ms (the H6022 `razer` render lag alone is about 400 ms) | L15 |
| 34 | Shortcuts automation | not promised | P3 |
| 35 | Firmware updates changing any of the above | re-run L19 and the failed tests after an update | L19 |
| 36 | Does the lamp execute `ptReal` over LAN at all? | `lanPtReal` `unknown`: no `lan:ptReal` routes until it passes | L2a |
| 37 | Does `razer` revert on its own after about 60 s without data? What arm settle is safe? | resend every 30 s; wait 100 ms after arming | L14 |
| 38 | Does the speed of library scenes beyond Beshelmek's 49 exist, and does Fight need `defaultIndex`? | upload the stored parameter; speed only when the user picks one | §10.1, L13 |
| 39 | Does the lamp stay locked in a Scenic DreamView, and does dismissing the virtual `DreamViewScenic` device release it? | preflight of §5.1 | C7 |
| 40 | Which login token does `exec-plat` accept for the Tap-to-Run export? | not used until tested | §4.6.4 |
| 41 | BLE: the plaintext verdict for this lamp (the H6072/H60B0 evidence was withdrawn) | detect at connect | B3-B5 |

### 10.6 Items marked "UNVERIFIED - test on the real lamp"

These were tightened by the final verification pass (`docs/research/VERIFICATION.md`). Each is marked inline and waits on the named test.

| Item | Where | Test |
|---|---|---|
| The lamp executes `ptReal` over LAN at all (`lanPtReal`) | §1.1, §1.4 rule 3, §2.4.6, quirk 11 | L2a |
| `colorwc` lock-out of `ptReal`, and which egold recovery works | §2.4.3, quirk 9, §5.4 | L10 |
| Post-power-on wait before optimistic writes (default 1 s); whether writes wake an off lamp | §2.4.1, §2.5 | L3 |
| Whether the lamp answers, and is primed by, a unicast scan | §2.3.4, quirk 17 | L1, L4 |
| `razer` 60 s inactivity revert; arm settle; native resolution (expected 14) | §5.3 | L14 |
| Music-sync latency (estimate 200-500 ms) | §5.6 | L15 |
| DreamView preflight releases the lamp | §5.1 | C7 |
| Cloud segment indices 7-13 do nothing | §7.3 | C9 |
| Speed upload policy (stored body against `defaultIndex`; Fight) | §4.3 | L13 |
| AI body cap of 175 bytes; 196 bytes only after New Years passes | §4.4 | L13 |
| Which login token `exec-plat` accepts | §4.6.4 | account test |
| BLE plaintext verdict (H6072/H60B0 evidence withdrawn) | §6.1 | B3-B5 |
| Companion at 2000 K is cosmetic | §3.7 | L5, B8 |
