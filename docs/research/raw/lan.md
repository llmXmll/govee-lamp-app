# Govee LAN (UDP) API: a complete reference for the H8076 / H8076A floor lamp

Status: research note (raw). Date: 2026-12-01. Area: local LAN control only. The cloud OpenAPI and BLE GATT are covered elsewhere; BLE frames appear here only because the LAN `ptReal` command carries them byte for byte.

All byte values are hex. Every frame shown in this note was recomputed by our own script, `/home/user/scratch-scripts/lan/govee_lan_vectors.py`, run with `python3 -I`. Its full output is in `/home/user/scratch-scripts/lan/govee_lan_vectors.out.txt`. The script cross-checks 26 vectors published in the sources and all 26 pass (Appendix A). No code from the reference repos was run.

Citation format: `<repo-dir>/<path>:<line>` relative to `/home/user/ref/`.

Each item carries an H8076 tag:

| Tag | Meaning |
| --- | --- |
| **confirmed** | A source states it for H8076 itself. |
| **likely** | Shown on a close sibling, or implied by the H8076 cloud capability list (`disforw_goveelife/tests/fixtures/device_responses/h8076_2025-10-16.json`). |
| **unknown** | No evidence either way. |
| **unlikely** | The evidence points against it. |

---

## 0. TL;DR for the app

1. **LAN is officially available on this lamp.** Govee's own LAN list includes H8076 as "Govee Floor Lamp (H8076A)": `damient_govee-toolkit/docs/lan-supported-devices.json:267`, `damient_govee-toolkit/docs/lan-supported-devices.md:310`, mirrored in damient's device listing (`damient_govee-toolkit/devices/listed/govee-lan.yaml:289`). The user must turn on the LAN switch in the Govee Home app (`damient_govee-toolkit/docs/protocol/lan.md:26-29`). **[confirmed]**
2. **Discovery replies are unicast, not multicast.** They go to the requester's IP, always to UDP port **4002**, whatever the source port. A unicast scan sent directly to `<ip>:4001` also gets a reply. So an iOS build without the multicast entitlement can still discover the lamp with unicast scans (§2.3, §2.4). One source disagrees about multicast and is the least trustworthy on this point (§2.3).
3. **Socket recipe.** Use one UDP socket bound to `0.0.0.0:4002` (with SO_REUSEADDR, and SO_REUSEPORT where available) and send everything from it: scans to 4001, commands to 4003. Join `239.255.255.250` on it where the platform allows. This catches every reply under every reply theory in the sources (§3).
4. **What the official API does.** Four commands: `turn`, `brightness`, `colorwc`, `devStatus` (§4.1-4.4). Everything else is undocumented:
   - `status`, whose reply carries `pt` (§4.5)
   - `ptReal`, which carries base64 20-byte BLE frames. Through it run segments, gradient, music, scenes, drawings and per-segment brightness (§4.6).
   - `razer`, the DreamView per-LED streaming channel (§4.7)
5. **Writes are never acknowledged.** Space datagrams to the lamp by at least 5 ms; we recommend 20-50 ms (a third back-to-back command can be lost). Verify with `devStatus` about 400 ms later (the lamp sibling H6022 measured 400 ms) and retry once or twice. `devStatus` never reflects `ptReal`/`razer` writes, scenes, segments or music (§5).
6. **H8076 scenes.** The firmware scenes (Govee scene-library set `c7c91e18`, shared with H6076) play from a single `ptReal` frame `33 05 04 <code> 00..`:

   | Scene | Code | Scene | Code |
   | --- | --- | --- | --- |
   | night_light | 2 | rainbow | 22 |
   | ripple | 35 | stacking | 36 |
   | bouncing_ball | 38 | bubble | 40 |
   | fireworks | 41 | meteor | 50 |
   | white_light | 99 | | |

   Sources: `Galorhallen_govee-local-api/src/govee_local_api/data/model_scenes.json:67,352`. Library scenes with parameters need an `A3` chunked transfer before the code frame, all in one datagram (§4.6.8). **[likely]**

### 0.1 Implications for Lamp Studio

The project's constraints (`docs/ARCHITECTURE.md:10-17`): iOS only, sideloaded with a free Apple ID, **no multicast entitlement**, discovery by unicast. The stub contract in `src/lib/govee/discovery.ts:1-32` already assumes a unicast /24 sweep on 4001 with replies on 4002; the sources support that design (§2.3, §2.4).

**Discovery** (`discoverLamps`, default budget 4000 ms):

- Bind one native UDP socket to `0.0.0.0:4002`.
- Read the phone's IP with `expo-network` `getIpAddressAsync()` (`node_modules/expo-network/build/Network.d.ts:37`). expo-network exposes no netmask, so assume a /24 and offer manual IP entry for other masks.
- Send the 57-byte scan to `.1`-`.254` port 4001 from that same socket, about 2-4 ms apart (0.5-1 s for 254 hosts). Skip the phone's own address.
- Collect replies on 4002 until the budget ends. Keep replies whose `sku` starts with `H8076`.
- Do not send to `x.x.x.255` or `239.255.255.250`. On iOS, sending broadcast or multicast needs the entitlement the app cannot have; this is Apple platform knowledge, not from the repos.

**`probeLamp(ip, 1500)`:** a unicast scan to `ip:4001`, resent once after about 500 ms because UDP can drop it. dreamsync uses a 1 s window (`BrianHuang05_dreamsync/src/dreamsync/output/discovery.py:127`).

**Local Network permission:**

- The first send triggers the iOS prompt. Until the user grants it, sends fail ("No route to host" on macOS, per `damient_govee-toolkit/packages/rust/src/transport/error.rs:159-169`).
- After the grant, close and rebind the socket (`damient_govee-toolkit/packages/rust/src/lan/transport/mod.rs:135-145`) and rerun the sweep.
- Show a "Retry" button rather than an error.

**`transport.capabilities.maxFps` for LAN:**

- **10** for the `ptReal` segment path. One animation frame is one datagram with one `33 05 15 01` frame per distinct colour, up to 15. Keep at least 50 ms between datagrams (§4.6.3, §5.3).
- **20** for the `razer` path, only if the hardware test (§9 step 13) shows H8076 supports it.
- The player already drops frames when a send is still in flight (`docs/ARCHITECTURE.md:126-129`), which matches "a frame sent is not a frame shown" (§4.7.3).

**Read-back:** only power, brightness, colour and white come back over LAN (§4.4). Segments, scenes, music and streamed frames are optimistic state.

**Hardware facts the architecture states without evidence here:** "15 RGBIC segments + white LEDs" (`docs/ARCHITECTURE.md:4`). The 15 segments match the cloud capability list. No LAN source says whether the white comes from dedicated white LEDs or from RGB mixing: **[unknown]**.

---

## 1. Sources and trust ranking

| Rank | Source (dir under `/home/user/ref/`) | Basis | Trust on LAN facts |
| --- | --- | --- | --- |
| 1 | `damient_govee-toolkit` | Packet captures, measured device files (H6022 lamp, H61A0, H6008), golden vectors exercised on hardware. Docs follow Govee's WLAN guide, retrieved 2026-09-04 (`docs/protocol/lan.md:15-16`). | Highest. Measured and dated, and states what was *not* established. |
| 2 | `egold555_Govee-Reverse-Engineering` `Products/H619D.md` | One contributor's hands-on LAN notes on an H619D strip (15 segments). | High for observed facts; single unit and single contributor. Contains one internal inconsistency (see §4.6.10). |
| 3 | `wez_govee2mqtt` | Widely deployed bridge. `docs/LAN.md` plus working code. | High for discovery and transport. |
| 3 | `Galorhallen_govee-local-api` | The library behind Home Assistant's core `govee_light_local`. Widely deployed. | High for the documented commands and the model and scene tables. |
| 3 | `homebridge-plugins_homebridge-govee` | Widely deployed. | High for discovery and reply routing; low on undocumented commands (it avoids LAN `ptReal` except for scenes). |
| 4 | `BrianHuang05_dreamsync` | Uses `razer` and `ptReal` in practice. | Medium. |
| 4 | `Fefedu973_govee-control-center` | App and daemon. | Medium (timings are its own choices). |
| 4 | `Mavrrick_Hubitat-by-Mavrrick` | Hubitat drivers plus per-family LAN scene files (`Basic_Lamp` = H6076). | Medium; the scene files are concrete data. |
| 5 | `JimmyJammed_govee-lan-api-plus` | Says it is not validated on hardware (`docs/VALIDATION.md:7`). | Low. |
| 6 | `lasswellt_govee-homeassistant` | The maintainer has no LAN hardware (`custom_components/govee/api/lan.py:7-8`). Relies on user diagnostics from issue #57. Contradicts itself on reply addressing (§2.3). | Lowest for transport details; useful for user-reported anecdotes (H707B, port conflicts, Docker). |

**Closest relatives of H8076 with evidence:**

- **H6076**, "Floor Lamp (H6076A)":
  - same cloud capability set as H8076, see §8 (`disforw_goveelife/tests/fixtures/device_responses/h6076_2026-01-22.json`)
  - same firmware scene set `c7c91e18` (`Galorhallen_govee-local-api/src/govee_local_api/data/model_scenes.json:143,352`)
  - confirmed answering LAN discovery in user diagnostics (`lasswellt_govee-homeassistant/docs/_research/2026-06-30_30day-issue-sweep.md:1341,1349`)
  - marked as a LAN-API-capable floor lamp in wez's quirk table (`wez_govee2mqtt/src/service/quirks.rs:146-148,300`); H8076 has no entry there, which only means wez relies on the scan reply for it
  - Mavrrick ships LAN scene files for it (`Mavrrick_Hubitat-by-Mavrrick/Govee/v2/Mavrrick.Govee_LAN_API.groovy:653`, `Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json`)
- **H6022**, "Table Lamp 2": a 15-group RGBIC lamp fully measured over LAN by damient (`damient_govee-toolkit/devices/H6022.yaml`). It is the best timing proxy for a lamp.

---

## 2. Transport, envelope and discovery

### 2.1 Ports, addresses, encoding

| Role | Destination | Port | Direction | Source |
| --- | --- | --- | --- | --- |
| Discovery request | `239.255.255.250` (multicast), or broadcast, or a device IP | 4001 | client to device | `damient_govee-toolkit/docs/protocol/lan.md:35`; `wez_govee2mqtt/src/lan_api.rs:20,27` |
| Every reply (scan, devStatus, status) | client IP | 4002 | device to client | `damient_govee-toolkit/docs/protocol/lan.md:36`; `egold555_Govee-Reverse-Engineering/Products/H619D.md:32,35` |
| Control and status requests | device IP | 4003 | client to device | `damient_govee-toolkit/docs/protocol/lan.md:37`; `wez_govee2mqtt/src/lan_api.rs:25` |

The rules of the protocol:

- **Encoding.** UDP datagrams carrying UTF-8 JSON (`damient_govee-toolkit/docs/protocol/lan.md:39`).
- **Envelope.** `{"msg":{"cmd":"<command>","data":{...}}}` (`damient_govee-toolkit/docs/protocol/lan.md:43-45`; `Galorhallen_govee-local-api/src/govee_local_api/message.py:17-21`).
- **Formatting.** Compact separators are what most implementations send (`Galorhallen_govee-local-api/src/govee_local_api/message.py:21`; `BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:106`). JSON with spaces also worked on hardware: egold555's H619D example uses Python's default `json.dumps` (`egold555_Govee-Reverse-Engineering/Products/H619D.md:169`). **[likely]** for H8076.
- **No authentication and no encryption** (`damient_govee-toolkit/docs/protocol/lan.md:9-13`). **[likely]**
- **No acknowledgement of writes.** Unknown commands and malformed frames are ignored in silence (`damient_govee-toolkit/docs/protocol/lan.md:167-170,396-398`). A failed probe therefore looks exactly like an unsupported feature. **[likely]**
- **Stray traffic on 4002.** Non-JSON datagrams can arrive; drop them rather than fail (`Galorhallen_govee-local-api/src/govee_local_api/message.py:269-284`; `damient_govee-toolkit/packages/rust/src/lan/socket.rs:180`).
- **Prerequisite.** "LAN Control" must be on in the Govee Home app (`damient_govee-toolkit/docs/protocol/lan.md:26-29`; `Galorhallen_govee-local-api/README.md:12`). If the switch is missing on a listed model, Govee says: unplug, power on, wait about 30 minutes (`damient_govee-toolkit/docs/lan-supported-devices.md:31-38`). Too-old firmware or hardware can also hide it (`wez_govee2mqtt/src/commands/serve.rs:319-324`). **[confirmed]** that H8076 is on the list.

### 2.2 Scan request and response

**Request.** Exact bytes, 57 bytes:

```
{"msg":{"cmd":"scan","data":{"account_topic":"reserve"}}}
```

Sources: `damient_govee-toolkit/packages/rust/src/lan/discovery.rs:49-51`; `Galorhallen_govee-local-api/src/govee_local_api/message.py:37-41`; `homebridge-plugins_homebridge-govee/lib/connection/lan.js:265-270`.

A user-reported variant `{"msg":{"cmd":"scan","data":{"account":"IH"}}}` also drew replies (`lasswellt_govee-homeassistant/docs/_research/2026-06-30_30day-issue-sweep.md:1346,1380-1382`). That suggests the firmware ignores the `data` content, but only anecdotally: send the documented form.

**Response.** It arrives on port 4002, one per device:

```json
{"msg":{"cmd":"scan","data":{
  "ip":"192.0.2.10","device":"AA:BB:CC:DD:EE:FF","sku":"H6008",
  "bleVersionHard":"1.07.03","bleVersionSoft":"1.01.12",
  "wifiVersionHard":"1.07.03","wifiVersionSoft":"1.01.12"}}}
```

That is a real capture with redacted MAC and IP (`damient_govee-toolkit/tests/fixtures/lan-captures/H6008/scan.json:14-29`). Another real shape, with an 8-byte device id (`lasswellt_govee-homeassistant/docs/govee-protocol-reference.md:1268-1282`):

```json
{"msg":{"cmd":"scan","data":{"ip":"192.168.1.23","device":"1F:80:C5:32:32:36:72:4E","sku":"H618E",
 "bleVersionHard":"3.01.01","bleVersionSoft":"1.03.01","wifiVersionHard":"1.00.10","wifiVersionSoft":"1.02.03"}}}
```

| Field | Type | Notes | Source |
| --- | --- | --- | --- |
| `ip` | string, IPv4 | **May be missing** on some models: R16D0 (homebridge #1313) and "some newer devices" (wez #437). Fall back to the datagram's source address. | `wez_govee2mqtt/src/lan_api.rs:482-494`; `homebridge-plugins_homebridge-govee/lib/connection/lan.js:114-118`; `Galorhallen_govee-local-api/src/govee_local_api/controller.py:910-919` |
| `device` | string, colon-hex | The Govee device id. 6 bytes in the redacted capture, 8 bytes in real captures. The cloud uses the same format for H8076 (`"AA:BB:CC:DD:EE:FF:00:82"`, redacted, `disforw_goveelife/tests/fixtures/device_responses/h8076_2025-10-16.json:4`). Correlate by normalised hex. | `lasswellt_govee-homeassistant/custom_components/govee/api/lan_client.py:16-21` |
| `sku` | string | Expect `H8076`; also accept `H8076A`. Galorhallen keys both (`Galorhallen_govee-local-api/src/govee_local_api/light_capabilities.py:546-547`). | |
| `bleVersionHard`, `bleVersionSoft`, `wifiVersionHard`, `wifiVersionSoft` | string | Firmware identity. Log them: behaviour changes with firmware (`damient_govee-toolkit/docs/protocol/lan.md:347-353`). | `wez_govee2mqtt/src/lan_api.rs:201-215` |
| `deviceName` | string, optional | Seen in H619D notes only (`egold555_Govee-Reverse-Engineering/Products/H619D.md:59`). JimmyJammed reads `device_name` (`JimmyJammed_govee-lan-api-plus/src/govee_lan_api_plus/client.py:85`). Treat as optional. | |

Parsing rules:

- Require `device`. Damient also requires `sku` and a parseable `ip` (`damient_govee-toolkit/packages/rust/src/lan/discovery.rs:76-96`).
- If `ip` differs from the source address, wez logs a warning and keeps the reported `ip` (`wez_govee2mqtt/src/lan_api.rs:489-494`).
- For a phone on the same LAN, **use the source address for routing** and keep the reported `ip` only for logging. This is our recommendation; the sources do not settle it.

### 2.3 Are replies unicast or multicast?

**Verdict: unicast, to the requester's IP and port 4002, sent from device port 4002.** Confidence high. **[likely]** for H8076; no H8076-specific capture exists.

Evidence for unicast to 4002:

1. **Capture.** "One multicast request, one unicast reply per unit", with the reply coming `from 192.0.2.10:4002` (`damient_govee-toolkit/tests/fixtures/lan-captures/H6008/scan.json:2,15`). The doc table says "Discovery (response) | unicast back to the client | 4002" (`damient_govee-toolkit/docs/protocol/lan.md:36`). The socket code says "Replies are unicast" (`damient_govee-toolkit/packages/rust/src/lan/socket.rs:130-133`); the multicast join there exists only to see other clients' scans and failing it is harmless: "replies still arrive".
2. **Hardware notes.** "The device always replies to port **4002** on the sender's host — not back to whatever ephemeral port you sent from" (`egold555_Govee-Reverse-Engineering/Products/H619D.md:35`, repeated at `:196`).
3. **wez documentation.** "The Govee device will respond to the source IP address of the packets sent from Govee2MQTT, but UDP port `4002` will be used instead of the originating port" (`wez_govee2mqtt/docs/LAN.md:33-36`).
4. **Designs that only work if this is true:**
   - wez sends every command and `devStatus` from a fresh ephemeral socket (`wez_govee2mqtt/src/lan_api.rs:218-225,360-365`) and receives on a `0.0.0.0:4002` listener that joins no group (`wez_govee2mqtt/src/lan_api.rs:457-465`).
   - homebridge sends `devStatus` from an ephemeral sender (`homebridge-plugins_homebridge-govee/lib/connection/lan.js:93,222,318-334`) and handles replies only on its 4002 receiver (`homebridge-plugins_homebridge-govee/lib/connection/lan.js:174-190`).
   - dreamsync listens on 4002 with no join and scans from a separate ephemeral socket (`BrianHuang05_dreamsync/src/dreamsync/output/discovery.py:79-89`).

   Caveat: 239.255.255.250 is also the SSDP group, so a host may already be a member through another service. "Works without a join" is therefore supporting evidence, not proof. Items 1-3 are direct statements.

Evidence for multicast replies, and why it is weaker:

- lasswellt states scan replies are multicast to `239.255.255.250:4002` and that the group must be joined or "binding port 4002 alone yields zero devices" (`lasswellt_govee-homeassistant/docs/govee-protocol-reference.md:1246-1254`; `lasswellt_govee-homeassistant/custom_components/govee/api/lan.py:39-45`).
- The same repo contradicts itself:
  - "Replies -> our :4002 (unicast OR multicast, firmware-dependent)" (`lasswellt_govee-homeassistant/custom_components/govee/api/lan.py:37`)
  - "Devices reply unicast to our 4002 source" (`lasswellt_govee-homeassistant/custom_components/govee/api/lan.py:517`)
  - `devStatus` replies "are unicast back to the sender's source port" (`lasswellt_govee-homeassistant/docs/govee-protocol-reference.md:1228`; `lasswellt_govee-homeassistant/custom_components/govee/api/lan_client.py:281`). That contradicts wez, homebridge and egold555 above.
- Its maintainer has no LAN hardware (`lasswellt_govee-homeassistant/custom_components/govee/api/lan.py:7-8`).
- Its claim to mirror wez is wrong: wez's 4002 listener joins no group (`wez_govee2mqtt/src/lan_api.rs:457`).
- A likely explanation for its issue #57 symptom is a Docker or bridge networking problem, which the same sweep reports (`lasswellt_govee-homeassistant/docs/_research/2026-06-30_30day-issue-sweep.md:1355`).

**Practical consequence.** Bind 4002, join the group where possible, and send from the 4002 socket. That covers unicast-to-4002 (the main theory), multicast-to-4002, and reply-to-source-port alike. Source: `Galorhallen_govee-local-api/src/govee_local_api/controller.py:423-441,995-1002`.

### 2.4 Unicast and broadcast scans

**A unicast scan `<device-ip>:4001` gets a normal scan reply on 4002.** **[likely]** for H8076.

Implementations that use it on purpose:

| Implementation | What it does | Source |
| --- | --- | --- |
| Galorhallen | Scans queued and manual IPs every discovery tick | `Galorhallen_govee-local-api/src/govee_local_api/controller.py:662-679` |
| wez | `scan_ip`, with a 10 s wait; "scan list" for static IPs | `wez_govee2mqtt/src/lan_api.rs:575-597`; `wez_govee2mqtt/docs/LAN.md:52-55` |
| dreamsync | `probe_devices`, "Directly query known LAN IPs that may not answer multicast discovery", 1 s window | `BrianHuang05_dreamsync/src/dreamsync/output/discovery.py:125-175` |
| homebridge | Scans every host of configured subnets ("they reply on 4002"), capped at 1024 hosts | `homebridge-plugins_homebridge-govee/lib/connection/lan.js:229-261,274-279` |
| Fefedu | Multicast plus `255.255.255.255` plus the target IP | `Fefedu973_govee-control-center/daemon/src/govee-lan.js:91`; `Fefedu973_govee-control-center/server/lan.js:146-157` |
| lasswellt | Probe battery including a unicast `scan` | `lasswellt_govee-homeassistant/custom_components/govee/api/lan.py:105-109` |

**Directed broadcast (`x.x.x.255:4001`) and global broadcast (`255.255.255.255:4001`) also work:**

- wez options `broadcast_all` and `global_broadcast` (`wez_govee2mqtt/src/lan_api.rs:36-46,402-426`; `wez_govee2mqtt/docs/LAN.md:49-50`)
- "also works via broadcast `255.255.255.255`" (`egold555_Govee-Reverse-Engineering/Products/H619D.md:43`)
- Some newer models (H707B) **ignore multicast and answer only a directed broadcast** (`lasswellt_govee-homeassistant/docs/govee-protocol-reference.md:1256-1262`; `lasswellt_govee-homeassistant/docs/_research/2026-06-30_30day-issue-sweep.md:1347`). User report only.

**Multicast is often unreliable on Wi-Fi.** Routers may block WLAN-to-LAN multicast (`wez_govee2mqtt/docs/LAN.md:19-20,43-47`). Send the scan with multicast TTL 2 (`Galorhallen_govee-local-api/src/govee_local_api/protocol.py:37`; `JimmyJammed_govee-lan-api-plus/src/govee_lan_api_plus/client.py:69`), Fefedu uses 4 (`Fefedu973_govee-control-center/server/lan.js:99`). Send it on every interface with IP_MULTICAST_IF (`Galorhallen_govee-local-api/src/govee_local_api/protocol.py:38-42`; `BrianHuang05_dreamsync/src/dreamsync/output/discovery.py:53-69`).

### 2.5 Discovery strategy for the phone app

**Platform notes.** None of these appear in the reference repos except the macOS one; verify against Apple and Android documentation.

- **iOS 14 and later.** Talking to LAN hosts requires the Local Network permission (`NSLocalNetworkUsageDescription` in Info.plist). Damient's macOS app needs the same key, and without it "macOS blocks the multicast of the `lan` scan: No route to host" (`damient_govee-toolkit/apps/desktop/src-tauri/Info.plist:17-19`; `damient_govee-toolkit/packages/rust/src/transport/error.rs:159-169`).
- **Refused sockets.** A socket that sent before permission was granted can keep the refusal; damient closes and rebinds it (`damient_govee-toolkit/packages/rust/src/lan/transport/mod.rs:135-145`; `damient_govee-toolkit/packages/rust/crates/server/CHANGELOG.md:18-19`). Do the same on iOS.
- **Multicast entitlement (iOS).** Sending to multicast or broadcast addresses requires the `com.apple.developer.networking.multicast` entitlement, which Apple grants on request. Platform knowledge, not from the repos.
- **Android.** Receiving multicast needs a `WifiManager.MulticastLock` and `CHANGE_WIFI_MULTICAST_STATE`. Unicast replies to 4002 need neither. Platform knowledge.
- **Expo.** Raw UDP needs a native module, such as `react-native-udp` or a custom Expo module, in a development build; Expo Go cannot do it. Platform knowledge.

**Recommended discovery order.** For Lamp Studio, step 2 does not apply (no multicast entitlement) and steps 1 and 3 are the whole of discovery (§0.1).

1. **Cached IP.** On start, send a unicast `scan` to the last known IP and wait about 1 s, as dreamsync does (`BrianHuang05_dreamsync/src/dreamsync/output/discovery.py:127`). Damient keeps known devices for 7 days (`damient_govee-toolkit/packages/rust/src/lan/transport/options.rs:46`).
2. **Multicast and directed broadcast.** If the entitlement and the platform allow, scan `239.255.255.250:4001` and the subnet's `x.x.x.255:4001`, then collect for 2-3 s:
   - homebridge 2 s (`homebridge-plugins_homebridge-govee/lib/connection/lan.js:11`)
   - damient 2 s (`damient_govee-toolkit/packages/rust/src/lan/transport/options.rs:39`)
   - wez 3 s (`wez_govee2mqtt/src/lan_api.rs:55-57`)
3. **Fallbacks without multicast.** Either take an IP entered by the user, or sweep the /24 with unicast scans: 254 datagrams of 57 bytes, paced a few ms apart. Accept the first reply whose `sku` is H8076 or H8076A and whose `device` matches the cloud id. homebridge does exactly this for configured subnets (`homebridge-plugins_homebridge-govee/lib/connection/lan.js:274-279`). The cloud API gives no LAN IP (`JimmyJammed_govee-lan-api-plus/docs/GETTING_STARTED.md:7`).
4. **Keep it fresh.** Rescan periodically, so DHCP moves are noticed and devices that want a recent scan stay primed:
   - Galorhallen every 10 s (`Galorhallen_govee-local-api/src/govee_local_api/controller.py:48`)
   - homebridge 60 s by default, minimum 30 s (`homebridge-plugins_homebridge-govee/lib/utils/constants.js:17,58`)
   - damient 60 s (`damient_govee-toolkit/packages/rust/src/lan/transport/options.rs:40`)
   - lasswellt 300 s (`lasswellt_govee-homeassistant/docs/govee-protocol-reference.md:1264-1266`)
   - wez re-sends with backoff from 2 s to a 60 s cap (`wez_govee2mqtt/src/lan_api.rs:521-540`)

   For a phone app, rescan when the app comes to the foreground and every 30-60 s while a control screen is open.
5. **Address changes.** When a known `device` answers from a new address, update the IP. Galorhallen saw this live: "H6159 moving .58→.74" (`Galorhallen_govee-local-api/src/govee_local_api/controller.py:933-946`). Also revoke any other device that claimed the same IP (`homebridge-plugins_homebridge-govee/lib/connection/lan.js:120-129,158-164`).
6. **Scan before control.** "Newer firmware also requires a RECENT scan before it will accept local control". In one report (H707B), a broadcast scan followed by `turn` worked where a bare `turn` failed (`lasswellt_govee-homeassistant/docs/_research/2026-06-30_30day-issue-sweep.md:1348`). Anecdotal, but cheap to honour: send a unicast scan before the first command of a session. **[unknown]** for H8076.

---

## 3. Sockets and ports

### 3.1 Must we bind 4002?

- **To receive any reply, yes.** Every reply (scan, `devStatus`, `status`) goes to port 4002 on our host (§2.3). Every implementation that reads replies binds 4002:
  - `wez_govee2mqtt/src/lan_api.rs:457-465`
  - `Galorhallen_govee-local-api/src/govee_local_api/controller.py:437`
  - `homebridge-plugins_homebridge-govee/lib/connection/lan.js:218`
  - `BrianHuang05_dreamsync/src/dreamsync/output/discovery.py:82`
  - `JimmyJammed_govee-lan-api-plus/src/govee_lan_api_plus/client.py:63`
  - `Fefedu973_govee-control-center/server/lan.js:96`
  - `damient_govee-toolkit/packages/rust/src/lan/socket.rs:108-127`
- **To send commands, no.** The device accepts commands from any source port:
  - wez uses a fresh ephemeral socket per command (`wez_govee2mqtt/src/lan_api.rs:218-225,360-365`)
  - dreamsync opens a socket per send (`BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:109-115`)
  - homebridge sends from an ephemeral sender (`homebridge-plugins_homebridge-govee/lib/connection/lan.js:93,222,356`)

  A write-only fallback therefore works if 4002 cannot be bound.
- **Recommended: one socket for everything**, bound to `0.0.0.0:4002`, used both to send (scan to 4001, commands to 4003) and to receive:
  - `Galorhallen_govee-local-api/src/govee_local_api/controller.py:995-1002` sends commands from the 4002-bound transport
  - `damient_govee-toolkit/packages/rust/src/lan/socket.rs:1-6`: "The one UDP socket the transport reuses"
  - `Fefedu973_govee-control-center/server/lan.js:50-60,96`

  Damient also says never to recreate the socket per send (`damient_govee-toolkit/docs/protocol/lan.md:130-131`).

### 3.2 Socket options and pitfalls

- **Options.** Set SO_REUSEADDR, and SO_REUSEPORT where present, before bind; set SO_BROADCAST for broadcast scans (`Galorhallen_govee-local-api/src/govee_local_api/controller.py:425-437`; `damient_govee-toolkit/packages/rust/src/lan/socket.rs:115-127`).
- **Load-balancing trap.** Two sockets bound to the same port under SO_REUSEPORT have unicast datagrams load-balanced between them on Linux. Each then sees only part of the replies:
  - `lasswellt_govee-homeassistant/custom_components/govee/api/lan_client.py:376-387` ("~50/50")
  - `Galorhallen_govee-local-api/src/govee_local_api/controller.py:154-156`

  Inside one app, keep exactly one 4002 socket.
- **Port conflict.** Another program holding 4002 without reuse makes the bind fail (`wez_govee2mqtt/src/lan_api.rs:457-465`; `lasswellt_govee-homeassistant/docs/_research/2026-06-30_30day-issue-sweep.md:1350`). This is unlikely on a phone. Degrade to write-only plus cloud state.
- **Multicast settings.** TTL 2 and IP_MULTICAST_IF per interface; IP_ADD_MEMBERSHIP is optional (`Galorhallen_govee-local-api/src/govee_local_api/protocol.py:37-46`).
- **Read buffer.** Replies are small. Damient reads up to 4096 bytes (`damient_govee-toolkit/packages/rust/src/lan/socket.rs:20`) and dreamsync uses 4096 (`BrianHuang05_dreamsync/src/dreamsync/output/discovery.py:100`).
- **Matching replies.** Replies carry no request id. Match by source IP and `cmd`; drop foreign or unknown datagrams (`damient_govee-toolkit/packages/rust/src/lan/socket.rs:180`; `homebridge-plugins_homebridge-govee/lib/connection/lan.js:174-188`; `Galorhallen_govee-local-api/src/govee_local_api/controller.py:891-902`). Serialise outstanding reads per device, as JimmyJammed does (`JimmyJammed_govee-lan-api-plus/src/govee_lan_api_plus/client.py:25-26`).

---

## 4. Commands (all to `<device-ip>:4003`)

### 4.1 `turn`: power. [likely]

```
{"msg":{"cmd":"turn","data":{"value":1}}}     41 bytes, on
{"msg":{"cmd":"turn","data":{"value":0}}}     41 bytes, off
```

Sources: `damient_govee-toolkit/docs/protocol/lan.md:78`; `Galorhallen_govee-local-api/src/govee_local_api/message.py:58-62`; captured on H6008 (`damient_govee-toolkit/tests/fixtures/lan-captures/H6008/turn.json:8-19`). `value` is an integer, 0 or 1.

Notes:

- **Power restores stored state.** Power-on brings the lamp back at its stored brightness, so a lamp turned off at brightness 1 lights at the minimum. Damient saw this on H6022 over the cloud (`damient_govee-toolkit/devices/H6022.yaml:459-461`). Expect the same over LAN. **[likely]**
- **Wait after power-on.** Wait before the next command:
  - Fefedu sleeps 100 ms after `turn` before brightness or colour (`Fefedu973_govee-control-center/daemon/src/govee-lan.js:137-142`)
  - dreamsync waits 0.8 s after power-on and 0.3 s after brightness (`BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:576-580`)
- **Interaction with `razer`.** A `turn` sent while `razer` is armed ends the channel on H61A0 (`damient_govee-toolkit/devices/H61A0.yaml:342-346`) but not on the H6022 lamp (`damient_govee-toolkit/devices/H6022.yaml:343-345`). See §4.7. **[unknown]** for H8076.

### 4.2 `brightness`: global brightness. [likely]

```
{"msg":{"cmd":"brightness","data":{"value":50}}}     48 bytes
```

Documented range 1-100, integer percent (`damient_govee-toolkit/docs/protocol/lan.md:79`). The H8076 cloud range is 1-100 (`disforw_goveelife/tests/fixtures/device_responses/h8076_2025-10-16.json:44-50`, `brightness.range`).

Firmware handling of out-of-range values differs by model, so **always clamp to 1..100 in the app**:

| Model | 0 | Above 100 | Source |
| --- | --- | --- | --- |
| H6022 (lamp) | Stored; renders the **minimum, not off**; `onOff` stays 1 | 101, 200 and 255 read back 100 | `damient_govee-toolkit/devices/H6022.yaml:287-290` |
| H61A0 | Clamped to 1 | | `damient_govee-toolkit/devices/H61A0.yaml:207` |
| H6008 | Stored and reads 0 | Stores the raw byte: 101 reads 101, and 200 reads **-56** | `damient_govee-toolkit/tests/fixtures/lan-captures/H6008/brightness.json:2,20-41` |

General doc statement: "`0` does **not** turn a device off" and a negative value is ignored (`damient_govee-toolkit/docs/protocol/lan.md:154-158`).

`brightness` sent while `razer` is armed applies and keeps the channel, on every model measured (`damient_govee-toolkit/docs/protocol/lan.md:240-241`; `damient_govee-toolkit/devices/H6022.yaml:343-345`). It is also safe alongside `ptReal` segment mode on H619D (`egold555_Govee-Reverse-Engineering/Products/H619D.md:94`). **[likely]**

### 4.3 `colorwc`: whole-lamp colour or white temperature. [likely]

```
RGB:    {"msg":{"cmd":"colorwc","data":{"color":{"r":255,"g":0,"b":0},"colorTemInKelvin":0}}}      85 bytes
White:  {"msg":{"cmd":"colorwc","data":{"color":{"r":0,"g":0,"b":0},"colorTemInKelvin":4000}}}    86 bytes
```

Sources: `damient_govee-toolkit/docs/protocol/lan.md:80`; `Galorhallen_govee-local-api/src/govee_local_api/message.py:72-100`; `wez_govee2mqtt/src/lan_api.rs:239-261`. Captured on H6008 (`damient_govee-toolkit/tests/fixtures/lan-captures/H6008/colorwc.json:8-29`).

**Semantics:**

- **Both fields are sent every time.** `color` has r, g, b as 0-255 integers; `colorTemInKelvin` is an integer, 0 or a kelvin value.
- **Kelvin over 0 wins.** "a non-zero `colorTemInKelvin` wins: the device converts the temperature to RGB itself and ignores `color`. Set it to `0` to apply the `r`/`g`/`b` values" (`damient_govee-toolkit/docs/protocol/lan.md:83-85`).
- **Encoders disagree on what to send when the caller gives both.**
  - Galorhallen resolves it in the encoder and never sends both: RGB is chosen and kelvin is sent as 0 (`Galorhallen_govee-local-api/src/govee_local_api/message.py:82-93`; `Galorhallen_govee-local-api/tests/test_message.py:44-50`).
  - homebridge sends both: its own RGB approximation of the temperature plus the kelvin (`homebridge-plugins_homebridge-govee/lib/utils/command-builder.js:479-485`). Per damient the device ignores that RGB, so the two approaches agree on what the device does.
  - **Recommendation:** never send both. Send `color:{0,0,0}` with kelvin, or the RGB with `colorTemInKelvin:0`. Damient is more trustworthy here because its behaviour is measured; Galorhallen's rule is an encoder choice, not a device fact.
- **Colour and white are mutually exclusive in state.** Setting kelvin zeroes `color` in `devStatus`; setting RGB zeroes `colorTemInKelvin` (`damient_govee-toolkit/docs/protocol/lan.md:162-165`). Captured: white reads `color {0,0,0}, colorTemInKelvin 2700` and red reads `colorTemInKelvin 0` (`damient_govee-toolkit/tests/fixtures/lan-captures/H6008/devStatus.json:16-41`). `devStatus` therefore tells you which mode the lamp is in.
- **Kelvin is clamped silently to the device's range** (`damient_govee-toolkit/docs/protocol/lan.md:159-160`). H6022 and H6008 clamp to 2700-6500 (`damient_govee-toolkit/devices/H6022.yaml:292-297`; `damient_govee-toolkit/tests/fixtures/lan-captures/H6008/colorwc.json:30-79`). Ranges for this family:

  | Model | Range | Source |
  | --- | --- | --- |
  | H8076 (cloud) | 2000-9000 | `disforw_goveelife/tests/fixtures/device_responses/h8076_2025-10-16.json:135-140` |
  | H8076 (Galorhallen, default) | 2000-9000 | `Galorhallen_govee-local-api/src/govee_local_api/light_capabilities.py:14,546` |
  | H6076 (Galorhallen issue #271) | 2700-6500 | `Galorhallen_govee-local-api/src/govee_local_api/light_capabilities.py:325-327` |
  | H6076 (cloud fixture) | 2200-6500 | `disforw_goveelife/tests/fixtures/device_responses/h6076_2026-01-22.json:71-74` |

  So the H8076 white range is **[likely]** 2000-9000 but unverified. Measure it with the clamp test in §9.
- **Interactions:**
  - **With `razer`.** `colorwc` with kelvin above 0 while `razer` is armed applies the white and **ends the channel**; later `0xB0` frames paint nothing (`damient_govee-toolkit/docs/protocol/lan.md:244-250`; `damient_govee-toolkit/devices/H6022.yaml:330-333`; `damient_govee-toolkit/devices/H61A0.yaml:476-479`).
  - **With `ptReal` on H619D.** `colorwc` "silently breaks `ptReal`" on that strip (`egold555_Govee-Reverse-Engineering/Products/H619D.md:104,178,194`). This is not seen on the H6022 or H61A0, where masked `ptReal` frames painted over a `colorwc` colour (`damient_govee-toolkit/devices/H6022.yaml:491-497`; `damient_govee-toolkit/devices/H61A0.yaml:499-502`). **[unknown]** for H8076; test it (§9).

### 4.4 `devStatus`: read state. [likely]

```
request:  {"msg":{"cmd":"devStatus","data":{}}}      37 bytes, to 4003
reply:    {"msg":{"cmd":"devStatus","data":{"onOff":1,"brightness":100,"color":{"r":255,"g":0,"b":0},"colorTemInKelvin":0}}}   to 4002
```

Sources: `damient_govee-toolkit/docs/protocol/lan.md:81,87-101`; `damient_govee-toolkit/tests/fixtures/lan-captures/H6008/devStatus.json:8-44`.

| Field | Type | Notes |
| --- | --- | --- |
| `onOff` | int 0/1 (accept bool too) | wez accepts a bool, a number or null (`wez_govee2mqtt/src/lan_api.rs:287-300`) |
| `brightness` | int | Parse as a signed int, because H6008 can return -56 (§4.2). Clamp for display. |
| `color` | `{r,g,b}` | `{0,0,0}` in white mode |
| `colorTemInKelvin` | int | 0 in colour mode |

**What it does not report:**

- Scenes, segments, music, gradient, DreamView: only the four fields exist (`lasswellt_govee-homeassistant/docs/govee-protocol-reference.md:1330-1334`; `damient_govee-toolkit/devices/H6022.yaml:522-523`).
- **`ptReal` writes**: "`devStatus` can report the previous state until the next native command" (`damient_govee-toolkit/docs/protocol/lan.md:371-372`; `damient_govee-toolkit/devices/H61A0.yaml:504-505`). The app must keep optimistic state for everything sent by `ptReal` or `razer`.

**Reliability:**

- **Stale after a write.** On H6022, reads up to 330 ms after a command showed the old value and every read from 400 ms showed the new one; the file records `status_settle_ms: 400` (`damient_govee-toolkit/devices/H6022.yaml:262,373-378`). H61A0 was stale up to 61 ms and fresh from 134 ms; it records 150 (`damient_govee-toolkit/devices/H61A0.yaml:314,495-497`). H6008 records 0 (`damient_govee-toolkit/devices/H6008.yaml:166`).
- **Unanswered requests.** On H6022, 7 of 100 requests at rest got no answer within 500 ms (`damient_govee-toolkit/devices/H6022.yaml:378-380`). Resend before declaring the lamp unreachable (`damient_govee-toolkit/docs/protocol/lan.md:125-126`).
- **Silent while `razer` is armed** on H6022, from the arming frame to the disarm (`damient_govee-toolkit/devices/H6022.yaml:359-364`; `damient_govee-toolkit/docs/protocol/lan.md:252-257`).
- **Some devices never answer `devStatus`** (lasswellt issue #164, `lasswellt_govee-homeassistant/custom_components/govee/api/lan.py:193-198`). Support a write-only mode.
- **Freshly powered devices** may miss a 0.5 s window or echo the pre-command state (`lasswellt_govee-homeassistant/docs/_research/2026-06-30_30day-issue-sweep.md:1352-1353`).
- **Idle round trip** on H61A0: median 16 ms, p95 28 ms, max 39 ms, 0 of 30 lost (`damient_govee-toolkit/devices/H61A0.yaml:292-296`).

### 4.5 `status`: undocumented raw status. [unknown]

```
request:  {"msg":{"cmd":"status","data":{}}}       34 bytes
reply:    {"msg":{"cmd":"status","data":{"onOff":1,"brightness":100,"pt":"uwEAsgAI"}}}
```

The reply was captured on H6008 (`damient_govee-toolkit/tests/fixtures/lan-captures/H6008/status.json:8-21`; doc at `damient_govee-toolkit/docs/protocol/lan.md:172-186`). Galorhallen defines the message but never sends it (`Galorhallen_govee-local-api/src/govee_local_api/message.py:51-55,251-258`). Fefedu sends both `devStatus` and `status` (`Fefedu973_govee-control-center/server/lan.js:276-280`; `Fefedu973_govee-control-center/daemon/src/govee-lan.js:116-117`).

**Decoding `pt`.** `uwEAsgAI` is `bb 01 00 b2 00 08`: a `0xB2` frame of the razer dialect with a valid XOR (our script confirms). Its length bytes read `01 00` where request frames have `00 01`; a conforming B2 frame would be `bb 00 01 b2 00 08`, and its checksum is identical because XOR does not depend on order. The value is static: it does not change with power, colour or brightness.

**Use.** The payload byte is 1 while `razer` is armed (`damient_govee-toolkit/docs/protocol/lan.md:213-216`). It is the only machine-readable way to check the DreamView/razer arm state. Probe it on H8076; it is harmless.

### 4.6 `ptReal`: BLE frames over LAN

#### 4.6.1 Envelope and encoding

```
{"msg":{"cmd":"ptReal","data":{"command":["<base64 of 20-byte frame>", "..."]}}}
```

Sources: `damient_govee-toolkit/docs/protocol/lan.md:355-367`; `Galorhallen_govee-local-api/src/govee_local_api/message.py:103-123`; `wez_govee2mqtt/src/lan_api.rs:188,247-250`; `BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:252-256`.

- **Frame layout.** Each item is exactly one 20-byte BLE frame: byte 0 is the proType (`33` single write, `a3` chunked), byte 1 the command, bytes 2..18 the payload zero-padded, and **byte 19 the XOR of bytes 0..18** (`damient_govee-toolkit/docs/protocol/ble.md:49-58`; `Galorhallen_govee-local-api/src/govee_local_api/message.py:118-123`; `wez_govee2mqtt/src/ble.rs:479-492`).
- **Base64.** Standard alphabet with `=` padding, 28 characters per frame.
- **Raw hex is not accepted.** H619D "requires base64-encoded 20-byte BLE packets; raw hex LED data does NOT work" (`egold555_Govee-Reverse-Engineering/Products/H619D.md:134,197`).

#### 4.6.2 Support status

- ptReal is not in Govee's documented set. "Some firmwares also execute it from UDP 4003" (`damient_govee-toolkit/docs/protocol/lan.md:364-365`). homebridge: "The local api accepts `ptReal` even though it is not in the documented command set" (`homebridge-plugins_homebridge-govee/lib/utils/command-builder.js:497-503`).
- **H1250 ignores `ptReal` over LAN** (`homebridge-plugins_homebridge-govee/lib/utils/command-builder.js:205-209`; `homebridge-plugins_homebridge-govee/lib/utils/constants.js:866`).
- The **H60B2 tree floor lamp takes its frames over LAN** (`homebridge-plugins_homebridge-govee/lib/utils/constants.js:870-873`).
- Verified over LAN on H6022 and H61A0 for segments, gradient, drawings, scenes and music (`damient_govee-toolkit/devices/H6022.yaml:491-523`; `damient_govee-toolkit/devices/H61A0.yaml:499-541`).
- Scenes over LAN `ptReal` are used by Mavrrick for H6076 (`Mavrrick_Hubitat-by-Mavrrick/Govee/v2/Mavrrick.Govee_LAN_API.groovy:360-381,653`) and by Galorhallen for H8076 (`Galorhallen_govee-local-api/src/govee_local_api/data/model_scenes.json:352`).
- **[likely]** for H8076, at least for scenes; per-frame support still needs testing (§9).

**No reply and no read-back:**

- Nothing comes back, and BLE `AA` replies do not come back over LAN (`damient_govee-toolkit/docs/protocol/lan.md:369-370`).
- `devStatus` does not reflect the write (`damient_govee-toolkit/docs/protocol/lan.md:371-372`).
- Some frames are executed and others dropped in silence (`damient_govee-toolkit/docs/protocol/lan.md:373-374`).

#### 4.6.3 Frames per datagram, ordering, delays

**Several frames per datagram are executed in array order:**

- A chunked transfer and the frame that plays it go in one datagram (`damient_govee-toolkit/docs/protocol/lan.md:365-367`).
- Verified: **up to 12 frames in one datagram** on H61A0, for six type-2 scenes of 34-175 parameter bytes (`damient_govee-toolkit/devices/H61A0.yaml:527-528`).
- 11 frames on H6022 (`damient_govee-toolkit/tests/fixtures/golden/lan/H6022.json:164-181`, rendered per `damient_govee-toolkit/devices/H6022.yaml:507-511`).
- Mavrrick's H6076 "Blossom" scene is 12 frames in one `ptReal` (`Mavrrick_Hubitat-by-Mavrrick/Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json`, entries 8 and 120; decoded by our `decode_mavrrick_scenes.py`).
- **No source reports an upper limit.**

Datagram sizes (from our script):

| Frames | Bytes | Frames | Bytes |
| --- | --- | --- | --- |
| 1 | 76 | 15 | 510 |
| 4 | 169 | 20 | 665 |
| 12 | 417 | 45 | 1440 |

All stay under the 1472-byte unfragmented IPv4 UDP payload.

**Recommendation:**

- Use at most 12 frames per datagram until H8076 is tested at 15 (§9).
- Never split one A3 transfer across datagrams; no source shows that it works.

**Ordering:**

- For a scene: A3 header, then A3 index 1..n, then A3 `ff`, then `33 05 04 <code>` last (`damient_govee-toolkit/docs/protocol/ble.md:598-608`).
- For segments: the gradient frame first, then the masked colour frames. Verified as one datagram on H6022 and H61A0 (`damient_govee-toolkit/devices/H6022.yaml:495-497`; `damient_govee-toolkit/devices/H61A0.yaml:505-508`).

**Delays between datagrams:**

- At least 5 ms to one device (`damient_govee-toolkit/packages/rust/src/lan/transport/mod.rs:38-43`).
- H619D drops `ptReal` "faster than ~20/s" and recommends about 50 ms between commands (`egold555_Govee-Reverse-Engineering/Products/H619D.md:195`).
- **App policy: about 50 ms between `ptReal` datagrams** (20 per second); bundle frames into one datagram instead of sending them faster.

#### 4.6.4 Power and brightness frames

| Frame | Hex | Base64 | Notes |
| --- | --- | --- | --- |
| Power on | `33 01 01 00…00 33` | `MwEBAAAAAAAAAAAAAAAAAAAAADM=` | |
| Power off | `33 01 00 00…00 32` | `MwEAAAAAAAAAAAAAAAAAAAAAADI=` | |
| Brightness 50, percent scale | `33 04 32 00…00 05` | `MwQyAAAAAAAAAAAAAAAAAAAAAAU=` | |
| Brightness 50 percent, 0..255 scale | `33 04 7f 00…00 48` | `MwR/AAAAAAAAAAAAAAAAAAAAAEg=` | |

Layouts: `damient_govee-toolkit/docs/protocol/ble.md:146-166`; `BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:233-249`.

**The brightness scale is a property of the family.** Damient says some families take `1..100` and others `0..255` (`damient_govee-toolkit/docs/protocol/ble.md:152-160`). dreamsync scales to 0-255 in its LAN adapter (`BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:240-249`) but clamps 0-100 in its diagnostic script (`BrianHuang05_dreamsync/dev/scripts/govee_ptreal_diag.py:44-48`). **[unknown]** for H8076.

**Prefer the native `turn` and `brightness` commands**: they are documented and read back through `devStatus`.

#### 4.6.5 Segment colour: `33 05 15 01`. [likely]

```
33 05 15 01 <R G B> <K_hi K_lo> <Rw Gw Bw> <mask, LSB first, bytes 12..18> <xor>
```

Sources: `damient_govee-toolkit/docs/protocol/ble.md:168-201`; family `damient_govee-toolkit/devices/families/lan-segments.yaml:13-21`; `Galorhallen_govee-local-api/src/govee_local_api/message.py:131-141`; `BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:182-230`; `egold555_Govee-Reverse-Engineering/Products/H619D.md:136-152`.

- **Mask.** Bit n is segment n. H8076 has 15 segments, 0..14, matching the cloud `segmentedColorRgb.elementRange` 0..14 (`disforw_goveelife/tests/fixtures/device_responses/h8076_2025-10-16.json:90,101-103`). Values for H8076 (bytes 12..18):
  - all segments: `ff 7f 00 00 00 00 00`
  - segment 0: `01 00 …`
  - segment 14: `00 40 …`
  - segments 0..6: `7f 00 …`
  - segments 7..14: `80 7f …`
- **Bits past the zone count are inert** (`damient_govee-toolkit/docs/protocol/ble.md:190-192`).
- **One colour per frame.** For n colours, send one frame per distinct colour (`BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:201-230`; `egold555_Govee-Reverse-Engineering/Products/H619D.md:174`).
- **For RGB, the kelvin and white-triplet bytes are 0.** Galorhallen and dreamsync write five zero bytes there (`Galorhallen_govee-local-api/src/govee_local_api/message.py:134-140`).
- **White per segment.** The sources disagree:
  - Damient's golden vector paints "white" as RGB `ff ff ff` with kelvin 0 (`damient_govee-toolkit/tests/fixtures/golden/lan/H61A0.json:114-120`).
  - For a temperature, damient says the host must send kelvin **and** its RGB rendering in the second triplet, because "the kelvin value alone leaves the strip dark" (`damient_govee-toolkit/docs/protocol/ble.md:183-186`).
  - For H6022's one-colour sub-mode `33 05 0D`, the firmware rendered the temperature itself (`damient_govee-toolkit/devices/H6022.yaml:90-100`).

  Family dependent: **[unknown]** for H8076.

**Worked examples for H8076** (frame hex, base64, full JSON; from our script):

```
whole lamp red (all 15):  33 05 15 01 ff 00 00 00 00 00 00 00 ff 7f 00 00 00 00 00 5d
  {"msg":{"cmd":"ptReal","data":{"command":["MwUVAf8AAAAAAAAA/38AAAAAAF0="]}}}
segment 0 red:            33 05 15 01 ff 00 00 00 00 00 00 00 01 00 00 00 00 00 00 dc   MwUVAf8AAAAAAAAAAQAAAAAAANw=
segment 14 blue:          33 05 15 01 00 00 ff 00 00 00 00 00 00 40 00 00 00 00 00 9d   MwUVAQAA/wAAAAAAAEAAAAAAAJ0=
three bands (gradient off + 3 masked frames, one datagram, 169 bytes):
  {"msg":{"cmd":"ptReal","data":{"command":["M6MAAAAAAAAAAAAAAAAAAAAAAJA=","MwUVAf8AAAAAAAAAHwAAAAAAAMI=","MwUVAQD/AAAAAAAA4AMAAAAAAD4=","MwUVAQAA/wAAAAAAAHwAAAAAAKE="]}}}
```

Published vectors our builder reproduces:

| Vector | Frame / base64 |
| --- | --- |
| Zones 0..2 red | `MwUVAf8AAAAAAAAABwAAAAAAANo=` |
| Zones 12..14 green | `3305150100ff00000000000000700000000000ad` |
| Zones 0..4 red | `MwUVAf8AAAAAAAAAHwAAAAAAAMI=` |
| White over zones 10..14 | `33051501ffffff0000000000007c0000000000a1` |

Sources: `damient_govee-toolkit/tests/fixtures/golden/lan/H6022.json:100-115`; `damient_govee-toolkit/tests/fixtures/golden/lan/H61A0.json:106-120`.

A full 15-colour rainbow is 15 frames, 510 bytes (Appendix A). That exceeds the verified 12, so send it as two datagrams of 8 and 7 frames about 50 ms apart, or as one datagram once tested.

**Orientation.** On the H6022 lamp, zone 0 is at the base (`damient_govee-toolkit/devices/H6022.yaml:259,302-306,467-470`). **[unknown]** for H8076: paint segment 0 and look.

**Painting segments may change the lamp's mode.** On H6022 (BLE), per-zone brightness applies only in the segment sub-mode 21, which `33 05 15 01` enters (`damient_govee-toolkit/devices/H6022.yaml:188-193,421-426`). On H619D, repainting every segment once enters segment mode after a `colorwc` (`egold555_Govee-Reverse-Engineering/Products/H619D.md:176-186`).

#### 4.6.6 Segment brightness, per-zone levels, gradient

| Frame | Layout | Example (our script) | H8076 |
| --- | --- | --- | --- |
| Masked segment brightness | `33 05 15 02 <level> <mask 4 bytes LE>` (`damient_govee-toolkit/docs/protocol/ble.md:203-217`) | Level 30 on segments 0..6: `33 05 15 02 1e 7f 00…00 40`, `MwUVAh5/AAAAAAAAAAAAAAAAAEA=` | **[unknown]**. Cloud lists `segmentedBrightness` (0..14, 1-7 per call), so the firmware has it. Nobody has probed it inside LAN `ptReal` (`damient_govee-toolkit/docs/protocol/lan.md:308-315`). On H6022 (BLE) it applies only in segment sub-mode 21 (`damient_govee-toolkit/devices/H6022.yaml:188-193`). |
| Per-zone levels | `33 05 15 03 <one level per zone>`; 15 zones fill the frame exactly (`damient_govee-toolkit/docs/protocol/ble.md:219-243`) | Ramp 10..100: `33 05 15 03 0a 10 17 1d 24 2a 31 37 3d 44 4a 51 57 5e 64 37` | **[unknown]** |
| Gradient (zone interpolation) | `33 a3 <0/1>` (`damient_govee-toolkit/docs/protocol/ble.md:245-273`; `damient_govee-toolkit/devices/families/lan-segments.yaml:27-33`) | On `M6MBAAAAAAAAAAAAAAAAAAAAAJE=`, off `M6MAAAAAAAAAAAAAAAAAAAAAAJA=` (match `damient_govee-toolkit/tests/fixtures/golden/lan/H6022.json:148-163`) | **[likely]**. Cloud has `gradientToggle`. Rendered on H61A0 (`damient_govee-toolkit/devices/H61A0.yaml:361-364`); not visible on H6022 (`damient_govee-toolkit/devices/H6022.yaml:438-440`). |

#### 4.6.7 Music (device microphone)

```
33 05 13 <effect> <sensitivity> <soft> <color_mode 0|1> <R G B>
```

Layout: `damient_govee-toolkit/docs/protocol/ble.md:275-317`; `damient_govee-toolkit/devices/families/lan-music.yaml:13-25`, which sets effect 0-7 and sensitivity 0-99.

| Example | Frame | Base64 |
| --- | --- | --- |
| Effect 4, sensitivity 99, blue imposed | `330513046300010000ff000000000000000000bc` | `MwUTBGMAAQAA/wAAAAAAAAAAALw=` |
| Effect 0, firmware colours | `3305130063010000000000000000000000000047` | `MwUTAGMBAAAAAAAAAAAAAAAAAEc=` |

Golden: `damient_govee-toolkit/tests/fixtures/golden/lan/H6022.json:116-131`. Played over LAN on H6022 (`damient_govee-toolkit/devices/H6022.yaml:519-523`) and H61A0 (`damient_govee-toolkit/devices/H61A0.yaml:534-541`).

H8076 mapping, **[unknown]**:

- The cloud enum for H8076 is Energic=1, Rhythm=2, Bounce=3, Hopping=4, Strike=5, Vibrate=6, with sensitivity 0-100, `autoColor` and `rgb` (`disforw_goveelife/tests/fixtures/device_responses/h8076_2025-10-16.json:155-196`, `musicMode`).
- Whether these values equal the BLE `effect` byte is unestablished. Damient warns that "An identifier is not a name" (`damient_govee-toolkit/docs/protocol/ble.md:289-293`).
- Probably `autoColor=1` corresponds to `color_mode 0` and `rgb` to the triplet.
- Some effects may need an `A3 … 41` transfer first (`damient_govee-toolkit/docs/protocol/ble.md:494-531`).
- `devStatus` reports no music state (`damient_govee-toolkit/devices/H6022.yaml:522-523`).

#### 4.6.8 Scenes

**Firmware scenes have no parameters.** One frame `33 05 04 <code lo> <code hi>` plays them:

- "A scene with empty parameters is stored on the device. The last frame alone plays it" (`damient_govee-toolkit/docs/protocol/ble.md:620-621`).
- Verified over LAN on H6022: Rainbow 42 and Fire 40, the H6022's own codes (`damient_govee-toolkit/devices/H6022.yaml:513-517`).
- Verified on H61A0, including code 0 (`damient_govee-toolkit/devices/H61A0.yaml:530-531`).
- Galorhallen sends the same frame (`Galorhallen_govee-local-api/src/govee_local_api/message.py:144-151`).

**H8076 firmware scenes, set `c7c91e18`** (`Galorhallen_govee-local-api/src/govee_local_api/data/model_scenes.json:67,352`). Galorhallen generates this set from Govee's per-model scene library and keeps only parameterless sceneType-0 entries (`Galorhallen_govee-local-api/src/govee_local_api/light_capabilities.py:211-224`). **[likely]**. Galorhallen maps H8076A to `null`, i.e. no scenes (`Galorhallen_govee-local-api/src/govee_local_api/data/model_scenes.json:353`; `Galorhallen_govee-local-api/SUPPORTED_DEVICES.md:275`); so if the lamp reports `H8076A` the list may differ (**[unknown]**).

| Scene | Code | Frame hex | `ptReal` base64 |
| --- | --- | --- | --- |
| night_light | 2 | `3305040200000000000000000000000000000030` | `MwUEAgAAAAAAAAAAAAAAAAAAADA=` |
| rainbow | 22 | `3305041600000000000000000000000000000024` | `MwUEFgAAAAAAAAAAAAAAAAAAACQ=` |
| ripple | 35 | `3305042300000000000000000000000000000011` | `MwUEIwAAAAAAAAAAAAAAAAAAABE=` |
| stacking | 36 | `3305042400000000000000000000000000000016` | `MwUEJAAAAAAAAAAAAAAAAAAAABY=` |
| bouncing_ball | 38 | `3305042600000000000000000000000000000014` | `MwUEJgAAAAAAAAAAAAAAAAAAABQ=` |
| bubble | 40 | `330504280000000000000000000000000000001a` | `MwUEKAAAAAAAAAAAAAAAAAAAABo=` |
| fireworks | 41 | `330504290000000000000000000000000000001b` | `MwUEKQAAAAAAAAAAAAAAAAAAABs=` |
| meteor | 50 | `3305043200000000000000000000000000000000` | `MwUEMgAAAAAAAAAAAAAAAAAAAAA=` |
| white_light | 99 | `3305046300000000000000000000000000000051` | `MwUEYwAAAAAAAAAAAAAAAAAAAFE=` |

Example: `{"msg":{"cmd":"ptReal","data":{"command":["MwUEFgAAAAAAAAAAAAAAAAAAACQ="]}}}`

**Cross-checks:**

- Mavrrick's H6076 file holds the same single-frame scenes (`Mavrrick_Hubitat-by-Mavrrick/Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json`, decoded by our script): Rainbow 22 (`MwUEFgAAAAAAAAAAAAAAAAAAACQ=`, byte-identical, `Mavrrick_Hubitat-by-Mavrrick/Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json:17,133`), Night Light 2, Fireworks 41, Stacking 36, Bouncing Ball 38, Bubble 40, Meteor 50, Ripple 35, plus Leisure 34. It lacks white_light 99.
- One Mavrrick Night Light entry carries a stray byte, `33 05 04 02 00 00 47 …` (entry 14, `Mavrrick_Hubitat-by-Mavrrick/Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json:41`); entry 104 is clean (`Mavrrick_Hubitat-by-Mavrrick/Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json:65`).
- On H6072, BLE Nightlight is also code 2 (`egold555_Govee-Reverse-Engineering/Products/H6072.md:38`).

**Library scenes with parameters** need an `A3` chunked transfer and then the code frame, all in one `ptReal` datagram. The A3 layout (`damient_govee-toolkit/docs/protocol/ble.md:453-492,598-623`; `wez_govee2mqtt/src/ble.rs:377-414`; `Galorhallen_govee-local-api/src/govee_local_api/message.py:154-198`):

```
A3 00 01 <frames> <type> <14 param bytes>  header
A3 <i> <17 param bytes>                     i = 1..
A3 FF <last piece, zero padded>             closing frame
33 05 04 <code lo> <code hi>                plays it
```

- `<frames>` counts the A3 frames, header and closing frame included.
- `<type>` is the library's scene type, 1 or 2 (`damient_govee-toolkit/docs/protocol/ble.md:613-614`).
- **Disagreement on `<type>`.** wez and Galorhallen hard-code `02` (`wez_govee2mqtt/src/ble.rs:380`; `Galorhallen_govee-local-api/src/govee_local_api/message.py:181`); damient uses the library type and played both type-1 scenes on H61A0 (`damient_govee-toolkit/devices/H61A0.yaml:529-530`). Every Mavrrick H6076 scene uses `02` (our decode). **Use the library's type**; damient is measured.
- **Disagreement on tiny parameters (14 bytes or fewer).** wez and Galorhallen produce one frame `a3 ff 01 01 02 …`; damient always emits a header plus a closing frame (`damient_govee-toolkit/packages/rust/src/codec/chunk/mod.rs:149-176`). See Appendix A section 6. Untested on hardware. Real library parameters are usually longer.
- **Empty parameters.** Galorhallen sends the code frame alone (`Galorhallen_govee-local-api/src/govee_local_api/message.py:172`). wez still emits a bogus `a3 ff 01 01 02` frame when the parameter is empty (`wez_govee2mqtt/src/ble.rs:378-397`, since `wez_govee2mqtt/src/lan_api.rs:267` checks only the code). Prefer Galorhallen and damient.

Worked multi-frame example, rebuilt byte-identical to wez's test (forest, code 212, 8 frames; `wez_govee2mqtt/src/ble.rs:583-617`):

```
a3 00 01 07 02 03 26 00 01 00 0a 02 01 ff 19 01 b4 0a 0a d9
a3 01 02 c8 14 05 ff ff 00 00 ff ff ff ff ff 00 ff ff 94 12
a3 02 ff 00 14 01 96 00 00 00 00 23 00 02 0f 05 02 01 ff 0a
a3 03 14 01 fb 00 00 01 fa 0a 04 04 ff 00 b4 ff 00 47 ff b3
a3 04 ff e3 ff 00 00 00 00 00 00 00 00 1a 00 00 00 01 02 5d
a3 05 01 ff 05 01 c8 14 14 02 ee 14 01 00 ff 00 00 00 00 92
a3 ff 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 5c
33 05 04 d4 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 e6
```

H6076's library scenes, which plausibly match H8076's, use 16-bit codes: Ocean 2156, Sunset 2153, Fire 2151, Blossom 2472, Spring 10231 and others. They run 3-12 frames each (our decode of the Mavrrick file). Parameter scenes for H8076 must come from the cloud scene library; that is outside this note's area. **[unknown]** whether H8076's library equals H6076's.

**DIY scenes and snapshots.** The cloud `diyScene` and `snapshot` have no documented LAN form. **[unknown]**

- **Capture and replay.** JimmyJammed captures the phone app's MQTT messages with Frida, stores "the complete LAN message under a named scene", and replays it to `<ip>:4003` (`JimmyJammed_govee-lan-api-plus/docs/CAPTURE.md:3-9`; `JimmyJammed_govee-lan-api-plus/src/govee_lan_api_plus/client.py:167-172`). This is unverified on hardware (`JimmyJammed_govee-lan-api-plus/docs/VALIDATION.md:7`).
- **Cloud and LAN payloads match.** The app's cloud channel and the LAN carry the same `ptReal` payload for scenes in homebridge (`homebridge-plugins_homebridge-govee/lib/utils/command-builder.js:493-503`). A DIY scene captured as `ptReal` frames is therefore plausibly replayable over LAN.
- **For Lamp Studio**, AI-generated programs streamed by the app (segment frames, §4.6.5) are the practical replacement for DIY scenes.

#### 4.6.9 Drawings (A3 type 0x58 or 0x03) and the play frame

The drawing transfers (`damient_govee-toolkit/docs/protocol/ble.md:533-596`) are played by `33 05 0A <code:16le> 5A 00` with code 800: `33050a20035a0000000000000000000000000045`, base64 `MwUKIANaAAAAAAAAAAAAAAAAAEU=` (`damient_govee-toolkit/tests/fixtures/golden/lan/H6022.json:136-137`).

- A drawing "held still paints every LED without the raw segment channel. The device keeps it after the sender stops" (`damient_govee-toolkit/docs/protocol/lan.md:382-384`).
- It is a candidate for **AI-generated static per-LED art** on lamps that support it.
- **[unknown]** for H8076: there is no evidence the H8076 app offers a drawing grid.

#### 4.6.10 Known `ptReal` caveats

- **A colour frame ends the razer channel.** A `ptReal` frame that sets a normal-mode colour ends the razer segment channel; the device then shows its stored zones with the new frame applied (`damient_govee-toolkit/docs/protocol/lan.md:375-376`; `damient_govee-toolkit/devices/H61A0.yaml:501-503`).
- **H619D peculiarities** (one contributor):
  - After a `colorwc`, `ptReal` is ignored until a power cycle (`egold555_Govee-Reverse-Engineering/Products/H619D.md:104,194`).
  - The same file says sending one `ptReal` per segment enters segment mode, and that this must be redone after every off/on cycle (`egold555_Govee-Reverse-Engineering/Products/H619D.md:176-186`).

  The two statements are inconsistent, and damient's measured H6022 and H61A0 show no such lock-out. Treat this as a model-specific risk to test on H8076 (§9, step 7).

### 4.7 `razer`: DreamView per-zone streaming

**[unknown]** for H8076. The cloud lists `dreamViewToggle`, which suggests DreamView firmware, but no source tested `razer` on this lamp family.

#### 4.7.1 Envelope and frame

```
{"msg":{"cmd":"razer","data":{"pt":"<base64 of frame>"}}}

frame = BB <len_hi> <len_lo> <opcode> <payload...> <XOR of all preceding bytes>
```

Sources: `damient_govee-toolkit/docs/protocol/lan.md:188-222`; `BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:122-175`; family `damient_govee-toolkit/devices/families/lan-razer.yaml:13-34`.

- `len` is 16-bit big-endian and counts the payload only, not the `BB`, the length bytes, the opcode or the checksum. An inconsistent length gets the frame dropped silently (`damient_govee-toolkit/docs/protocol/lan.md:201-202`).
- This dialect is variable-length and **does not port** to the 20-byte `0x33` frames (`damient_govee-toolkit/docs/protocol/lan.md:194-195`).

| Opcode | Role | Payload |
| --- | --- | --- |
| `B1` | Enable (1) or disable (0) the channel | `[0/1]` |
| `B0` | Per-zone colours | `[gradient, nbSeg, R,G,B × nbSeg]`; len = 2 + 3·nbSeg |
| `B4` | Zoned variant, some models | `[gradient, nbSeg, (R,G,B,zone) × nbSeg]` |
| `B2` | Armed state, in the `status` reply | `[0/1]` |

Table source: `damient_govee-toolkit/docs/protocol/lan.md:204-209`.

#### 4.7.2 Vectors

Our script reproduces the golden vectors for arm, disarm, 3-zone and 2-zone (`damient_govee-toolkit/tests/fixtures/golden/lan/H6022.json:76-99`; `damient_govee-toolkit/tests/fixtures/golden/lan/H61A0.json:66-104`).

| Frame | Hex | JSON |
| --- | --- | --- |
| Arm | `bb 00 01 b1 01 0a` | `{"msg":{"cmd":"razer","data":{"pt":"uwABsQEK"}}}` |
| Disarm | `bb 00 01 b1 00 0b` | `{"msg":{"cmd":"razer","data":{"pt":"uwABsQAL"}}}` |
| 3 zones R,G,B | `bb 00 0b b0 00 03 ff 00 00 00 ff 00 00 00 ff fc` | pt `uwALsAAD/wAAAP8AAAD//A==` |
| 2 zones | `bb 00 08 b0 00 02 ff 00 00 00 ff 00 01` | pt `uwAIsAAC/wAAAP8AAQ==` |

Example for H8076 with 15 zones as a rainbow and gradient 0: 52-byte frame, 112-byte JSON.

```
bb 00 2f b0 00 0f ff 00 00 ff 66 00 ff cc 00 cc ff 00 66 ff 00 00 ff 00 00 ff 66 00 ff cc 00 cc ff 00 66 ff 00 00 ff 66 00 ff cc 00 ff ff 00 cc ff 00 66 d4
{"msg":{"cmd":"razer","data":{"pt":"uwAvsAAP/wAA/2YA/8wAzP8AZv8AAP8AAP9mAP/MAMz/AGb/AAD/ZgD/zAD//wDM/wBm1A=="}}}
```

Example of `B4`, zone 0 red and zone 14 blue: `bb 00 0a b4 00 02 ff 00 00 00 00 00 ff 0e 09`, pt `uwAKtAAC/wAAAAAA/w4J`. **[unknown]** which models take `B4`.

#### 4.7.3 Behaviour

- **Sequence.** `turn(1)`, then arm `B1 01`, **wait**, then stream `B0` (`damient_govee-toolkit/docs/protocol/lan.md:211`).
- **Arm settle.** On H61A0, 0 ms rendered nothing in 4 of 4 tries; 20 ms worked 1 time in 2; 50 ms always worked, so the file records 50 ms (`damient_govee-toolkit/devices/H61A0.yaml:309-312,481-489`). dreamsync sends the arm right after `turn` with no wait (`BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:323-332`). **App: wait at least 100 ms after arming.**
- **Keep-alive.** "The device reverts to its previous mode if no LED data is received within 60 seconds" (`BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:163-164`). Damient says the colours hold only while armed and a disarm ends them (`damient_govee-toolkit/docs/protocol/lan.md:231-234`). For a static look, resend a frame every 30 s or so. Source: one implementation (dreamsync), medium confidence.
- **What ends the channel:**
  - a white `colorwc` (§4.3)
  - a `ptReal` colour frame (§4.6.10)
  - `turn`, on some models: H61A0 yes, the H6022 lamp no
  - `brightness` does **not** end it

  Sources: `damient_govee-toolkit/docs/protocol/lan.md:236-250`.
- **Arming after a white** shows the lamp dark until the first frame on H6022 (`damient_govee-toolkit/devices/H6022.yaml:332-333`).
- **No `devStatus` while armed** on H6022 (`damient_govee-toolkit/devices/H6022.yaml:359-364`). Use `status` and its `B2` byte to confirm the arm (`damient_govee-toolkit/docs/protocol/lan.md:213-216`).
- **Gradient byte.** 1 interpolates and wraps the last zone back to the first; 0 gives hard edges (`damient_govee-toolkit/docs/protocol/lan.md:259-267`). dreamsync defaults to 1 (`BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:122-125`).
- **Zone count is not fixed:**
  - `nbSeg` can be 1..255 (`damient_govee-toolkit/docs/protocol/lan.md:269-272`).
  - H6022 renders up to 132, its LED count; 133 and above draw nothing (`damient_govee-toolkit/devices/H6022.yaml:256-257,308-312`).
  - Measure the H8076 native resolution with the changepoint sweep (`damient_govee-toolkit/docs/protocol/lan.md:274-283`) and record the zone-0 end and any fold-back (`damient_govee-toolkit/docs/protocol/lan.md:285-291`).
- **Frame rate falls with zone count.** "A frame sent is not a frame shown" (`damient_govee-toolkit/docs/protocol/lan.md:330-342`).

  | Model | Zones | Clean rate | Source |
  | --- | --- | --- | --- |
  | H6022 lamp | 12 | 25 Hz | `damient_govee-toolkit/devices/H6022.yaml:268-273` |
  | H6022 lamp | 33 | 20 Hz | same |
  | H6022 lamp | 44 | 8 Hz | same |
  | H6022 lamp | 66 | 6 Hz | same |
  | H6022 lamp | 132 | 3 Hz | same |
  | H61A0 | 20 | 40 Hz | `damient_govee-toolkit/devices/H61A0.yaml:316-321` |
  | H61A0 | 60 | 25 Hz | same |
  | H61A0 | 120 | 20 Hz | same |

  H6022 shows a frame about 400 ms after it is sent (`damient_govee-toolkit/devices/H6022.yaml:354-357`). dreamsync defaults to 30 fps over 15 segments (`BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:68-74`). **App: about 20 Hz at 15 zones, then tune by eye.**
- **DreamView lock.** A device can stay locked to a Govee DreamView session after the Govee app closes; dreamsync turns DreamView off through the cloud `dreamViewToggle` first (`BrianHuang05_dreamsync/README.md:116-122`; `BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:585-592`). H8076 exposes `dreamViewToggle` in the cloud. **[likely]** relevant.
- **Misnamed "variant" bytes.** dreamsync's diagnostic script tries razer "variant" bytes `0xFA` ("dreamview"), `0x0E` ("chroma") and `0x20` ("govee"), but writes them into the **length-low position**: `BB 00 <variant> B0 01 <n> …` (`BrianHuang05_dreamsync/dev/scripts/govee_diag.py:39-51`). A wrong length gets the frame dropped silently (`damient_govee-toolkit/docs/protocol/lan.md:201-202`), so these are malformed frames, not protocol variants. Ignore them.

---

## 5. Timing, rate limits, loss and retries

### 5.1 What implementations do

| Implementation | Command spacing | Status read and verify | Retries | Discovery |
| --- | --- | --- | --- | --- |
| damient | `COMMAND_GAP` 5 ms (`damient_govee-toolkit/packages/rust/src/lan/transport/mod.rs:38-43`) | Status timeout 500 ms, verify interval 1 s (`damient_govee-toolkit/packages/rust/src/lan/transport/options.rs:44-45`); settle 0/150/400 ms per model | Resend unanswered `devStatus` (`damient_govee-toolkit/docs/protocol/lan.md:125-126`) | Window 2 s, refresh 60 s (`damient_govee-toolkit/packages/rust/src/lan/transport/options.rs:39-40`) |
| wez | None | Resend `devStatus` every 350 ms for up to 10 s (`wez_govee2mqtt/src/lan_api.rs:599-616`); after a write, poll until it matches, 5 s deadline, 100 ms sleeps (`wez_govee2mqtt/src/service/state.rs:258-282`) | Implicit through polling | Backoff 2 s to 60 s (`wez_govee2mqtt/src/lan_api.rs:521-540`); `scan_ip` waits 10 s |
| Galorhallen | None | `devStatus` to all devices every 5 s (`Galorhallen_govee-local-api/src/govee_local_api/controller.py:50,692-702`) | None | Every 10 s; evict after 30 s (`Galorhallen_govee-local-api/src/govee_local_api/controller.py:48-49`) |
| homebridge | None | Poll every 30 s by default, minimum 10 (`homebridge-plugins_homebridge-govee/lib/utils/constants.js:16,57`) | Falls through to AWS only if the send errors (`homebridge-plugins_homebridge-govee/lib/platform.js:1195-1230`) | Window 2 s; rescan 60 s (`homebridge-plugins_homebridge-govee/lib/connection/lan.js:11`; `homebridge-plugins_homebridge-govee/lib/utils/constants.js:17`) |
| Fefedu server | None | Refresh at 0.8 s and 2.5 s (`Fefedu973_govee-control-center/server/lan.js:310-311`); verify after 1.6 s, wait 0.7 s (`Fefedu973_govee-control-center/server/env.js:20-21`) | 2 (`Fefedu973_govee-control-center/server/env.js:22`; `Fefedu973_govee-control-center/server/lan.js:316-379`) | Every 10 s; poll 30 s (`Fefedu973_govee-control-center/server/env.js:13-14`) |
| Fefedu daemon | 100 ms after `turn` (`Fefedu973_govee-control-center/daemon/src/govee-lan.js:140`) | Timeout 900 ms; verify after 1 s (`Fefedu973_govee-control-center/daemon/config.example.json:13-14`) | Once (`Fefedu973_govee-control-center/daemon/config.example.json:15`; `Fefedu973_govee-control-center/daemon/src/govee-lan.js:236-249`) | Multicast, broadcast and target IP (`Fefedu973_govee-control-center/daemon/src/govee-lan.js:91`) |
| Mavrrick | n/a | `devStatus` retry every 3000 ms, maximum 2, with a 100 ms wait loop (`Mavrrick_Hubitat-by-Mavrrick/Govee/v2/Mavrrick.Govee_LAN_API.groovy:851-898`) | 2 | Hub cron |
| dreamsync | 0.8 s after power-on, 0.3 s after brightness (`BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:576-580`); 30 fps cap | None | None | 5 s window; 1 s for unicast probes |
| egold555 (H619D) | About 50 ms between `ptReal` (`egold555_Govee-Reverse-Engineering/Products/H619D.md:195`) | | | |
| JimmyJammed | n/a | 3 s timeout, no retries (`JimmyJammed_govee-lan-api-plus/src/govee_lan_api_plus/client.py:21`; `JimmyJammed_govee-lan-api-plus/docs/ARCHITECTURE.md:5`) | 0 | |

### 5.2 Measured device behaviour

- **The third back-to-back command can be lost.** Three commands with no gap lost the third in 3 of 4 tries on both the H6022 lamp and H61A0. Two back-to-back commands lost nothing. Any gap of 1 ms or more lost nothing (`damient_govee-toolkit/devices/H6022.yaml:366-371`; `damient_govee-toolkit/devices/H61A0.yaml:348-352`; `damient_govee-toolkit/docs/protocol/lan.md:103-113`).
- **Write-then-read lag** is up to 330 ms on H6022 (§4.4).
- **`devStatus` loss** is about 7% at rest on H6022 (§4.4).
- **ptReal rate ceiling** is about 20 per second on H619D.
- **Render latency.** H6022 shows a frame about 400 ms after it is sent (`damient_govee-toolkit/devices/H6022.yaml:354-357`).
- **Firmware updates can change behaviour.** Re-verify after updates (`damient_govee-toolkit/docs/protocol/lan.md:347-353`).

### 5.3 Recommended policy for the app

These values are derived from the evidence above and use the lamp-specific H6022 numbers where they exist:

1. **One send queue per lamp**, at least **20 ms** between datagrams. That is far above the 5 ms minimum and keeps clear of the drop behaviour on multi-command looks. Raise it to **50 ms** for consecutive `ptReal` datagrams.
2. **Coalesce `ptReal` frames.** Put up to 12 frames in one datagram rather than sending many small ones. Keep each A3 transfer and its play frame in one datagram.
3. **Fire, then verify** documented writes (`turn`, `brightness`, `colorwc`):
   - wait **400 ms**
   - send `devStatus` and wait up to **500 ms**
   - on timeout, resend `devStatus` once
   - on a value mismatch, re-issue the command once and verify again
   - give up after two re-issues and mark state "unconfirmed", not "failed": the lamp may simply be slow or a non-replier
4. **Undocumented writes** (`ptReal`, `razer`) are optimistic only; no read-back exists. Optionally re-send idempotent ones, such as a scene code or a static segment paint, once after 300-500 ms. The protocol is fire-and-forget and duplicates are harmless.
5. **Poll status** every 10-30 s while a control screen is visible, and not at all in the background.
6. **During `razer` streaming**, expect no `devStatus` replies. Pace frames by zone count (about 20 Hz at 15 zones) and send a keep-alive frame at least every 30 s for static output.

---

## 6. Quirks register

| # | Quirk | Seen on | Source | H8076 |
| --- | --- | --- | --- | --- |
| 1 | Scan reply omits `ip`; use the source address | R16D0, "newer devices" | `homebridge-plugins_homebridge-govee/lib/connection/lan.js:114-118`; `wez_govee2mqtt/src/lan_api.rs:482-494` | unknown |
| 2 | Ignores multicast scan, answers directed broadcast | H707B | `lasswellt_govee-homeassistant/docs/govee-protocol-reference.md:1256-1262` | unknown |
| 3 | Needs a recent scan before accepting control | H707B, one report | `lasswellt_govee-homeassistant/docs/_research/2026-06-30_30day-issue-sweep.md:1348` | unknown |
| 4 | Never answers `devStatus` | Unnamed (issue #164) | `lasswellt_govee-homeassistant/custom_components/govee/api/lan.py:193-198` | unknown |
| 5 | Third back-to-back command dropped | H6022 (lamp), H61A0 | `damient_govee-toolkit/devices/H6022.yaml:366-371` | likely |
| 6 | `devStatus` stale for 150-400 ms after a write | H6022 (400 ms), H61A0 (150 ms) | `damient_govee-toolkit/devices/H6022.yaml:262` | likely |
| 7 | Brightness 0 renders the minimum and `onOff` stays 1 | H6022 | `damient_govee-toolkit/devices/H6022.yaml:287-290` | likely |
| 8 | Brightness not clamped; byte wraps (200 reads -56) | H6008 | `damient_govee-toolkit/tests/fixtures/lan-captures/H6008/brightness.json:2,35-41` | unknown (clamp in the app) |
| 9 | Kelvin clamped to the model range silently | H6022, H6008 (2700-6500) | `damient_govee-toolkit/devices/H6022.yaml:292-297` | likely; range to be measured |
| 10 | `turn` ends `razer` | H61A0 (not H6022) | `damient_govee-toolkit/devices/H61A0.yaml:342-346` | unknown |
| 11 | White `colorwc` ends `razer`; next arm is dark until a frame arrives | H6022, H61A0 | `damient_govee-toolkit/devices/H6022.yaml:330-333` | unknown |
| 12 | No `devStatus` while `razer` is armed | H6022 | `damient_govee-toolkit/devices/H6022.yaml:359-364` | unknown |
| 13 | `ptReal` ignored over LAN | H1250 | `homebridge-plugins_homebridge-govee/lib/utils/command-builder.js:205-209` | unlikely; scenes are used over LAN on the sibling H6076 |
| 14 | `colorwc` locks out `ptReal` until a power cycle | H619D | `egold555_Govee-Reverse-Engineering/Products/H619D.md:104,194` | unknown |
| 15 | `ptReal` faster than about 20 per second dropped | H619D | `egold555_Govee-Reverse-Engineering/Products/H619D.md:195` | likely, as a safe bound |
| 16 | `devStatus` does not reflect `ptReal` writes | H61A0 | `damient_govee-toolkit/devices/H61A0.yaml:504-505`; `damient_govee-toolkit/docs/protocol/lan.md:371-372` | likely |
| 17 | Locked to a DreamView session; turn off via cloud `dreamViewToggle` | Generic | `BrianHuang05_dreamsync/README.md:116-122` | likely (H8076 has `dreamViewToggle`) |
| 18 | LAN switch missing until a power cycle plus 30 min, or a firmware update | Generic | `damient_govee-toolkit/docs/lan-supported-devices.md:35-38`; `wez_govee2mqtt/src/commands/serve.rs:319-324` | likely possible |
| 19 | Multicast blocked between WLAN and LAN by the router | Network | `wez_govee2mqtt/docs/LAN.md:43-47` | n/a |
| 20 | Docker or bridge networking breaks multicast | Host | `lasswellt_govee-homeassistant/docs/_research/2026-06-30_30day-issue-sweep.md:1355` | n/a |
| 21 | macOS (and likely iOS) refuse sends before Local Network permission; the socket must be rebuilt | Host | `damient_govee-toolkit/packages/rust/src/lan/transport/mod.rs:135-145` | n/a |
| 22 | A device IP changes after DHCP; track it by `device` id | Generic (H6159 seen) | `Galorhallen_govee-local-api/src/govee_local_api/controller.py:933-946` | likely |

---

## 7. Disagreements register

1. **Reply addressing.** Unicast to 4002 (damient capture, egold555, wez docs, wez/homebridge/dreamsync designs) against multicast to the group, or unicast to the source port (lasswellt). The first set is more trustworthy: it rests on captures and hardware, and lasswellt has no hardware and contradicts itself (§2.3).
2. **Both RGB and kelvin in `colorwc`.**
   - Device behaviour: kelvin wins (damient).
   - Encoders: Galorhallen picks RGB (an encoder choice); homebridge sends both.
   - Not truly contradictory: send one mode only (§4.3).
3. **A3 scene type byte.** Hard-coded `02` (wez, Galorhallen, Mavrrick data) against the library type 1 or 2 (damient, measured on two type-1 scenes). Trust damient (§4.6.8).
4. **A3 cutting for parameters of 14 bytes or fewer, and empty parameters.** wez and Galorhallen send one `a3 ff 01 01 …` frame; damient sends a header plus an empty closing frame. Galorhallen and damient skip A3 frames for empty parameters; wez does not. No hardware evidence for the 14-byte edge; for empty parameters damient states the code frame alone plays the scene (§4.6.8).
5. **`ptReal` brightness scale.** dreamsync uses 0-255 in its LAN adapter and 0-100 in its diagnostic script; damient says it depends on the family (§4.6.4). Unresolved for H8076.
6. **`colorwc` and later `ptReal`.** H619D says `ptReal` is locked out; H6022 and H61A0 work fine. Model-specific; test it (§4.6.10).
7. **`turn` while `razer` is armed.** It ends the channel on H61A0 but not on H6022 (§4.7.3). Per model.
8. **Kelvin range of the family.** H8076 cloud 2000-9000; H6076 per Galorhallen 2700-6500 (app-confirmed in issue #271); H6076 cloud fixture 2200-6500. Measure on the lamp (§4.3).
9. **Scan `data`.** `account_topic: reserve` (all implementations) against `account: IH` (one user). Use the documented form.

---

## 8. H8076 capability matrix (cloud capability to LAN path)

The cloud capability list comes from `disforw_goveelife/tests/fixtures/device_responses/h8076_2025-10-16.json`. H6076 has the same instance set, with a different kelvin range and music enum (`disforw_goveelife/tests/fixtures/device_responses/h6076_2026-01-22.json`).

| Cloud capability | LAN path | Exact payload | H8076 | Confidence |
| --- | --- | --- | --- | --- |
| `powerSwitch` | `turn` | `{"msg":{"cmd":"turn","data":{"value":1}}}` | likely | high |
| `brightness` 1-100 | `brightness` | `{"msg":{"cmd":"brightness","data":{"value":N}}}` | likely | high |
| `colorRgb` | `colorwc`, kelvin 0 | §4.3 | likely | high |
| `colorTemperatureK` 2000-9000 | `colorwc`, color 0,0,0 | §4.3 | likely; range unverified | medium |
| (state) | `devStatus` | §4.4 | likely | high |
| `segmentedColorRgb` 0..14 | `ptReal` `33 05 15 01` | §4.6.5 | likely | medium |
| `segmentedBrightness` 0..14 | `ptReal` `33 05 15 02` | §4.6.6 | unknown | low |
| `gradientToggle` | `ptReal` `33 a3 0/1` | §4.6.6 | likely | medium |
| `lightScene`, firmware set | `ptReal` `33 05 04 code` | §4.6.8 | likely | medium-high |
| `lightScene`, library scenes with parameters | `ptReal` A3 transfer plus code | §4.6.8 | likely | medium (needs the library from the cloud) |
| `musicMode` | `ptReal` `33 05 13 …` | §4.6.7 | unknown (effect mapping) | low |
| `diyScene` | none documented; replay of a captured `ptReal` payload (unverified) | §4.6.8 | unknown | low |
| `snapshot` | none over LAN | none | unknown; probably cloud-only | low |
| `dreamViewToggle` | cloud only; streaming over LAN `razer` | §4.7 | unknown | low |
| Arm-state read | `status` and its `pt` `B2` byte | §4.5 | unknown | low |

---

## 9. Hardware test plan for the real H8076 (ordered)

Run each step against the real lamp. Record `sku` and the four version strings from the scan reply. Watch the lamp for every write. All payloads are in Appendix B.

1. **Discovery.**
   - Bind 4002, send the multicast scan, and capture the reply: source address, source port, and whether the destination is unicast. Check `ip` against the source address and whether `deviceName` is present.
   - Repeat with a **unicast scan to `<ip>:4001`** from an ephemeral socket and confirm the reply arrives on 4002.
   - Repeat with a directed broadcast.
2. **Reply port.** Send `devStatus` from an ephemeral socket and check which port the reply reaches: 4002 or the source port.
3. **Documented commands.**
   - `turn` 0/1.
   - `brightness` 1, 50, 100, then 0 and 101. Check whether 0 turns the lamp off or renders the minimum, and the read-back.
   - `colorwc` red, then kelvin 2000, 1999, 9000, 9001 and 4000 from a 5000 anchor, to find the white bounds (method: `damient_govee-toolkit/devices/H6022.yaml:292-296`).
   - Both RGB and kelvin in one message, to check that kelvin wins.
4. **Timing.**
   - Three back-to-back writes with no gap: is the third lost?
   - `devStatus` at 50/100/200/300/400/600 ms after a write, to measure the settle time.
   - 100 idle `devStatus` requests: loss rate and round trip.
5. **`status`.** Send it and decode `pt`.
6. **Segments.**
   - Segment 0 red, then segment 14 blue: which end is segment 0?
   - All 15 one colour.
   - The three-band datagram (4 frames).
   - The 15-frame rainbow in one datagram: does a 15-frame datagram work?
7. **ptReal after colorwc.** `colorwc` blue, then a segment frame. Does it paint (H6022 behaviour) or is it ignored (H619D behaviour)?
8. **Gradient.** On and off over a 2-colour paint.
9. **Segment brightness.** `33 05 15 02` on segments 0..6, first after a segment paint, then after `colorwc`.
10. **Scenes.** Each of the 9 firmware codes. Then one parameter scene from the cloud library, sent as an A3 transfer plus code with the library's type byte.
11. **Music.** Effects 1..6 with sensitivity 50 and auto colour; then the imposed-colour flag.
12. **`ptReal` power and brightness.** `33 01` and `33 04 32` against `33 04 7f`, to see whether brightness takes percent or the whole byte.
13. **Razer.**
    - If any DreamView session is active, turn it off through the cloud.
    - `turn` 1, arm, wait 100 ms, send the 15-zone rainbow.
    - Check `status` `pt` for the `B2` byte.
    - Sweep zone counts to find the native resolution.
    - Measure the visible frame rate at 15 zones.
    - Try `turn` and `brightness` while armed.
    - Leave it idle for over 60 s to test the revert.
14. **Reboot and firmware.** Re-run steps 1-3 after a power cycle and after any firmware update.

---

## 10. Open questions

See the structured output. In short:

- the H8076 white range
- segment orientation
- 15-frame datagrams
- `33 04` scale
- music effect mapping
- `33 05 15 02` over LAN
- `razer` support and native resolution
- DreamView lock
- `status` support
- H8076 against H8076A scene sets
- whether a write wakes an off lamp
- iOS discovery without the multicast entitlement, in practice

---

## Appendix A: our scripts and their output

**`/home/user/scratch-scripts/lan/govee_lan_vectors.py`**, run with `python3 -I`; output in `/home/user/scratch-scripts/lan/govee_lan_vectors.out.txt`. It builds every frame and envelope in this note from the documented layouts. Its 26 cross-checks against published vectors all pass:

- **damient golden vectors:**
  - razer: arm, disarm, 3-zone, 2-zone
  - masked segments: 0..2, 12..14, 0..4, white 10..14
  - music: two vectors
  - gradient: on and off
  - scenes: stored scene 8, type-2 scene 16182 under both cutting styles, type-1 scene 107
  - the drawing play frame
- **wez:** the forest scene snapshot, 8 frames.
- **Mavrrick:** the rainbow frame.
- **lasswellt:** the `ptReal` example decodes to scene code 10191 (`0x27cf`) with a valid checksum.
- **H6008 status `pt`:** decodes to `bb 01 00 b2 00 08` with a valid checksum.
- **egold555:** the H619D 7-byte-mask layout is byte-identical to our builder.

Script section 6 shows where the cutters differ:

```
param  0 bytes: wez 1 frame(s), damient 2 frame(s)
     wez    : a3ff01010200000000000000000000000000005e
     damient: a3000102020000000000000000000000000000a2, a3ff00000000000000000000000000000000005c
param 14 bytes: wez a3ff0101020102030405060708090a0b0c0d0e51 ; damient header + empty closing frame
param 15+ bytes: identical
```

**`/home/user/scratch-scripts/lan/decode_mavrrick_scenes.py`**, run with `python3 -I` on `Mavrrick_Hubitat-by-Mavrrick/Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json`. It decodes 68 entries of the H6076 family:

- every checksum is valid
- every A3 header is `a3 00 01 <n> 02`
- transfers run 3 to 12 frames
- the single-frame firmware codes are 2, 22, 34, 35, 36, 38, 40, 41 and 50

## Appendix B: payload catalogue (compact JSON, UTF-8, send as is)

```
SCAN      -> 239.255.255.250:4001 | x.x.x.255:4001 | <ip>:4001
{"msg":{"cmd":"scan","data":{"account_topic":"reserve"}}}

-> <ip>:4003
{"msg":{"cmd":"devStatus","data":{}}}
{"msg":{"cmd":"status","data":{}}}
{"msg":{"cmd":"turn","data":{"value":1}}}
{"msg":{"cmd":"turn","data":{"value":0}}}
{"msg":{"cmd":"brightness","data":{"value":50}}}
{"msg":{"cmd":"colorwc","data":{"color":{"r":255,"g":0,"b":0},"colorTemInKelvin":0}}}
{"msg":{"cmd":"colorwc","data":{"color":{"r":0,"g":0,"b":0},"colorTemInKelvin":4000}}}
{"msg":{"cmd":"ptReal","data":{"command":["MwUEFgAAAAAAAAAAAAAAAAAAACQ="]}}}                 scene rainbow (22)
{"msg":{"cmd":"ptReal","data":{"command":["MwUVAf8AAAAAAAAA/38AAAAAAF0="]}}}                 all 15 segments red
{"msg":{"cmd":"ptReal","data":{"command":["M6MBAAAAAAAAAAAAAAAAAAAAAJE="]}}}                 gradient on
{"msg":{"cmd":"ptReal","data":{"command":["MwUTATIAAAAAAAAAAAAAAAAAABY="]}}}                 music effect 1, sens 50, auto colour
{"msg":{"cmd":"ptReal","data":{"command":["MwUVAh5/AAAAAAAAAAAAAAAAAEA="]}}}                 segments 0..6 brightness 30
{"msg":{"cmd":"razer","data":{"pt":"uwABsQEK"}}}                                             razer arm
{"msg":{"cmd":"razer","data":{"pt":"uwABsQAL"}}}                                             razer disarm
{"msg":{"cmd":"razer","data":{"pt":"uwAvsAAP/wAA/2YA/8wAzP8AZv8AAP8AAP9mAP/MAMz/AGb/AAD/ZgD/zAD//wDM/wBm1A=="}}}   15-zone rainbow

REPLIES <- <ip>:4002 to our :4002
{"msg":{"cmd":"scan","data":{"ip":"…","device":"XX:XX:…","sku":"H8076","bleVersionHard":"…","bleVersionSoft":"…","wifiVersionHard":"…","wifiVersionSoft":"…"}}}
{"msg":{"cmd":"devStatus","data":{"onOff":1,"brightness":100,"color":{"r":255,"g":0,"b":0},"colorTemInKelvin":0}}}
{"msg":{"cmd":"status","data":{"onOff":1,"brightness":100,"pt":"<base64 BB..B2 frame>"}}}
```
