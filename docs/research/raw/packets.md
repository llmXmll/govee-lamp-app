# The Govee 20-byte command frame, for the H8076 floor lamp

Research notes for the React Native (Expo, TypeScript) app that controls a Govee H8076A floor lamp. The cloud reports its SKU as `H8076`.

**Scope.** The 20-byte frame that Govee lights take over BLE GATT. The same frame travels unchanged, base64-encoded, inside LAN and cloud `ptReal`.

**Sources.** Everything was read from the reference checkouts under `/home/user/ref/`. Citations are `repo/path:line`.

**How the frames were checked.** Every hex frame below was computed or cross-checked with my own script, `/home/user/scratch-scripts/packets/govee_frames.py`. It runs as `python3 -I govee_frames.py <Mavrrick GoveeLanScenes_Basic_Lamp.json> <teh-hippo scene_catalogues/H6076.json>` and reads those two files as data only. Small helpers sit beside it: `music_table.py`, `diy_examples.py` and `inspect_mavrrick.py`. The script ends with `ALL CHECKS PASSED`. It re-creates every reference test vector it knows:

- the wez FOREST scene snapshot;
- the damient music upload;
- the egold H6102 segment captures;
- the lasswellt and damient `ptReal` strings;
- the lasswellt H7038 masks;
- 50 pre-built H6076 scene uploads from Mavrrick, byte for byte.

**Verdict legend.** Each verdict says how far the item applies to the H8076.

| Verdict | Meaning |
|---|---|
| **confirmed** | Evidence specific to the H8076. Only cloud metadata and Govee's scene library exist for this SKU. No source has a byte capture from an H8076. |
| **likely** | Universal across every Govee family in the sources, or shown on the H6076, which the H8076 appears to share firmware with (§1). |
| **unknown** | No evidence, or evidence only for unrelated families. |
| **unlikely** | The evidence points against it for this lamp. |

---

## 0. Quick reference: the frames to implement for an H8076

Every frame is 20 bytes. Byte 19 is the XOR of bytes 0–18, and unused bytes are `00`. Over LAN (UDP 4003) or cloud, put each frame's base64 into `{"msg":{"cmd":"ptReal","data":{"command":["…","…"]}}}`.

| Operation | Frame body (then zero-pad and XOR) | Example, full 20 bytes | H8076 |
|---|---|---|---|
| Power on / off | `33 01 01` / `33 01 00` | `33 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 33` (off ends `32`) | likely |
| Master brightness, percent 1–100 | `33 04 <pct>` | 50 %: `33 04 32 00 … 00 05` | likely |
| Colour, whole lamp (7 segments) | `33 05 15 01 R G B 00 00 00 00 00 7F 00` | red: `33 05 15 01 ff 00 00 00 00 00 00 00 7f 00 00 00 00 00 00 a2` | likely |
| Colour, chosen segments | same, with the mask at bytes 12–13 (u16 LE, bit i = segment i) | segment 0 orange: `33 05 15 01 ff 7f 00 00 00 00 00 00 01 00 00 00 00 00 00 a3` | likely |
| White / colour temperature | `33 05 15 01 FF FF FF <K hi> <K lo> <Rw Gw Bw> <mask lo> <mask hi>` | 2700 K: `33 05 15 01 ff ff ff 0a 8c ff ae 54 7f 00 00 00 00 00 00 21` | likely |
| Segment brightness, percent | `33 05 15 02 <pct> <mask lo> <mask hi>` | 50 % on segment 0: `33 05 15 02 32 01 00 00 … 00 12` | likely |
| Gradient ("gradual") toggle | `33 a3 <00/01>` | on: `33 a3 01 00 … 00 91`, off: `… 90` | likely |
| Firmware scene | `33 05 04 <code lo> <code hi>` | Rainbow (22): `33 05 04 16 00 00 … 00 24` | codes confirmed; frame likely |
| Library scene (with parameters) | A3 upload of `scenceParam` (type = sceneType), then `33 05 04 <code lo> <code hi>` | §8.3 | likely |
| Music, the six cloud modes | `33 05 0f <mode> <sens 0–99> [Rhythm only: <dynamic>] <fixed?> [R G B]` | Energic, auto colour, 99: `33 05 0f 00 63 00 00 … 00 5a` | grammar likely; mode mapping medium/low (§9) |
| DIY activate | `33 05 0a <code lo> <code hi>` | code 24: `33 05 0a 18 00 00 … 00 24` | likely |
| Read power / brightness / mode | `aa 01` / `aa 04` / `aa 05` | `aa 01 00 … 00 ab` | likely |
| Read segment colour and level | `aa a5 01`, `aa a5 02` | `aa a5 01 00 … 00 0e` | likely |
| Keep-alive (BLE only, optional) | `aa 01` about every 2 s (it is the power read) | `aa 01 00 … 00 ab` | likely harmless |

---

## 1. What the H8076 is, and which grammar it speaks

### 1.1 Facts about the H8076 itself (confirmed)

**Cloud capability list.** This is the `h8076_2025-10-16.json` fixture from issue #84, `sku: "H8076"`, `type: devices.types.light` (`disforw_goveelife/tests/fixtures/device_responses/h8076_2025-10-16.json:2-6`).

| Capability | Values | Lines |
|---|---|---|
| `powerSwitch` | on 1 / off 0 | `:9-20` |
| `gradientToggle` | on 1 / off 0 | `:26-37` |
| `brightness` | 1–100, unit percent | `:43-51` |
| `segmentedBrightness` | segment array of size 1–7; element range 0–14; brightness 0–100 | `:56-83` (size `:63-66`, elementRange `:68-71`) |
| `segmentedColorRgb` | same segment shape; rgb 0–16777215 | `:89-116` (size `:96-99`, elementRange `:101-104`) |
| `colorRgb` | 0–16777215 | `:122-129` |
| `colorTemperatureK` | 2000–9000 | `:134-141` |
| `lightScene`, `diyScene` | options empty | `:146-150`, `:230-234` |
| `musicMode` | Energic 1, Rhythm 2, Bounce 3, Hopping 4, Strike 5, Vibrate 6; sensitivity 0–100; autoColor 0/1 (optional); rgb (optional) | `:154-224` |
| `snapshot` | one user snapshot | `:238-246` |
| `dreamViewToggle` | on 1 / off 0 | `:251-262` |

**Firmware scene set.** Govee's per-model scene library gives `H8076` the firmware scene set `c7c91e18` (`Galorhallen_govee-local-api/src/govee_local_api/data/model_scenes.json:352`):

> night_light 2, fireworks 41, white_light 99, stacking 36, bouncing_ball 38, bubble 40, rainbow 22, meteor 50, ripple 35 (`…/model_scenes.json:67`)

Only `H6076` shares this set (`:143`). The `H8076A` key maps to `null` (`:353`). The file is generated from Govee's library and lists only parameter-free firmware scenes (`Galorhallen_govee-local-api/src/govee_local_api/light_capabilities.py:211-221`).

**LAN.** The H8076 is on Govee's official LAN-control list as "Govee Floor Lamp (H8076A)", marked "listed, not verified" (`damient_govee-toolkit/docs/lan-supported-devices.md:310`). That page copies Govee's WLAN guide, retrieved 2026-11-30 (`:6-9`).

**Other integrations.**
- homebridge lists `H8076` as a plain RGB model with no BLE override (`homebridge-plugins_homebridge-govee/lib/utils/constants.js:631`).
- Galorhallen gives it `BASIC_CAPABILITIES` with no segment control configured (`Galorhallen_govee-local-api/src/govee_local_api/light_capabilities.py:546-547`, `:193-195`).

### 1.2 Why the H6076 is the reference model (likely)

**Same firmware.** It has the same firmware scene set (above).

**Same capability shape.** Both report segment size 1–7, element range 0–14, brightness 1–100, `gradientToggle` and `dreamViewToggle`. For the H6076 see `disforw_goveelife/tests/fixtures/device_responses/h6076_2026-01-22.json:41-57`, `:121-126` and `lasswellt_govee-homeassistant/docs/device-catalog.md:834-857`. That fixture's device name is "RGBICWW Corner Floor Lamp" (`h6076_2026-01-22.json:5`).

**Differences.**
- The H8076 cloud entry lists **6 music modes, numbered from 1**, and **2000–9000 K**.
- The 2026 H6076 entry lists **13 modes, numbered from 0**, and **2200–6500 K** (`h6076_2026-01-22.json:74`, `:89-101`).
- teh-hippo says the H6076 music screen grew from six to twelve effects with software 1.02.00 (`teh-hippo_ha-govee-led-ble/tools/ble/kaitai/speculative/h6076_music_write.ksy:13-16`; `custom_components/ha_govee_led_ble/music_semantics.py:1460`).
- So the H8076 fixture matches the H6076's pre-1.02.00 "legacy" six-mode screen (§9).

**teh-hippo's H6076 profile** (`teh-hippo_ha-govee-led-ble/custom_components/ha_govee_led_ble/const.py:1383-1438`):

| Field | Value | Line |
|---|---|---|
| Command grammar | `"H617A"` | `:1387` |
| Status grammar | `"H6076"` | `:1388` |
| Colour temperature | 2700–6500 K; 2200–6500 K on pact 1/1 | `:1404`, `:5147-5149` |
| Physical ICs | 14 | `:1411` |
| Segments | 7 | `:1412` |
| Readback group size | 4 per page | `:1413` |
| Advanced-effect selector | 402 | `:1421` |
| Uploads acknowledged | yes | `:1422` |
| Boolean controls | one, `gradual` | `:1423` |
| Music grammar | `"H6076"` | `:1426` |

**Strength of the H6076 evidence.**
- Owner logs on physical H6076 hardware confirm AA01, AA04, AA05 15, AA06, AA07 and AAA5 group 2 (`…/kaitai/speculative/h6076_status_reply.ksy:15-17`).
- The music evidence is one unreviewed reporter: hw 3.05.00, sw 1.04.05, V1 encrypted session (`…/speculative/h6076_music_write.ksy:9-12`).
- Owners of the reporter's LAN integration say all twelve effects react when replayed in plaintext (`…/speculative/h6076_music_body.ksy:23-26`).

**Conclusion.** Treat the H8076 as an H6076: the H617A command grammar, plus the H6076 status and music grammars. That is "likely". Nothing in any source was captured from an H8076.

### 1.3 Segment count: 7, not 15 (likely)

The task assumed 15 segments. The evidence for this platform says **7**:

- The H8076 cloud `size.max` is 7 (`h8076_2025-10-16.json:63-66`, `:96-99`), while `elementRange` is 0–14 (`:68-71`, `:101-104`).
- lasswellt: "`elementRange` is `0–14` on almost every RGBIC model regardless of how many segments it has, while `size.max` varies per model and tracks the physical count … H6072 (8), H6076 (7)" (`lasswellt_govee-homeassistant/docs/govee-protocol-reference.md:5201`).
- teh-hippo's H6076 profile:
  - segment_count 7 over 14 ICs (`const.py:1411-1412`);
  - whole-device mask `(1 << segment_count) - 1`, which is `0x7F` (`const.py:851`);
  - segment readback of 7 segments in pages of 4 (`h6076_status_reply.ksy:14-15`, `:37`).

**Confirm on the device** with `aa a5 01` / `aa a5 02` (§12.4). The reads `aa 0f` (segment count) and `aa 40` (IC count, 16-bit BE) are documented only for other families (`damient_govee-toolkit/docs/protocol/ble.md:328-329`; `teh-hippo…/tools/ble/kaitai/status_query.ksy:51-53`).

**Physical order is unknown.** No source says whether segment 0 is at the base or at the top. Test it by painting segment 0 alone.

---

## 2. The frame

### 2.1 Layout and checksum (likely, universal)

```
byte:  0         1          2 ................................ 18   19
       proType   command    payload, zero-padded to byte 18         XOR of bytes 0..18
```

- **Layout.** Every non-`A5` frame is exactly 20 bytes. The BCC is the XOR of bytes 0–18 (`damient_govee-toolkit/docs/protocol/ble.md:49-71`; `lasswellt…/docs/govee-protocol-reference.md:1446-1454`, `:1569-1586`).
- **Implementations.**
  - wez `calculate_checksum` + `finish`, which XORs the unpadded bytes and then pads with zeros (`wez_govee2mqtt/src/ble.rs:479-492`);
  - teh-hippo `_a3_frame` / `xor_checksum` (`…/custom_components/ha_govee_led_ble/transport.py:31-42`);
  - Galorhallen `PtRealMessage._with_checksum` (`Galorhallen_govee-local-api/src/govee_local_api/message.py:103-123`);
  - homebridge `generateCodeFromHexValues`, which throws above 19 bytes (`homebridge-plugins_homebridge-govee/lib/utils/functions.js:17-44`);
  - Beshelmek `_prepareSinglePacketData` (`Beshelmek_govee_ble_lights/custom_components/govee-ble-lights/light.py:319-341`).
- **Padding and the checksum.** XOR with zero is a no-op, so you can compute the checksum before or after padding. wez computes it before (`ble.rs:487-492`); lasswellt pads first (`govee-protocol-reference.md:1579-1585`).
- **Worked example.** Power on is `33 ^ 01 ^ 01 = 33`, giving `33 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 33`. That matches `govee-protocol-reference.md:1590-1600` (power off ends in `32`).

### 2.2 First byte (`proType`)

| Byte 0 | Meaning | Sources | H8076 |
|---|---|---|---|
| `33` | single write | every source; `damient…/ble.md:62-66` | likely |
| `AA` | read request on BLE; status reply on BLE notify and in cloud `op.command` | `damient…/ble.md:319-337`; `lasswellt…/govee-protocol-reference.md:1456-1465`, `:826-837` | likely |
| `A3` | multi-frame transfer: scenes, music companions, DIY bodies | `damient…/ble.md:453-623` | likely |
| `A1` | multi-frame: `A1 11` Wi-Fi provisioning; `A1 02` DIY on old families | `damient…/ble.md:362-431`; `egold555_Govee-Reverse-Engineering/Products/H6199.md:196-303`; `teh-hippo…/transport.py:52-64` | `A1 11` likely; `A1 02` unlikely |
| `A4` | long native transfers with 16-bit indices (other families) | `teh-hippo…/transport.py:170-188` | unlikely |
| `A5` | host colour stream: short frames, SUM checksum | `damient…/ble.md:632-676` | unknown |
| `3A` | `multiSync` twin of a `33` command (cloud) | `lasswellt…/govee-protocol-reference.md:1461` | unknown (cloud only) |
| `EE` | unsolicited reports | `lasswellt…/govee-protocol-reference.md:1462` | unknown |
| `E7` | encryption handshake (plaintext before encryption) | `damient…/ble.md:678-700`; `teh-hippo…/govee_encryption/__init__.py:63-68` | unknown |

### 2.3 Transports for the same frame

**BLE.**
- GATT: service `00010203-0405-0607-0809-0a0b0c0d1910`, write `…2b11` (write *without* response), notify `…2b10`, encryption marker `…2b12` (`teh-hippo…/transport.py:6-9`; `damient…/ble.md:33-41`; `lasswellt…/govee-protocol-reference.md:1432-1444`).
- The device answers a `33` write on notify as `33 <cmd> <status>`. `00` means accepted, **not** applied: a sub-mode the firmware lacks is still acknowledged with `00` (`damient…/ble.md:97-120`).
- Only one central can connect, and a connected lamp stops advertising (`damient…/ble.md:43-45`).

**BLE encryption (unknown for H8076).**
- Devices whose advertisement flag has bit `0x40`, or whose `2b12` marker gives version 1 or 2, need an `E7` handshake. After it, the same 20-byte plaintext, XOR included, is encrypted (`damient…/ble.md:122-140`, `:678-700`; `teh-hippo…/govee_encryption/__init__.py:1-5`, `:50-68`, `:81-88`; `lasswellt…/govee-protocol-reference.md:1439`, `:1444`).
- The H6076 reporter used a V1 encrypted session (`h6076_music_write.ksy:9-10`).
- Read the flag and the marker at connect time. Encryption itself is outside this area, so everything below is plaintext.

**LAN, UDP 4003.**
- Message: `{"msg":{"cmd":"ptReal","data":{"command":["<base64 of 20 bytes>", …]}}}` (`wez_govee2mqtt/src/lan_api.rs:25`, `:188-189`, `:247-249`; `lasswellt…/govee-protocol-reference.md:1346-1358`; `damient…/docs/protocol/lan.md:355-387`; `Galorhallen…/message.py:103-123`).
- homebridge notes that "the local api accepts `ptReal` even though it is not in the documented command set" (`homebridge…/lib/utils/command-builder.js:497-503`).
- One datagram can carry many frames, including a whole A3 transfer with its activation frame (`damient…/lan.md:366-369`; `wez…/lan_api.rs:263-277`).
- **Nothing answers over LAN.** BLE `AA` replies do not come back, and `devStatus` can lag until the next native command (`damient…/lan.md:371-374`).

**Cloud (AWS IoT).**
- Uses the same `ptReal` frames (`homebridge…/command-builder.js:490-505`; `lasswellt…/govee-protocol-reference.md:4762`, `:4766`).
- Status pushes carry `AA` frames in `op.command[]` (`govee-protocol-reference.md:826-837`). For the H6076 these are `aa05`, `aa11`, `aa12`, `aa23`, `aaa5` (`lasswellt…/docs/device-catalog.md:857`).

---

## 3. Command map (`33 <cmd> …`)

| Cmd | Sub | Meaning | Layout after `33 <cmd>` | Sources | H8076 |
|---|---|---|---|---|---|
| `01` | – | power | `<00 off / 01 on>` | `damient…/ble.md:146-150`; `egold…/H6199.md:134-142`; `wez…/ble.rs:233-240` | likely |
| `04` | – | master brightness | `<level>`; scale depends on family (§5) | `damient…/ble.md:152-166` | likely (percent) |
| `05` | `00` | video / DreamView sub-mode | `00 <segs> <style> <sat>` | `lasswellt…/custom_components/govee/api/ble_packet.py:335-369` | unknown |
| `05` | `01` | music, legacy (H6199, H6127, H6104) | `01 <effect> <sens or 00> [R G B]` | `egold…/H6199.md:175-183`; `lasswellt…/ble_packet.py:96-118` | unlikely |
| `05` | `02` | manual colour, older single-zone | `02 R G B <flag> <Rw Gw Bw>` | `damient…/ble.md:168-201`; `egold…/H6199.md:147-155` | unlikely |
| `05` | `04` | scene activation | `04 <code u16 LE> [scene_type]` | §8 | likely |
| `05` | `0a` | DIY activation | `0a <code u16 LE>` (+ `5A 00` / `00 00` on grid and strip devices) | §10 | likely |
| `05` | `0b` | segment colour, H6199 legacy | `0b R G B <mask lo> <mask hi>` | `egold…/H6199.md:162-167` | unlikely |
| `05` | `0d` | one colour for the device (another family) | `0d R G B <K hi K lo> <Rw Gw Bw>` | `damient…/ble.md:176-182`; `homebridge…/lib/utils/ble-protocol.js:41` | unlikely |
| `05` | `0f` | **music, H6076 grammar** | `0f <mode> <sens 0–99> …` | §9 | likely |
| `05` | `13` | music V3 (H617A, H6102, H612F, H60xx) | `13 <effect> <sens> [<style> <fixed> R G B]` | `lasswellt…/ble_packet.py:120-178`; `damient…/ble.md:275-317` | unlikely |
| `05` | `15 01` | **colour or white, masked** | `15 01 R G B <K hi> <K lo> <Rw Gw Bw> <mask…>` | §6 | likely |
| `05` | `15 02` | **segment brightness, masked** | `15 02 <pct> <mask…>` | §6.5 | likely |
| `05` | `15 03` | all segment levels at once | `15 03 <level per segment…>` | `damient…/ble.md:219-243`; `teh-hippo…/kaitai/command_write.ksy:193-199` | unknown |
| `05` | `2c` | ripple flow speed (H60A6) | `2c 01 03 <0–100>` | `lasswellt…/ble_packet.py:320-332` | unlikely |
| `0e` | – | "limit" boolean (H6102) | `<0/1>` | `teh-hippo…/kaitai/command_write.ksy:10-14`, `:38` | unknown |
| `14` | – | gradient, older families | `<0/1>` | `egold…/H6199.md:157-160`; `damient…/ble.md:264-273` | unlikely (§7) |
| `17` | – | wake the Wi-Fi module (provisioning) | `<0/1>` | `damient…/ble.md:369-378` | likely (provisioning only) |
| `21` | – | "scene" (one table only, never built) | – | `lasswellt…/govee-protocol-reference.md:1480` | unlikely |
| `30` | – | light zones (H1252, H60A6) | `<zone> <on>` | `lasswellt…/ble_packet.py:297-317` | unlikely |
| `33` | – | dual-lamp power (H6053) | `<bits>` | `egold…/H6053.md:46-55` | unlikely |
| `36` | – | nightlight / zone heads (H60B2) | `<…>` | `lasswellt…/govee-protocol-reference.md:1502-1519` | unlikely |
| `41` | – | power-off memory (H7020, speculative) | `<0/1>` | `teh-hippo…/kaitai/speculative/h7020_command_write.ksy:41`, `:50` | unknown |
| `a3` | – | **gradual / zone interpolation toggle** | `<0/1>` | §7 | likely |
| `09`, `11`, `12`, `23` | – | clock, sleep, wake, timers (speculative, H6179 and H6099) | §13 | `teh-hippo…/kaitai/speculative/h6179_schedule_write.ksy:124-130` | unknown |

---

## 4. Power (`33 01`)

**Frames** (likely):

| | Frame | base64 |
|---|---|---|
| On | `33 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 33` | `MwEBAAAAAAAAAAAAAAAAAAAAADM=` |
| Off | `33 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 32` | `MwEAAAAAAAAAAAAAAAAAAAAAADI=` |

Sources: `damient…/ble.md:146-150`; `egold…/H6199.md:134-142`; `lasswellt…/govee-protocol-reference.md:1590-1600`; `teh-hippo…/protocol_commands.py:69-84`; `BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:233-237`.

**Disagreement: egold H6102.** egold's H6102 table has the labels swapped: On = `33 01 00`, Off = `33 01 01` (`egold…/Products/H6102.md:7-8`). Every other source, and the cloud mapping (on = 1), say `01` = on. Trust the majority. The H6102 row is labelled "Toggle Power", which probably names the state being left.

**Pitfall: brightness 0 is not "off".**
- egold says `33 04 00` "seems to turn it off" (`H6199.md:142-144`).
- damient found that `0` is a level, not an off switch: the device goes dark but still reports on (`damient…/ble.md:161-163`).
- egold H6061 also notes that `33 04 00` is "dim-to-zero" (`H6061.md:52`).

Use `33 01 00` to turn the lamp off.

---

## 5. Master brightness (`33 04 <level>`)

| Family | Scale | Evidence |
|---|---|---|
| H6076 grammar (H617A) | **percent 0–100**. The cloud's minimum is 1, so clamp to 1–100 | teh-hippo clamps to 0–100 (`…/protocol_commands.py:86-105`, clamp at `:99`); the Kaitai schema checks `max: 100` (`…/kaitai/command_write.ksy:100-105`); the H6076 reply is `brightness_pct` (`…/speculative/h6076_status_reply.ksy:55-60`) |
| H6102 Pact 10, H6061, H6053, many others | percent | `egold…/H6102.md:9-12` (1 % → `01`, 50 % → `32`, 75 % → `4B`, 100 % → `64`); `egold…/H6061.md:84`; `egold…/H6053.md:84-89`; homebridge `bleBrightnessScale: 0x64` overrides (`…/lib/utils/device-capabilities.js:16-28`, `:97`, `:105`) |
| H6199, H6127, H6102 Pact 1 | raw register about 0x14 (1 %) to 0xFE (100 %) | `egold…/H6127.md:42`, `:51-52`; `teh-hippo…/kaitai/speculative/h6102_status_reply.ksy:25-30` |
| Generic default in some integrations | 0–255 (`0xFF`) | homebridge default `bleBrightnessScale: 0xFF` (`…/device-capabilities.js:256-260`); lasswellt table says "0-255" (`govee-protocol-reference.md:1476`) with example `33 04 80` for 50 % (`:1602-1605`); dreamsync converts percent to 0–255 for `ptReal` (`BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:240-249`); Beshelmek sends HA's 0–255 raw (`Beshelmek…/light.py:262-265`) |

**H8076: percent (likely).** The cloud range is 1–100 % (confirmed: `h8076_2025-10-16.json:43-51`), and the H6076 grammar uses percent.

**Which sources to trust.** teh-hippo, egold H6102 and the H6076 reply schema are captures or decoded app code. The generic 0–255 defaults are integration guesses, and on a percent device they would send values above 100.

**Frames:**

| | Frame | base64 |
|---|---|---|
| 100 % | `33 04 64 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 53` | `MwRkAAAAAAAAAAAAAAAAAAAAAFM=` |
| 50 % | `33 04 32 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 05` | `MwQyAAAAAAAAAAAAAAAAAAAAAAU=` |
| 1 % | `33 04 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 36` | `MwQBAAAAAAAAAAAAAAAAAAAAADY=` |

Over LAN the documented `brightness` command (0–100) does the same job (`wez…/lan_api.rs:234-236`).

---

## 6. Colour, the segment mask, white, and segment brightness

### 6.1 `33 05 15 01`: colour or white on masked segments (likely)

```
idx:  0  1  2  3  4  5  6  7     8     9   10  11  12        13        14 … 18   19
      33 05 15 01 R  G  B  K_hi  K_lo  Rw  Gw  Bw  mask[0]   mask[1]   00 … 00   XOR
```

- **RGB colour.** `K_hi K_lo Rw Gw Bw` are all `00`.
- **White.** `R G B` = `FF FF FF`, kelvin is **big-endian**, and `Rw Gw Bw` is the RGB rendering of that white point (§6.4).
- **Mask.** Bytes 12–13, little-endian, LSB first (§6.2).

**Sources.**
- teh-hippo's Kaitai: `static_color` is `rgb_direct`, `kelvin u2be`, `rgb_preview`, `segment_mask u2le`, then a 5-byte tail (`…/kaitai/command_write.ksy:127-130`, `:151-172`). Builders are at `…/protocol_commands.py:113-157` and `:253-373`.
- egold H6053: `0x33, 0x05, 0x15, 0x01, rr, gg, bb, 0x00×5, SEG, SEG2, …` (`egold…/Products/H6053.md:60`) and white `…0xFF, 0xFF, 0xFF, B1…B5, SEG, SEG2` (`:66`).
- egold H6102 captures (`egold…/Products/H6102.md:15-38`).
- Galorhallen `SegmentColorMessages` (`…/message.py:131-141`).
- lasswellt (`govee-protocol-reference.md:1496`; `…/api/ble_packet.py:202-231`, `:258-294`).
- homebridge (`…/command-builder.js:273-308`).
- damient (`docs/protocol/ble.md:168-201`) and its LAN example `MwUVAf8AAAAAAAAAHwAAAAAAAMI=`. That decodes to `33 05 15 01 ff 00 00 00 00 00 00 00 1f 00 00 00 00 00 00 c2`, which is red on mask `1f` (`damient…/docs/protocol/lan.md:361`, verified by my script).

**The whole-lamp colour also uses this frame.** homebridge sends `0x15 0x01` with suffix `00 00 00 00 00 FF 7F` for the sibling floor lamp H6072 and for H6199 and H617A/E (`homebridge…/lib/utils/device-capabilities.js:32-98`, H6072 at `:44-55`). lasswellt does the same for `SEGMENTED_MODELS` (`govee-protocol-reference.md:1496`). For the H8076, send the 7-segment mask `7F 00` (§6.2).

### 6.2 The segment bitmask (byte order and bit order)

**Rule (every source agrees).**
- Segment index `i` (0-based) sets bit `i % 8` of mask byte `i / 8`.
- Mask bytes run from least significant to most significant.
- So the mask is a little-endian integer `Σ (1 << i)` and bit 0 is the first segment.

Sources for the rule:
- `damient…/ble.md:190-193`, `:211-217`;
- `homebridge…/lib/utils/command-builder.js:241-256` (`mask[floor(i/8)] |= 1 << (i % 8)`, 3 bytes);
- `Galorhallen…/light_capabilities.py:101-117` (1-based segment 1 = `01 00` … 15 = `00 40`);
- `BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:190-198` (7-byte variant);
- `teh-hippo…/kaitai/command_write.ksy:127-135` (u2le; b24 extended);
- `lasswellt…/govee-protocol-reference.md:4766` (H7038: `FF 7F 00 00` / `00 80 FF 00` / `00 00 00 3F` = bulbs 1–15 / 16–24 / 25–30, reproduced by my script).

**15-segment encoding, as asked** (u16 LE at bytes 12–13):

| Segment (0-based) | 1-based | Mask bytes 12–13 |
|---|---|---|
| 0 | 1 | `01 00` |
| 1 | 2 | `02 00` |
| 2 | 3 | `04 00` |
| 3 | 4 | `08 00` |
| 4 | 5 | `10 00` |
| 5 | 6 | `20 00` |
| 6 | 7 | `40 00` |
| 7 | 8 | `80 00` |
| 8 | 9 | `00 01` |
| 9 | 10 | `00 02` |
| 10 | 11 | `00 04` |
| 11 | 12 | `00 08` |
| 12 | 13 | `00 10` |
| 13 | 14 | `00 20` |
| 14 | 15 | `00 40` |
| all 15 | | `FF 7F` |
| **all 7 (H8076, likely)** | | **`7F 00`** |

**Checked against the egold H6102 captures** (15 segments, `egold…/Products/H6102.md:20-38`). My script reproduces every row:

- 1-based single segments 1–12 and 15;
- the pairs and sets {1,3} → `05 00`, {1,3,5} → `15 00`, {2,4} → `0a 00`;
- {1,6,7,9,12,13,15} → `61 59`.

**The two odd egold rows are captures, not typos.** Rows 13 and 14 read `00 12` and `00 22` (`H6102.md:32-33`). Their printed checksums `CF` and `FF` match those bytes, not `00 10` / `00 20` (my script: `CD` / `FD`). `0x12` = bits 1 and 4 of the high byte = segments 10 and 13, and `0x22` = segments 10 and 14. So segment 10 was most likely still selected in the app. The rows are consistent with the LSB-first rule.

**Mask width varies, but zero padding hides it.** For 16 segments or fewer, all of the following produce **identical bytes**:

- 2 bytes (teh-hippo H617A, egold, Galorhallen);
- 3 bytes (homebridge, the `33 05 15 02` brightness mask in lasswellt);
- 4 bytes at bytes 12–15 (lasswellt `ptReal`, H7038);
- 7 bytes (dreamsync);
- `ceil(count/8)` bytes ("room for 56 bits": `damient…/ble.md:190-193`).

**Other layouts exist on other models** (unlikely for the H8076):
- H6061: big-endian u16 at bytes 9–10 (`egold…/Products/H6061.md:58`). egold warns that copying the H6088 table does not work.
- H6088: one byte at byte 12 (as recorded in egold's H6088 notes).
- H6072 legacy firmware: `0x14` static with a 1-byte mask (`teh-hippo…/kaitai/speculative/h6072_command_write.ksy`).
- H6199 `33 05 0b R G B <lo> <hi>`: mask right after the RGB (`egold…/H6199.md:162-167`).

**Unused bits.**
- damient: "bits past the zone count are inert" on their units, and a saturated mask looks like an ignored one (`ble.md:190-200`).
- lasswellt sends `FF 7F` to any segmented model (`govee-protocol-reference.md:1496`).
- teh-hippo's client refuses mask bits beyond `segment_count` (`…/protocol_admission.py:530`). That is a client-side guard, not device behaviour.
- **Recommendation:** send only bits 0–6 (`7F 00`) to an H8076.

### 6.3 Colour frames for the H8076 (7-segment mask)

| Purpose | Frame | base64 |
|---|---|---|
| Red, all | `33 05 15 01 ff 00 00 00 00 00 00 00 7f 00 00 00 00 00 00 a2` | `MwUVAf8AAAAAAAAAfwAAAAAAAKI=` |
| Green, all | `33 05 15 01 00 ff 00 00 00 00 00 00 7f 00 00 00 00 00 00 a2` | `MwUVAQD/AAAAAAAAfwAAAAAAAKI=` |
| Blue, all | `33 05 15 01 00 00 ff 00 00 00 00 00 7f 00 00 00 00 00 00 a2` | `MwUVAQAA/wAAAAAAfwAAAAAAAKI=` |
| RGB white (not CT), all | `33 05 15 01 ff ff ff 00 00 00 00 00 7f 00 00 00 00 00 00 a2` | `MwUVAf///wAAAAAAfwAAAAAAAKI=` |
| Orange `ff7f00`, segment 0 | `33 05 15 01 ff 7f 00 00 00 00 00 00 01 00 00 00 00 00 00 a3` | `MwUVAf9/AAAAAAAAAQAAAAAAAKM=` |
| Purple `8b00ff`, segments 3–6 (mask `78`) | `33 05 15 01 8b 00 ff 00 00 00 00 00 78 00 00 00 00 00 00 2e` | `MwUVAYsA/wAAAAAAeAAAAAAAAC4=` |
| Red, 15-segment form (all) | `33 05 15 01 ff 00 00 00 00 00 00 00 ff 7f 00 00 00 00 00 5d` | `MwUVAf8AAAAAAAAA/38AAAAAAF0=` |

**One frame per distinct colour.** A per-segment gradient needs one frame per colour; all can go in one `ptReal` datagram (§15). dreamsync groups segments by colour to save frames (`BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:201-230`).

**Cloud mapping.** The cloud's `segmentedColorRgb {segment:[i…], rgb}` maps directly: `mask = Σ 1<<i`, and `rgb` splits into R, G, B.

### 6.4 White / colour temperature (likely)

**Frame:** `33 05 15 01 FF FF FF <K hi> <K lo> <Rw Gw Bw> <mask lo> <mask hi> 00…`

- **Kelvin is big-endian** (`teh-hippo…/kaitai/command_write.ksy:158-159`; `lasswellt…/ble_packet.py:258-294`; `homebridge…/command-builder.js:278-302` says "bytes 7-8, big-endian").
- **The firmware does not compute the white RGB; the host must send it.** damient: "the kelvin value alone leaves the strip dark" (`damient…/ble.md:182-186`). lasswellt verified the layout on an H1252 at 6500 K and 2700 K (`ble_packet.py:258-268`).
- **Direct RGB.** teh-hippo sends `FF FF FF` and notes: "The lamps ignore the direct RGB of a Kelvin write; it is constant white and only the companion colour is stored" (`…/protocol_commands.py:159-160`).
- **Companion table.** teh-hippo uses a 100 K-step table starting at 1000 K, without interpolation: "non-table values do not interpolate" (`…/protocol_commands.py:162-179`). Lookup is `table_kelvin_rgb` (`:201-203`), and the result is used for the H617A grammar (`:314-373`, preview at `:326`).

**Companion values** (from teh-hippo's write table):

| K | K bytes | Companion `Rw Gw Bw` | Frame (all 7 segments) |
|---|---|---|---|
| 2000 | `07 d0` | `ff 8d 0b` | `33 05 15 01 ff ff ff 07 d0 ff 8d 0b 7f 00 00 00 00 00 00 0c` |
| 2200 | `08 98` | `ff 98 29` | `33 05 15 01 ff ff ff 08 98 ff 98 29 7f 00 00 00 00 00 00 7c` |
| 2700 | `0a 8c` | `ff ae 54` | `33 05 15 01 ff ff ff 0a 8c ff ae 54 7f 00 00 00 00 00 00 21` (`MwUVAf///wqM/65UfwAAAAAAACE=`) |
| 3000 | `0b b8` | `ff b9 69` | – |
| 4000 | `0f a0` | `ff d5 a1` | `33 05 15 01 ff ff ff 0f a0 ff d5 a1 7f 00 00 00 00 00 00 86` |
| 5000 | `13 88` | `ff e7 cc` | – |
| 6500 | `19 64` | `ff f9 fb` | `33 05 15 01 ff ff ff 19 64 ff f9 fb 7f 00 00 00 00 00 00 22` (`MwUVAf///xlk//n7fwAAAAAAACI=`) |
| 9000 | `23 28` | `d9 e1 ff` | `33 05 15 01 ff ff ff 23 28 d9 e1 ff 7f 00 00 00 00 00 00 6e` |

**Independent confirmation of the table.**
- egold's H6199 colour frame carries `00 FF AE 54` in the white slot (`egold…/H6199.md:147-155`); `ffae54` is exactly the 2700 K entry.
- egold's H6053 cool white (9000 K) is `…23 28 d9 e1 ff` (`egold…/H6053.md:81`), the 9000 K entry.
- egold's warm white uses `ff 89 12` at 2000 K (`H6053.md:75`). That is teh-hippo's *readback alias* table entry, not the write table's `ff8d0b` (`protocol_commands.py:181-198`). Firmware stores what it is given, so either works. Use the write table.

**Disagreements.**
- **Leading RGB.** damient says a colour temperature "zeroes the leading RGB triplet" (`ble.md:182-184`). homebridge also zeroes RGB, and leaves the white RGB zero, for H60B2 models whose white LEDs follow the kelvin (`…/command-builder.js:278-282`). teh-hippo (H6076, H617A), lasswellt (H1252, hardware-verified) and egold (H6053 captures) all send `FF FF FF`.
  - **Use `FF FF FF` for the H8076.** That is the H6076 grammar, and teh-hippo says the H6076 ignores the direct RGB.
  - damient's devices are other families.
- **homebridge's BLE colour-temperature frame** is `33 05 <cmd> FF FF FF 01 r g b` (`…/command-builder.js:429-488`). That puts a `01` flag where the kelvin goes. It matches the older `33 05 02 … <flag> <Rw Gw Bw>` layout (`damient…/ble.md:178-180`), not `15 01`. **Unlikely** for the H8076.

**Range for the H8076 is unknown.**
- The cloud says 2000–9000 K (confirmed: `h8076_2025-10-16.json:134-141`). That is also Galorhallen's default for unknown models (`…/light_capabilities.py:14`), so it is weak evidence.
- The H6076 cloud says 2200–6500 (`h6076_2026-01-22.json:74`). teh-hippo uses 2700–6500, or 2200–6500 on pact 1/1 (`const.py:1404`, `:5147-5149`).
- **Default to 2200–6500 K in 100 K steps** and test the extremes on the device.

**Readback.** The H6076 static reply has a gradual flag, then big-endian kelvin (§12). teh-hippo: "Static status can omit Kelvin" (`const.py:1405-1408`).

### 6.5 Segment brightness (`33 05 15 02`) and per-segment levels (`33 05 15 03`)

**`33 05 15 02 <pct 0–100> <mask lo> <mask hi> 00…` (likely).** The mask sits **right after the level** (bytes 5–6). The colour mask sits at bytes 12–13.

- **Sources:** `teh-hippo…/kaitai/command_write.ksy:173-192`; `…/protocol_commands.py:376-447` (sub 2 at `:428`, clamp 0–100 at `:383`); `egold…/H6053.md:84-89`; `egold…/H6061.md:103-109` ("Mask is at bytes 5–6 (same bits as color)"); `homebridge…/command-builder.js:258-263`, `:324-351`; `lasswellt…/ble_packet.py:234-255`; `damient…/ble.md:203-217`.
- **It multiplies with master brightness.** teh-hippo: "static subcommand 0x02 is segment-relative brightness … It compounds with master brightness … the aa a5 groups provide its per-segment readback" (`const.py:1360-1363`). egold: "Independent of `33 04`. If the wall still looks dim at LAN 100%, leftover per-segment levels are why" (`H6061.md:109`).
- **Frames:**

| Purpose | Frame | base64 |
|---|---|---|
| 100 %, all 7 | `33 05 15 02 64 7f 00 00 00 00 00 00 00 00 00 00 00 00 00 3a` | `MwUVAmR/AAAAAAAAAAAAAAAAADo=` |
| 50 %, segment 0 | `33 05 15 02 32 01 00 00 00 00 00 00 00 00 00 00 00 00 00 12` | `MwUVAjIBAAAAAAAAAAAAAAAAABI=` |
| 20 %, segments 4–6 | `33 05 15 02 14 70 00 00 00 00 00 00 00 00 00 00 00 00 00 45` | `MwUVAhRwAAAAAAAAAAAAAAAAAEU=` |

- **Over LAN.** damient says nobody has probed this frame inside `ptReal` (`lan.md:308-315`). lasswellt sends it over cloud `ptReal` to `PTREAL_SEGMENT_SKUS`, verified by reporters (`govee-protocol-reference.md:4766`). So it is likely to work over LAN `ptReal` as well.
- **Trap.** Levels apply only in static-colour modes; scenes and music ignore them (`damient…/ble.md:228-240`). Paint colour first, then dim.

**`33 05 15 03 <one level per segment>` (unknown).**
- Defined as `static_brightness_all` in the H617A grammar (`teh-hippo…/kaitai/command_write.ksy:193-199`) and by damient (`ble.md:219-243`). No source uses it on the H6076.
- 7-segment example (levels 100, 90 … 40): `33 05 15 03 64 5a 50 46 3c 32 28 00 00 00 00 00 00 00 00 2e`.

### 6.6 Older colour sub-modes (unlikely for the H8076)

- `33 05 02 R G B …`: older single-zone devices (`egold…/H6199.md:147-155`; `homebridge…/ble-protocol.js:37`; `lasswellt…/govee-protocol-reference.md:1490`).
- `33 05 0d R G B …`: H615B, H6052 and similar (`homebridge…/ble-protocol.js:41`; `damient…/ble.md:176-178`).
- `33 05 0b R G B <mask>`: H6199 (`egold…/H6199.md:162-167`).

homebridge notes that the RGBIC H617E "ignores the 0x0D command" (`…/device-capabilities.js:84-86`). A wrong sub-mode is acknowledged and then ignored (`damient…/ble.md:186-189`).

---

## 7. Gradient toggle: `33 a3` (likely) versus `33 14` (unlikely)

**`33 a3 <0|1>`** sets the "gradual" or zone-interpolation register (likely).

- teh-hippo maps the boolean control `gradual` to opcode `multi_effect` = `0xa3` (`…/protocol_settings.py:455-478`; enum `…/kaitai/command_write.ksy:39`, body `:81-95`). The H6076's only boolean control is `gradual` (`const.py:1423`); the H6072 sibling floor lamp also has one (`const.py:1545`).
- The read query is `aa a3` (`…/protocol_settings.py:526-537`). The reply's first payload byte is the flag (`…/speculative/h6102_status_reply.ksy:19-21`, `:83-88`). The H6076 status grammar includes `0xa3` (`h6076_status_reply.ksy:12`, `:47`).
- damient: "Sets whether the firmware interpolates between zones … `0` gives hard-edged zones … It is the same user setting the LAN segment channel carries" (`ble.md:245-262`).
- **Frames:**

| | Frame | base64 |
|---|---|---|
| On | `33 a3 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 91` | `M6MBAAAAAAAAAAAAAAAAAAAAAJE=` |
| Off | `33 a3 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 90` | `M6MAAAAAAAAAAAAAAAAAAAAAAJA=` |
| Read | `aa a3 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 09` | `qqMAAAAAAAAAAAAAAAAAAAAAAAk=` |

- The cloud's `gradientToggle` (confirmed on the H8076: `h8076_2025-10-16.json:26-37`) is most plausibly this register. No source shows the cloud-to-BLE translation, so the mapping itself is **medium** confidence.
- teh-hippo notes that on the H617A, where gradual is unsupported, writing it changed nothing visible (`command_write.ksy:82-88`). Check visually on the H8076: paint two neighbouring segments different colours and toggle.

**`33 14 <0|1>`: "gradient" on older families** (H6199, H6127).
- egold has `3314010000…26` = Gradient On and `…27` = Off (`egold…/H6199.md:157-160`). homebridge has `CMD.GRADIENT = 0x14` (`…/ble-protocol.js:28`).
- lasswellt sent `33 14 01` through MQTT `ptReal`: "device acknowledged but no effect" (`govee-protocol-reference.md:1516-1519`).
- damient: "Do not treat it as an alternative everywhere. On a family where `aa 14` reads the Wi-Fi MAC … `33 14` answered nothing and changed nothing" (`ble.md:264-273`).
- **Unlikely** for the H8076. On the H617A-style read table, `aa 14` is the Wi-Fi MAC (`damient…/ble.md:331`).
- Frames for completeness: on `33 14 01 00 … 00 26`, off `33 14 00 00 … 00 27`.

---

## 8. Scenes

### 8.1 Activation frame: `33 05 04 <code lo> <code hi> [scene_type] 00…` (likely)

- **The code is a u16, little-endian.** lasswellt: 10191 = `0x27CF` gives `33 05 04 CF 27` (`govee-protocol-reference.md:1632-1640`). Its LAN example `MwUEzycAAAAAAAAAAAAAAAAAANo=` decodes to `33 05 04 cf 27 00 … da`, verified (`:1346-1358`).
- Other sources: `wez…/ble.rs:265-279`, `:410-412`; `Galorhallen…/message.py:172-173`; `teh-hippo…/kaitai/command_write.ksy:121-126` (`code u2le`, `scene_type u1`); `teh-hippo…/protocol_effect_bodies.py:600-611`; `damient…/ble.md:606-611`.
- **The byte after the code.** teh-hippo's H617A grammar has a `scene_type` byte there, but its scene path passes `0` (`…/native_scenes.py:183-188` calls `build_scene_activation` without `scene_type`). Mavrrick writes `00` there, except for hexa-panel models with a per-model "final line code" (`Mavrrick_Hubitat-by-Mavrrick/Govee/v2/Mavrrick.GoveeIntegrationv2.groovy:78-84`, `:903-908`). **Send `00` for the H8076.**
- Galorhallen's `SceneMessages` sends a single byte, `33 05 04 <code>` plus 15 zeros (`message.py:144-151`). That is only correct for codes below 256. Use u16 LE always.

### 8.2 Firmware scenes of the H8076 (codes confirmed, frames likely)

These need no parameter upload: "A scene with empty parameters is stored on the device. The last frame alone plays it" (`damient…/ble.md:620-621`). Galorhallen sends them as a single frame (`message.py:172-176`), and so does Mavrrick (Rainbow at `Mavrrick…/Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json:16-18`).

| Scene (Govee key) | Code | Frame | base64 |
|---|---|---|---|
| night_light | 2 | `33 05 04 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 30` | `MwUEAgAAAAAAAAAAAAAAAAAAADA=` |
| rainbow | 22 | `33 05 04 16 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 24` | `MwUEFgAAAAAAAAAAAAAAAAAAACQ=` |
| ripple | 35 | `33 05 04 23 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 11` | `MwUEIwAAAAAAAAAAAAAAAAAAABE=` |
| stacking | 36 | `33 05 04 24 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 16` | `MwUEJAAAAAAAAAAAAAAAAAAAABY=` |
| bouncing_ball | 38 | `33 05 04 26 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 14` | `MwUEJgAAAAAAAAAAAAAAAAAAABQ=` |
| bubble | 40 | `33 05 04 28 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 1a` | `MwUEKAAAAAAAAAAAAAAAAAAAABo=` |
| fireworks | 41 | `33 05 04 29 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 1b` | `MwUEKQAAAAAAAAAAAAAAAAAAABs=` |
| meteor | 50 | `33 05 04 32 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00` | `MwUEMgAAAAAAAAAAAAAAAAAAAAA=` |
| white_light | 99 | `33 05 04 63 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 51` | `MwUEYwAAAAAAAAAAAAAAAAAAAFE=` |

**Cross-check.**
- teh-hippo's H6076 catalogue has exactly these nine `scene_type 0` codes: 2, 22, 35, 36, 38, 40, 41, 50, 99 (`…/scene_catalogues/H6076.json`, e.g. `:15` Night Light 2, `:23` White Light 99, `:42` Rainbow 22; histogram from my script).
- Mavrrick's H6076 file plays the same codes as single frames, plus "Leisure" 34, which no longer appears in teh-hippo's catalogue.

**`white_light` (99) is a scene, not the colour-temperature mode.**

### 8.3 Library scenes: A3 parameter upload, then activation (likely)

Most scenes in the library carry a base64 `scenceParam`:
- teh-hippo's H6076 catalogue: 101 of 110 effects are `scene_type 2`;
- parameter lengths are 28–196 bytes (median 85), which is 2–12 A3 frames;
- the first parameter byte is the layer count, 1–5.

Fetch the library per SKU: `GET https://app2.govee.com/appsku/v1/light-effect-libraries?sku=H8076` (`damient…/docs/protocol/cloud.md:188`; `teh-hippo…/tools/ble/refresh_scene_catalogues.py:33`; `Mavrrick…/GoveeIntegrationv2.groovy:787-799`). Each `lightEffects[]` entry has `sceneCode`, `sceneType`, `scenceParam` and `specialEffect[]`. See `Beshelmek…/custom_components/govee-ble-lights/jsons/H6076.json` for a full H6076 dump.

**Frame structure:**

```
frame 0      A3 00 01 <N> <type> <param[0..13]>                          (14 parameter bytes)
frame i      A3 <i>   <next 17 parameter bytes>                          i = 01, 02, …, N-2
frame N-1    A3 FF    <last ≤17 parameter bytes, zero-padded>
then         33 05 04 <code lo> <code hi> 00 …                           (activation; not counted in N)
```

- **`N`** (byte 3 of frame 0) is the number of A3 frames, counting frame 0 and the `A3 FF` frame but not the `33 05 04`. Equivalently `N = ceil((len(param) + 3) / 17)` when `len(param) > 14`.
  - damient: "the number of frames in the transfer, the header and the closing frame included. It does not count data frames" (`ble.md:461-462`); "Byte 2 of the header is `0x01` on every transfer seen here" (`:482-486`).
  - wez back-patches `data[3] = num_lines + 1` (`ble.rs:399`).
  - teh-hippo's `a3_header`: marker `01`, `linecount ≥ 2` (`…/kaitai/govee_common.ksy:8-15`; `…/transport.py:120-133`).
  - Beshelmek: `initial_buffer[3] = len(result) + 2` (`…/govee_utils.py:52`).
- **`type`** (byte 4) is the library `sceneType`: 1 sends `0x01`, 2 sends `0x02` (`damient…/ble.md:613-616`; `teh-hippo…/native_scenes.py:95-108` returns `("a3", scene.scene_type)`). wez, Galorhallen and Beshelmek hard-code `0x02` (`wez…/ble.rs:380`; `Galorhallen…/message.py:186-188`; `Beshelmek…/light.py:294-297`). Other `sceneType`s, such as 5, use other carriers (`teh-hippo…/native_scenes.py:103-106`). Every H6076 parameterised scene is type 2 (`scene_type` histogram 2:101, 0:9).
- **The last frame carries the last chunk.** It is not an empty end marker (`damient…/ble.md:455-460`). Every chunk is zero-padded to 17 bytes before the XOR (`:487-489`).
- **The upload alone plays the scene.** "The transfer plays the scene. The last frame sets the code that the device reports back" (`damient…/ble.md:617-619`). That explains why Beshelmek, which never sends `33 05 04` after the upload, still works (`Beshelmek…/light.py:285-302`). **Send the activation anyway**, so `aa 05` reports the right code.
- **Per-model overrides.** `specialEffect[]` entries carry their own `scenceParam` for the SKUs in `supportSku`. If an entry names H8076, use it instead (`damient…/ble.md:622-623`; `damient…/packages/rust/src/scenes/library/tests.rs:13-14`; `Beshelmek…/light.py:225-229`).
- **BLE acknowledgement.** The lamp answers a completed upload. teh-hippo waits for it on the H6076 (`diy_requires_upload_ack`, `const.py:1422`; matching rules in `…/protocol_effect_bodies.py:168-260`). damient's ack shapes are `A3 <type> [<sub>] <status>` with `00` = accepted (`ble.md:519-521`, `:568`, `:595`). Over LAN nothing is acknowledged. Put the whole upload and the activation in one datagram, as wez does (`lan_api.rs:263-277`).

**Worked example: an H6076 library scene.** Code 2156 is "Forest" in teh-hippo's catalogue (`…/scene_catalogues/H6076.json:51`) and "Ocean/Deep Sea" in Mavrrick's file. The 88-byte parameter starts `03 1a 00 00 00 01 00 01 ff …`. My chunker gives 7 frames, and they are **byte-identical to Mavrrick's pre-built H6076 list** (`Mavrrick…/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json:3-6`):

```
a3 00 01 06 02 03 1a 00 00 00 01 00 01 ff 00 00 80 14 14 c0   owABBgIDGgAAAAEAAf8AAIAUFMA=
a3 01 00 80 14 01 00 ff 00 00 00 80 00 00 80 00 1d 00 00 d5   owEAgBQBAP8AAACAAACAAB0AANU=
a3 02 00 01 02 01 ff 00 00 80 14 14 00 db 64 02 ff ff 00 61   owIAAQIB/wAAgBQUANtkAv//AGE=
a3 03 00 ff 00 00 00 80 00 00 80 00 1d 00 00 00 01 02 01 40   owMA/wAAAIAAAIAAHQAAAAECAUA=
a3 04 ff 00 02 80 14 14 00 db 64 02 00 ff 00 ff ff 00 00 98   owT/AAKAFBQA22QCAP8A//8AAJg=
a3 ff 00 80 00 00 80 00 00 00 00 00 00 00 00 00 00 00 00 5c   o/8AgAAAgAAAAAAAAAAAAAAAAFw=
33 05 04 6c 08 00 00 00 00 00 00 00 00 00 00 00 00 00 00 56   MwUEbAgAAAAAAAAAAAAAAAAAAFY=
```

**Cross-validation.** Mavrrick's Basic_Lamp file is the H6076 (`Mavrrick…/Govee/v2/Mavrrick.Govee_LAN_API.groovy:653`). Mavrrick's generator is independent of wez's (`…/GoveeIntegrationv2.groovy:787-920`). Results:

| Group | Count |
|---|---|
| Scene entries in the file | 67 (plus a `maxScene` record at `:272`) |
| Single-frame firmware scenes | 11 |
| Multi-frame scenes | 56 |
| Multi-frame scenes whose code is in teh-hippo's H6076 catalogue | 54 |
| **Byte-identical after re-chunking teh-hippo's parameter with my implementation** | **50** |
| Duplicates with 4 stray bytes `2e d3 4d dd` after every frame (Sunrise and Sunset; first 20 bytes match, clean duplicates also in the file) | 2 |
| Parameter bytes differ (Fight 2149, Wave 2154: speed/version drift such as `ef`→`fe`, `f5`→`ed`), framing identical | 2 |
| Multi-frame codes absent from the catalogue (Spring 10231, Summer 10232) | 2 |

**Names drift between library versions; key scenes by code.** For example, 2156 is "Forest" in one source and "Ocean/Deep Sea" in the other.

**wez reference vector** (FOREST, code 212, 103-byte parameter, 7 A3 frames; `wez…/src/ble.rs:583-617`). My implementation reproduces it exactly:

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

**Edge case: a parameter of 14 bytes or less fits in frame 0.** The sources disagree:

| Source | Frames sent | Lines |
|---|---|---|
| wez, Galorhallen | one frame indexed `FF` with count 1: `a3 ff 01 01 02 <param>` | `wez…/ble.rs:380-399` (`last_line_marker` starts at index 1) |
| teh-hippo, Beshelmek, damient | `a3 00 01 02 <type> <param>` plus an empty `a3 ff 00…00 5c` terminator | `teh-hippo…/transport.py:124`, `:132`; `Beshelmek…/govee_utils.py:21-22`, `:52-57`; `damient…/ble.md:482-484` ("`2` where the body fits the header and the closing frame") |
| Mavrrick | one frame `a3 00 01 01 02 <param>` with no `FF` frame | `…/GoveeIntegrationv2.groovy:822-861` (count = `splits+2`, `splits = -1`) |

**Trust the teh-hippo / Beshelmek / damient form.** It has three sources, damient's device-tested statement, and teh-hippo's schema `linecount ≥ 2` (`govee_common.ksy:12-15`). Library scenes on this lamp are always longer than 14 bytes, so the case only arises for small DIY and music bodies (§9, §10).

### 8.4 Advanced (layered) custom effects (likely, from teh-hippo)

For the H6076, teh-hippo uploads a user-built layered effect as an A3 `scene_v2` body, type `0x02`. It then activates it as **scene** code `advanced_diy_selector` = 402:
- the profile value is at `const.py:1421`;
- the compiler is at `…/effect_compiler.py:1024-1043`;
- `build_scene_activation(model, selector, 0)` produces `33 05 04 92 01 00 … 00 a1`.

On H617A the "workshop" code is 401 with scene type 2 (`…/effect_catalogue_families.py:705-706`).

---

## 9. Music

### 9.1 Three different grammars (pick by family)

| Sub-mode | Family | Layout | Sources | H8076 |
|---|---|---|---|---|
| `33 05 01` | legacy H6199, H6127, H6104 | `01 <effect 00 Energic / 01 Spectrum / 02 Rolling / 03 Rhythm> <…> [R G B]` | `egold…/H6199.md:175-183`; `lasswellt…/ble_packet.py:96-118`; `lasswellt…/govee-protocol-reference.md:1489` | unlikely |
| `33 05 13` | "SubModeMusicV3": H617A, H6102, H612F, H6022, H60xx | `13 <effect> <sens 0–100> [<style> <fixed> R G B]`; tail only for legacy effects `03`–`06` | `lasswellt…/ble_packet.py:120-178`; `teh-hippo…/kaitai/govee_common.ksy:20-57`; `damient…/ble.md:275-317`; `egold…/H6102.md:13` (`3305 1306 63…` = Rolling at 99) | unlikely |
| **`33 05 0f`** | **H6076** (and the H6072 sibling) | `0f <mode> <sens 0–99> <settings…>` | `teh-hippo…/kaitai/speculative/h6076_music_write.ksy:13-14`, `:24-35`; `…/protocol_commands.py:974-999` (`root.sub = b"\x0f"` at `:980`); `…/speculative/h6076_status_reply.ksy:13`, `:49-53` | **likely** |

**A wrong sub-mode fails silently.** It is acknowledged and then plays nothing. damient lists "14, 17, 3 and 22 … acknowledged with a success code and then played by nothing" on a `0x13` family (`ble.md:283-287`). The H8076 must therefore get `0x0f`.

**lasswellt background.** When the cloud REST `musicMode` reaches some lights it arrives as a zeroed `33 05 01` frame. For those SKUs lasswellt sends the app's own frame over `ptReal` instead (`govee-protocol-reference.md:4762`, `:5189`). This is why the app should send music frames itself rather than rely on the cloud's `musicMode`.

### 9.2 The H6076 selector, `33 05 0f` (likely)

```
33 05 0f <mode> <sensitivity 0x00..0x63> <settings, 14 bytes> XOR
  settings, Rhythm (04):         <dynamic: 1 = Dynamic, 0 = Calm> <has_fixed_colour 0/1> [R G B if fixed] 00…
  settings, Energetic/Hopping/
            Beat/Spray/Bounce:   <has_fixed_colour 0/1> [R G B if fixed] 00…
  settings, companion modes:     14 × 00   (palette comes from a preceding A3 0x41 upload, §9.4)
```

- **Mode bytes** (`h6076_music_write.ksy:37-49`): `00` energetic, `02` hopping, `04` rhythm, `06` beat, `07` spray, `08` bounce, `32` separation, `4d` skittles, `4e` candy_crush, `4f` fusion, `50` torch, `51` shiny.
- **Sensitivity.** "The slider runs from 0x00 to 0x63" (`:56-58`). teh-hippo's default maximum is 99 (`const.py:726-727`). The cloud field is 0–100 (`h8076_2025-10-16.json:191-199`), so clamp 100 to 99.
- **Rhythm style:** `dynamic = int(not calm)` (`protocol_commands.py:992`; schema `:88-99`).
- **Fixed colour** is a 0/1 flag followed by RGB (`:100-108`). The cloud's `autoColor` = 1 maps to `has_fixed_colour = 0`. `autoColor` = 0 with an `rgb` maps to `01 R G B`.
- **Old firmware.** On pre-1.02.00 software Energetic is auto-colour only: "Pre-1.02.00 firmware (legacy music mode) supports the 6 selector-only modes; Energetic is auto-colour only" (`music_semantics.py:1460-1473`).
- **Evidence level.** A single unreviewed reporter on an H6076 with V1 encryption (`h6076_music_write.ksy:9-12`). Unknowns include the unused bytes and whether the selector is echoed (`:20-23`).

### 9.3 Cloud music names to bytes, for the H8076

**How the names line up.**
- The 2026 H6076 cloud list is Energic, Dynamic, Calm, Bounce, Hopping, Strike, Vibrate, Skittles, Torch, CandyCrush, Fusion, Luminous, Separation (`disforw…/h6076_2026-01-22.json:89-101`; `lasswellt…/docs/device-catalog.md:845`).
- teh-hippo's H6076 list is energetic, rhythm, bounce, hopping, beat, spray, skittles, torch, candy_crush, fusion, shiny, separation (`const.py:1367-1380`).
- The two lists are **in the same order** once cloud Dynamic + Calm are folded into Rhythm, which has a Dynamic/Calm byte. Ten of the twelve names match exactly.
- That pairs **Strike with beat (`06`)**, **Vibrate with spray (`07`)** and **Luminous with shiny (`51`)**.
- The H8076's six cloud modes (`h8076_2025-10-16.json:162-187`) follow the same order as teh-hippo's six legacy modes (`const.py:1427-1434`).

| Cloud `musicMode` (H8076 value) | H6076 BLE mode | Byte | Frame: auto colour, sensitivity 99 | Frame: fixed red | Confidence |
|---|---|---|---|---|---|
| Energic (1) | energetic | `00` | `33 05 0f 00 63 00 00 … 00 5a` `MwUPAGMAAAAAAAAAAAAAAAAAAFo=` | `33 05 0f 00 63 01 ff 00 00 … 00 a4` (needs fw ≥ 1.02.00) | medium |
| Rhythm (2) | rhythm | `04` | Dynamic: `33 05 0f 04 63 01 00 00 … 00 5f` `MwUPBGMBAAAAAAAAAAAAAAAAAF8=`; Calm: `33 05 0f 04 63 00 00 … 00 5e` | `33 05 0f 04 63 01 01 ff 00 00 … 00 a1` | medium |
| Bounce (3) | bounce | `08` | `33 05 0f 08 63 00 00 … 00 52` `MwUPCGMAAAAAAAAAAAAAAAAAAFI=` | `33 05 0f 08 63 01 ff 00 00 … 00 ac` | medium |
| Hopping (4) | hopping | `02` | `33 05 0f 02 63 00 00 … 00 58` `MwUPAmMAAAAAAAAAAAAAAAAAAFg=` | `33 05 0f 02 63 01 ff 00 00 … 00 a6` | medium |
| Strike (5) | beat | `06` | `33 05 0f 06 63 00 00 … 00 5c` `MwUPBmMAAAAAAAAAAAAAAAAAAFw=` | `33 05 0f 06 63 01 ff 00 00 … 00 a2` | low |
| Vibrate (6) | spray | `07` | `33 05 0f 07 63 00 00 … 00 5d` `MwUPB2MAAAAAAAAAAAAAAAAAAF0=` | `33 05 0f 07 63 01 ff 00 00 … 00 a3` | low |

**The cloud's 1–6 values are not BLE bytes.** The H6076 itself uses different cloud numbers, 0–12. lasswellt makes the same point for other models: "The Developer API's musicMode values are per-model list positions … so the effect is matched by name" (`ble_packet.py:127-130`).

If an H8076 firmware update brings the 13-option list, use the companion modes: Skittles `4d`, Torch `50`, CandyCrush `4e`, Fusion `4f`, Luminous `51` (low confidence), Separation `32`.

### 9.4 Companion-backed modes (A3 type `0x41`), H6076 software 1.02.00 or later (unknown for H8076)

**Order of operations:** upload `A3 … 41 <mode> <n> <R G B>×n [tail]`, then send the selector `33 05 0f <mode> <sens> 00…`.

- teh-hippo uploads before the selector and waits for an ack (`const.py:1447-1449`).
- Ack: `a3 41 <mode> <status 00 = ok> …` (`…/speculative/h6076_music_ack.ksy:7-39`).
- Body layout: `…/speculative/h6076_music_body.ksy:31-63`.
- Default 7-colour palette: `ff0000 ff7f00 ffff00 00ff00 0000ff 00ffff 8b00ff` (`music_semantics.py:1453-1457`).
- Separation tail: `02 00 61` = point 2, gradient off, speed `0x61` for fewer than 30 ICs (`:1492`; `h6076_music_body.ksy:15-21`, `:27-30`).
- Palette size bounds: torch 1–8, skittles 2–8, candy_crush 3–8, fusion 2–8, shiny 4–8 (`music_semantics.py:1509-1527`).

**Two sources agree on the body and palette.** damient's separation example (effect `0x32`, same palette, tail `03 00 63`) gives header `a3 00 01 02 41 32 07 ff 00 00 ff 7f 00 ff ff 00 00 ff 00 54`, identical to teh-hippo's separation header (`damient…/ble.md:494-531`, verified by my script). damient's device then plays it with `33 05 13 32 63`; the H6076 uses `33 05 0f 32 63`.

**Worked frames (H6076 grammar):**

```
Torch (0x50) upload:    a3 00 01 02 41 50 07 ff 00 00 ff 7f 00 ff ff 00 00 ff 00 36
                        a3 ff 00 00 ff 00 ff ff 8b 00 ff 00 00 00 00 00 00 00 00 d7
        selector:       33 05 0f 50 63 00 00 00 00 00 00 00 00 00 00 00 00 00 00 0a
Separation (0x32):      a3 00 01 02 41 32 07 ff 00 00 ff 7f 00 ff ff 00 00 ff 00 54
                        a3 ff 00 00 ff 00 ff ff 8b 00 ff 02 00 61 00 00 00 00 00 b4
        selector:       33 05 0f 32 63 00 00 00 00 00 00 00 00 00 00 00 00 00 00 68
Other selectors (sens 99): skittles 33 05 0f 4d 63 …17, candy_crush …4e 63 …14, fusion …4f 63 …15, shiny …51 63 …0b
```

### 9.5 Music readback

- The `aa 05` reply in music mode is `aa 05 0f <selector…>` with the same layout as the write (`h6076_status_reply.ksy:13`, `:52`, `:74`).
- For comparison, the `0x13` family replies `aa 05 13 <effect> <sens> …`; an H612F capture `aa 05 13 31 19` = Shiny at sensitivity 25 (`lasswellt…/ble_packet.py:120-125`).
- damient warns that some firmware echoes stored bytes it does not render (`ble.md:298-304`).

### 9.6 Phone-microphone mode (`A5` stream) (unknown)

When the phone's microphone is the source, the host computes colours and streams `a5 02 83 R G B <sum>`. This is 7 bytes with a **sum** checksum, e.g. `a5 02 83 ff 00 00 29` (`damient…/ble.md:632-676`; `teh-hippo…/kaitai/music_stream.ksy`).

- The probe `a5 02 90` reports whether the channel exists.
- The render is temporary, lights even an "off" device, and is not reported by reads.
- Over LAN the equivalent is the `razer` `0xBB` channel. That is not a 20-byte frame (`damient…/lan.md:188-306`; `damient…/ble.md:24-26`).

---

## 10. DIY

### 10.1 Activation: `33 05 0a <code lo> <code hi> 00…` (likely)

- **Sources:** teh-hippo `diy_selector code u2le` (`…/kaitai/govee_common.ksy:16-19`; `…/kaitai/command_write.ksy:43`, `:118`; `…/protocol_effect_bodies.py:614-624`, `:662-663`); damient `33 05 0A <code:16le> 5A 00` for grid drawings and `… 00 00` for strip drawings, code 800 = `20 03` (`ble.md:563-568`, `:591-595`); egold `33050a…` after an `A1 02` upload on the H6199 (`H6199.md:196-199`, `:288-291`).
- **Which code to send** (teh-hippo, for the H617A grammar used by the H6076):

| Content | Code | Frame | Lines |
|---|---|---|---|
| Flat or combo DIY (type 04 upload) | 24 | `33 05 0a 18 00 00 … 00 24` | `…/effect_catalogue_families.py:14-15`; `…/effect_diy_codec.py:132-139` |
| Painted DIY (type 03 upload) | 800 | `33 05 0a 20 03 00 … 00 1f` | same |
| Advanced layered effect | 402, but sent as a **scene** | `33 05 04 92 01 00 … 00 a1` | §8.4 |

- **Disagreement.** lasswellt builds `33 05 0A <4-byte LE cloud DIY id>`, e.g. 21104832 (`…/api/ble_packet.py:372-398`). No capture backs it, and every other source uses a 16-bit device-side code. A cloud DIY id is an account-side object, not the device code. **Unlikely.** Prefer the u16 form.

### 10.2 DIY bodies (A3 type `0x04` flat/combo, `0x03` painted) (likely; families from the H6072)

- **Flat:** `A3 … 04 <family> <variant> <speed 0–100> <3·n> <R G B>×n` (`teh-hippo…/kaitai/diy_type04.ksy:8-49`; builder `…/protocol_effect_bodies.py:500-518`).
- **Combo:** family `FF`, then variant `00`, speed, palette length, palette, `<2·k>`, and k `(family, variant)` pairs, 1–4 effects (`diy_type04.ksy:50-74`; `…/effect_commands.py:189-208`).
- **Families listed for the H6076** (taken from the H6072 lists; `…/effect_catalogue_families.py:612-640`): fade 0 (variants 1, 0), breathe 5 (1, 0, 2), jumping 1 (2, 0), stacking 24 (0), chase 10 (0), flow 9 (13, 14), spray 25 (0), music 4 (8, 17, 18, 11, 16). Rate 1–100; palette up to 8 colours.
- **Painted:** A3 type `0x03` (`…/effect_commands.py:89-123`; `…/kaitai/diy_type03.ksy`). Grid drawings use `0x58` (`damient…/ble.md:533-568`).
- **Worked example** (constructed from the layouts; not captured on an H8076). Flat breathe, variant 1, speed 50, palette red/green/blue:
  ```
  a3 00 01 02 04 05 01 32 09 ff 00 00 00 ff 00 00 00 ff 00 64
  a3 ff 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 5c
  33 05 0a 18 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 24
  ```
- **Old DIY path.** `A1 02` start/data/end frames followed by `33 05 0a` is the H6199/H6127 path (`egold…/H6199.md:196-303`; `teh-hippo…/transport.py:52-64`). **Unlikely** for the H8076.

---

## 11. DreamView, video, and the cloud `dreamViewToggle` (unknown)

- **lasswellt's frame.** `33 05 00 01 00 64` turns on video sync (segments all, style movie, saturation 100). The H6099 needs an override. "There is deliberately no 'disable' counterpart: the protocol has no video-off opcode", and another mode ends it (`lasswellt…/api/ble_packet.py:32-41`, `:335-369`).
- **Fit for a floor lamp.** A floor lamp has no camera or HDMI input. In Govee's app, DreamView for a lamp means joining a sync group whose colours come from another device. The H8076 cloud exposes `dreamViewToggle` (`h8076_2025-10-16.json:251-262`). No source shows what 20-byte frame, if any, that toggle sends to a lamp. **Unknown.**
- **Do it from the app instead.** Stream colours from the host with `a5 02 83` (BLE) or `razer` (LAN).

---

## 12. Status queries (`0xAA`), replies, and keep-alive

### 12.1 Query frames (all zero-padded, XOR at byte 19)

| Query | Frame | base64 | Reply layout | H8076 |
|---|---|---|---|---|
| Power | `aa 01 00 … 00 ab` | `qgEAAAAAAAAAAAAAAAAAAAAAAKs=` | `aa 01 <0/1> …` | likely (H6076 confirmed) |
| Brightness | `aa 04 00 … 00 ae` | `qgQAAAAAAAAAAAAAAAAAAAAAAK4=` | `aa 04 <pct> …` | likely (H6076 confirmed) |
| Mode | `aa 05 00 … 00 af` (or `aa 05 01 … ae`) | `qgUAAAAAAAAAAAAAAAAAAAAAAK8=` | `aa 05 <mode> <body>` (§12.2) | likely (`aa 05 15` H6076 confirmed) |
| Firmware version | `aa 06 00 … 00 ac` | `qgYAAAAAAAAAAAAAAAAAAAAAAKw=` | `aa 06 <ASCII, NUL-terminated>` | likely (H6076 confirmed) |
| Hardware version | `aa 07 03 00 … 00 ae` | `qgcDAAAAAAAAAAAAAAAAAAAAAK4=` | `aa 07 03 <ASCII>` | likely (H6076 confirmed) |
| Gradual flag | `aa a3 00 … 00 09` | `qqMAAAAAAAAAAAAAAAAAAAAAAAk=` | `aa a3 <0/1> …` | likely |
| Segments 0–3 | `aa a5 01 00 … 00 0e` | `qqUBAAAAAAAAAAAAAAAAAAAAAA4=` | `aa a5 01 [L R G B]×4` | likely |
| Segments 4–6 | `aa a5 02 00 … 00 0d` | `qqUCAAAAAAAAAAAAAAAAAAAAAA0=` | `aa a5 02 [L R G B]×3 + 4 unused` | likely (H6076 confirmed) |
| Segment count | `aa 0f 00 … 00 a5` | `qg8AAAAAAAAAAAAAAAAAAAAAAKU=` | one byte | unknown |
| IC count | `aa 40 00 … 00 ea` | `qkAAAAAAAAAAAAAAAAAAAAAAAOo=` | u16 BE | unknown |
| Hard / soft version | `aa 20 … 8a`, `aa 21 … 8b` | | ASCII | unknown |
| Pact | `aa ef … 45` | | | unknown |
| Wi-Fi MAC | `aa 14` | | 6 bytes | unknown |
| Settings registers | `aa 11 … bb`, `aa 12 … b8`, `aa 23 … 89` | | §13 | unknown |

**Sources.**
- `teh-hippo…/kaitai/status_query.ksy:43-57` (domain list), `:82-91` (`aa 05` selector 0 or 1; "Direct H617A queries answered both AA0500 and AA0501", `:10-12`), `:109-116` (`aa 07` needs selector `03`), `:117-128` (`aa a5` group).
- `teh-hippo…/kaitai/speculative/h6076_status_reply.ksy:9-53` (H6076 domains `01 04 05 06 07 a3 a5`; colour modes `04` scene, `0a` DIY, `0f` music, `15` static).
- `damient…/ble.md:319-360` (incl. "`aa 07 11` gets no reply at all … `aa 07 03` answers on the same device", `:347-349`).
- `lasswellt…/govee-protocol-reference.md:1526-1542`.
- `egold…/H6061.md:119-135`.

**Disagreement on `aa 07`.** lasswellt labels `0x07` "Sleep timer [hours, minutes]" (`govee-protocol-reference.md:1535`, `:834`). teh-hippo (owner-confirmed on the H6076) and damient say `aa 07 03` returns a version string (`h6076_status_reply.ksy:16`, `:46`; `damient…/ble.md:335`). **Trust teh-hippo and damient** for this family: they have captures, while lasswellt's label comes from an unlabelled MQTT capture.

### 12.2 `aa 05` mode reply bodies (H6076 grammar)

| Mode | Reply layout | Sources |
|---|---|---|
| Static | `aa 05 15 <gradual flag> <K hi> <K lo> …`. In a reply the byte after `15` is the gradual flag, not the write sub-op | `…/speculative/h6102_status_reply.ksy:103-111`, imported by `h6076_status_reply.ksy:71` |
| Scene | `aa 05 04 <code u16 LE> …` | `h6102_status_reply.ksy:112-117` |
| DIY | `aa 05 0a <code u16 LE> …` | `:118-123` |
| Music | `aa 05 0f <mode> <sens> <settings>` | `h6076_status_reply.ksy:74` |

**The scene code is a record, not proof.** The code in the reply is what the activation frame set, not proof that the scene plays (`damient…/ble.md:617-619`).

### 12.3 `aa 01` / `aa 04` / `aa 06` / `aa 07` replies

- Power: `aa 01 <is_on>` (`h6102_status_reply.ksy:68-73`).
- Brightness: `aa 04 <pct>` (`h6076_status_reply.ksy:55-60`).
- Firmware: `aa 06 <ASCII strz>`.
- Hardware: `aa 07 03 <ASCII strz>` (`h6102_status_reply.ksy:147-162`).

damient warns that which module each version string names varies by device (`ble.md:350-356`).

### 12.4 `aa a5 <page>` segment readback

**Layout:** `aa a5 <page> [L R G B] [L R G B] [L R G B] [L R G B] XOR`. `L` is the per-segment brightness from §6.5. Pages are 1-based.

- **Page size varies by model.**
  - **4 records per page:** H6076 (7 segments, 2 pages: `h6076_status_reply.ksy:14-15`, `:37`; `…/kaitai/govee_segment_page.ksy:18-45`), H6061 (`egold…/H6061.md:127-135`), homebridge (`…/lib/device/light.js:105-127`, segment = `(page-1)*4 + slot`), lasswellt (`govee-protocol-reference.md:1552-1567`).
  - **3 records per page, 5 pages:** H617A/H6102 15-segment family (`teh-hippo…/kaitai/speculative/h6102_status_reply.ksy:12-17`, `:49`; `damient…/ble.md:242`, `:337`).
  - **For the H8076, use 4 per page** (likely).
- **Worked decode.** lasswellt's capture from an unnamed 7-segment device. The XOR is valid, checked by my script:
  ```
  aa a5 01 14 ff d6 64 27 ff d6 64 27 ff d6 64 14 ff d6 64 0e   → seg0..3 = (20 %, ffd664) (39 %, ffd664) (39 %, ffd664) (20 %, ffd664)
  aa a5 02 14 ff d6 64 14 ff d6 64 27 ff d6 64 00 00 00 00 67   → seg4..6 = (20 %) (20 %) (39 %), slot 4 empty
  ```
- **Readback quirks.** "`aa a5` reports the stored color sub-mode, not the live render" (`damient…/ble.md:344-346`). egold H6061: "Skip page 0 (aliases page 1 here)" (`H6061.md:135`).

### 12.5 Keep-alive

- **egold:** the phone app sends `aa 01 00 … 00 ab` "every 2 seconds" (`egold…/H6199.md:128-133`, also `:295`). The H6053 uses `aa 33 … 99` (`egold…/H6053.md:40-44`).
- **It is a power query.** `aa 01` "is a power query, not the keep-alive some older writeups call it" (`egold…/H6061.md:52`). lasswellt sends no keep-alive, uses `aa 01` only as a power read, and releases idle links after 120 s (`govee-protocol-reference.md:1467-1469`, `:1642-1644`).
- **H8076 (likely harmless).** On BLE, poll `aa 01` (and optionally `aa 04`, `aa 05`) every 2–5 s while connected. That keeps the link alive and doubles as state polling. Not needed over LAN.
- **Do not copy egold's H6072 keep-alive.** It lists `33 01 01 … 33` as "Keep Alive — Send every second" (`egold…/Products/H6072.md:28-29`). That is the **power-on** frame, so it would switch the lamp back on every second. **Unlikely** to be correct, so do not use it. The same file is titled "# H6199" (`:1`) and has a mismatched "Switch to color mode" frame `33 05 15 01 00…22` (`:31`). Treat the file as low-trust.

---

## 13. On-device timers, schedules, sleep and wake (unknown)

- **No source documents timer frames for the H6076 or H8076.** What exists is speculative, for other models.
- **H6179** (speculative) `33 <op>` writes (`teh-hippo…/kaitai/speculative/h6179_schedule_write.ksy:5-11`, enum `:124-130`):

| Op | Meaning | Body | Lines |
|---|---|---|---|
| `09` | clock | `<hour> <minute> <second> <weekday> <format marker> <tz hours s8> <tz minutes>` | `:31-48` |
| `11` | sleep | `<state> <start brightness> <duration min> <remaining min>` | `:82-96` |
| `12` | wake | `<state> <target brightness> <hour> <minute> <repeat mask> <duration min>` | `:97-123` |
| `23` | timer | `<slot> <enable|action> <hour> <minute> <repeat mask>`: `0x80` in enable = enabled, bit0 = turns on; repeat `0x80` = once, `0` = every day, `0x80|days` = weekdays | `:55-81` |

- Reads use `aa 11`, `aa 12`, `aa 23 ff` (all timers) (`…/speculative/h6179_status_query.ksy:40-80`; `…/speculative/h6179_status_reply.ksy:138-232`).
- teh-hippo warns: "no exact-model evidence verifies the operation bytes, clock marker, field meanings, flag bits, repeat-mask semantics …" (`h6179_schedule_write.ksy:9-11`).
- **H6099** (hypothesis): opcode `0x23` with a 17-byte read-all reply of four 4-byte timer records (`…/speculative/h6099_onboard_timer_payload.ksy:4-41`). teh-hippo deliberately runs "No runtime queries, writes, clock sync, or scheduling" (`:12`).
- **The H6076 does report these registers.** Its cloud pushes include `aa11`, `aa12` and `aa23` frames (`lasswellt…/docs/device-catalog.md:857`). So the register numbers probably exist, but their layout on this lamp is unconfirmed.
- **lasswellt's labels conflict.** It calls `0x11` "Settings", `0x12` "Extended settings" and `0x23` "Segment config" (`govee-protocol-reference.md:1536-1539`). These are guesses from captures, like its `aa 07` label (§12.1).
- **Recommendation.** Schedule in the app or in the cloud. Before writing timers, capture the lamp's `aa 11`, `aa 12` and `aa 23 ff` replies.

---

## 14. Where the sources disagree, and whom to trust

| Topic | Positions | Trust | Why |
|---|---|---|---|
| Segment count | Task said 15; cloud `size.max` 7; teh-hippo H6076 7 segments / 14 ICs | **7** | Cloud metadata, lasswellt's size.max rule (`:5201`) and teh-hippo's owner-confirmed 2-page `aa a5` all agree |
| Master brightness scale | percent (teh-hippo, egold H6102/H6053/H6061, homebridge overrides) vs 0–255 (lasswellt table, homebridge default, dreamsync, Beshelmek) vs raw 20–254 (Pact-1 H6199/H6127) | **percent** for H8076 | H6076 grammar and reply; cloud range 1–100; the 0–255 values are defaults, not captures |
| White leading RGB | `FF FF FF` (teh-hippo, lasswellt H1252 hardware-verified, egold H6053) vs `00 00 00` (damient, homebridge H60B2) vs homebridge `FF FF FF 01 r g b` | **`FF FF FF` + K + companion** | Matches the H6076 grammar; the others are different families or layouts |
| White companion at 2000 K | `ff8d0b` (teh-hippo write table) vs `ff8912` (egold H6053, teh-hippo readback alias) | either; use **write table** | Firmware stores what it is sent; a later companion table |
| Gradient opcode | `33 a3` (teh-hippo H6076 gradual, damient) vs `33 14` (egold H6199, homebridge, lasswellt) | **`33 a3`** | `33 14` showed no effect for lasswellt and answered nothing for damient on a newer family |
| Music sub-mode | `0x0f` (teh-hippo H6076) vs `0x13` (lasswellt, damient, egold H6102) vs `0x01` (egold H6199) | **`0x0f`** | Model-specific evidence; wrong sub-modes fail silently |
| Strike / Vibrate bytes | not stated anywhere; order alignment gives beat `06` / spray `07` | low confidence | Inferred; test on device |
| A3 single-chunk body | `a3 ff 01 01 …` (wez, Galorhallen) vs `a3 00 01 02 …` + empty `a3 ff` (teh-hippo, Beshelmek, damient) vs `a3 00 01 01 …` alone (Mavrrick) | **terminated form** | Three sources, damient device statement, schema `linecount ≥ 2` |
| A3 type byte | `0x02` always (wez, Galorhallen, Beshelmek, Mavrrick default) vs library `sceneType` (teh-hippo, damient) | **sceneType** | Equal for all H6076 parameterised scenes (all type 2) |
| Closing `33 05 04` after upload | sent (wez, Galorhallen, Mavrrick, teh-hippo, damient) vs not sent (Beshelmek) | **send it** | damient: upload plays, activation sets reported code |
| Scene code width | u16 LE (everyone) vs one byte (Galorhallen `SceneMessages`) | **u16 LE** | One byte fails above 255 |
| DIY code | u16 LE device code (teh-hippo, damient, egold) vs 4-byte cloud id (lasswellt) | **u16** | lasswellt's form is unverified |
| `aa a5` page size | 4 records (H6076, H6061, homebridge, lasswellt) vs 3 (damient, H6102/H617A) | **4** for H8076 | Owner-confirmed H6076 page 2 |
| `aa 07` meaning | sleep timer (lasswellt) vs hardware version with selector `03` (teh-hippo H6076 owner logs, damient) | **version** | Captures on the target family |
| Keep-alive | `aa 01` every 2 s (egold H6199) vs `33 01 01` every 1 s (egold H6072 page) vs none (lasswellt) | **`aa 01` optional** | `33 01 01` is power-on; `aa 01` is a harmless read |
| Power labels | `01` = on (everyone) vs swapped labels in egold H6102 | **`01` = on** | Majority and cloud mapping |
| egold H6102 rows 13/14 | look like typos (`00 12`, `00 22`) | **captures with segment 10 still selected** | Printed checksums match the printed bytes |

---

## 15. Worked LAN payloads (UDP 4003, one JSON per datagram)

These are exact strings from my script. Over BLE, write each base64-decoded 20-byte frame in order to `…2b11`.

```json
{"msg":{"cmd":"ptReal","data":{"command":["MwEBAAAAAAAAAAAAAAAAAAAAADM="]}}}
```
Power on.

```json
{"msg":{"cmd":"ptReal","data":{"command":["MwQyAAAAAAAAAAAAAAAAAAAAAAU="]}}}
```
Brightness 50 %.

```json
{"msg":{"cmd":"ptReal","data":{"command":["MwUVAf8AAAAAAAAAfwAAAAAAAKI="]}}}
```
Red on all 7 segments.

```json
{"msg":{"cmd":"ptReal","data":{"command":["MwUVAf///wqM/65UfwAAAAAAACE="]}}}
```
2700 K on all 7 segments.

```json
{"msg":{"cmd":"ptReal","data":{"command":["MwUVAf8AAAAAAAAAAQAAAAAAANw=","MwUVAf9/AAAAAAAAAgAAAAAAAKA=","MwUVAf//AAAAAAAABAAAAAAAACY=","MwUVAQD/AAAAAAAACAAAAAAAANU=","MwUVAQAA/wAAAAAAEAAAAAAAAM0=","MwUVAUsAggAAAAAAIAAAAAAAAMs=","MwUVAYsA/wAAAAAAQAAAAAAAABY="]}}}
```
Per-segment rainbow (segment i gets one colour; 7 frames in one datagram): red, orange, yellow, green, blue, indigo `4b0082`, violet `8b00ff`.

```json
{"msg":{"cmd":"ptReal","data":{"command":["MwUVAQAA/wAAAAAAfwAAAAAAAKI=","MwRQAAAAAAAAAAAAAAAAAAAAAGc="]}}}
```
Blue on all segments plus brightness 80 % in one datagram.

```json
{"msg":{"cmd":"ptReal","data":{"command":["M6MBAAAAAAAAAAAAAAAAAAAAAJE="]}}}
```
Gradient (gradual) on.

```json
{"msg":{"cmd":"ptReal","data":{"command":["MwUEFgAAAAAAAAAAAAAAAAAAACQ="]}}}
```
Firmware scene Rainbow (22).

```json
{"msg":{"cmd":"ptReal","data":{"command":["owABBgIDGgAAAAEAAf8AAIAUFMA=","owEAgBQBAP8AAACAAACAAB0AANU=","owIAAQIB/wAAgBQUANtkAv//AGE=","owMA/wAAAIAAAIAAHQAAAAECAUA=","owT/AAKAFBQA22QCAP8A//8AAJg=","o/8AgAAAgAAAAAAAAAAAAAAAAFw=","MwUEbAgAAAAAAAAAAAAAAAAAAFY="]}}}
```
H6076 library scene 2156 ("Forest" / "Ocean/Deep Sea"). Use the H8076 library's own parameter if it differs.

```json
{"msg":{"cmd":"ptReal","data":{"command":["owABBQICIAAAAAEAAf//AIAUFAc=","owEA4RQDAAD/BpL+iwD/AACAADU=","owIAgAAgAAIKAQABJCQAgBQUAIk=","owOAFAP/Bv7/fwD//wAQAPgAAFg=","o/+AAAAAAAAAAAAAAAAAAAAAANw=","MwUEXwgAAAAAAAAAAAAAAAAAAGU="]}}}
```
H6076 library scene 2143 ("Movie", 67-byte parameter, 5 A3 frames plus activation).

```json
{"msg":{"cmd":"ptReal","data":{"command":["MwUPAGMAAAAAAAAAAAAAAAAAAFo="]}}}
```
Music Energic, auto colour, sensitivity 99 (H6076 grammar).

### 15.1 Minimal TypeScript shape (reference only)

```ts
const xor = (b: Uint8Array) => b.slice(0, 19).reduce((x, v) => x ^ v, 0);
export function frame(...body: number[]): Uint8Array {          // body.length <= 19
  const f = new Uint8Array(20); f.set(body); f[19] = xor(f); return f;
}
export const segMask = (idx: number[]) =>                       // u16 LE, bit i = segment i
  ((m) => [m & 0xff, (m >> 8) & 0xff])(idx.reduce((m, i) => m | (1 << i), 0));
export function a3(type: number, param: Uint8Array): Uint8Array[] {   // terminated form (§8.3)
  const data = Uint8Array.from([type, ...param]);
  const n = Math.ceil((data.length + 2) / 17), term = n === 1;
  const payload = Uint8Array.from([0x01, n + (term ? 1 : 0), ...data]);
  const out: Uint8Array[] = [];
  for (let i = 0, k = 0; i < payload.length; i += 17, k++) {
    const last = i + 17 >= payload.length;
    out.push(frame(0xa3, term || !last ? k : 0xff, ...payload.slice(i, i + 17)));
  }
  if (term) out.push(frame(0xa3, 0xff));
  return out;
}
export const sceneActivate = (code: number) => frame(0x33, 0x05, 0x04, code & 0xff, code >> 8);
```

This TypeScript re-states the Python logic that reproduces wez's snapshot and the 50 Mavrrick scenes. It has not itself been executed.

---

## 16. Open questions and a verification plan for a real H8076

1. **Segments.**
   - Read `aa a5 01` and `aa a5 02`. Expect 4 + 3 records. If `aa a5 03` and `04` return data, the lamp has more than 7 segments.
   - Paint segment 0 alone to learn the physical order (base or top).
2. **Encryption.** Read the advertisement flag (bit `0x40`) and the `2b12` marker. The H6076 reporter used V1 encryption.
3. **Colour-temperature range.**
   - Try 2000, 2200, 2700, 6500 and 9000 K.
   - Read back `aa 05` (`15 <gradual> <K>`) to see whether the lamp clamps.
   - Check whether the white LEDs follow the kelvin while the companion RGB is `000000`, to learn whether the companion matters.
4. **Music.**
   - Confirm sub-mode `0x0f`: `aa 05` should then read `aa 05 0f …`.
   - Confirm that Strike is `06` and Vibrate is `07` by comparing with the Govee app, or capture the app's frames.
   - Find out whether firmware ≥ 1.02.00 exposes the companion modes on the H8076.
5. **Gradient.** Toggle `33 a3 01/00` with two neighbouring segments painted different colours, and check that the cloud `gradientToggle` matches `aa a3`.
6. **Scenes.**
   - Fetch `light-effect-libraries?sku=H8076` and compare it with the H6076 library.
   - Check `specialEffect[].supportSku` for H8076-specific parameters.
   - Confirm the BLE upload ack shape (`a3 02 00`?).
7. **DIY.** Confirm activation code 24 for type-04 bodies and 402 (scene) for layered effects.
8. **Timers.** Capture `aa 11`, `aa 12` and `aa 23 ff` replies after setting a timer, sleep and wake in the Govee app.
9. **DreamView.** Capture what the Govee app sends when the H8076 joins or leaves a DreamView group.
10. **LAN behaviour.** Check that `33 05 15 02` (segment brightness) and the A3 uploads are executed when sent through LAN `ptReal`. damient says some firmware "executes some frames and drops others in silence" (`lan.md:375-376`).
