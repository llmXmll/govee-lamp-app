# Govee H8076 / H8076A: device profile and capability matrix

**What this covers.** This note covers the lamp behind Lamp Studio, which the cloud reports as SKU `H8076` (sold as H8076A):

- what the lamp physically is: light engine, white LEDs, bars and zones
- its segments: how many, and in what order
- brightness and Kelvin ranges, and how it makes white
- what the two cloud toggles `gradientToggle` and `dreamViewToggle` do
- whether DreamView / Razer LAN streaming (`razer`) works
- night light and snapshots
- on-device timers, sleep and wake
- firmware quirks
- a comparison with the sibling lamps H6072, H6076, H607C, H601F, H8072, H807C and H60B0

It ends with a capability matrix: feature, H8076 support, best transport, exact command, confidence.

**Sources.** Written 2026-12-01 from the reference clones in `/home/user/ref`. The repos were treated as data. No code from them was run or installed. Citations are `repo-dir/path:line`.

Four facts come from outside the repos, from the web: the H8076 manual, two Govee product pages and a Matter certification listing. They are marked **[web]** and listed in Appendix C.

**Companion notes.** I re-derived what this note needs and did not repeat their detail:
- `docs/research/raw/packets.md`: the 20-byte frame grammar
- `docs/research/raw/lan.md`: the UDP transport
- `docs/research/raw/ble.md`: BLE
- `docs/research/raw/scenes.md`: scenes, DIY and music

**Verdicts.** Every item states whether it applies to the H8076: **confirmed**, **likely**, **unknown** or **unlikely**. It also gives a confidence of high, medium or low.

**Bytes.** Every hex frame, base64 string and JSON body below was produced by my own script, `/home/user/scratch-scripts/device/device_frames.py`, run with `python3 -I`. It rebuilds 21 published vectors byte for byte, and all pass (Appendix A).

---

## 0. TL;DR

| Question | Answer | H8076 | Confidence |
|---|---|---|---|
| What is it? | Govee's **RGBICW** corner floor lamp. It is called "Floor Lamp Lite" in its manual [web], "Floor Lamp Basic" in its Matter listing [web], and "Govee Floor Lamp (H8076A)" in Govee's LAN list (`damient_govee-toolkit/docs/lan-supported-devices.md:310`). It is the newer, Matter-certified twin of the **H6076 / H6076A** (§2). | confirmed (identity); likely (H6076 twin) | high; medium-high |
| RGBIC or RGBICWW? Separate white LEDs? | **RGBICW**: RGB IC LEDs plus **one warm-white channel rated 2200 K**. The manual lists "Colors: RGB and Warm White, Color Temperature: 2200K" [web]. There is no cool-white channel, so it is **not** RGBICWW (§3.1). | likely | medium |
| One bar or zones? | **One light bar.** The cloud lists no zone toggles. Compare `pillarLightToggle` / `baseLightToggle` on the H607C and `bottomLightToggle` / `rippleLightToggle` / `sideLightToggle` on the H60B0 (§3.2). | confirmed | high |
| Number of segments | **7 addressable segments**, not 15. The cloud's `size.max` is 7 (`disforw_goveelife/tests/fixtures/device_responses/h8076_2025-10-16.json:63-66`). Behind them sit **14 ICs**, two per segment (§4.1). DIY "painted" effects address the 14 ICs. | likely | high |
| Segment order | **Not established by any source.** By Govee convention, segment 0 is probably at the **bottom**, where the power enters. Verify with the two-frame test in §4.2. | unknown | low |
| Brightness | Master 1-100 % (cloud), percent over BLE and LAN. Per-segment 0-100 %, which multiplies with master and survives power cycles. The control box has 6 brightness steps [web] (§5). | confirmed (cloud range) | high |
| Kelvin range | The cloud **declares 2000-9000 K** (`h8076_2025-10-16.json:138-142`). That is very likely not physical: the H6076 twin is 2200-6500 or 2700-6500, and the white LED is 2200 K. **Default the app to 2200-6500 K** and calibrate (§6). | unknown (exact bounds) | medium |
| How whites are made | The firmware renders white itself from the Kelvin value. On the H6076 it **ignores the companion RGB** the host sends (`teh-hippo_ha-govee-led-ble/custom_components/ha_govee_led_ble/const.py:758-760`). The warm end is the 2200 K LED. Cooler whites are likely a mix of white and RGB; the exact mix is unknown (§7). | likely | medium |
| `gradientToggle` | The firmware's "gradual" zone-interpolation register, BLE `33 a3 01/00`. It blends the boundaries between differently coloured segments. It is not a fade over time (§8). | likely | medium |
| `dreamViewToggle` | A **cloud-only switch for a DreamView sync session** (Govee's multi-device Movie / Music / Scenic sync). It is **not** the LAN `razer` stream. What it does on a lone floor lamp is unknown (§9). | confirmed (exists); unknown (effect) | medium; low |
| `razer` LAN streaming | Works on some Govee lamps (H6022, H61A0) but not all (the H6008 bulb). **No source tested an H8076 or H6076** (§9.2). | unknown | low |
| Night light | A **firmware scene**, code `2` (`33 05 04 02 00…30`). There is no separate night-light toggle (§10). | confirmed (code); likely (frame) | high; medium |
| Snapshot | A **cloud-only** saved state (`dynamic_scene/snapshot`, integer id). No LAN or BLE equivalent exists. Do snapshots in the app instead (§11). | confirmed (cloud) | high |
| Timers, sleep, wake | The firmware almost certainly has them: the H6076 pushes `aa 11` / `aa 12` / `aa 23` status blocks (`lasswellt_govee-homeassistant/docs/device-catalog.md:857`). **No source has a verified layout**, and the cloud API exposes none (§12). | likely (exists); unknown (protocol) | medium; low |
| Power-on behaviour, low blue light | Neither appears in the H6076 evidence (§13). | unlikely | medium |

**Change the app's lamp profile.** `src/lib/govee/profile.ts:16` says `segments: 15`, `:19` says `kelvin 2000-9000`, and `docs/ARCHITECTURE.md:4` says "15 RGBIC segments + white LEDs". Change them to **7 segments**, **2200-6500 K**, and "RGBICW: 7 segments (14 ICs) + warm-white LEDs" (§19).

---

## 1. Sources and how much to trust them

| Source | What it gives for this lamp | Trust | Why |
|---|---|---|---|
| disforw H8076 fixture (`disforw_goveelife/tests/fixtures/device_responses/h8076_2025-10-16.json`) | The real Govee Platform API v2 capability list for SKU H8076, from issue #84 (`:2-3`) | **High** for what the cloud declares. **Low** for physical ranges. | It is a direct capture. But the cloud is known to over-declare: damient's H6008 declares 2000-9000 K and applies 2700-6500 K (`damient_govee-toolkit/devices/H6008.yaml:194-197`). |
| teh-hippo (`teh-hippo_ha-govee-led-ble`) | The most detailed H6076 BLE model, with tests built from owner logs on physical H6076 hardware | **High** for H6076 behaviour | Specific, test-backed, and marks what is speculative (`tools/ble/kaitai/speculative/…`). |
| lasswellt (`lasswellt_govee-homeassistant/docs`) | H6076 and sibling capability captures, cloud read-back, AWS push frame headers | High for captures; **medium** for its interpretations | Several of its labels for the `aa` opcodes conflict with damient and teh-hippo (§12.3). |
| damient (`damient_govee-toolkit`) | Govee's official LAN list; per-unit measurements on H6022, H61A0 and H6008 | High for measured units | Its methods transfer. Its numbers do not: it never tested an H8076 or H6076. |
| Galorhallen (`Galorhallen_govee-local-api`) | Scene sets generated from Govee's library; H6076 Kelvin "confirmed in the Govee app" | High for scene codes; medium otherwise | For SKUs it never measured, it falls back to a default 2000-9000 K (`src/govee_local_api/light_capabilities.py:14`). |
| homebridge, wez, Mavrrick, Beshelmek, egold, dreamsync | Model lists, cloud handling, sibling frames | Medium | Generic or sibling evidence. |
| **[web]** manual, Govee product pages, Matter listing | Physical specification | Medium | Primary vendor data, but a third-party mirror of the manual and marketing pages that contradict each other (12 W vs 24 W). Appendix C. |

**No source in any repo captured traffic from an H8076.** Everything below the cloud capability list is inferred from the H6076 twin or from siblings, and labelled as such.

---

## 2. Identity

### 2.1 Names and SKUs

| Name | Where | Lines |
|---|---|---|
| `H8076` (cloud SKU), `devices.types.light` | Govee Platform API v2 | `disforw_goveelife/tests/fixtures/device_responses/h8076_2025-10-16.json:3`, `:6` |
| "Govee Floor Lamp (H8076A)", category Floor Lamps, "listed, not verified" | Govee's official LAN list, as copied by damient | `damient_govee-toolkit/docs/lan-supported-devices.md:310`; `damient_govee-toolkit/devices/listed/govee-lan.yaml:289` |
| "H8076 RGBICW Floor Lamp Lite" | User manual [web W1] | Appendix C |
| "Govee Floor Lamp Basic", Matter 1.2, Extended Color Light, Wi-Fi, hardware version 4.01.00, certified 2025-01-16, "2 certified versions share this design" with H6076A | Matter listing [web W4] | Appendix C |
| H8076 in the plain RGB light list | homebridge | `homebridge-plugins_homebridge-govee/lib/utils/constants.js:631`; added in `CHANGELOG.md:517` |
| H8076 and H8076A as `BASIC_CAPABILITIES` (no segments configured) | Galorhallen | `Galorhallen_govee-local-api/src/govee_local_api/light_capabilities.py:546-547`, `:193-195` |

**What the "A" means.** The "A" (H8076A, H6076A) is the retail name. Devices report the four-character-plus-letter SKU `H8076` / `H6076`.
- Galorhallen keeps separate `H6076A` / `H8076A` keys with no scenes (`…/light_capabilities.py:328`, `:547`; `…/data/model_scenes.json:144`, `:353`).
- damient lists the SKU as H8076 with "(H8076A)" in the name.

Keep the app's alias handling (`src/lib/govee/profile.ts:14`, `:32-36`). **Confirmed / high.**

**The deviceName field is not product data.** The H8076 fixture's `deviceName` is "Smart Sensor" (`h8076_2025-10-16.json:5`). Fixture names are user-chosen or scrambled, so the H6076 fixture's "RGBICWW Corner Floor Lamp" (`disforw_goveelife/tests/fixtures/device_responses/h6076_2026-01-22.json:5`) is **not** evidence that the H6076 has two white channels. Govee's own H6076 page says RGBICW [web W2, W3].

### 2.2 The H6076 twin (likely, medium-high)

| Evidence | Lines |
|---|---|
| **Same firmware scene set** `c7c91e18` (9 scenes). No other SKU shares it. | `Galorhallen_govee-local-api/src/govee_local_api/data/model_scenes.json:67`, `:143`, `:352` |
| **Same cloud shape**: segment size 1-7, element range 0-14, brightness 1-100, `gradientToggle` + `dreamViewToggle`, no zone toggles | H8076: `h8076_2025-10-16.json:25-41`, `:63-71`, `:96-104`, `:250-266`. H6076: `h6076_2026-01-22.json:19-29`, `:45`, `:56`, `:119-129`; `lasswellt_govee-homeassistant/docs/device-catalog.md:834-851` |
| **Same family name** in Govee's LAN list: "Govee Floor Lamp (H6076A)" and "Govee Floor Lamp (H8076A)" | `damient_govee-toolkit/docs/lan-supported-devices.md:130`, `:310` |
| **The Matter listing** names H6076A as the other certified version of the H8076 design | [web W4] |
| **Govee's re-SKU pattern**: 15 H80xx SKUs have a same-suffix H60xx or H70xx twin with an identical scene set, including H8072 = H6072 and H807C = H607C | my `/home/user/scratch-scripts/device/sku_family.py` over `…/data/model_scenes.json` (Appendix A) |

**Differences.**

| | H8076 | H6076 |
|---|---|---|
| Cloud Kelvin | 2000-9000 (`h8076_2025-10-16.json:138-142`) | 2200-6500 (`h6076_2026-01-22.json:74`) |
| Cloud music list | 6 modes numbered 1-6 (`h8076_2025-10-16.json:162-187`) | 13 modes numbered 0-12 (`h6076_2026-01-22.json:88-102`) |
| Hardware | 4.01.00 (Matter listing [web W4]) | 3.05.00 on teh-hippo's reporter unit (`teh-hippo_ha-govee-led-ble/tests/test_govee_encryption.py:2096`) |

**Conclusion.** Treat the H8076 as a hardware revision of the H6076 with the same command, status and scene grammars. Firmware behaviour that teh-hippo pins to H6076 software versions (§14) may differ on hardware 4.x.

---

## 3. Physical profile

### 3.1 Light engine: RGBICW, warm white 2200 K (likely, medium)

- **H8076 manual [web W1]:**
  - "Colors: RGB and Warm White"
  - "Color Temperature: 2200K"
  - "Lumens: 1000lm"
  - "Lamp Input: 24VDC 1A"; adapter "AC 200-240V"
  - its energy reference setting is "2200K, 'White Light' in Govee Home App"
- **Govee's H6076 product pages [web W2, W3]:** "RGBICW technology", "1000 Lumens", "DIY Mode with 14 Segmented Color Controls", Matter.
- **Repos.** No repo states the LED make-up of the H6076 or H8076. damient lists the H6072 and H607C as "RGBICWW" but the H6076 and H8076 only as "Floor Lamp" (`damient_govee-toolkit/docs/lan-supported-devices.md:128-132`, `:310`).
- **Reading.**
  - "W" = one white channel (warm, about 2200 K).
  - "WW" (H6072, H607C) = warm plus cool white.
  - So the H8076 has dedicated **warm-white** LEDs, and anything cooler than about 2200 K must involve the RGB LEDs.
- **Unknown: whether the white channel is per segment.** It could be per segment (an RGBW IC) or one global string. The cloud has no per-segment white instance, and teh-hippo does not claim per-segment Kelvin for the H6076: `supports_segment_color_temperature` is false (`teh-hippo_ha-govee-led-ble/tests/test_const.py:944`).

### 3.2 One bar, no switchable zones (confirmed, high)

The H8076 capability list has only two toggles, `gradientToggle` and `dreamViewToggle` (`h8076_2025-10-16.json:25-41`, `:250-266`). Siblings with several light sources expose one toggle per source:
- H607C: `baseLightToggle`, `pillarLightToggle` (`lasswellt_govee-homeassistant/docs/device-catalog.md:875-878`); teh-hippo models its pole and base light sources (`teh-hippo…/custom_components/ha_govee_led_ble/const.py:3378-3382`).
- H60B0: `bottomLightToggle`, `rippleLightToggle`, `sideLightToggle` (`…/device-catalog.md:1037-1040`).

So the H8076 is one continuous RGBIC bar (a corner floor lamp washing a wall). There is nothing like a separate base light to switch.

### 3.3 Fourteen ICs, seven segments (likely, high)

- teh-hippo's H6076 profile: `physical_ic_count=14`, `segment_count=7`, `segment_group_size=4` (`teh-hippo…/const.py:1411-1413`), pinned by a test: `(7, 4, 14)` and whole-device mask `0x007F` (`teh-hippo…/tests/test_const.py:945-946`).
- Govee's H6076 page: "DIY Mode with 14 Segmented Color Controls" [web W2].

**Reading.**
- The colour mask addresses **7 segments of 2 ICs**.
- DIY "painted" uploads address the **14 ICs** individually; teh-hippo keeps a physical IC count for painted effects (`teh-hippo…/coordinator.py:1081-1091`).
- The LAN `razer` channel, if it works, could also reach 14 zones: "The real ceiling is the number of individually addressable LEDs" (`damient_govee-toolkit/docs/protocol/lan.md:269-272`).

### 3.4 Power, control box, radios

| Item | Value | H8076 | Source |
|---|---|---|---|
| Input | 24 V DC, 1 A (24 W max); adapter 200-240 V AC | confirmed | [web W1]. Govee's H6076 pages disagree with each other: 24 W (US) vs 12 W (UK) [web W2, W3]. |
| Output | 1000 lm | confirmed | [web W1] |
| Control box | Press: power on/off. Long press: steps brightness through 6 levels. | confirmed | [web W1] |
| Wi-Fi | 2.4 GHz 802.11 b/g/n only. Bluetooth is used for pairing. | confirmed | [web W1] |
| LAN API | On Govee's LAN list. The user must turn on "LAN Control" in Govee Home. | confirmed (listed), likely (works) | `damient_govee-toolkit/docs/lan-supported-devices.md:310`; `damient_govee-toolkit/docs/protocol/lan.md:26-29`. The H6076 was seen LAN-reachable (`lasswellt_govee-homeassistant/docs/device-catalog.md:836`; `…/docs/_research/2026-06-30_30day-issue-sweep.md:1349`). |
| Matter | Certified, Extended Color Light, Matter over Wi-Fi | confirmed | [web W4]. Not evaluated as a Lamp Studio transport. |
| Microphone | Implied by the cloud `musicMode` capability, whose sensitivity field drives the lamp's own mic | likely | `h8076_2025-10-16.json:153-228`; damient: "The device listens on its own microphone" (`damient_govee-toolkit/docs/protocol/cloud.md:150-152`) |

### 3.5 What the app currently assumes, and why it is wrong

- `docs/ARCHITECTURE.md:4`: "15 RGBIC segments + white LEDs".
- `src/lib/govee/profile.ts:6`: "15 segments (indexes 0-14)".
- `profile.ts:16` and `:19`: `segments: 15` and `kelvin: { min: 2000, max: 9000 }`.

The "15" comes from reading `elementRange` 0-14 as a count. `elementRange` is a generic index range. `size.max`, the per-request array size, is the one that tracks the physical count (§4.1). The Kelvin range copies the cloud declaration (§6).

---

## 4. Segments

### 4.1 Count: 7 (likely, high)

**For 7:**
- **The H8076 cloud.** `segmentedBrightness` and `segmentedColorRgb` both have `size {min: 1, max: 7}` (`h8076_2025-10-16.json:63-66`, `:96-99`).
- **lasswellt:** "`elementRange` is `0–14` on almost every RGBIC model regardless of how many segments it has, while `size.max` varies per model and tracks the physical count … H6072 (8), H6076 (7)" (`lasswellt_govee-homeassistant/docs/govee-protocol-reference.md:5201`). The H6076 entry: "the count is clamped to 7" (`:3230`).
- **wez** derives the count from `size` and ignores the element-range maximum "because the data reported by Govee can be bogus" (`wez_govee2mqtt/src/platform_api.rs:707-736`, comment `:722-724`). The H8076 gets 7.
- **teh-hippo** (H6076): 7 segments, mask `0x7F`, read-back of 7 records in pages of 4 (§3.3; `teh-hippo…/tools/ble/kaitai/speculative/h6076_status_reply.ksy:14-15`, `:37`). Owner logs confirm page 2 on physical hardware (`:15-17`).
- **Galorhallen:** H6076 has 7 segments (`…/light_capabilities.py:325-327`).
- **A 7-segment device's captured `aa a5` pages** decode as 4 + 3 records with valid checksums (`lasswellt_govee-homeassistant/docs/govee-protocol-reference.md:1563-1566`; verified by my script, Appendix A).

**Against 7:**
- `elementRange` 0-14 (`h8076_2025-10-16.json:68-71`). This is generic, as above.
- The app docs (§3.5).
- `docs/research/raw/lan.md` §0.1 says "The 15 segments match the cloud capability list". That misreads `elementRange` the same way.
- lasswellt's April triage note calls the H6076 "non-segmented (correct to omit)" (`lasswellt_govee-homeassistant/docs/_research/2026-04-13_open-bugs-triage.md:48`). That is about its minimal BLE model list, and lasswellt's own reference contradicts it (`…/govee-protocol-reference.md:3230`).

**Why 7 wins.** On the H60B0 the cloud says 15 (`disforw_goveelife/tests/fixtures/device_responses/h60b0_2026-01-03.json:48`, `:81`) while teh-hippo models 9 (`teh-hippo…/const.py:2107`). So 15 is the cloud's lazy default. A **non-default** value like 7 is deliberate.

**Verify** with `aa a5 01` / `aa a5 02` over BLE, and the mask test in §18.

### 4.2 Order (unknown, low)

No source states which end of an H6076 or H8076 holds segment 0. What siblings show:

| Device | Segment / zone 0 is at | Source |
|---|---|---|
| H6022 table lamp | "zone 0 at the base, the last zone at the top" | `damient_govee-toolkit/devices/H6022.yaml:259` |
| H61A0 rope light | "zone 0 at the controller and the power cable" | `damient_govee-toolkit/devices/H61A0.yaml:287-289` |
| H60B2 tree floor lamp | "one light segment each, bottom first" | `homebridge-plugins_homebridge-govee/lib/device/light-h60b2.test.js:9-11`; `…/lib/utils/constants.js:870-874` |
| H601F downlight | ring segments 0-5, main light **last** (6), against the owner's guess | `homebridge-plugins_homebridge-govee/lib/utils/constants.js:903-916` |

damient warns: "Which end of the strip holds zone 0 is a property of the unit … Do not carry the answer from one unit to another" (`damient_govee-toolkit/docs/protocol/cloud.md:138-140`). The convention is that the chain starts at the power entry. On a floor lamp that is the **base**, so keep `segmentOrder: 'bottom-to-top'` (`src/lib/govee/profile.ts:17`) as a **default to verify**.

**Test (LAN, one datagram):** segment 0 red, segment 6 blue. If red is at the floor, the order is bottom-to-top.

```
33 05 15 01 ff 00 00 00 00 00 00 00 01 00 00 00 00 00 00 dc   (seg 0 red)
33 05 15 01 00 00 ff 00 00 00 00 00 40 00 00 00 00 00 00 9d   (seg 6 blue)
{"msg":{"cmd":"ptReal","data":{"command":["MwUVAf8AAAAAAAAAAQAAAAAAANw=","MwUVAQAA/wAAAAAAQAAAAAAAAJ0="]}}}
```

### 4.3 Masks

The segment mask is u16 little-endian, bit i = segment i.
- Colour and white frames carry it at bytes 12-13.
- Segment-brightness frames carry it at bytes 5-6.

teh-hippo pins both positions for the H6076: `[1, 7]` (1-based) gives `41 00` at bytes 12-13 and at bytes 5-6 (`teh-hippo…/tests/test_light_commands.py:177-178`).

| Segment | 0 | 1 | 2 | 3 | 4 | 5 | 6 | all |
|---|---|---|---|---|---|---|---|---|
| Mask bytes | `01 00` | `02 00` | `04 00` | `08 00` | `10 00` | `20 00` | `40 00` | `7f 00` |

For the whole lamp use `7f 00`, not the 15-segment `ff 7f` that Beshelmek and generic code send (`Beshelmek_govee_ble_lights/custom_components/govee-ble-lights/light.py:270-273`). teh-hippo builds `7f 00` for the H6076 (`teh-hippo…/tests/test_light_commands.py:169`). What the H8076 does with bits 7-14 is untested.

### 4.4 Read-back of segments (BLE only)

- **Request:** `aa a5 01` and `aa a5 02`.
- **Reply:** `aa a5 <page> [<level %> <R> <G> <B>] × 4 <xor>`. Page 1 = segments 0-3; page 2 = segments 4-6 plus one empty slot (`teh-hippo…/tools/ble/kaitai/govee_segment_page.ksy:19-38`; `…/speculative/h6076_status_reply.ksy:37`).
- **Captured 7-segment example** (`lasswellt…/docs/govee-protocol-reference.md:1565-1566`):
  ```
  aa a5 01 14 ff d6 64 27 ff d6 64 27 ff d6 64 14 ff d6 64 0e   seg0-3: levels 20,39,39,20 %, colour ffd664
  aa a5 02 14 ff d6 64 14 ff d6 64 27 ff d6 64 00 00 00 00 67   seg4-6: levels 20,20,39 %, slot 4 empty
  ```
- **Not over LAN or cloud.** Read replies do not come back over LAN (`damient_govee-toolkit/docs/protocol/lan.md:369-370`). The cloud answers `""` for the segment instances (`lasswellt…/docs/govee-protocol-reference.md:3229`).

---

## 5. Brightness

| Aspect | Value | H8076 | Lines |
|---|---|---|---|
| Master, cloud | 1-100, unit percent | confirmed | `h8076_2025-10-16.json:42-54` |
| Master, BLE / ptReal | `33 04 <0-100>`; teh-hippo clamps 200 to 100 | likely | `teh-hippo…/tests/test_light_commands.py:154`, `:190` |
| Master, LAN | `{"cmd":"brightness","data":{"value":1-100}}` | likely | `docs/research/raw/lan.md` §4.2 |
| Per segment, cloud | `segmentedBrightness`, 0-100 per listed segment | confirmed | `h8076_2025-10-16.json:55-87` (range `:78-82`) |
| Per segment, BLE / ptReal | `33 05 15 02 <pct> <mask lo> <mask hi>` | likely | `teh-hippo…/tests/test_light_commands.py:176` (H6076 vector, rebuilt by my script) |
| Per segment, all levels at once | `33 05 15 03 <7 levels>` | unknown | §B below; no H6076 source |
| Hardware button | 6 steps on long press | confirmed | [web W1] |

**How the two levels combine.**
- **Segment level multiplies with master.** teh-hippo: "static subcommand 0x02 is segment-relative brightness … It compounds with master brightness" (`teh-hippo…/const.py:1360-1363`).
- **Segment levels survive power cycles.** damient, measured on other units: "A whole-device brightness write, a color write and a power cycle all keep it. Only another per-segment brightness write changes it" (`damient_govee-toolkit/docs/protocol/state.md:37-48`). Always restore with `33 05 15 02 64 7f 00 … 3a` (`MwUVAmR/AAAAAAAAAAAAAAAAADo=`) after dimming zones.

**What 0 % does is unknown.**
- H6022: "0 renders the minimum rather than turning the lamp off" (`damient_govee-toolkit/devices/H6022.yaml:288-289`).
- H607C: `brightness_zero_turns_off=True` (`teh-hippo…/const.py:3341`).
- For the H8076, keep master in 1-100 and use power for off. Segment level 0 is the cloud's way to blank a zone (`h8076_2025-10-16.json:78-82` allows 0).

---

## 6. Colour-temperature range

### 6.1 What each source says

| Source | Range | Kind of evidence | Lines |
|---|---|---|---|
| H8076 cloud | 2000-9000 K | declaration | `disforw_goveelife/tests/fixtures/device_responses/h8076_2025-10-16.json:138-142` |
| H6076 cloud (2026) | 2200-6500 K | declaration | `disforw_goveelife/tests/fixtures/device_responses/h6076_2026-01-22.json:74`; `lasswellt…/docs/device-catalog.md:841` |
| Galorhallen, H6076 | 2700-6500 K, "Issue #271 - range confirmed in the Govee app" | user check | `Galorhallen_govee-local-api/src/govee_local_api/light_capabilities.py:325-327`; `SUPPORTED_DEVICES.md:65` |
| Galorhallen, H8076 | 2000-9000 K | **fallback default**, not a measurement | `…/light_capabilities.py:14`, `:546`; `SUPPORTED_DEVICES.md:274` |
| teh-hippo, H6076 | 2200-6500 K on pact 1/1, otherwise 2700-6500 K | firmware/pact model with tests | `teh-hippo…/const.py:5134-5149`; `teh-hippo…/tests/test_const.py:1006-1024` |
| H8076 manual | white LED 2200 K | vendor spec | [web W1] |
| damient H6008 (other SKU) | cloud declares 2000-9000, unit applies 2700-6500, and the cloud answered "success" for both bounds | measured precedent | `damient_govee-toolkit/devices/H6008.yaml:194-197` |

### 6.2 Assessment

- **The 2000-9000 K declaration is the least trustworthy number.** It is the same generic range the cloud gives many SKUs, Galorhallen's default for unknown models, and it was shown to be false on the H6008.
- **The warm bound is 2200 K.** The white LED, the H6076 cloud range and teh-hippo's pact-1/1 floor all say so. Some H6076 revisions clamp to 2700.
- **The cool bound is 6500 K.** Every H6076 source gives 6500.

**Recommendation:** `kelvin: { min: 2200, max: 6500 }`, step 100 K. Calibrate per unit (§6.3). **unknown / medium.**

### 6.3 Calibration procedure (damient's anchor method)

damient measured the H6022 by "anchoring the lamp at 4000 K and then asking for another temperature, so that a clamp reads as a move to the bound and a refusal reads as the anchor" (`damient_govee-toolkit/devices/H6022.yaml:292-297`). On the H8076, over LAN:

1. Anchor: `{"msg":{"cmd":"colorwc","data":{"color":{"r":0,"g":0,"b":0},"colorTemInKelvin":4000}}}`, then `{"msg":{"cmd":"devStatus","data":{}}}` about 400 ms later.
2. Request 2000, then `devStatus`. A reading of 2200 or 2700 is the floor (a clamp). A reading of 4000 means the request was refused.
3. Re-anchor at 4000, request 9000, and read. 6500 is the expected ceiling.

The LAN read-back of `colorTemInKelvin` is generic `devStatus` behaviour, not shown for an H8076. The H6076's BLE static reply does **not** echo Kelvin (§7.6). If `devStatus` also reads 0, judge by eye at 2200 / 2700 / 6500 / 9000.

---

## 7. How white is produced

### 7.1 Hardware
There is one warm-white channel, about 2200 K, beside the RGB ICs (§3.1). Pure warm white comes from that channel. Cooler whites must add RGB. The share of white versus RGB, and whether per-segment white exists, are **unknown**.

### 7.2 The firmware computes the white; the companion colour is ignored (likely, medium)
- teh-hippo's profile flag on the H6076: "The lamp shows its own warm white rather than the companion colour, so any warm white confirms a Kelvin write" (`teh-hippo…/const.py:758-760`, set at `:1409`).
- teh-hippo's hardware observation on firmware 1.04.05: "Firmware 1.04.05 answers Kelvin with AA05 15 01 0000 and paints its own white. Observed on a physical lamp: 4000 K sent with companion ffcda6 read back as the table's ffd5a1 on every segment, while AA05 never carried Kelvin. An earlier reading showed an off-table white (ff9227)" (`teh-hippo…/tests/test_h617a_segment_kelvin.py:504-508`).
- teh-hippo on the direct RGB: "The lamps ignore the direct RGB of a Kelvin write; it is constant white and only the companion colour is stored" (`teh-hippo…/custom_components/ha_govee_led_ble/protocol_commands.py:159-160`).
- **Disagreement:** damient says "The firmware does not compute that rendering. The host must send both: the kelvin value alone leaves the strip dark" (`damient_govee-toolkit/docs/protocol/ble.md:183-186`). That was measured on other families (H6022, H61A0).
  - For the H6076, teh-hippo's hardware observation is more specific, so trust it there.
  - For the H8076, **send a frame that satisfies both**: `FF FF FF`, then the Kelvin value, then the table companion. A firmware that renders its own white ignores the companion. One that does not still lights.

### 7.3 What to send

**Over documented LAN (preferred for whole-lamp white):** `{"msg":{"cmd":"colorwc","data":{"color":{"r":0,"g":0,"b":0},"colorTemInKelvin":2700}}}`. The firmware does the rendering.

**As a 20-byte frame** (ptReal / BLE). Layout: `33 05 15 01 FF FF FF <K hi> <K lo> <companion R G B> 7f 00`, zero-padded, XOR at byte 19. The companion values are teh-hippo's write table, parsed as data by my script; 2700 = `ffae54` and 9000 = `d9e1ff` match egold's captures (see packets.md §6.4).

| K | Frame | base64 |
|---|---|---|
| 2200 | `33 05 15 01 ff ff ff 08 98 ff 98 29 7f 00 00 00 00 00 00 7c` | `MwUVAf///wiY/5gpfwAAAAAAAHw=` |
| 2700 | `33 05 15 01 ff ff ff 0a 8c ff ae 54 7f 00 00 00 00 00 00 21` | `MwUVAf///wqM/65UfwAAAAAAACE=` |
| 3000 | `33 05 15 01 ff ff ff 0b b8 ff b9 69 7f 00 00 00 00 00 00 3e` | `MwUVAf///wu4/7lpfwAAAAAAAD4=` |
| 4000 | `33 05 15 01 ff ff ff 0f a0 ff d5 a1 7f 00 00 00 00 00 00 86` | `MwUVAf///w+g/9WhfwAAAAAAAIY=` |
| 5000 | `33 05 15 01 ff ff ff 13 88 ff e7 cc 7f 00 00 00 00 00 00 ed` | `MwUVAf///xOI/+fMfwAAAAAAAO0=` |
| 6500 | `33 05 15 01 ff ff ff 19 64 ff f9 fb 7f 00 00 00 00 00 00 22` | `MwUVAf///xlk//n7fwAAAAAAACI=` |

The 15-segment form of the 4000 K frame is teh-hippo's published vector `33051501ffffff0fa0ffd5a1ff7f000000000079` (`teh-hippo…/tests/test_light_commands.py:194`), which my builder reproduces.

**Cloud:** `{"type":"devices.capabilities.color_setting","instance":"colorTemperatureK","value":2700}`.

### 7.4 "White Light" firmware scene (likely)
Code 99 is in the H8076 scene set (`Galorhallen…/data/model_scenes.json:67`). The manual's energy test uses "2200K, 'White Light'" [web W1], so this scene is probably the pure warm-white LED output.
- Frame: `33 05 04 63 00 … 00 51` (`MwUEYwAAAAAAAAAAAAAAAAAAAFE=`).
- It is a useful "most efficient warm white" preset.

### 7.5 White on some segments only (unknown, low)
- Bytes 12-13 can hold a partial mask, e.g. 4000 K on segments 0-2: `33 05 15 01 ff ff ff 0f a0 ff d5 a1 07 00 00 00 00 00 00 fe`.
- teh-hippo models per-segment Kelvin for the H617A strip but **not** for the H6076 (`teh-hippo…/tests/test_const.py:944`).
- If the white LED is one global string, the lamp may whiten everything or ignore the mask.
- **App fallback for "white on some segments":** paint those segments with the companion RGB (an RGB-mixed white) through the normal colour frame.

### 7.6 Colour and white exclude each other; what reads back
- **One or the other.** A colour write clears the white temperature and vice versa. A device holds one of the two (`damient_govee-toolkit/docs/protocol/state.md:20-26`).
- **H6076 BLE static reply** (firmware 1.04.05) is `aa 05 15 <gradual> <K hi> <K lo>`, observed as `aa 05 15 01 00 00`: "gradual on, Kelvin never echoed" (`teh-hippo…/tests/test_coordinator_queries.py:731-741`; layout `teh-hippo…/tools/ble/kaitai/speculative/h6102_status_reply.ksy:103-111`). So the BLE mode read cannot tell white from colour.
- **Telling white from colour.** Segment read-back shows the firmware's rendered RGB (e.g. `ffd5a1` at 4000 K), and teh-hippo marks the H6076 segment colour mode as ambiguous (`teh-hippo…/const.py:1408`). The **app must remember whether it last sent white**.
- **Cloud state** returns a real `colorTemperatureK` value for the H6076 (2700 in one capture: `lasswellt…/docs/device-catalog.md:853`).

---

## 8. `gradientToggle` (likely, medium)

**Cloud.**
- Capability: `devices.capabilities.toggle` / `gradientToggle`, on 1 / off 0 (`h8076_2025-10-16.json:25-41`).
- Read-back: the cloud returns `""` (`lasswellt…/docs/govee-protocol-reference.md:3229`).
- Integrations send it as a plain cloud toggle (`Mavrrick_Hubitat-by-Mavrrick/Govee/v2/Mavrrick.Govee_Cloud_RGB.groovy:79-91`) or a switch (`disforw_goveelife/custom_components/goveelife/switch.py:27`).

**Device register: `33 a3 <0|1>`, "gradual".**
- teh-hippo's H6076 has exactly one boolean control, `gradual` (`teh-hippo…/const.py:1423`; `…/tests/test_const.py:949`).
- The opcode is `0xa3` `multi_effect` (`teh-hippo…/tools/ble/kaitai/command_write.ksy:39`). It is documented as a "Boolean gradual-change register … labelled gradual colour change. True is accepted, read back and retained across power" (`:81-88`).
- The H6076 status grammar includes `0xa3` (`…/speculative/h6076_status_reply.ksy:11-12`, `:47`).
- The flag also leads the static `aa 05 15` reply (§7.6).

**Meaning.** damient: "Sets whether the firmware interpolates between zones. The interpolation wraps from the last zone back to the first. `0` gives hard-edged zones … This is not a fade over time" (`damient_govee-toolkit/docs/protocol/ble.md:245-258`). It is one setting shared by every mode (`damient_govee-toolkit/docs/protocol/state.md:50-65`).

**For Lamp Studio:**
- Turn gradient **off** to get crisp 7-segment art.
- Turn it **on** for smooth washes. With 7 segments on one bar, the wrap from segment 6 back to 0 can tint the ends.

| Action | Frame | LAN `ptReal` | Cloud value |
|---|---|---|---|
| On | `33 a3 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 91` | `{"msg":{"cmd":"ptReal","data":{"command":["M6MBAAAAAAAAAAAAAAAAAAAAAJE="]}}}` | `{"type":"devices.capabilities.toggle","instance":"gradientToggle","value":1}` |
| Off | `33 a3 00 … 00 90` | `["M6MAAAAAAAAAAAAAAAAAAAAAAJA="]` | `…"value":0}` |
| Read (BLE) | `aa a3 00 … 00 09` | (no reply over LAN) | `""` |

**Confidence: medium.** No capture shows the cloud toggle turning into `33 a3`. The register meaning and the H6076 control are well evidenced. The older `33 14` "gradient" opcode is **unlikely** here (packets.md §7).

---

## 9. `dreamViewToggle`, DreamView and the `razer` channel

### 9.1 The cloud toggle (exists: confirmed; effect on H8076: unknown)

**What the sources say it is.**
- **The H8076 cloud** exposes `devices.capabilities.toggle` / `dreamViewToggle` (`h8076_2025-10-16.json:250-266`). The H6076 cloud does too (`h6076_2026-01-22.json:119-129`). Read-back is `""` (`lasswellt…/docs/govee-protocol-reference.md:3229`).
- **dreamsync:** "Scenic DreamViews appear as virtual `DreamViewScenic` devices, while Movie and Music sync centers advertise a `dreamViewToggle` capability". To end a session it sends `dreamViewToggle` = 0 (`BrianHuang05_dreamsync/src/dreamsync/output/govee_cloud.py:1-6`, `:46-51`, `:165-170`). The same file says "The LAN and BLE protocols do not expose a way to exit an active Scenic DreamView" (`:2-4`).
- **lasswellt** treats it as the "screen-sync (DreamView)" switch and documents SKUs where Govee "answers HTTP 200 and the light never enters screen sync" or stays in video mode after OFF (`lasswellt_govee-homeassistant/custom_components/govee/const.py:610-636`). Its BLE equivalent, the video mode `33 05 00 01 00 64`, has "no video-off opcode" (`…/custom_components/govee/api/ble_packet.py:31-36`, `:335-369`). That is a camera-device feature.
- **H607C (Floor Lamp 2)** can be the **Music DreamView sync centre** for a group, with `33 60 02 <group> <effect> …` frames (`lasswellt…/docs/govee-protocol-reference.md:3262-3285`). teh-hippo implements DreamView grammars only for H6099, H6199 and H607C (`teh-hippo…/custom_components/ha_govee_led_ble/dreamview.py:22-27`; H607C profile `const.py:3384-3396`). The H6076 profile has none (`const.py:1383-1436`).
- **Mavrrick** gives any light with `dreamViewToggle` a "Color Lights Dreamview Sync" driver that just sends the toggle through the cloud (`Mavrrick_Hubitat-by-Mavrrick/Govee/v2/Mavrrick.GoveeIntegrationv2.groovy:1139-1142`; `…/Mavrrick.Govee_Cloud_RGB.groovy:146-157`).

**Reading.** `dreamViewToggle` starts or stops the lamp's DreamView session in Govee's cloud: membership of a Movie / Scenic sync group, or, since it has a microphone, possibly acting as a Music sync centre. With no group set up in Govee Home, what it does on an H8076 is **unknown**. It may do nothing. It is **not** a local streaming API.

**Cloud body:** `{"type":"devices.capabilities.toggle","instance":"dreamViewToggle","value":0}`.

**App advice.**
- Do not show a DreamView switch.
- Optionally send `value: 0` once before local streaming, as dreamsync does (`…/govee_cloud.py:40-51`). An active cloud sync session would otherwise fight the app.

### 9.2 The LAN `razer` channel (unknown for H8076)

**Protocol** (damient, measured on H6022 and H61A0):
- **Command:** `razer` with base64 in `data.pt` (`damient_govee-toolkit/docs/protocol/lan.md:190-192`).
- **Frame:** `BB <len16 BE> <op> <payload> <XOR>`, where the length counts the payload only (`:194-202`).
- **Opcodes:** `B1` arm, `B0` paint `[gradient, n, RGB×n]`, `B4` zoned paint, `B2` armed flag in the `status` reply (`:204-209`).
- **Sequence:** `turn(1)` → `B1 01` → stream of `B0` (`:211`). Arm vector `bb 00 01 b1 01 0a` (`:219`).
- **Same layout in dreamsync**, which adds "The device reverts to its previous mode if no LED data is received within 60 seconds" (`BrianHuang05_dreamsync/src/dreamsync/output/govee_lan.py:122-170`, `:164`).

**Traps** (damient, from other units):
- The channel needs settle time after arming (`damient…/lan.md:224-229`).
- A disarm ends the colours (`:231-234`).
- A `turn`, or a `colorwc` white, can end the channel (`:236-250`).
- The unit may answer no status while armed (`:252-257`).
- A command over BLE or cloud ends it as well (`damient…/docs/protocol/state.md:67-75`).

**Support differs by model:**

| Unit | razer | Source |
|---|---|---|
| H6022 table lamp | works; 12 zones at 25 Hz, 33 zones at 20 Hz | `damient_govee-toolkit/devices/H6022.yaml:11`, `:262-273` |
| H61A0 rope light | works | `damient_govee-toolkit/devices/H61A0.yaml:11`, `:329` |
| H6008 bulb | "renders nothing"; the B2 flag stays `00` | `damient_govee-toolkit/devices/H6008.yaml:183-187` |
| H6076 / H8076 | **no data** | none |

**Test** (frames from my script; full list in Appendix B):

```
status (armed flag):  {"msg":{"cmd":"status","data":{}}}
arm:                  {"msg":{"cmd":"razer","data":{"pt":"uwABsQEK"}}}          bb 00 01 b1 01 0a
wait 500 ms, then paint 7 zones rainbow (gradient 0):
  bb 00 17 b0 00 07 ff 00 00 ff 7f 00 ff ff 00 00 ff 00 00 00 ff 4b 00 82 94 00 d3 ea
  {"msg":{"cmd":"razer","data":{"pt":"uwAXsAAH/wAA/38A//8AAP8AAAD/SwCClADT6g=="}}}
paint 14 zones red/blue alternating (does the IC resolution show?):
  {"msg":{"cmd":"razer","data":{"pt":"uwAssAAO/wAAAAD//wAAAAD//wAAAAD//wAAAAD//wAAAAD//wAAAAD//wAAAAD/KQ=="}}}
disarm:               {"msg":{"cmd":"razer","data":{"pt":"uwABsQAL"}}}          bb 00 01 b1 00 0b
```

**How to read the result.**
- If the `status` reply's `pt` decodes to `bb … b2 01 …` while armed and the rainbow shows, `razer` works.
- If B2 stays `00` and nothing paints, as on the H6008, it does not.

**Until then,** animate with `ptReal` colour frames (7 segments, one datagram per animation frame; see lan.md §4.6.3 and §5.3 for rates).

---

## 10. Night light (code: confirmed; frame: likely)

- **Night light is a firmware scene, code `2`** in the H8076 set (`Galorhallen…/data/model_scenes.json:67`, `:352`). The same code plays "Nightlight" on the sibling H6072, in a captured frame `3305040200000000000000000000000000000030` (`egold555_Govee-Reverse-Engineering/Products/H6072.md:38`). My builder reproduces it.
- **Frames:**
  - LAN: `{"msg":{"cmd":"ptReal","data":{"command":["MwUEAgAAAAAAAAAAAAAAAAAAADA="]}}}`
  - Cloud: `lightScene`, with the `{id, paramId}` taken from `POST /router/api/v1/device/scenes` (`lasswellt…/custom_components/govee/api/client.py:50`; value shape `…/models/commands.py:193-199`).
- **There is no night-light toggle.** The H8076 cloud lists no `nightlightToggle` (fixture `:7-267`).
- **lasswellt's power-cycle night light does not apply.** lasswellt describes a night light that "activates ONLY via rapid OFF→ON within ~2 seconds" with `33 36` (`lasswellt…/docs/govee-protocol-reference.md:1503-1522`). That is another device type. On lamps, `33 36` is a light-zone switch, e.g. the H601F main/ring and the H60B2 heads (`homebridge-plugins_homebridge-govee/lib/utils/constants.js:874-889`, `:910-918`). **Unlikely** to apply to the H8076.

---

## 11. Snapshots (cloud: confirmed; LAN/BLE: unlikely)

**What the cloud has.**
- The H8076 fixture holds one user snapshot: `{"name":"br red","value":2952134}` (`h8076_2025-10-16.json:237-249`). The H6076 fixture has none (`h6076_2026-01-22.json:114-118`).
- So snapshots are per-account objects that the user saves in Govee Home. They are not firmware features.

**How integrations recall them.** All of them send the id through the cloud:
- lasswellt: "Saved device 'snapshots' — a third dynamic_scene instance whose named options … are carried inline" (`lasswellt…/custom_components/govee/models/device.py:175-178`). Its command sends the option value verbatim (`…/models/commands.py:220-240`).
- homebridge: "sends a snapshot through its own instance, with its plain id" (`homebridge-plugins_homebridge-govee/lib/device/scene-tv.test.js:269-282`).
- Mavrrick: `Mavrrick_Hubitat-by-Mavrrick/Govee/v2/Mavrrick.Govee_Cloud_RGB.groovy:74-77`.

**No local path.** No repo has a LAN or BLE snapshot frame.

**Body:** `{"type":"devices.capabilities.dynamic_scene","instance":"snapshot","value":2952134}`.

**App advice.** Implement **Lamp Studio snapshots locally**: store the app's `LampState` (power, brightness, colour or Kelvin, 7 segment colours and levels, gradient, scene or music) and replay it over LAN. Offer cloud snapshots only as an import for users with an API key.

---

## 12. On-device timers, schedules, sleep and wake

### 12.1 The firmware almost certainly has them (likely, medium)

**The H6076 status blocks.**
- The H6076's AWS IoT status pushes carry `aa05`, `aa11`, `aa12`, `aa23`, `aaa5` (`lasswellt…/docs/device-catalog.md:857`).
- lasswellt's protocol reference names the matching `op` fields `sleepValue` ("Sleep timer data"), `wakeupValue` ("Wake-up timer data") and `timerValue` ("Timer schedule data") (`lasswellt…/docs/govee-protocol-reference.md:954-964`).

**The pattern holds across devices.** `aa11`, `aa12` and `aa23` appear in the pushes of **26 of the 30** catalogued devices that have push data, including bulbs without segments (H6008, H6010; `…/device-catalog.md:554`, `:573`). This is the Govee app's standard set of sleep, wake and timer features.

### 12.2 Candidate layouts (speculative, other SKUs)

**teh-hippo's H6179 hypothesis.**
- Opcodes: `0x09` clock, `0x0e` limit, `0x11` sleep, `0x12` wake, `0x23` timer, in a `33` envelope (`teh-hippo…/tools/ble/kaitai/speculative/h6179_schedule_write.ksy:5-11`, `:124-130`). It says itself: "no exact-model evidence verifies the operation bytes … or XOR checksum byte" (`:9-11`).
- **Timer:** `slot, enable_and_action (0x80 enabled, 0x01 turns on), hour, minute, repeat_mask (0x80 one-time, 0 every day, 0x80|days)` (`:55-81`).
- **Sleep:** `state, start_brightness, duration_minutes, remaining_minutes` (`:82-96`).
- **Wake:** `state, target_brightness, hour, minute, repeat_mask, duration_minutes` (`:97-123`).
- **Clock:** `hour, minute, second, weekday, format_marker, timezone_hours, timezone_minutes` (`:31-48`).

**teh-hippo's H6099 hypothesis:** timers use opcode `0x23` with a read-all index `0xff` and four 4-byte records, "No runtime queries, writes, clock sync, or scheduling" (`teh-hippo…/tools/ble/kaitai/speculative/h6099_onboard_timer_payload.ksy:5-12`, `:31-32`).

**Read probes** (BLE only, harmless reads; replies do not return over LAN):

| Probe | Frame | base64 |
|---|---|---|
| Sleep | `aa 11 00 … 00 bb` | `qhEAAAAAAAAAAAAAAAAAAAAAALs=` |
| Wake | `aa 12 00 … 00 b8` | `qhIAAAAAAAAAAAAAAAAAAAAAALg=` |
| Timers, all | `aa 23 ff 00 … 00 76` | `qiP/AAAAAAAAAAAAAAAAAAAAAHY=` |

### 12.3 Disagreement about `aa 07` and `aa 23`

- **lasswellt** labels `0xAA 0x07` "Sleep timer (hours, minutes)" and `0xAA 0x23` "Segment configuration" (`lasswellt…/docs/govee-protocol-reference.md:834`, `:836`, `:1535`, `:1539`).
- **damient** reads `aa 07 03` as "a version, ASCII" (`damient_govee-toolkit/docs/protocol/ble.md:335`).
- **teh-hippo's H6076** answers `aa 07 03` with `3.05.00` (hardware) and `aa 06` with `1.04.05` (firmware) (`teh-hippo…/tests/test_govee_encryption.py:2095-2098`).
- **Trust damient and teh-hippo.** Theirs is H6076 hardware behaviour, and lasswellt's labels are guesses from MQTT captures.
- **`aa 23` is a timer block, not segment configuration.** It appears on segmentless bulbs (§12.1).

### 12.4 Recommendation
- **The cloud API has no timer capability** for this lamp (the H8076 fixture lists none: `h8076_2025-10-16.json:7-267`).
- **The app cannot keep schedules itself.** A sideloaded iOS app cannot run background schedules.
- **So:**
  - (a) Leave on-device timers to Govee Home for v1.
  - (b) Map the layout safely: set a known timer, sleep and wake in Govee Home, then read `aa 23 ff`, `aa 11` and `aa 12` over BLE and diff the replies.
  - (c) Only then try `33 23` / `33 11` / `33 12` writes that mirror what was read.
- **Verdict:** **unknown / low** for any write.

---

## 13. Power-on behaviour, low blue light and other settings

| Setting | H8076 | Evidence |
|---|---|---|
| Power-on behaviour (`aa 41` / `33 41`) | **unlikely** | The H6076 pushes carry no `aa41` (`lasswellt…/docs/device-catalog.md:857`). The H607C does (`:884`) and so does the H60B0 (`:1046`). teh-hippo sets `supports_power_on_behaviour` for the H607C (`teh-hippo…/const.py:3383`) and H60B0 (`:2122`) but not the H6076 (`:1383-1436`). |
| What power-on restores | the last colour or white setting (likely) | damient, other units: "The `power` command with `on` = 1 restores the setting that the last `color` or `colortemp` command wrote" (`damient_govee-toolkit/docs/protocol/state.md:11-18`). |
| Low blue light (`aa ba`) | **unlikely** | Present on the H6072 (`lasswellt…/docs/device-catalog.md:828`; `teh-hippo…/const.py:1544`), absent on the H6076 (`device-catalog.md:857`). |
| Zone or light-source switches | **unlikely** | §3.2 |

---

## 14. Firmware and transport quirks

H6076 means teh-hippo or lasswellt evidence on the twin; the H8076 verdict is **likely** unless noted.

1. **Static read-back omits Kelvin.** Firmware 1.04.05 replies `aa 05 15 01 00 00` after a Kelvin write (`teh-hippo…/tests/test_coordinator_queries.py:731-741`).
2. **The lamp paints its own white** and ignores the companion RGB (§7.2).
3. **The Kelvin floor depends on the pact.** It is 2200 K on pact 1/1 and 2700 K otherwise (`teh-hippo…/const.py:5146-5148`; `…/tests/test_const.py:1006-1024`). The pact comes from the account device list (`deviceSettings.pactType/pactCode`).
4. **The music screen depends on software version.**
   - Twelve effects need software 1.02.00 or newer on a known pact; older software has six (`teh-hippo…/const.py:5139-5145`; `…/tests/test_const.py:1018-1024`; `…/speculative/h6076_music_write.ksy:13-16`).
   - The H8076 cloud lists six (`h8076_2025-10-16.json:162-187`). Mode bytes and the cloud-name mapping are in packets.md §9.3; Strike and Vibrate are low confidence.
5. **Companion music modes** need an A3 upload that the lamp acknowledges before the selector (`teh-hippo…/const.py:1446-1449`; `…/tests/test_govee_encryption.py:2099-2104`). unknown for the H8076.
6. **BLE link encryption.** The reporter's H6076 (hw 3.05.00, sw 1.04.05) "negotiated V1" (`teh-hippo…/tests/test_govee_encryption.py:2071-2072`). See `docs/research/raw/ble.md`. unknown for hardware 4.x.
7. **BLE discovery.** H6076 adverts are named like `Govee_H6076_6642`, but some scanners missed them by name (`lasswellt…/docs/_research/2026-04-13_open-bugs-triage.md:47`). Match on the manufacturer data as well (ble.md).
8. **LAN Control** must be switched on in Govee Home (`damient_govee-toolkit/docs/protocol/lan.md:26-29`).
9. **`ptReal` is fire-and-forget.** It gets no reply, `devStatus` can lag, and some frames are dropped in silence (`damient…/docs/protocol/lan.md:369-374`).
10. **LAN discovery replies report** `bleVersionHard`, `bleVersionSoft`, `wifiVersionHard` and `wifiVersionSoft` (`lasswellt…/docs/_research/2026-06-30_30day-issue-sweep.md:1349`). Log them, because quirks 1-6 depend on firmware.
11. **Cloud acceptance is not application.**
    - "this API answers `success` for a capability it accepts, and acceptance is not application" (`damient…/docs/protocol/cloud.md:79-81`).
    - Cloud state returns `""` for the toggles, segments, scenes and music (`lasswellt…/docs/govee-protocol-reference.md:3229`).
    - Rate limits are 10 requests per minute per device and 10,000 per day per account (`damient…/docs/protocol/cloud.md:101-102`).
12. **Segment levels persist** and multiply with master brightness (§5).
13. **Newer Govee firmwares may want a recent scan** before accepting LAN control. Seen on the H707B (`lasswellt…/docs/_research/2026-06-30_30day-issue-sweep.md:1348`). Unknown for the H8076. The app's probe already scans first (lan.md §0.1).

---

## 15. Sibling comparison

### 15.1 Table

Cloud data is from captures. "teh-hippo" is its BLE model. A dash means no source.

| SKU | What it is | Light | Cloud segments (`size.max`) | Modelled segments / ICs | Cloud K | Better K evidence | Toggles (cloud) | Cloud music | Scene set | Power-on | Low blue | DreamView grammar |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **H8076** | Floor Lamp Lite / Basic, H8076A | RGBICW, WW 2200 K [web] | 7 | (= H6076) | 2000-9000 | WW 2200 K [web] | gradient, dreamView | 6 (1-6) | `c7c91e18` | – | – | – |
| H6076 | Floor Lamp Basic (H6076A), RGBICW [web] | RGBICW | 7 | 7 / 14 | 2200-6500 | 2700-6500 (app, #271); 2200 on pact 1/1 | gradient, dreamView | 13 (0-12) | `c7c91e18` | no | no | none |
| H6072 | Lyra RGBICWW corner floor lamp | RGBICWW | 8 | 8 / 66 | 2000-9000 | 2000-9000, non-zero K read-back | gradient, dreamView | 13 (0-12) | `a7925dcd` | – | **yes** | none |
| H8072 | H6072 twin | (as H6072) | – | 8 (Galorhallen) | – | 2000-9000 (Galorhallen) | – | – | `a7925dcd` | – | – | – |
| H607C | Floor Lamp 2, RGBICWW, pole + base | RGBICWW | 16 | 13 (8 pole + 5 base); 144 + 30 ICs | 2200-6500 | – | gradient, dreamView, **pillar, base** | 9 (0-8) | `730bd25c` | **yes** | – | **H607C (Music sync centre)** |
| H807C | "Corner Floor Lamp 2", H607C twin | – | – | BASIC (Galorhallen) | – | – | – | – | `730bd25c` | – | – | – |
| H601F | **Downlight**: main + 6-segment ring. Not a floor lamp. | – | 7 (element range 0-6) | main = segment 6 | 2700-6500 | – | none (uses `33 36` light switches) | none | – | – | – | – |
| H60B0 | Uplighter floor lamp: top, side ripple, bottom | – | 15 | 9 / 9 | 2700-6500 | – | dreamView, **bottom, ripple, side** (no gradient) | 8 (0-7) | `ec6de151` | **yes** | – | – |

**Line references:**
- **H8076:** `h8076_2025-10-16.json:63-66`, `:138-142`, `:162-187`; `Galorhallen…/data/model_scenes.json:352`.
- **H6076:** `h6076_2026-01-22.json:45`, `:74`, `:88-102`; `teh-hippo…/const.py:1404`, `:1411-1413`, `:5146-5148`; `Galorhallen…/light_capabilities.py:325-327`; `model_scenes.json:143`; `lasswellt…/docs/device-catalog.md:857`.
- **H6072:**
  - cloud: `lasswellt…/docs/device-catalog.md:812`, `:816`, `:819-822`, `:828`
  - teh-hippo: `teh-hippo…/const.py:1491`, `:1494`, `:1497-1499`, `:1544-1545`
  - scenes and name: `model_scenes.json` set `a7925dcd`; `damient…/docs/lan-supported-devices.md:128`
- **H8072:** `Galorhallen…/light_capabilities.py:545`; `SUPPORTED_DEVICES.md:273`; `homebridge…/CHANGELOG.md:789`.
- **H607C:**
  - cloud: `lasswellt…/docs/device-catalog.md:866`, `:870`, `:873-878`, `:884`
  - teh-hippo: `teh-hippo…/const.py:525`, `:3344-3348`, `:3378-3396`
  - driver and name: `Mavrrick…/Govee/v2/Mavrrick.Goveev2MultiLightFloorLamp.groovy:35-36`; `damient…/docs/lan-supported-devices.md:132`
- **H807C:** `damient…/docs/lan-supported-devices.md:311`; `Galorhallen…/light_capabilities.py:548`; `SUPPORTED_DEVICES.md:276`.
- **H601F:** `lasswellt…/docs/device-catalog.md:594-612`; `homebridge…/lib/utils/constants.js:903-919`.
- **H60B0:** `disforw…/h60b0_2026-01-03.json:48`, `:81`, `:122-123`; `lasswellt…/docs/device-catalog.md:1028-1046`; `teh-hippo…/const.py:2069`, `:2102-2122`; `damient…/docs/lan-supported-devices.md:144`.

### 15.2 What the siblings tell us about the H8076

- **The H6076 is the only sibling with the same scene set and the same 7-segment shape.** Use its grammar.
- **The H6072 / H8072 Lyra is a different lamp.**
  - It is RGBICWW with 8 segments over 66 ICs, has its own command grammar `H6072` (`teh-hippo…/const.py:1457`), reads back real Kelvin, and has low blue light.
  - Do not copy its 2000-9000 K or its low-blue-light setting to the H8076.
  - It does give the one captured night-light frame (§10).
- **The H607C / H807C is a two-light lamp** with its own grammar, power-on behaviour and Music DreamView sync centre. It shows what a richer `dreamViewToggle` device looks like (§9.1).
- **The H601F is a ceiling downlight.**
  - Its 7 segments are a coincidence: 6 ring + 1 main, with element range 0-6 rather than 0-14 (`lasswellt…/docs/device-catalog.md:607-608`).
  - Do not borrow its "main = segment 6" layout.
- **The H60B0 shows how stale the cloud can be:** 15 cloud segments against 9 modelled, and toggles that light exclusively (`lasswellt…/custom_components/govee/const.py:638-656`).

---

## 16. Capability matrix

**Transports:**
- **LAN direct**: documented UDP commands `turn` / `brightness` / `colorwc` / `devStatus`.
- **LAN ptReal**: 20-byte BLE frames in `{"msg":{"cmd":"ptReal","data":{"command":[…]}}}`.
- **BLE**: the same frames over GATT. Needs the BLE work in ble.md.
- **Cloud**: Govee Platform API v2, `POST https://openapi.api.govee.com/router/api/v1/device/control`, header `Govee-API-Key`, body `{"requestId":"…","payload":{"sku":"H8076","device":"<id>","capability":{…}}}` (`damient_govee-toolkit/docs/protocol/cloud.md:18-19`, `:36-40`, `:48-58`).

**Columns:**
- **"H8076?"**: whether the lamp has the feature.
- **"Confidence"**: covers the command reference.

| Feature | H8076? | Best transport (fallback) | Exact command | Confidence |
|---|---|---|---|---|
| Power | confirmed (`h8076…json:9-23`) | LAN direct (cloud, BLE) | `{"msg":{"cmd":"turn","data":{"value":1}}}` / `0`. Frame `33 01 01 …33` / `33 01 00 …32`. Cloud `on_off/powerSwitch` 1/0. | high |
| Master brightness | confirmed, 1-100 (`:42-54`) | LAN direct (cloud, BLE) | `{"msg":{"cmd":"brightness","data":{"value":50}}}`. Frame `33 04 32 …05`. Cloud `range/brightness` 50. | high |
| RGB, whole lamp | confirmed (`:121-132`) | LAN direct (ptReal, cloud) | `{"msg":{"cmd":"colorwc","data":{"color":{"r":255,"g":0,"b":0},"colorTemInKelvin":0}}}`. Frame `33 05 15 01 ff 00 00 00 00 00 00 00 7f 00 … a2`. Cloud `color_setting/colorRgb` 16711680. | high (LAN direct), medium (frame) |
| Kelvin, whole lamp | confirmed exists (`:133-144`); range unknown (§6) | LAN direct (ptReal, cloud) | `{"msg":{"cmd":"colorwc","data":{"color":{"r":0,"g":0,"b":0},"colorTemInKelvin":2700}}}`. Frame `33 05 15 01 ff ff ff 0a 8c ff ae 54 7f 00 … 21`. Cloud `color_setting/colorTemperatureK` 2700. Clamp 2200-6500. | medium |
| Segment colour (7) | confirmed (`:88-120`) | LAN ptReal (BLE; cloud for one-off) | One frame per distinct colour: `33 05 15 01 R G B 00 00 00 00 00 <mask lo> <mask hi>`, e.g. seg 0 red `…01 00 … dc`. Cloud `segment_color_setting/segmentedColorRgb` `{"segment":[0,6],"rgb":16711680}`. | medium |
| Segment brightness (7) | confirmed (`:55-87`) | LAN ptReal (BLE; cloud) | `33 05 15 02 <pct> <mask lo> <mask hi>`, e.g. top three to 30 %: `33 05 15 02 1e 70 00 … 4f`. Cloud `segmentedBrightness` `{"segment":[4,5,6],"brightness":30}`. Restore 100 % afterwards. | medium |
| Segment white (masked Kelvin) | unknown (§7.5) | none proven; RGB-mixed white per segment instead | Try `33 05 15 01 ff ff ff <K> <comp> <partial mask>`. | low |
| Gradient | confirmed exists (`:25-41`); mapping likely | LAN ptReal (BLE; cloud) | `33 a3 01 … 91` / `33 a3 00 … 90`. Cloud `toggle/gradientToggle` 1/0. | medium |
| Firmware scenes (9) | confirmed codes (`model_scenes.json:67`, `:352`) | LAN ptReal (BLE; cloud `lightScene`) | `33 05 04 <code lo> <code hi>`: night_light 2 `…30`, rainbow 22 `…24`, ripple 35 `…11`, stacking 36 `…16`, bouncing_ball 38 `…14`, bubble 40 `…1a`, fireworks 41 `…1b`, meteor 50 `…00`, white_light 99 `…51`. | high (codes), medium (frame) |
| Library scenes (with parameters) | likely | LAN ptReal: A3 upload then code, in one datagram (cloud `lightScene {id,paramId}`) | See scenes.md; ids come from `POST /router/api/v1/device/scenes` (`lasswellt…/api/client.py:50`). | medium |
| DIY | confirmed exists (`:229-236`) | cloud `diyScene` for user DIYs (ids from `/device/diy-scenes`, `lasswellt…/api/client.py:51`); LAN ptReal for app-made DIY | Activate `33 05 0a <code lo> <code hi>`: flat 24 `…24`, painted 800 `33 05 0a 20 03 … 1f`. Bodies: packets.md §10. Painted DIY addresses 14 ICs. | medium |
| Snapshots | confirmed, cloud only (`:237-249`) | cloud; better, app-local state replay | `{"type":"devices.capabilities.dynamic_scene","instance":"snapshot","value":2952134}` | high (cloud) |
| Music (device mic) | confirmed, 6 modes (`:153-228`) | LAN ptReal (BLE; cloud) | H6076 selector `33 05 0f <mode> <sens 0-99> …`, e.g. Energic auto 99: `33 05 0f 00 63 00 … 5a`. Cloud `music_setting/musicMode` `{"musicMode":1,"sensitivity":50,"autoColor":1}`. Mapping in packets.md §9.3. | medium (Energic, Rhythm, Bounce, Hopping), low (Strike, Vibrate) |
| DreamView toggle | confirmed exists (`:250-266`); effect unknown | cloud only | `{"type":"devices.capabilities.toggle","instance":"dreamViewToggle","value":0}` | low |
| Frame streaming via `razer` | unknown | LAN `razer` if the test passes; else ptReal colour frames | Arm `bb 00 01 b1 01 0a`; paint `bb 00 17 b0 00 07 <21 RGB bytes> <xor>`; disarm `bb 00 01 b1 00 0b` | low |
| Night light | confirmed as scene 2 | LAN ptReal | `33 05 04 02 00 … 30` | high (code), medium (frame) |
| Timers / schedules | likely exist; protocol unknown | none (Govee Home) | BLE read probes only: `aa 23 ff … 76` | low |
| Sleep / wake | likely exist; protocol unknown | none (Govee Home) | BLE read probes only: `aa 11 … bb`, `aa 12 … b8` | low |
| Power-on behaviour | unlikely | – | – | medium |
| Low blue light | unlikely | – | – | medium |
| Status: power, brightness, colour, Kelvin | likely | LAN `devStatus` (cloud state; BLE `aa 01`/`aa 04`/`aa 05`) | `{"msg":{"cmd":"devStatus","data":{}}}`; BLE `aa 01 … ab`, `aa 04 … ae`, `aa 05 … af` | medium (LAN), high (cloud: real values for the H6076, `lasswellt…/docs/govee-protocol-reference.md:3229`) |
| Status: segments and levels | likely | BLE only | `aa a5 01 … 0e`, `aa a5 02 … 0d` (§4.4) | medium |
| Status: gradual, mode (scene / DIY / music) | likely | BLE only | `aa a3 … 09`; `aa 05` → `15` static, `04` scene, `0a` DIY, `0f` music (`teh-hippo…/speculative/h6076_status_reply.ksy:49-53`) | medium |
| Status: firmware and hardware version | likely | LAN scan reply (versions); BLE `aa 06`, `aa 07 03` | `aa 06 … ac`, `aa 07 03 … ae` | medium |
| Status: `razer` armed flag | unknown | LAN `status` | `{"msg":{"cmd":"status","data":{}}}`, `pt` = `bb … b2 <0/1> <xor>` | low |
| Matter (alternative local control) | confirmed certified [web W4] | not evaluated | – | – |

---

## 17. Disagreements register

| # | Topic | Claim A | Claim B | Trust | Why |
|---|---|---|---|---|---|
| 1 | Segment count | 15: element range 0-14 (`h8076…json:68-71`); app docs (`docs/ARCHITECTURE.md:4`, `src/lib/govee/profile.ts:16`); lan.md §0.1 | 7: `size.max` (`h8076…json:63-66`); lasswellt (`govee-protocol-reference.md:5201`); wez (`platform_api.rs:722-730`); teh-hippo (`const.py:1411-1413`) | **B** | Element range is generic (0-14 on almost every model); `size.max` is per-model; H6076 hardware read-back fits 7. |
| 2 | Kelvin range | 2000-9000 (H8076 cloud `:138-142`; Galorhallen default `light_capabilities.py:14`) | 2200-6500 (H6076 cloud `h6076…json:74`; teh-hippo pact 1/1); 2700-6500 (Galorhallen #271 `:325-327`; teh-hippo other pacts) | **B** | A cloud declaration of 2000-9000 was shown false on the H6008 (`H6008.yaml:194-197`); the white LED is 2200 K [web]. |
| 3 | Who computes the white | Host must send the rendering, Kelvin alone leaves the strip dark (`damient…/ble.md:183-186`) | The H6076 paints its own white and ignores the companion (`teh-hippo…/test_h617a_segment_kelvin.py:504-508`; `const.py:758-760`) | **B for the H6076/H8076** | teh-hippo observed H6076 hardware; damient measured other families. Sending both is safe. |
| 4 | White LEDs | "RGBICWW Corner Floor Lamp" (`h6076…json:5`, the H6076 fixture's deviceName) | RGBICW, warm white 2200 K (manual and Govee pages [web]) | **B** | deviceName is a user or scrambled label (the H8076's says "Smart Sensor", `h8076…json:5`). |
| 5 | `aa 07` | Sleep timer `[hours, minutes]` (`lasswellt…/govee-protocol-reference.md:834`, `:1535`) | `aa 07 03` = version string (`damient…/ble.md:335`; H6076 `3.05.00`, `teh-hippo…/test_govee_encryption.py:2096`) | **B** | Owner-confirmed on the H6076 (`h6076_status_reply.ksy:15-17`). |
| 6 | `aa 23` | Segment configuration (`lasswellt…/govee-protocol-reference.md:836`, `:1539`) | Timer block (`teh-hippo…/h6099_onboard_timer_payload.ksy:5`; lasswellt's own `timerValue`, `:964`) | **B (likely)** | `aa23` is pushed by segmentless bulbs too (`device-catalog.md:554`, `:573`). |
| 7 | Cloud music list | H8076: 6 modes, 1-6 (`h8076…json:162-187`) | H6076: 13 modes, 0-12 (`h6076…json:88-102`) | **Both are true** for their SKUs | Cloud values are list positions per SKU, not BLE bytes. The H8076 list may grow with firmware (§14 item 4). |
| 8 | Product label | teh-hippo "H6076 Lyra Floor Lamp" (`const.py:1384`) | Mavrrick H6072 = `Lyra_Lamp`, H6076 = `Basic_Lamp` (`Mavrrick.Govee_LAN_API.groovy:651-653`); Govee "Floor Lamp Basic" [web] | **B** | Lyra is the H6072. Cosmetic, but do not let "Lyra" pull H6072 facts onto the H8076. |
| 9 | H6076 segmentation | "non-segmented" (`lasswellt…/_research/2026-04-13_open-bugs-triage.md:48`) | 7 segments (`lasswellt…/govee-protocol-reference.md:3230`; teh-hippo) | **B** | The triage note is about a minimal BLE model list. |
| 10 | Whole-lamp mask | `ff 7f` (Beshelmek `light.py:270-273`; generic 15-segment code) | `7f 00` (`teh-hippo…/test_light_commands.py:169`) | **B for the H8076** | Matches 7 segments; spare bits untested. |
| 11 | Night-light mechanism | Physical OFF→ON trigger, `33 36` (`lasswellt…/govee-protocol-reference.md:1503-1522`) | Firmware scene code 2 (`model_scenes.json:67`; egold `H6072.md:38`) | **B for lamps** | `33 36` is a zone switch on lamps (`homebridge…/constants.js:874-889`, `:910-918`). |

---

## 18. On-device verification plan (ordered, LAN first)

Send one datagram at a time, 50 ms or more apart (lan.md §5.3). Read-back steps use `devStatus` about 400 ms later.

1. **Identify.** Run a unicast scan. Record `sku`, `bleVersionHard/Soft` and `wifiVersionHard/Soft` (`lasswellt…/_research/2026-06-30_30day-issue-sweep.md:1349`).
2. **Baseline:** `{"msg":{"cmd":"devStatus","data":{}}}`.
3. **Segment count.**
   - Paint each segment alone, red on black, with masks `01 00` … `40 00` (Appendix B).
   - Then send mask `80 00` and confirm nothing new lights.
   - Expect 7 distinct blocks covering the bar.
4. **Segment order.** Send the two-frame test (§4.2). Record which end is red.
5. **Kelvin bounds.** Run the anchor method (§6.3) at 2000, 2200, 2700, 6500 and 9000. Note `devStatus` and what the eye sees.
6. **White source.**
   - Compare `colorwc` at 2200 K with RGB `ff9829` and with scene `white_light` (99).
   - A white LED shows as a visibly whiter, higher-CRI light than the RGB mix.
7. **Masked white.** Send 4000 K with mask `07 00` and record what lights.
8. **Gradient.** Paint segments 0-2 red and 3-6 blue. Toggle `33 a3 01` / `33 a3 00` and watch the boundary and the 6→0 wrap.
9. **Segment brightness over ptReal.** Send `33 05 15 02 1e 70 00 …4f`, then `33 05 15 02 64 7f 00 …3a`.
10. **Scenes and music.**
    - `33 05 04 02 …30` (night light) and `33 05 04 63 …51` (white light).
    - `33 05 0f 00 63 00 …5a` (Energic). Then the other five modes; name what plays.
11. **razer.** Send `status`, arm, wait 500 ms, paint 7 zones, paint 14 zones, `status`, disarm (§9.2).
12. **BLE, if implemented.**
    - Reads: `aa 06`, `aa 07 03`, `aa 05`, `aa a3`, `aa a5 01` / `02`, `aa 0f`, `aa 40`.
    - Timer probes: `aa 11`, `aa 12`, `aa 23 ff`. Set a timer in Govee Home, read again, and diff.
13. **Cloud, if a key is available.**
    - `GET /router/api/v1/user/devices`: confirm `size.max` 7, the Kelvin declaration and the current music list.
    - `POST /router/api/v1/device/state`: compare `colorTemperatureK` with what step 5 found.

Record results next to the profile (§19) so later code reads measured values.

---

## 19. Recommended `LampProfile` for the H8076

```ts
// src/lib/govee/profile.ts — values this research supports (verify items marked *)
export const H8076_PROFILE: LampProfile = {
  sku: 'H8076',
  aliases: ['H8076A'],
  displayName: 'Govee Floor Lamp',
  segments: 7,                       // cloud size.max 7; 14 ICs behind them (§4.1)
  segmentOrder: 'bottom-to-top',     // * convention only, test §4.2
  brightness: { min: 1, max: 100 },
  kelvin: { min: 2200, max: 6500 },  // * calibrate §6.3; cloud declares 2000-9000
  musicModes: [                      // cloud ids; BLE bytes in packets.md §9.3
    { id: 1, name: 'Energic' }, { id: 2, name: 'Rhythm' }, { id: 3, name: 'Bounce' },
    { id: 4, name: 'Hopping' }, { id: 5, name: 'Strike' }, { id: 6, name: 'Vibrate' },
  ],
};
```

Also correct `docs/ARCHITECTURE.md:4` to "RGBICW: 7 segments (14 ICs) + warm-white LEDs".

For `Frame.kelvin` (`src/lib/govee/types.ts:66-67`), send whole-lamp white through `colorwc`, not as per-segment colours.

---

## Appendix A: scripts and their output

All of these are my own code. They ran with `python3 -I` and import nothing from the reference repos.

**`/home/user/scratch-scripts/device/device_frames.py`**
- Builds every frame, razer packet, LAN datagram and cloud body in this note, plus worked examples.
- Reads one data table, teh-hippo's Kelvin companion literal, as text with a regex (`…/protocol_commands.py:162-178`). It is never imported.
- Output: `/home/user/scratch-scripts/device/device_frames.out.txt`. Result: "ALL CHECKS PASSED", exit 0.
- **Vectors reproduced byte for byte:**
  - teh-hippo `tests/test_light_commands.py`:
    - `:152-153` power
    - `:158` colour `330515010a141e0000000000ff7f0000000000a2`
    - `:159` segment brightness `3305150232ff7f00000000000000000000000093`
    - `:176` H6076 segment brightness `33051502327f000000000000000000000000006c`
    - `:177-178` mask `41 00`
    - `:190` brightness 100
    - `:194` 4000 K `33051501ffffff0fa0ffd5a1ff7f000000000079`
  - egold `Products/H6072.md:31`, `:32`, `:38`, `:39`: colour mode `…22`, scene 5 `…37`, night light `…30`, romantic `…35`.
  - damient `docs/protocol/lan.md:219`: arm `bb 00 01 b1 01 0a`.
  - Beshelmek's segmented colour layout (`light.py:270-273`).
  - lasswellt's two 7-segment `aa a5` pages (`docs/govee-protocol-reference.md:1565-1566`): checksums valid.
  - The H6008 `status` `pt` `uwEAsgAI` = `bb 01 00 b2 00 08`: XOR valid.
  - Companion values 2200, 2700, 4000, 6500 and 9000 K.

**`/home/user/scratch-scripts/device/sku_family.py`**
- Lists H80xx SKUs whose same-suffix H60xx or H70xx twin has an identical scene set in `Galorhallen…/data/model_scenes.json`.
- **Same set:** H8076=H6076 (`c7c91e18`), H8072=H6072 (`a7925dcd`), H807C=H607C (`730bd25c`). Also H801A, H8022, H8025, H8026, H8048, H8057, H808A, H80A1, H80A4, H80C4, H80C5 and H80D1 with their H60xx or H70xx twins.
- **Different set:** H802A, H805A, H805B, H805C, H8066.
- **No twin:** H8015, H801B, H801D.

## Appendix B: frame catalogue (H8076, 7-segment mask)

All frames are 20 bytes, byte 19 = XOR of bytes 0-18. Base64 is what goes into `ptReal`.

| Purpose | Hex | Base64 |
|---|---|---|
| Power on | `33 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 33` | `MwEBAAAAAAAAAAAAAAAAAAAAADM=` |
| Power off | `33 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 32` | `MwEAAAAAAAAAAAAAAAAAAAAAADI=` |
| Brightness 1 % | `33 04 01 00 … 00 36` | `MwQBAAAAAAAAAAAAAAAAAAAAADY=` |
| Brightness 50 % | `33 04 32 00 … 00 05` | `MwQyAAAAAAAAAAAAAAAAAAAAAAU=` |
| Brightness 100 % | `33 04 64 00 … 00 53` | `MwRkAAAAAAAAAAAAAAAAAAAAAFM=` |
| Red, all 7 | `33 05 15 01 ff 00 00 00 00 00 00 00 7f 00 00 00 00 00 00 a2` | `MwUVAf8AAAAAAAAAfwAAAAAAAKI=` |
| Red, segment 0 | `33 05 15 01 ff 00 00 00 00 00 00 00 01 00 00 00 00 00 00 dc` | `MwUVAf8AAAAAAAAAAQAAAAAAANw=` |
| Blue, segment 6 | `33 05 15 01 00 00 ff 00 00 00 00 00 40 00 00 00 00 00 00 9d` | `MwUVAQAA/wAAAAAAQAAAAAAAAJ0=` |
| Green, segments 2-4 | `33 05 15 01 00 ff 00 00 00 00 00 00 1c 00 00 00 00 00 00 c1` | `MwUVAQD/AAAAAAAAHAAAAAAAAME=` |
| 2000 K (cloud floor) | `33 05 15 01 ff ff ff 07 d0 ff 8d 0b 7f 00 00 00 00 00 00 0c` | `MwUVAf///wfQ/40LfwAAAAAAAAw=` |
| 9000 K (cloud ceiling) | `33 05 15 01 ff ff ff 23 28 d9 e1 ff 7f 00 00 00 00 00 00 6e` | `MwUVAf///yMo2eH/fwAAAAAAAG4=` |
| 4000 K, segments 0-2 (test) | `33 05 15 01 ff ff ff 0f a0 ff d5 a1 07 00 00 00 00 00 00 fe` | `MwUVAf///w+g/9WhBwAAAAAAAP4=` |
| Segment level 100 %, all | `33 05 15 02 64 7f 00 … 00 3a` | `MwUVAmR/AAAAAAAAAAAAAAAAADo=` |
| Segment level 50 %, segment 0 | `33 05 15 02 32 01 00 … 00 12` | `MwUVAjIBAAAAAAAAAAAAAAAAABI=` |
| Segment level 20 %, segments 4-6 | `33 05 15 02 14 70 00 … 00 45` | `MwUVAhRwAAAAAAAAAAAAAAAAAEU=` |
| Segment level 0 %, segment 3 | `33 05 15 02 00 08 00 … 00 29` | `MwUVAgAIAAAAAAAAAAAAAAAAACk=` |
| All levels 100..40 (`15 03`, unknown) | `33 05 15 03 64 5a 50 46 3c 32 28 00 … 00 2e` | `MwUVA2RaUEY8MigAAAAAAAAAAC4=` |
| Gradient on / off | `33 a3 01 … 91` / `33 a3 00 … 90` | `M6MBAAAAAAAAAAAAAAAAAAAAAJE=` / `M6MAAAAAAAAAAAAAAAAAAAAAAJA=` |
| Scenes 2, 22, 35, 36, 38 | `33 05 04 <code> 00 … <xor>`: `…30`, `…24`, `…11`, `…16`, `…14` | `MwUEAgAAAAAAAAAAAAAAAAAAADA=`, `MwUEFgAAAAAAAAAAAAAAAAAAACQ=`, `MwUEIwAAAAAAAAAAAAAAAAAAABE=`, `MwUEJAAAAAAAAAAAAAAAAAAAABY=`, `MwUEJgAAAAAAAAAAAAAAAAAAABQ=` |
| Scenes 40, 41, 50, 99 | `…1a`, `…1b`, `…00`, `…51` | `MwUEKAAAAAAAAAAAAAAAAAAAABo=`, `MwUEKQAAAAAAAAAAAAAAAAAAABs=`, `MwUEMgAAAAAAAAAAAAAAAAAAAAA=`, `MwUEYwAAAAAAAAAAAAAAAAAAAFE=` |
| DIY code 24 | `33 05 0a 18 00 … 00 24` | `MwUKGAAAAAAAAAAAAAAAAAAAACQ=` |
| Music Energic / Rhythm (dynamic) / Bounce | `33 05 0f 00 63 00 …5a` / `33 05 0f 04 63 01 …5f` / `33 05 0f 08 63 00 …52` | `MwUPAGMAAAAAAAAAAAAAAAAAAFo=` / `MwUPBGMBAAAAAAAAAAAAAAAAAF8=` / `MwUPCGMAAAAAAAAAAAAAAAAAAFI=` |
| Music Hopping / Strike→beat / Vibrate→spray | `33 05 0f 02 63 00 …58` / `33 05 0f 06 63 00 …5c` / `33 05 0f 07 63 00 …5d` | `MwUPAmMAAAAAAAAAAAAAAAAAAFg=` / `MwUPBmMAAAAAAAAAAAAAAAAAAFw=` / `MwUPB2MAAAAAAAAAAAAAAAAAAF0=` |
| Reads `aa 01` / `aa 04` / `aa 05` | `…ab` / `…ae` / `…af` | `qgEAAAAAAAAAAAAAAAAAAAAAAKs=` / `qgQAAAAAAAAAAAAAAAAAAAAAAK4=` / `qgUAAAAAAAAAAAAAAAAAAAAAAK8=` |
| Reads `aa 06` / `aa 07 03` / `aa a3` | `…ac` / `aa 07 03 …ae` / `…09` | `qgYAAAAAAAAAAAAAAAAAAAAAAKw=` / `qgcDAAAAAAAAAAAAAAAAAAAAAK4=` / `qqMAAAAAAAAAAAAAAAAAAAAAAAk=` |
| Reads `aa a5 01` / `aa a5 02` | `…0e` / `…0d` | `qqUBAAAAAAAAAAAAAAAAAAAAAA4=` / `qqUCAAAAAAAAAAAAAAAAAAAAAA0=` |
| Reads `aa 0f` / `aa 40` (other families) | `…a5` / `…ea` | `qg8AAAAAAAAAAAAAAAAAAAAAAKU=` / `qkAAAAAAAAAAAAAAAAAAAAAAAOo=` |

**Worked example: a sunset painted bottom-to-top with hard edges, as one LAN datagram (8 frames, 293 bytes).** Then send `["M6MBAAAAAAAAAAAAAAAAAAAAAJE="]` to blend.

```
{"msg":{"cmd":"ptReal","data":{"command":["M6MAAAAAAAAAAAAAAAAAAAAAAJA=","MwUVAf9AAAAAAAAAAQAAAAAAAJw=","MwUVAf9gAAAAAAAAAgAAAAAAAL8=","MwUVAf+AEAAAAAAABAAAAAAAAEk=","MwUVAf+gMAAAAAAACAAAAAAAAEU=","MwUVAdxQeAAAAAAAEAAAAAAAAMY=","MwUVAXgooAAAAAAAIAAAAAAAAPI=","MwUVASgUeAAAAAAAQAAAAAAAACY="]}}}
```

## Appendix C: web sources (outside the repos; medium trust)

These were fetched 2026-12-01 with a query containing only the public model number.

- **W1.** "Govee H8076 RGBICW Floor Lamp Lite User Manual" (manuals.plus mirror): https://manuals.plus/m/746d8a59b302aa3e2d9b9f20492b8464b08a381860b88ab4b6e3f564491637fd
  - Model H8076
  - "RGB and Warm White", "Color Temperature: 2200K", 1000 lm, 24 V DC 1 A, adapter 200-240 V AC
  - control box: press power, long press 6 brightness levels
  - 2.4 GHz Wi-Fi
- **W2.** Govee US, "Govee RGBICW Smart Corner Floor Lamp Basic" (H6076): https://us.govee.com/collections/all-product/products/govee-rgbicw-smart-corner-floor-lamp
  - "RGBICW technology", 1000 lm, 24 W
  - "DIY Mode with 14 Segmented Color Controls", Matter
- **W3.** Govee UK, same product (H6076): https://uk.govee.com/products/govee-rgbicw-smart-corner-floor-lamp
  - RGBICW, 1000 lm, 12 W (conflicts with W2)
  - 14 segmented controls, "Works with Matter"
- **W4.** Matter listing "Govee Floor Lamp Basic" (H8076): https://www.matteralpha.com/govee/govee-floor-lamp-basic-p2628
  - certification CSA25022MAT44916-24, 2025-01-16
  - Matter 1.2, Extended Color Light, Matter over Wi-Fi
  - hardware 4.01.00
  - two certified versions, H8076 and H6076A
