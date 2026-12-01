# Scenes, DIY, snapshots and music on the Govee H8076

**What this covers.** Scenes, DIY effects, snapshots and music mode for the Govee floor lamp sold as H8076A. Its cloud SKU is `H8076` (`disforw_goveelife/tests/fixtures/device_responses/h8076_2025-10-16.json:3`).

**Sources.** Written 2026-12-01 from the reference clones in `/home/user/ref`. They were read as data only: no code from them was run.

**Companion files:**
- `docs/research/h8076_scenes.json`: the scene list, 113 entries, machine-generated (§2.6).
- `docs/research/raw/packets.md`: frame grammar. §8 covers scenes, §9 music, §10 DIY and §12 status.
- `docs/research/raw/lan.md`: the UDP transport and `ptReal` (§4.6).

Where this note repeats those two, I recomputed the frames independently, and they agree.

**Verdicts.** Every item says whether it applies to the H8076, as **confirmed**, **likely**, **unknown** or **unlikely**. It also gives my confidence: high, medium or low.

**How the bytes were checked.** Every hex frame and base64 string below comes from my own scripts in `/home/user/scratch-scripts/scenes/` (Appendix A). All ran with `python3 -I`, plus one Node check of the TypeScript sketch. The encoder reproduces three independent references byte for byte:

1. **The official Govee app's own frames.** A Tap-to-Run rule for "Sunrise" on an H6072 floor lamp: 8 `A3` frames plus the play frame (`wez_govee2mqtt/test-data/undoc-one-click.json:63-67`). It was rebuilt from the library parameter in `wez_govee2mqtt/test-data/light-effect-library-h6072.json`.
2. **wez's FOREST unit-test vector** (`wez_govee2mqtt/src/ble.rs:583-617`).
3. **Mavrrick's pre-built H6076 frame lists.** 45 of 47 distinct parameterised scenes match byte for byte. The other two are the same scenes at another speed setting (§4.5).

---

## 0. TL;DR for Lamp Studio

1. **Firmware scenes: confirmed, high.** Nine codes play from one frame with no upload:

   | Scene | Code |
   |---|---|
   | Night Light | 2 |
   | Rainbow | 22 |
   | Ripple | 35 |
   | Stacking | 36 |
   | Bouncing Ball | 38 |
   | Bubble | 40 |
   | Fireworks | 41 |
   | Meteor | 50 |
   | White Light | 99 |

   Galorhallen generated this set from Govee's scene library for the SKU `H8076` itself (`Galorhallen_govee-local-api/src/govee_local_api/data/model_scenes.json:67`, `:352`).
2. **Library scenes: likely, medium.** The H8076 shares its firmware-scene set only with the H6076. The H6076 library has 101 parameterised scenes in 6 categories, with codes 2143–15392 and parameters of 28–196 bytes. All of them are in `h8076_scenes.json` with their base64 parameter. Confirm once with `GET …/light-effect-libraries?sku=H8076`, which needs no login.
3. **Play a library scene locally.** Send an `A3` upload of type `02`, then `33 05 04 <code lo> <code hi> 00`. Put every frame, base64-encoded, in one `ptReal` datagram. A scene takes 2–12 `A3` frames. Only New Years needs 13 frames in total, one more than the 12 that have been verified in a single datagram.
4. **Cloud alternative.** Use `lightScene` with the value `{"id": sceneId, "paramId": scenceParamId}`. The Platform API ids are the library ids: 65 of 65 options matched in a real H6072 answer.
5. **The library endpoint.** `GET https://app2.govee.com/appsku/v1/light-effect-libraries?sku=H8076` with an `AppVersion` header. Without that header the library comes back empty. It needs no account and no API key, and the request carries no user data. The phone can call it directly. Cache it for about a week and ship `h8076_scenes.json` as the fallback.
6. **AI-generated programs.** A scene parameter is a list of 1–5 "layers" with a documented byte layout (§5). All 101 H6076 parameters decode cleanly with it. An AI can emit the same structure. teh-hippo uploads custom layered effects the same way and plays them with scene code 402 (`33 05 04 92 01`).
7. **Speed.** 32 scenes carry `speedInfo` options. A speed position rewrites speed bytes inside each layer. I verified this by reproducing Mavrrick's "Fight" and "Wave" frames exactly (§4.5). **Apply `defaultIndex` before every upload.**
8. **Music.** The safest route is the cloud `musicMode` value `{musicMode 1–6, sensitivity 0–100, autoColor, rgb}`.
   - The local frame `33 05 0f <mode> <sens>…` (the H6076 grammar) is likely.
   - The mode bytes are `00`, `04`, `08`, `02`, `06`, `07` for Energic, Rhythm, Bounce, Hopping, Strike and Vibrate.
   - Confidence in that mapping is medium for the first four and low for Strike and Vibrate. Test on the lamp first.
9. **DIY.** DIYs made in the Govee app are cloud `diyScene` integers, listed by `/device/diy-scenes`.
   - Lamp Studio can build its own DIYs locally: flat or combo DIYs (`A3` type `04`, then `33 05 0a 18 00`), or layered effects (§5).
   - Copying a Govee-app DIY onto the LAN needs the user's Govee login, through the Tap-to-Run export (§7.4).
10. **Snapshots.** Snapshots are cloud only: the `snapshot` instance takes an integer value. Lamp Studio can offer its own snapshots by saving its own state.
11. **No readback.** Neither LAN nor cloud reports the active scene, DIY, snapshot or music mode; the cloud returns `""`. Only BLE `aa 05` reports the code. Keep this state in the app.

---

## 1. Sources and how far to trust them

| Source | What it gives for this area | Trust |
|---|---|---|
| `Galorhallen_govee-local-api` | Per-SKU firmware scene sets generated from Govee's library: `src/govee_local_api/data/model_scenes.json`, built by `scripts/fetch_scene_library.py:45-49`, `:58-59`, `:170`. The H8076 has set `c7c91e18`. | **High** for the 9 codes. They were generated from the live library for this exact SKU. |
| `teh-hippo_ha-govee-led-ble` | The current H6076 library snapshot, 110 effects (`custom_components/ha_govee_led_ble/scene_catalogues/H6076.json`), refreshed weekly by CI (`.github/workflows/scene-catalogues.yml:4-5`). Also the H6076 profile (`custom_components/ha_govee_led_ble/const.py:1383-1438`), music and DIY grammars, and Kaitai layouts. | **High** for library data. **Medium** for H6076 music and DIY: those specs are marked speculative and rest on one unreviewed reporter. |
| `Beshelmek_govee_ble_lights` | An older raw library answer for the H6076, 58 effects (`custom_components/govee-ble-lights/jsons/H6076.json`, a single-line file). | **High** as raw data. Low as a player (§10). |
| `Mavrrick_Hubitat-by-Mavrrick` | Pre-built LAN frames for the H6076 (`Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json`; H6076 maps to "Basic_Lamp" at `Govee/v2/Mavrrick.Govee_LAN_API.groovy:653`), a library fetch, and a Tap-to-Run extractor. | **Medium.** A hand-maintained file with stray bytes, but its generator is independent of the others. |
| `wez_govee2mqtt` | Library fetch and response structs (`src/undoc_api.rs`), the `A3` encoder (`src/ble.rs:377-414`), an official-app capture and a real Platform API `/device/scenes` answer (`test-data/`). | **High.** These are real captures. |
| `damient_govee-toolkit` | A probe of the library endpoint dated 2026-11-25 (`docs/protocol/cloud.md:179-200`; `packages/rust/src/scenes/fetch.rs:5-8`), the `A3` cutting rules (`docs/protocol/ble.md:453-489`, `:598-623`), and LAN scene tests on an H61A0. | **High.** Device-tested and dated. |
| `lasswellt_govee-homeassistant` | Cloud API examples, rate limits, `groups-diys`, and cloud music quirks. | **Medium.** A mix of real answers and schematic examples. |
| `disforw_goveelife` | Real `/user/devices` capability fixtures for the H8076 and H6076. | **High.** Raw fixtures. |
| `Fefedu973_govee-control-center`, `JimmyJammed_govee-lan-api-plus`, `homebridge-plugins_homebridge-govee`, `egold555_Govee-Reverse-Engineering` | Minor corroboration. | Low to medium. |

**Nothing in any source was captured from an H8076.** Every H8076 claim below rests on one of three things: Galorhallen's generated data, the cloud capability fixture, or the H6076 being the same lamp family.

---

## 2. The H8076 scene list

### 2.1 Which library applies (likely, medium)

**Why the H6076 library is the H8076's:**

1. **Same firmware scenes, shared with no one else.** Galorhallen's set `c7c91e18` belongs to exactly two SKUs, H6076 and H8076 (`Galorhallen_govee-local-api/src/govee_local_api/data/model_scenes.json:67`, `:143`, `:352`). The set id is a hash of the firmware scenes found in each SKU's own library (`Galorhallen_govee-local-api/scripts/fetch_scene_library.py:217-266`).
2. **Govee pairs H60xx and H80xx floor lamps the same way elsewhere.**
   - H6072 and H8072 share `a7925dcd`, used by nobody else (`model_scenes.json:141`, `:351`).
   - H607C and H807C share `730bd25c` (`:147`, `:354`).
   - Govee names them "Govee Floor Lamp (H6076A)" and "Govee Floor Lamp (H8076A)" (`damient_govee-toolkit/docs/lan-supported-devices.json:87`, `:267`).
3. **Same cloud capability set.** Both fixtures list the same capabilities:
   - `lightScene`, `diyScene`, `snapshot`, `musicMode`, `segmentedColorRgb`, `segmentedBrightness`, `gradientToggle` and `dreamViewToggle` (`disforw_goveelife/tests/fixtures/device_responses/h8076_2025-10-16.json:8-266`; `disforw_goveelife/tests/fixtures/device_responses/h6076_2026-01-22.json:80-125`).
   - They differ only in the music list (§6.3) and the Kelvin range.

**What is not proven.** That the H8076 library also carries the same 101 *parameterised* scenes. Galorhallen keeps only the firmware scenes (`fetch_scene_library.py:164-171`). One `GET` with `sku=H8076` settles it (§12, step 1).

**Use `H8076`, not `H8076A`.** Galorhallen found no firmware scenes under `H8076A` (`model_scenes.json:353`; `Galorhallen_govee-local-api/SUPPORTED_DEVICES.md:274-275`).

### 2.2 Firmware scenes (confirmed, high)

| Scene | Code | Frame (hex) | `ptReal` base64 | H6076 cloud `id` / `paramId` | Catalogue line |
|---|---|---|---|---|---|
| Night Light | 2 | `33 05 04 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 30` | `MwUEAgAAAAAAAAAAAAAAAAAAADA=` | 1245 / 1320 | `:15` |
| Rainbow | 22 | `33 05 04 16 00 … 00 24` | `MwUEFgAAAAAAAAAAAAAAAAAAACQ=` | 1256 / 1331 | `:42` |
| Ripple | 35 | `33 05 04 23 00 … 00 11` | `MwUEIwAAAAAAAAAAAAAAAAAAABE=` | 1261 / 1336 | `:48` |
| Stacking | 36 | `33 05 04 24 00 … 00 16` | `MwUEJAAAAAAAAAAAAAAAAAAAABY=` | 1253 / 1328 | `:37` |
| Bouncing Ball | 38 | `33 05 04 26 00 … 00 14` | `MwUEJgAAAAAAAAAAAAAAAAAAABQ=` | 1254 / 1329 | `:38` |
| Bubble | 40 | `33 05 04 28 00 … 00 1a` | `MwUEKAAAAAAAAAAAAAAAAAAAABo=` | 1255 / 1330 | `:39` |
| Fireworks | 41 | `33 05 04 29 00 … 00 1b` | `MwUEKQAAAAAAAAAAAAAAAAAAABs=` | 1247 / 1322 | `:17` |
| Meteor | 50 | `33 05 04 32 00 … 00 00` | `MwUEMgAAAAAAAAAAAAAAAAAAAAA=` | 1257 / 1332 | `:44` |
| White Light | 99 | `33 05 04 63 00 … 00 51` | `MwUEYwAAAAAAAAAAAAAAAAAAAFE=` | 17289 / 27444 | `:23` |

"Catalogue line" means `teh-hippo_ha-govee-led-ble/custom_components/ha_govee_led_ble/scene_catalogues/H6076.json:<line>`.

**Notes on the list:**
- **The codes are confirmed for the H8076.** They are the set Galorhallen built from the H8076 library; `SUPPORTED_DEVICES.md:274` lists the same nine.
- **The frames are likely, not confirmed.** The frame form is universal (§3.1), but no source captured it from an H8076.
- **They are exactly the H6076's nine `sceneType 0` effects.** teh-hippo's catalogue has the same codes; my dump gives the histogram type 2: 101, type 0: 9.
- **The H6072 sibling corroborates code 2.** Its BLE Nightlight is the same frame, `3305040200…30` (`egold555_Govee-Reverse-Engineering/Products/H6072.md:38`).
- **"Rainbow" has two library variants.** A is firmware code 22; B is parameterised code 10188 (`…/scene_catalogues/H6076.json:42-43`).

### 2.3 Library scenes (likely, medium)

**The 101 parameterised scenes** come from `…/scene_catalogues/H6076.json:13-122`. All are `sceneType 2`.

**Categories.** Life 146, Funny 168, Natural 143, Emotion 147, Festival 278 and Art Styles 2126 (`H6076.json:4-11`). Counting all 110 effects: Natural 40, Life 19, Emotion 17, Festival 17, Funny 10, Art Styles 7.

**Shape of the parameters:**
- **Size:** 28–196 bytes, median 85.
- **Layers:** 1–5 (17, 34, 30, 11 and 9 scenes respectively).
- **`A3` frames:** 2–12.
- **Speed options:** 32 scenes carry `speedInfo` (§4.5).

**`cmdVersion` (62 scenes have 0, 39 have 1) is not sent to the lamp.**
- teh-hippo uses it only to hide scenes from models whose profile lists the versions they accept (`custom_components/ha_govee_led_ble/scenes.py:280-283`).
- The H6076 profile lists none: the field defaults to `None` (`const.py:770`), and the profile at `const.py:1383-1438` does not set it.
- So offer every scene.

**Where the full list is.** Appendix B and `h8076_scenes.json` have every scene. The JSON includes `paramBase64`, the H6076 cloud ids and the speed options.

### 2.4 Legacy codes (unknown, low)

| Name | Code | Where it appears | Notes |
|---|---|---|---|
| Leisure | 34 | Older H6076 dump, type 0, sceneId 1244 / paramId 1319 (`Beshelmek_govee_ble_lights/custom_components/govee-ble-lights/jsons/H6076.json:1`). Mavrrick entry 103 (`Mavrrick_Hubitat-by-Mavrrick/Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json:59-61`). | Absent from the current library and from set `c7c91e18`. The current "Leisure" is parameterised code 13506. Code 34 is still a firmware scene of the H6072/H8072 set (`model_scenes.json:55`). |
| Spring | 10231 | Only in Mavrrick (`GoveeLanScenes_Basic_Lamp.json:44-45`): 7 `A3` frames plus play. | I rebuilt the parameter: 109 bytes, 3 layers. Re-encoding it reproduces Mavrrick's 8 frames byte for byte. |
| Summer | 10232 | Only in Mavrrick (`GoveeLanScenes_Basic_Lamp.json:48-49`). | Rebuilt the same way: 109 bytes, 4 layers. |

Govee removed these from the library. Hide them unless a hardware test shows they play (§12).

### 2.5 How stable the list is

**The older raw dump against the current snapshot:**
- **49 parameterised scenes are in both.** Their parameter, `sceneId`, `scenceParamId` and name are identical (`compare_h6076_sources.py`).
- **Added since:** 52 scenes (codes 10188 and 11057–15392), plus White Light 99.
- **Dropped:** Leisure 34.
- **No code changed meaning.**

**Mavrrick against the library:**
- 47 distinct parameterised codes overlap.
- 45 are byte-identical.
- 2 differ only in their speed bytes (§4.5).

**Names drift, so key every scene by code.**
- Code 2156 is "Forest" in both libraries and in two Mavrrick entries.
- It is "Ocean/Deep Sea" in Mavrrick entry 1 (`GoveeLanScenes_Basic_Lamp.json:4`).
- All three Mavrrick entries are byte-identical to my Forest frames.

### 2.6 `h8076_scenes.json`

**Format.** A JSON array; one object per scene, sorted by kind, then code. My script `build_h8076_scenes.py` generated it from the four sources. Re-run it after refreshing the reference clones.

| Field | Meaning |
|---|---|
| `name`, `code` | Govee's English name (variant letter appended when a scene has variants); the `u16` scene code. |
| `kind` | `firmware` (no parameter), `library` (H6076 library, parameterised) or `legacy` (§2.4). |
| `category`, `variant`, `sceneType`, `cmdVersion` | Copied from the library. |
| `paramBase64`, `paramBytes`, `layers`, `a3Frames` | The parameter, its size, its layer count, and the number of `A3` frames it needs. Absent for firmware scenes. |
| `frameHex`, `frameBase64` | The single play frame. Firmware scenes only. |
| `speedConfig`, `speedConfigSource` | `speedInfo.config` parsed (§4.5). Present only where the older dump has it for the *same* parameter. |
| `h6076SceneId`, `h6076ParamId` | The H6076 library's `sceneId` / `scenceParamId`, i.e. the cloud `lightScene` value (§3.3). For the H8076, read the real ids from `/device/scenes` or the H8076 library. |
| `source` | Repo-relative `path:line` of the data. |
| `h8076` | `confirmed`, `likely` or `unknown`. |
| `confidence` | `high`, `medium` or `low`. |
| `notes` | Provenance and cross-checks. |

---

## 3. Playing scenes

### 3.1 (a) A firmware scene: one frame (codes confirmed; frame likely, high)

```
33 05 04 <code lo> <code hi> 00 00 00 00 00 00 00 00 00 00 00 00 00 00 <xor of bytes 0-18>
```

**Rules:**
- **The code is a `u16`, little-endian.** Sources: `wez_govee2mqtt/src/ble.rs:410-412`; `Galorhallen_govee-local-api/src/govee_local_api/message.py:173`; `teh-hippo_ha-govee-led-ble/custom_components/ha_govee_led_ble/protocol_effect_bodies.py:600-610` (`code`, then a `scene_type` byte).
- **Byte 5 is `00`.** teh-hippo's H617A grammar, which its H6076 profile uses (`const.py:1387`), defaults `scene_type` to 0 (`protocol_effect_bodies.py:548-555`, `:571-572`).
- **No upload is needed.** "A scene with empty parameters is stored on the device. The last frame alone plays it" (`damient_govee-toolkit/docs/protocol/ble.md:620-621`). Galorhallen: "Firmware scenes: the only type whose codes play without a parameter blob" (`fetch_scene_library.py:58`).
- **Verified over LAN on another lamp.** damient: "Two stored scenes played from the code frame alone, code 0 included" on an H61A0 (`damient_govee-toolkit/devices/H61A0.yaml:530-531`).

**LAN datagram** (UDP to `<lamp-ip>:4003`; envelope from `wez_govee2mqtt/src/lan_api.rs:188-195` and `Galorhallen…/message.py:103-115`):

```json
{"msg":{"cmd":"ptReal","data":{"command":["MwUEAgAAAAAAAAAAAAAAAAAAADA="]}}}
```

**Two encoders to avoid:**
- **Galorhallen's `SceneMessages` sends one code byte** (`message.py:144-151`). It only works below 256; its own generator skips larger codes (`fetch_scene_library.py:250`).
- **wez's LAN path sends a stray frame before firmware scenes.** It encodes the empty parameter anyway and emits `a3 ff 01 01 02 00…` before the play frame (`wez…/src/ble.rs:377-399`, reached from `wez…/src/lan_api.rs:263-277`). Send the play frame alone.

### 3.2 (b) A parameterised scene: upload the parameter, then the code (likely, high for the format)

```
frame 0     A3 00 01 <N> <type> <param[0..13]>      header: 14 parameter bytes
frame i     A3 <i> <next 17 parameter bytes>        i = 01, 02, …
frame N-1   A3 FF <last ≤17 bytes, zero-padded>     closing frame (carries data)
then        33 05 04 <code lo> <code hi> 00 …       play frame (not counted in N)
```

**Rules for building the frames:**
1. **The closing frame carries the last piece**; index `FF` is not an empty end marker. Every piece is zero-padded to 17 bytes before the XOR. Sources: `damient…/docs/protocol/ble.md:453-489`; `teh-hippo…/custom_components/ha_govee_led_ble/transport.py:12`, `:120-133`; `wez…/src/ble.rs:377-404`.
2. **`N` counts every `A3` frame**, the header and the closing frame included: `N = max(2, ceil((len + 3) / 17))`.
   - damient: "`2` where the body fits the header and the closing frame, and one more per data frame after that" (`ble.md:482-484`).
   - wez back-patches `data[3] = num_lines + 1` (`ble.rs:399`).
   - teh-hippo's header schema requires `linecount ≥ 2` (`tools/ble/kaitai/govee_common.ksy:8-15`).
3. **Byte 2 is always `01`** (`damient…/ble.md:482`).
4. **Byte 4 is the library `sceneType`.** "The library's types 1 and 2 go out as the command types `0x01` and `0x02`" (`damient…/ble.md:613-616`; `teh-hippo…/native_scenes.py:95-108`). Every H6076 library scene is type 2, so the hard-coded `02` used by wez, Galorhallen and Beshelmek makes no difference here (`wez…/src/ble.rs:380`; `Galorhallen…/message.py:181`).
5. **Then send `33 05 04 <code u16le> 00`.** "The transfer plays the scene. The last frame sets the code that the device reports back" (`damient…/ble.md:617-619`). Send it anyway, so a BLE `aa 05` read reports the right code.
6. **Apply per-SKU overrides.** If an entry in `specialEffect[]` lists the SKU in `supportSku`, use its parameter, code, type and `paramId` instead (§4.3). None of the floor-lamp dumps has a single `specialEffect` entry (my `special_effects.py`). Implement the rule anyway, keyed on `"H8076"`.
7. **Apply the speed option first** (§4.5).

**Worked example 1: "Study", code 2461, 28 bytes, 1 layer** (`…/scene_catalogues/H6076.json:19`):

```
parameter  01 1a 00 00 00 01 00 01 ff ff 01 00 32 32 02 00 32 01 ff ba 1a 00 00 00 00 00 00 00
           (base64 ARoAAAABAAH//wEAMjICADIB/7oaAAAAAAAAAA==)
N = max(2, ceil(31/17)) = 2

a3 00 01 02 02 01 1a 00 00 00 01 00 01 ff ff 01 00 32 32 b8   owABAgIBGgAAAAEAAf//AQAyMrg=
a3 ff 02 00 32 01 ff ba 1a 00 00 00 00 00 00 00 00 00 00 32   o/8CADIB/7oaAAAAAAAAAAAAADI=
33 05 04 9d 09 00 00 00 00 00 00 00 00 00 00 00 00 00 00 a6   MwUEnQkAAAAAAAAAAAAAAAAAAKY=
```

```json
{"msg":{"cmd":"ptReal","data":{"command":["owABAgIBGgAAAAEAAf//AQAyMrg=","o/8CADIB/7oaAAAAAAAAAAAAADI=","MwUEnQkAAAAAAAAAAAAAAAAAAKY="]}}}
```

**Worked example 2: "Forest", code 2156, 88 bytes, 3 layers** (`…/scene_catalogues/H6076.json:51`):

- `N = 6`.
- These 7 frames are identical to all three Mavrrick entries for code 2156 (`GoveeLanScenes_Basic_Lamp.json:5`, `:25`, `:161`).
- They are also identical to `packets.md` §8.3.

```
a3 00 01 06 02 03 1a 00 00 00 01 00 01 ff 00 00 80 14 14 c0   owABBgIDGgAAAAEAAf8AAIAUFMA=
a3 01 00 80 14 01 00 ff 00 00 00 80 00 00 80 00 1d 00 00 d5   owEAgBQBAP8AAACAAACAAB0AANU=
a3 02 00 01 02 01 ff 00 00 80 14 14 00 db 64 02 ff ff 00 61   owIAAQIB/wAAgBQUANtkAv//AGE=
a3 03 00 ff 00 00 00 80 00 00 80 00 1d 00 00 00 01 02 01 40   owMA/wAAAIAAAIAAHQAAAAECAUA=
a3 04 ff 00 02 80 14 14 00 db 64 02 00 ff 00 ff ff 00 00 98   owT/AAKAFBQA22QCAP8A//8AAJg=
a3 ff 00 80 00 00 80 00 00 00 00 00 00 00 00 00 00 00 00 5c   o/8AgAAAgAAAAAAAAAAAAAAAAFw=
33 05 04 6c 08 00 00 00 00 00 00 00 00 00 00 00 00 00 00 56   MwUEbAgAAAAAAAAAAAAAAAAAAFY=
```

**The Govee app sends exactly this shape.** Its Tap-to-Run rule for an H6072 "Sunrise" stores:
- `cmdVal` `{"scenesCode": 2099, "scenceId": 1606, "scenesStr": "Sunrise", "scenceParamId": 1681}`;
- an `iotMsg` whose `ptReal` command array is 8 `A3` frames, then `MwUEMwgAAAAAAAAAAAAAAAAAAAk=`, which is `33 05 04 33 08`, i.e. 2099 (`wez…/test-data/undoc-one-click.json:63-67`).

My encoder rebuilds all 9 frames from library effect 1681 (`govee_scene_codec.py`: "ALL CHECKS PASSED"). The BLE side of the same rule (`blueMsg`) splits them into `bleCmd` (the `A3` frames), `modeCmd` (the play frame) and `switchCmd` (`33 01 01`, power on) (`:63`).

**Datagram rules over LAN** (see `lan.md` §4.6.3):
- **Keep one upload and its play frame in one datagram.** "a chunked transfer of ble.md 6 goes in one datagram, the frame that plays it included" (`damient…/docs/protocol/lan.md:364-367`).
- **The lamp answers nothing over LAN** (`:369-370`).
- **12 frames per datagram is the verified maximum.** damient played six type-2 scenes of 34–175 parameter bytes over LAN, "up to 12 frames in one datagram", and codes up to 16182 (`damient_govee-toolkit/devices/H61A0.yaml:526-529`).
- **Only New Years exceeds it.** In the H8076 list only New Years (13545, 196 bytes) needs 13 frames. Test it (§12) before offering it.

**Edge cases where sources disagree:**
- **A parameter of 14 bytes or less.**
  - wez and Galorhallen send a single frame `a3 ff 01 01 02 …` (`wez…/src/ble.rs:380-399`; `Galorhallen…/message.py:181-192`).
  - teh-hippo, Beshelmek and damient send a header plus an empty `a3 ff` frame (`teh-hippo…/transport.py:124`, `:132`; `damient…/ble.md:482-484`).
  - **Use the second form.** It has three sources, and teh-hippo's schema requires two lines.
  - The case never arises for library scenes, whose minimum is 28 bytes. It does for small DIY bodies (§7.3).
- **Beshelmek's BLE player only plays `specialEffect[]` entries.** It builds its effect list from them alone (`Beshelmek…/custom_components/govee-ble-lights/light.py:221-238`) and never sends `33 05 04` (`:285-303`). The floor-lamp libraries have no such entries, so Beshelmek offers no H6076 scenes at all. Do not use it as a reference for playing scenes.

### 3.3 (c) The cloud `lightScene` (format confirmed; likely for the H8076, medium)

**List the scenes** (Platform API, the user's API key):

```http
POST https://openapi.api.govee.com/router/api/v1/device/scenes
Govee-API-Key: <user's key>
Content-Type: application/json

{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id from /user/devices>"}}
```

**The answer.** This shape is from a real H6072 answer (`wez_govee2mqtt/test-data/scenes.json:1-27`); the H8076's own values are not known yet:

```json
{"requestId":"uuid","msg":"success","code":200,
 "payload":{"sku":"H6072","device":"AA:BB:CC:DD:EE:AA:BB:FF","capabilities":[
  {"type":"devices.capabilities.dynamic_scene","instance":"lightScene",
   "parameters":{"dataType":"ENUM","options":[
     {"name":"Sunrise","value":{"paramId":1681,"id":1606}}]}}]}}
```

**Play one:**

```http
POST https://openapi.api.govee.com/router/api/v1/device/control
Govee-API-Key: <user's key>
Content-Type: application/json

{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>",
 "capability":{"type":"devices.capabilities.dynamic_scene","instance":"lightScene",
               "value":{"id":1242,"paramId":1317}}}}
```

Here 1242 / 1317 is "Movie" in the H6076 library. Send the value object exactly as `/device/scenes` returned it.

**Sources for both requests:**
- `lasswellt_govee-homeassistant/docs/govee-protocol-reference.md:529-601`, the H601F list and control examples;
- `wez_govee2mqtt/src/platform_api.rs:100-127` (control) and `:188-226` (scenes);
- `wez…/src/platform_api.rs:347-358`, which sends the option's value unchanged;
- `disforw_goveelife/custom_components/goveelife/light.py:466-471`;
- `Beshelmek…/custom_components/govee-ble-lights/govee_api.py:107-120`.

**The cloud ids are the library ids. Confirmed for the H6072, likely for the H8076.**
- **65 of 65 options matched.** My `crosscheck_platform_vs_library.py` matched every option of the real H6072 answer, with the same name, to a (`sceneId`, `scenceParamId`) pair in the H6072 library (`wez…/test-data/scenes.json` against `wez…/test-data/light-effect-library-h6072.json`).
- **The Govee app's own rule agrees.** It stores the same pair for Sunrise, `scenceId` 1606 / `scenceParamId` 1681 (`undoc-one-click.json:65`; `scenes.json:23-26`).
- **So Lamp Studio can play any library scene through the cloud** with `{"id": sceneId, "paramId": scenceParamId}`, even one that `/device/scenes` omits.
- **wez does exactly that.** It builds options from the library "to workaround a bug where Govee aren't returning the full list of scenes via their supported platform API" (`wez…/src/undoc_api.rs:383-412`), and merges them into its scene list (`wez…/src/platform_api.rs:227-262`).
- **Scenes with two variants are unverified.** For Rainbow and Karst Cave I expect `{id: sceneId, paramId: <that variant's scenceParamId>}`, but no source shows how the cloud lists them.

**Limits and caveats:**
- **Rate limits.**
  - Per account: 10 000 requests a day (`damient…/docs/protocol/cloud.md:101`; `lasswellt…/govee-protocol-reference.md:149`).
  - Per device: 10 requests a minute (`damient…/cloud.md:102`).
  - lasswellt instead says 100 a minute per account, "reported in the response headers" (`govee-protocol-reference.md:148`). damient, probing live, found "Quota headers returned: none" (`cloud.md:103-106`). Budget for the stricter figure.
- **No readback.** The state endpoint returns `""` for `lightScene` (`lasswellt…/govee-protocol-reference.md:405-416`).
- **"success" is not proof.** A `success` answer is "not evidence the device acted" (`:5197`).
- **The value is an object, not an integer.** `Fefedu973_govee-control-center/server/cloud.js:224-235` sends `lightScene` as an integer. That disagrees with the real answer above and with lasswellt (`govee-protocol-reference.md:210-218`). **Trust the object form.**

### 3.4 Which path to use

| Path | Needs | Pros | Cons | H8076 |
|---|---|---|---|---|
| LAN `ptReal` (UDP 4003) | LAN control on; lamp and phone on one subnet (`lan.md`) | Instant; no account; every scene, plus custom ones | No acknowledgement, no readback | likely: Govee's LAN list includes the H8076, but nobody has verified it (`damient…/docs/lan-supported-devices.md:310`) |
| Cloud `lightScene` | User's API key | Works away from home; Govee picks the frames | Rate limits; seconds of latency; no readback; no custom scenes | likely |
| AWS IoT `ptReal` | Govee account login and IoT credentials | Same envelope as LAN (`homebridge-plugins_homebridge-govee/lib/utils/command-builder.js:490-503`; the app's own capture, `undoc-one-click.json:67`) | Account credentials | likely; out of scope here |

**Recommendation.** Use LAN for everything, and fall back to cloud `lightScene` for library scenes when the lamp cannot be reached on the LAN.

---

## 4. The scene-library endpoint

### 4.1 Request (confirmed, high)

```http
GET https://app2.govee.com/appsku/v1/light-effect-libraries?sku=H8076
AppVersion: 7.6.20
```

**No login.** The request carries no `Authorization`, no `Govee-API-Key` and no cookie: "No account and no API key. The request carries neither" (`damient…/docs/protocol/cloud.md:188-190`). The same bare request is used by:
- `damient…/packages/rust/src/scenes/fetch.rs:5-8`, `:28-31`;
- `teh-hippo…/tools/ble/refresh_scene_catalogues.py:33-34`, `:74-81`;
- `Mavrrick…/Govee/v2/Mavrrick.GoveeIntegrationv2.groovy:788-799`;
- `wez…/src/undoc_api.rs:348-381`;
- `Galorhallen…/scripts/fetch_scene_library.py:45-49`, `:70-86`.

**`AppVersion` is required:**
- "Without an AppVersion header the endpoint answers with an empty library" (`Galorhallen…/fetch_scene_library.py:46`).
- "Without it, the answer is an empty list. The values `5.6.01`, `7.0.0` and `7.6.20` gave the same answer" (`damient…/cloud.md:191-192`; dated 2026-11-25 at `fetch.rs:6-8`).

**Values in use:**

| Value | Where |
|---|---|
| `6.5.02` | Galorhallen `:48`; wez `undoc_api.rs:19` |
| `7.3.30` | lasswellt `govee-protocol-reference.md:1175` |
| `7.6.20` | damient `fetch.rs:8` |
| `9999999` | teh-hippo `refresh_scene_catalogues.py:34`; Mavrrick `:796` (as `appVersion`) |

HTTP header names are case-insensitive. **Send a realistic current version, such as `7.6.20`.**

**`User-Agent` is optional:**
- Galorhallen and wez send `GoveeHome/…` strings (`fetch_scene_library.py:49`; `undoc_api.rs:55-58`);
- damient sends its own (`fetch.rs:25`);
- teh-hippo and Mavrrick set none.

**SKU.** The query takes the cloud SKU, `H8076`. Galorhallen's data shows the endpoint answers for `sku=H8076` and gives no firmware scenes for `H8076A` (§2.1).

**Errors:**
- Galorhallen treats `status != 200` in the body as a failure (`fetch_scene_library.py:77-78`).
- damient treats an empty scene list as a failure (`fetch.rs:39-43`, "the answer lists no scene for this model").

### 4.2 Response (confirmed, high)

A real H6076 answer: the first scene of `Beshelmek…/jsons/H6076.json:1`, with the parameter and icon URLs shortened:

```json
{
  "message": "success",
  "status": 200,
  "data": {
    "categories": [
      {
        "categoryId": 146,
        "categoryName": "Life",
        "scenes": [
          {
            "sceneId": 1242,
            "iconUrls": ["https://d1f2504ijhdyjw.cloudfront.net/img/…movie%403x.png",
                         "https://d1f2504ijhdyjw.cloudfront.net/img/…movie_press%403x.png",
                         "https://d1f2504ijhdyjw.cloudfront.net/img/…movie_dark%403x.png"],
            "sceneName": "Movie",
            "analyticName": "Movie",
            "sceneType": 2,
            "sceneCode": 0,
            "scenceCategoryId": 0,
            "popUpPrompt": 0,
            "scenesHint": "",
            "rule": {"maxSoftVersion": "", "minSoftVersion": "", "maxHardVersion": "", "minHardVersion": "",
                     "maxWifiSoftVersion": "", "minWifiSoftVersion": "", "maxWifiHardVersion": "", "minWifiHardVersion": ""},
            "lightEffects": [
              {
                "scenceParamId": 1317,
                "scenceName": "",
                "scenceParam": "AiAAAAABAAH//wCAFBQA4RQD…",
                "sceneCode": 2143,
                "specialEffect": [],
                "cmdVersion": 0,
                "sceneType": 2,
                "diyEffectCode": [],
                "diyEffectStr": "",
                "rules": [],
                "speedInfo": {"config": "", "speedIndex": 0, "supSpeed": false}
              }
            ],
            "voiceUrl": ""
          }
        ]
      }
    ],
    "supportSpeed": 1
  }
}
```

**Schema drift.** Newer answers also carry `createTime` (a `u64`) on each scene (`wez…/test-data/light-effect-library-h6072.json`; struct at `wez…/src/undoc_api.rs:537-553`). wez's structs reject unknown fields in debug builds (`:509-511`). **Parse leniently.**

**Size.** The older H6076 answer is 68 KB; the H6072 one is 122 KB.

### 4.3 What each field means

| Field | Level | Meaning | Source |
|---|---|---|---|
| `categoryId`, `categoryName` | category | UI grouping | dumps |
| `sceneId` | scene | the cloud `lightScene` `id` | §3.3 cross-check |
| `sceneName`, `analyticName`, `iconUrls`, `voiceUrl`, `popUpPrompt`, `scenesHint` | scene | UI only | dumps |
| `sceneType` | scene and effect | 0 = firmware; 1 and 2 = `A3` command type; others, such as 5, use other carriers | `damient…/ble.md:613-616`; `teh-hippo…/native_scenes.py:103-108` |
| `sceneCode` (scene level) | scene | always 0 in real dumps | my scan; "The usable sceneCode lives on each scene's lightEffects" (`Galorhallen…/fetch_scene_library.py:93-95`) |
| `rule` | scene | minimum and maximum firmware, hardware and Wi-Fi versions; all empty in both floor-lamp dumps | `wez…/undoc_api.rs:547-548`; my scan |
| `lightEffects[]` | scene | one entry per variant | |
| `scenceParamId` | effect | the cloud `lightScene` `paramId` | §3.3 |
| `scenceName` | effect | variant letter ("A", "B") when a scene has several | `Galorhallen…/fetch_scene_library.py:96-101` |
| `scenceParam` | effect | base64 parameter; empty means a firmware scene | `damient…/cloud.md:196-198` |
| `sceneCode` | effect | the `u16` code for `33 05 04` | |
| `cmdVersion` | effect | body version; never sent to the lamp (§2.3) | `teh-hippo…/scenes.py:280-283` |
| `specialEffect[]` | effect | per-SKU override `{supportSku[], scenceParam, sceneCode, sceneType, cmdVersion, scenceParamId}` | `teh-hippo…/refresh_scene_catalogues.py:84-106` |
| `diyEffectCode`, `diyEffectStr`, `rules` | effect | empty for floor lamps. teh-hippo requires `diyEffectCode == [797]` for per-layer speed on native-DIY scenes, which do not apply here | `refresh_scene_catalogues.py:158-159`; my scan |
| `speedInfo` | effect | speed slider definition (§4.5) | |
| `supportSpeed` | data | 1 in both floor-lamp dumps | |

**How to resolve `specialEffect`** (teh-hippo `refresh_scene_catalogues.py:84-106`; the same rule at `damient…/cloud.md:199-200`):

```
special = first entry of effect.specialEffect whose supportSku contains the SKU
if special:
    cmdVersion    = special.cmdVersion or 0
    sceneCode     = special.sceneCode      if special.sceneCode > 0
    scenceParam   = special.scenceParam    if special.scenceParam
    scenceParamId = special.scenceParamId  if special.scenceParamId != 0
    sceneType     = special.sceneType      if special.sceneCode > 0 or (special.sceneType > 0 and special.scenceParam)
```

### 4.4 Calling it from the phone

- **React Native's `fetch` on iOS is not a browser.** CORS does not apply and custom headers are allowed. The endpoint is HTTPS, so App Transport Security accepts it.
- **No user data leaves the phone.** The request carries only the SKU and a version string. That fits the project's privacy rule.
- **Cache it, with the bundled JSON as fallback.**
  - wez caches it for one day soft, one week hard (`wez…/src/undoc_api.rs:351-358`).
  - teh-hippo's CI re-fetches weekly (`teh-hippo…/.github/workflows/scene-catalogues.yml:4-5`).
  - Ship `h8076_scenes.json`, refresh in the background at most daily, and keep the last good answer.
- **Validate before swapping in a new answer.** Require `status` 200 and a non-empty `categories`, and check that every parameter decodes as layered records (§5). My decoder does this for all 101.
- **The endpoint is undocumented.** It can change or start to require authentication. The bundled list keeps the app working if it does. There is no published rate limit; lasswellt calls the `app2` API limits "Undocumented, but appears generous" (`govee-protocol-reference.md:1211-1214`).

### 4.5 Scene speed (`speedInfo`) (likely, medium)

**What the config holds.** When `speedInfo.supSpeed` is true, `config` is a JSON string: a list of pages. Each page is:
- `page`: a layer index;
- `defaultIndex`;
- arrays `moveIn[]`, `moveAll[]` and `color[]`;
- `bright: [{brightPage: <brightness block index, as a string or a number>, brightValue: []}]`.

Each array has one value per slider position. Real arrays have 3, 4 or 5 positions, and in all 95 of them the values rise with the position (my scan).

**Applying position `k`** sets, in layer `page` (`teh-hippo…/tests/test_scenes.py:288-325`; `teh-hippo…/tools/ble/refresh_scene_catalogues.py:215-262`):

| Config array | Byte rewritten |
|---|---|
| `moveIn[k]` | the selected-area movement speed |
| `moveAll[k]` | the overall movement speed |
| `color[k]` | the colour speed |
| `brightValue[k]` | the speed of brightness block `brightPage` |

**Verified on real data:**
- **Fight.** Its config is `moveIn [239, 247, 252, 254]` on layers 0 and 1, `defaultIndex` 3. The library parameter stores 239, position 0, at offsets 26 and 56. Mavrrick's Fight frames carry 254 there. With position 3 applied, my rebuild equals Mavrrick's frames exactly (`apply_speed.py`).
- **Wave.** Mavrrick's frames equal the library parameter with position 0 applied, at offsets 29, 62 and 95.
- **The two "differing" Mavrrick scenes are therefore speed settings, not version drift.**
- **In the other 31 speed scenes**, the stored parameter already holds the `defaultIndex` values (`check_speed_defaults.py`).

**Worked example: "Tunnel" (2144).** Config:

```
[{"color":[244,244,244,252,252],"page":0,"defaultIndex":3,"bright":[{"brightPage":"0","brightValue":[249,249,249,255,255]}]},
 {"moveIn":[234,242,247,252,255],"page":1,"defaultIndex":3}]
```

Offsets in the 85-byte parameter:

| Field | Offset | Stored value |
|---|---|---|
| Layer 0 brightness block 0 speed | 11 | 255 |
| Layer 0 colour speed | 15 | 252 |
| Layer 1 selected-area movement speed | 80 | 252 |

Position 0 writes 249 at offset 11, 244 at offset 15 and 234 at offset 80.

**Where the speed data comes from.** teh-hippo rewrites speed fields only for the SKUs in its list (`refresh_scene_catalogues.py:38-69`). The H6076 is not on it, so teh-hippo's H6076 catalogue has no speed data. The 32 configs in `h8076_scenes.json` come from the older raw dump. They are attached only where that dump's parameter is identical.

**Recommendation.** Always apply `defaultIndex` before uploading; this fixes Fight. Offer a 3–5 step speed control.

### 4.6 Where sources disagree about the endpoint

- **lasswellt's sample answer is schematic.** It puts `sceneCode` 10191 and `sceneType` 1 at the scene level with made-up ids (`govee-protocol-reference.md:1171-1208`). Every real dump has `sceneCode` 0 at the scene level and the code on each effect. **Trust the real dumps** (wez, Beshelmek, teh-hippo).
- **Which `AppVersion` to send.** Values from 5.6.01 to 9999999 all work in the sources. damient saw no difference between three of them. Nothing shows a version-gated scene. **Low risk.**

---

## 5. The scene parameter format, for AI-generated programs (likely, medium)

### 5.1 Layout

**A parameter is a list of layers.** The format is from teh-hippo's Kaitai specs:
- `tools/ble/kaitai/scene_body.ksy:8-38`;
- `tools/ble/kaitai/workshop_body.ksy:8-30`;
- `tools/ble/kaitai/govee_shared.ksy:85-129` (`brightness_block`, `movement`), `:130-207` (`effect_layer`) and `:266-283` (enums).

**Validation.** I wrote my own decoder from this layout (`decode_scene_params.py`). It decodes **all 101** H6076 library parameters with zero leftover bytes. Each record ends exactly at its length byte, and the parameter ends at the last record.

```
num_layers                      u8
repeat num_layers:
  len                           u8   length of the layer body that follows
  applied_area                  u8   high nibble: width in tenths (0 = full width), low nibble: start in tenths
  select_type                   u8   0 segment, 1 ICs continuously, 2 ICs randomly, 3 custom segment
  select_p1, select_p2          u8×2 types 0/1: quantity = p1<<8 | p2; type 2: random max, min; type 3: piece ICs, gap ICs
  layer_flags                   u8   high nibble brightness algorithm (0..2), low nibble brightness type (0..3); bit 1 = gradient
  n_brightness                  u8
  repeat n_brightness:          u8×6 scope_start, scope_end, order, speed, brightest_retention, darkest_retention
                                     order: 0 bright→dark, 1 bright→dark→bright, 2 dark→bright, 3 dark→bright→dark
  direction_distribution        u8   bit 7 = backwards; low nibble = distribution method; bits 4-6 = extensions
  colour_speed                  u8
  colour_retention              u8
  n_palette                     u8
  palette                       n_palette × (R, G, B)
  selected_area_movement        u8×3 packed (bit 4 enabled, bit 2 enter/exit, bits 0-1 direction), interval, speed
  overall_movement              u8×3 same layout
  priority                      u8
  (excess bytes up to len)           none in the H6076 library
```

teh-hippo's `colour_distribution` enum (0 all, 1 individual, 2 groups, 3 gradient groups; `govee_shared.ksy:269-273`) probably names the distribution method. Its spec does not tie the two together explicitly.

### 5.2 Decoded examples

**"Study" (2461), one layer:**

| Field | Value |
|---|---|
| Area | full width, start 0 |
| Selection | segment, quantity 1 |
| Brightness | one block, scope `ff`–`ff`, order bright→dark→bright, speed 0, retention 50/50 |
| Distribution | `02` |
| Colour speed, retention | 0, 50 |
| Palette | `ffba1a` (warm amber) |
| Movement | off |

A static warm tone.

**"Movie" (2143), two layers:**
- **Layer 0:** blue `0000ff`, `0692fe` and `8b00ff` cycling, with colour speed `e1`.
- **Layer 1:** ICs picked at random, 1 to 10 at a time; palette `ff06fe`, `ff7f00`, `ffff00`; selected-area movement enabled at speed `f8`.

Both decodes are printed in full by `decode_scene_params.py <catalogue> 2143 2461`.

### 5.3 Making a custom effect

**How teh-hippo does it on the H6076:**
- It encodes a user-built layered effect with the same layer records, as an A3 type `0x02` "Workshop" body (`teh-hippo…/layered_scene_decoder.py:220-227`; `workshop_body.ksy:8-30`).
- It plays the effect as **scene** code `advanced_diy_selector` = 402 (`const.py:1421`; `effect_compiler.py:1024-1043`, `build_scene_activation(model, selector, 0)` at `:1043`).
- For the H6076 it waits for the BLE upload acknowledgement (`diy_requires_upload_ack`, `const.py:1422`). LAN gives none.

**Worked example.** A safe first test, constructed and not captured: "Study" with its colour changed from `ffba1a` to `ff4000`.

```
parameter  01 1a 00 00 00 01 00 01 ff ff 01 00 32 32 02 00 32 01 ff 40 00 00 00 00 00 00 00 00
           (base64 ARoAAAABAAH//wEAMjICADIB/0AAAAAAAAAAAA==)

a3 00 01 02 02 01 1a 00 00 00 01 00 01 ff ff 01 00 32 32 b8   owABAgIBGgAAAAEAAf//AQAyMrg=
a3 ff 02 00 32 01 ff 40 00 00 00 00 00 00 00 00 00 00 00 d2   o/8CADIB/0AAAAAAAAAAAAAAANI=
33 05 04 92 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 a1   MwUEkgEAAAAAAAAAAAAAAAAAAKE=
```

**Advice for the AI-program generator:**
1. **Start from a decoded library layer that looks right.** Change only palette, speeds, retention and movement.
2. **Keep within what the library itself uses.**
   - 1–5 layers.
   - At most 196 bytes, i.e. 12 `A3` frames, so that upload plus play frame fit 12–13 frames.
   - Every length byte must equal the body that follows.
3. **Play it with `33 05 04 92 01`,** following teh-hippo. "The transfer plays the scene" (`damient…/ble.md:617`), so the code mostly sets what a BLE read reports.

### 5.4 Limits and risks

- **Field meanings rest on one project's reverse engineering.** teh-hippo marks `scene_body.ksy` "decode-only" (`:3`). The encoder path is `workshop_body.ksy`.
- **No source shows a malformed body failing safely.** Generate only well-formed records, and test new templates on the lamp before the AI may use them.
- **The H6076 has 7 segments and 14 ICs** in teh-hippo's profile (`const.py:1411-1412`), and selections address those. The H8076 segment count is in `packets.md` §1.3.

---

## 6. Music

### 6.1 The cloud `musicMode` (capability confirmed; effect on the lamp likely, medium)

**H8076 fields** (`disforw_goveelife/tests/fixtures/device_responses/h8076_2025-10-16.json:153-228`):

| Field | Required | Values |
|---|---|---|
| `musicMode` | yes | Energic 1, Rhythm 2, Bounce 3, Hopping 4, Strike 5, Vibrate 6 (`:162-187`) |
| `sensitivity` | yes | 0–100 % (`:190-200`) |
| `autoColor` | no | 1 on, 0 off (`:202-215`) |
| `rgb` | no | 0–16777215 (`:216-225`) |

**Automatic colours:**

```http
POST https://openapi.api.govee.com/router/api/v1/device/control
Govee-API-Key: <user's key>
Content-Type: application/json

{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>",
 "capability":{"type":"devices.capabilities.music_setting","instance":"musicMode",
               "value":{"musicMode":2,"sensitivity":60,"autoColor":1}}}}
```

**A fixed colour (red):**

```json
"value":{"musicMode":3,"sensitivity":60,"autoColor":0,"rgb":16711680}
```

**What other clients send:**
- wez sends `{"musicMode": <value>, "sensitivity": 100, "autoColor": 1}` (`wez…/src/platform_api.rs:334-344`).
- Fefedu973 sends all four fields, with `rgb` 0 when no colour is given (`Fefedu973…/server/cloud.js:266-281`).

**Caveats:**
- **A declared field may not be applied.** "Send each optional field and watch the device"; also, "This mode reads back no music state" (`damient…/docs/protocol/cloud.md:166-172`).
- **The enum numbers are per model.** They are list positions, not BLE bytes (`damient…/cloud.md:158-162`; `lasswellt…/custom_components/govee/api/ble_packet.py:128-130`). The H8076 counts from 1; the newer H6076 list counts from 0 (§6.3).
- **On some models the cloud does nothing useful.** On the H6022 and H612F, "an accepted `musicMode` reaches the light as a zeroed `33 05 01` frame", so lasswellt sends the app's own frame over `ptReal` instead (`lasswellt…/docs/govee-protocol-reference.md:4762`, `:5189`). **Unknown for the H8076**; test it.

### 6.2 The local frame `33 05 0f` (likely, medium-low)

```
33 05 0f <mode> <sensitivity 0x00..0x63> <settings, 14 bytes> <xor>
  Rhythm (04):   <dynamic: 1 Dynamic, 0 Calm> <fixed colour 0|1> [R G B] 00…
  other legacy:  <fixed colour 0|1> [R G B] 00…
```

**Sources:**
- `teh-hippo…/tools/ble/kaitai/speculative/h6076_music_write.ksy:24-108`. Mode bytes are at `:37-49` and the sensitivity range at `:56-58`.
- The builder `teh-hippo…/custom_components/ha_govee_led_ble/protocol_commands.py:974-999`: `root.sub = b"\x0f"` at `:980`, `settings.dynamic = int(not calm)` at `:992`.
- teh-hippo maps both the H6076 and the H6072 to this grammar (`music_protocol.py:83-84`, `:146-147`).

**Evidence level.** One unreviewed reporter on an H6076: hardware 3.05.00, software 1.04.05, V1 encrypted session (`h6076_music_write.ksy:9-12`). In addition, "Owners report that all twelve effects react on the lamp" when the reporter's own LAN integration replays the frames. That is second-hand, and it is plaintext LAN replay (`h6076_music_body.ksy:23-26`).

**Sensitivity.** The lamp byte runs 0–99; teh-hippo's maximum is 99 (`const.py:727`). Clamp the cloud's 0–100 to 99.

**Old firmware.** "Pre-1.02.00 firmware (legacy music mode) supports the 6 selector-only modes; Energetic is auto-colour only" (`music_semantics.py:1460-1462`). The H8076's six-mode list looks like that legacy screen, so **send Energic without a fixed colour.**

### 6.3 Mapping the H8076's cloud modes to bytes

**Why these pairings:**
- **The H8076 list matches the H6072's.** Energic 1 … Vibrate 6 (`h8076_2025-10-16.json:162-187`) is identical to the H6072's list (`wez…/test-data/list_devices_2.json:166-189`). The H6072 is the other floor lamp on the `0f` grammar.
- **The newer H6076 cloud list** is Energic 0, Dynamic 1, Calm 2, Bounce 3, Hopping 4, Strike 5, Vibrate 6, Skittles 7, Torch 8, CandyCrush 9, Fusion 10, Luminous 11, Separation 12 (`disforw…/h6076_2026-01-22.json:88-102`).
- **teh-hippo's H6076 list** is energetic, rhythm, bounce, hopping, beat, spray, skittles, torch, candy_crush, fusion, shiny, separation (`const.py:1367-1380`). Its first six are the legacy modes (`const.py:1427-1434`).
- **The two lists line up exactly.** Fold the cloud's Dynamic and Calm into rhythm, which has a Dynamic/Calm byte. Then every position matches, and 10 of the 12 names are equal. The pairs Strike = beat, Vibrate = spray and Luminous = shiny rest on position alone.

**Frames.** Sensitivity is `0x63` (99); the "fixed red" column is the auto frame with `01 ff 00 00` in the settings. All values were computed by `worked_examples.py` and agree with `packets.md` §9.3.

| Cloud (H8076 value) | H6076 mode | Byte | Auto colour | base64 | Fixed red | Confidence |
|---|---|---|---|---|---|---|
| Energic (1) | energetic | `00` | `33 05 0f 00 63 00 00 … 00 5a` | `MwUPAGMAAAAAAAAAAAAAAAAAAFo=` | `33 05 0f 00 63 01 ff 00 00 … 00 a4` (needs fw ≥ 1.02.00) | medium |
| Rhythm (2) | rhythm | `04` | Dynamic `33 05 0f 04 63 01 00 … 00 5f`; Calm `33 05 0f 04 63 00 00 … 00 5e` | `MwUPBGMBAAAAAAAAAAAAAAAAAF8=`; `MwUPBGMAAAAAAAAAAAAAAAAAAF4=` | `33 05 0f 04 63 01 01 ff 00 00 … 00 a1` | medium |
| Bounce (3) | bounce | `08` | `33 05 0f 08 63 00 00 … 00 52` | `MwUPCGMAAAAAAAAAAAAAAAAAAFI=` | `33 05 0f 08 63 01 ff 00 00 … 00 ac` | medium |
| Hopping (4) | hopping | `02` | `33 05 0f 02 63 00 00 … 00 58` | `MwUPAmMAAAAAAAAAAAAAAAAAAFg=` | `33 05 0f 02 63 01 ff 00 00 … 00 a6` | medium |
| Strike (5) | beat | `06` | `33 05 0f 06 63 00 00 … 00 5c` | `MwUPBmMAAAAAAAAAAAAAAAAAAFw=` | `33 05 0f 06 63 01 ff 00 00 … 00 a2` | low |
| Vibrate (6) | spray | `07` | `33 05 0f 07 63 00 00 … 00 5d` | `MwUPB2MAAAAAAAAAAAAAAAAAAF0=` | `33 05 0f 07 63 01 ff 00 00 … 00 a3` | low |

**More examples:**
- Bounce at sensitivity 50, automatic colours: `33 05 0f 08 32 00 … 00 03`, `MwUPCDIAAAAAAAAAAAAAAAAAAAM=`.
- Hopping at sensitivity 75, fixed `ff8c00`: `33 05 0f 02 4b 01 ff 8c 00 00 … 00 02`, `MwUPAksB/4wAAAAAAAAAAAAAAAI=`.

**Cloud fields to frame bytes:**
- `autoColor` 1 becomes `has_fixed_colour` 0.
- `autoColor` 0 with an `rgb` becomes `01 R G B`.
- The cloud has no field for Rhythm's Dynamic/Calm. Default to Dynamic (`01`); the H6076's newer cloud list exposes both.

### 6.4 The newer 12-effect firmware (unknown for the H8076)

**What it is.**
- teh-hippo: "Companion music modes need software 1.02.00+" (`const.py:1382`).
- They are resolved by firmware version and Pact in `_h6076_profile` (`const.py:5134-5149`).
- The companion effects (Skittles `4d`, Candy Crush `4e`, Fusion `4f`, Torch `50`, Shiny/Luminous `51`, Separation `32`) need an `A3` type `0x41` palette upload before the selector (`speculative/h6076_music_body.ksy:31-63`; `const.py:1440-1449`).

**Why it is unknown here.** The H8076 fixture lists only the six legacy modes, which suggests its firmware, as of 2025-10-16, has the legacy screen. If a firmware update makes the cloud list 13 options, use `packets.md` §9.4, which has the frames.

### 6.5 Disagreements

**Which sub-mode byte: `33 05 0f` or `33 05 13`?**
- `lan.md` §4.6.7 documents `33 05 13`, damient's LAN music family, verified on the H6022 and H61A0. It marks the H8076 mapping unknown.
- teh-hippo gives the H6076 and H6072 floor lamps `0f`.
- **Prefer `0f` for this lamp.** It is the only grammar tied to this lamp family. The `13` evidence comes from other families.
- **But test both.** damient found that on its families, sub-mode values "14, 17, 3 and 22 … are acknowledged with a success code and then played by nothing" (`damient…/docs/protocol/ble.md:282-285`, decimal values). A wrong sub-mode fails silently.

**Two "style" bytes with opposite polarity.** damient's `soft` byte (0 = sharp, 1 = fades; `ble.md:296-298`) and the H6076 Rhythm `dynamic` byte (1 = Dynamic, 0 = Calm) describe similar things but are not the same field. Do not mix them up.

### 6.6 Recommendation

1. **Ship cloud `musicMode` first.** It is documented for the H8076.
2. **Add LAN `33 05 0f` once the test in §12 passes.** It works without an API key or a network round-trip.
3. **Hide Energic's colour picker.**
4. **Show "Rhythm: Dynamic / Calm" as one toggle**, LAN only.

---

## 7. DIY

### 7.1 Three things called "DIY"

| What | Where it lives | How to play it | H8076 |
|---|---|---|---|
| A DIY the user built in the Govee app | The user's Govee account | Cloud `diyScene` with an integer value | likely, medium |
| A DIY body uploaded by Lamp Studio | The lamp's DIY slot (`A3` upload) | `33 05 0a <code u16le>` with code 24 or 800 | likely to unknown, low |
| A layered custom effect (§5) | The lamp's scene slot (`A3` type 2) | `33 05 04 92 01` (scene 402) | likely, low-medium |

### 7.2 Cloud: list and play the user's DIYs

**The H8076 has the capability.** The device list carries `diyScene` with `"options": []` (`h8076_2025-10-16.json:229-236`). The DIYs themselves come from a separate call.

**List them:**

```http
POST https://openapi.api.govee.com/router/api/v1/device/diy-scenes
Govee-API-Key: <user's key>
Content-Type: application/json

{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>"}}
```

A real answer (H601F, `lasswellt…/docs/govee-protocol-reference.md:603-641`):

```json
{"requestId":"diy-scenes-001","msg":"success","code":200,
 "payload":{"sku":"H601F","device":"03:9C:DC:06:75:4B:10:7C","capabilities":[
  {"type":"devices.capabilities.dynamic_scene","instance":"diyScene",
   "parameters":{"dataType":"ENUM","options":[{"name":"tj diy","value":21104832}]}}]}}
```

Other clients use the same call: `wez…/src/platform_api.rs:150-186`; `Fefedu973…/server/cloud.js:170-183`; `disforw…/custom_components/goveelife/utils.py:463-470`.

**Play one:**

```json
{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>",
 "capability":{"type":"devices.capabilities.dynamic_scene","instance":"diyScene","value":21104832}}}
```

Sources: `disforw…/goveelife/light.py:455-459`; `Fefedu973…/cloud.js:224-235`.

**The cloud value is an account id, not the lamp's code.** lasswellt sends `33 05 0A <4-byte LE cloud id>` over BLE. The lamp uses a 16-bit code. `packets.md` §10.1 rates that **unlikely**, and I agree: no capture backs it, and every other source uses a `u16`.

### 7.3 Local: DIYs Lamp Studio can make itself

All of these are from teh-hippo's H6076 profile and are not captured on an H8076.

**Flat DIY, one effect (likely, low).** An `A3` type `04` body, `<family> <variant> <speed 0–100> <3·n> <R G B>×n`, played with `33 05 0a 18 00` (code 24).
- Layout: `teh-hippo…/tools/ble/kaitai/diy_type04.ksy:8-49`; builder `protocol_effect_bodies.py:500-518`.
- Code 24: `effect_catalogue_families.py:14-15`; `effect_diy_codec.py:132-139`.

**Families listed for the H6076** (`effect_catalogue_families.py:612-640`), taken from "H6072 basic and mixed DIY lists" (`:627`):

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

The rate runs 1–100 and is the sensitivity for music. Palettes hold up to 8 colours.

**Worked example: breathe** (family 5, variant 1, speed 50, red/green/blue; identical to `packets.md` §10.2). The body is 13 bytes, so it is the header plus an empty `FF` frame:

```
a3 00 01 02 04 05 01 32 09 ff 00 00 00 ff 00 00 00 ff 00 64   owABAgQFATIJ/wAAAP8AAAD/AGQ=
a3 ff 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 5c   o/8AAAAAAAAAAAAAAAAAAAAAAFw=
33 05 0a 18 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 24   MwUKGAAAAAAAAAAAAAAAAAAAACQ=
```

**Worked example: fade** (family 0, variant 1, speed 30, orange `ff5000` / blue `0050ff`):

```
a3 00 01 02 04 00 01 1e 06 ff 50 00 00 50 ff 00 00 00 00 bd   owABAgQAAR4G/1AAAFD/AAAAAL0=
a3 ff 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 5c   o/8AAAAAAAAAAAAAAAAAAAAAAFw=
33 05 0a 18 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 24   MwUKGAAAAAAAAAAAAAAAAAAAACQ=
```

**Combo DIY (likely, low).** Family `FF`, then variant `00`, speed, palette length, palette, `2k`, and `k` (family, variant) pairs for 1–4 effects (`diy_type04.ksy:50-74`; `effect_commands.py:190-197`). Played with code 24.

**Painted DIY (unknown, low).** An `A3` type `03` body (`diy_type03.ksy`):
- `<effect> <speed> <brightness> <background RGB> <n_groups>`, then for each group `<n_idx> <fill RGB> <index…>`.
- The effect is one of: cycle `02`, clockwise `09`, counter-clockwise `0a`, twinkle `0f`, gradient `13`, breathe `14`.
- For the H6076, teh-hippo paints by physical IC and lists all six effects (`effect_catalogue_registry.py:974-981`).
- Played with code 800, `33 05 0a 20 03` (`effect_diy_codec.py:137-138`).
- No H6076 capture is cited.

**Layered effects (likely, low-medium).** See §5.3.

**Over LAN nothing is acknowledged.** teh-hippo waits for a BLE ack on the H6076 (`const.py:1422`); LAN sends none (`damient…/docs/protocol/lan.md:369-370`). Put each upload and its play frame in one datagram.

### 7.4 Getting the Govee app's DIYs (and snapshots) onto the LAN

**The Tap-to-Run export (likely mechanism, medium; H8076 unknown).** The Govee app stores every Tap-to-Run action with the exact `ptReal` frames it sends (`iotMsg`). Next to them it keeps a `cmdVal` naming what was chosen:

| `cmdVal` key | Meaning |
|---|---|
| `scenesStr` | a scene |
| `diyName` | a DIY |
| `snapshotName` | a snapshot |
| `startBri` | a sleep timer |

Sources: `Mavrrick…/Govee/v2/Mavrrick.GoveeIntegrationv2.groovy:550-561`, `:566-572`; `wez…/src/undoc_api.rs:640-672`.

**The endpoint:**

```http
GET https://app2.govee.com/bff-app/v1/exec-plat/home
Authorization: Bearer <account token>
appVersion: <version>   clientId: <id>   clientType: 1   iotVersion: 0   timestamp: <ms>   User-Agent: GoveeHome/…
```

Sources: `Mavrrick…:520-525`; `wez…/src/undoc_api.rs:430-445`; `lasswellt…/custom_components/govee/api/auth.py:227`.

**The token:**
- wez logs in at `community-api.govee.com/os/v1/login` (`undoc_api.rs:290-305`).
- Mavrrick uses the account login v2 with an emailed 2FA code: a verification request at `:1456-1459`, then `/account/rest/account/v2/login` with `code` at `:1478-1487`.

**Workflow:**
1. The user makes a Tap-to-Run in the Govee app containing "lamp: DIY X" or "lamp: snapshot Y".
2. Lamp Studio fetches `exec-plat/home`.
3. It finds the rule for the lamp and stores `iotMsg.msg.data.command`.
4. It replays that array as a LAN `ptReal` datagram.

Mavrrick does exactly this (`diyAdd(devSku, sceneName, command)` at `:605`).

**Costs and gaps:**
- It needs the user's Govee password and an emailed code, a real privacy and UX cost.
- The repos contain no captured DIY or snapshot rule, so the frame content is unverified.
- JimmyJammed's Frida capture of the phone app is the other route (`JimmyJammed_govee-lan-api-plus/docs/CAPTURE.md:1-9`). Its author marks it unverified on hardware (`docs/VALIDATION.md:7`).

**`groups-diys` (unknown).**

```http
GET https://app2.govee.com/appsku/v1/diys/groups-diys?sku=H8076&goodsType=<goodsType>&device=<device id>
Authorization: Bearer <token>
```

Sources: `lasswellt…/api/auth.py:228`, `:877-915`. lasswellt reads only DIY codes from the answer and accepts three possible shapes (`auth.py:448-480`), so the shape is unconfirmed. It gives codes, not frames.

### 7.5 What only the Govee app can do

- **Create, edit or delete account DIYs and snapshots.** No source shows a write API. The Platform API only lists and applies them.
- **Everything else can be local.** Lamp Studio can build its own effects (§5, §7.3) and keep its own library. It needs the Govee app only to reuse DIYs a user already made there.

---

## 8. Snapshots (cloud only; likely, medium)

**Where the options are.** They come in the device list from `GET /user/devices`, unlike scenes and DIYs, which have their own endpoints. The H8076 fixture has one: `{"name": "br red", "value": 2952134}` (`h8076_2025-10-16.json:237-249`). Another device shows `{"name": "Work", "value": 4118470}` (`lasswellt…/govee-protocol-reference.md:2871`).

**Apply one:**

```json
{"requestId":"<uuid>","payload":{"sku":"H8076","device":"<device id>",
 "capability":{"type":"devices.capabilities.dynamic_scene","instance":"snapshot","value":2952134}}}
```

goveelife exposes snapshots as a select and sends exactly that (`disforw…/goveelife/select.py:21-24`, `:142-147`).

**What the cloud does not give:**
- **Readback is `""`** (`lasswellt…/govee-protocol-reference.md:2883`).
- **No source describes what a snapshot contains** or which frames it sends. A Tap-to-Run export (§7.4, `snapshotName`) would reveal the frames: **unknown**.

**For Lamp Studio.** Make "snapshots" an app feature: store the app's own last command bundle (mode, parameters and frames) and replay it over LAN. Fefedu973 does the same for power, brightness, colour and Kelvin (`Fefedu973…/server/hub.js:347-372`). Offer Govee-app snapshots through the cloud as a secondary list.

---

## 9. Readback: what the lamp reports

| Channel | What comes back | Source |
|---|---|---|
| BLE `aa 05` (query `aa 05 00 … af`, `qgUAAAAAAAAAAAAAAAAAAAAAAK8=`) | `aa 05 04 <code u16le>` scene; `aa 05 0a <code>` DIY; `aa 05 0f <mode> <sens> …` music; `aa 05 15 …` static | `packets.md` §12.2, citing `teh-hippo…/tools/ble/kaitai/speculative/h6076_status_reply.ksy` and `h6102_status_reply.ksy` |
| LAN | nothing for `ptReal`; `devStatus` has no scene or music field | `damient…/docs/protocol/lan.md:369-370`; `lan.md` §4.4 |
| Cloud state | `""` for `lightScene`, `diyScene`, `snapshot` and `musicMode` | `lasswellt…/govee-protocol-reference.md:405-416`, `:2883`; `damient…/cloud.md:171-172` |

**Even a BLE code is not proof** that the scene plays (`damient…/ble.md:617-619`).

**Lamp Studio must keep the active effect as its own state.**

---

## 10. Where the sources disagree

| Topic | Positions | Trust | Why |
|---|---|---|---|
| Music sub-mode for this lamp | `33 05 0f` (teh-hippo; `packets.md`) vs `33 05 13` (`lan.md`, from damient's other families) | `0f`, then test | Only `0f` is tied to the H6076/H6072 family. A wrong sub-mode fails silently. |
| `lightScene` value | `{id, paramId}` (lasswellt, wez test data, goveelife, Beshelmek) vs an integer (Fefedu973 `cloud.js:224-235`) | object | A real API answer and four clients. |
| Library answer shape | `sceneCode` at scene level, type 1 (lasswellt `govee-protocol-reference.md:1171-1208`) vs per-effect codes with 0 at scene level (every real dump) | real dumps | lasswellt's sample is schematic. |
| Scene parameters ≤ 14 bytes | one `a3 ff 01 01 02` frame (wez, Galorhallen) vs header plus empty `FF` (teh-hippo, Beshelmek, damient) | header plus `FF` | Three sources; teh-hippo's schema; damient is device-tested. |
| `A3` type byte | hard-coded `02` (wez, Galorhallen, Beshelmek) vs library `sceneType` (damient, teh-hippo) | library type | damient played type-1 scenes. The point is moot for this lamp, whose scenes are all type 2. |
| Fight 2149 and Wave 2154 bytes | library vs Mavrrick | both right | They are different speed positions (§4.5). Always apply `defaultIndex`. |
| Name of code 2156 | "Forest" (libraries) vs "Ocean/Deep Sea" (one Mavrrick entry) | key by code | The names are labels only. |
| Cloud rate limits | 100/min per account with headers (lasswellt `:148`) vs 10/min per device, no quota headers (damient `cloud.md:101-106`) | budget 10/min per device | damient probed live. |
| DIY play code | 4-byte cloud id `33 05 0A …` (lasswellt `ble_packet.py`, per `packets.md` §10.1) vs `u16` device codes (teh-hippo, damient, egold) | `u16` | No capture backs the 4-byte form. |
| Beshelmek as a scene player | plays only `specialEffect[]`, with no play frame | do not copy | Floor-lamp libraries have no `specialEffect`, so it plays nothing on the H6076. |
| wez with firmware scenes over LAN | sends a stray `a3 ff 01 01 02 …` frame first (`ble.rs:377-399`) | send the play frame alone | Galorhallen and damient. |

---

## 11. Open questions

1. Does `GET …/light-effect-libraries?sku=H8076` list the same 101 parameterised scenes, with the same codes and parameters, as the H6076? This is the main assumption behind `kind: library`.
2. Does the H8076 accept `A3` uploads over LAN `ptReal`? Does a 13-frame datagram (New Years) work?
3. Music:
   - Does the H8076 play `33 05 0f`, or `33 05 13`?
   - Are Strike and Vibrate really `06` and `07`?
   - What firmware is the user's lamp on: before or after 1.02.00?
4. Does cloud `musicMode` actually drive the H8076, or does it arrive as a zeroed frame as on the H6022?
5. Do Type04 DIY with code 24, painted DIY with code 800, and layered effects with scene 402 play on the H8076?
6. Are the H8076's cloud `lightScene` ids the H6076's (e.g. Movie = 1242 / 1317)? How does the cloud list two-variant scenes?
7. Do the removed codes still play: Leisure 34, Spring 10231, Summer 10232?
8. Which frames does the Govee app send for an H8076 snapshot or DIY? Capture one through Tap-to-Run.
9. What shape does `groups-diys` answer with? Can it return DIY bodies, or only codes?

---

## 12. Hardware test plan, in order

Before each LAN step, check `devStatus` (`lan.md` §4.4) to confirm the lamp is reachable and on.

1. **No lamp needed.** Fetch `light-effect-libraries?sku=H8076` with `AppVersion: 7.6.20` and diff it against `h8076_scenes.json`, matching codes, parameters and ids. If everything matches, promote `kind: library` to confirmed.
2. **Firmware scene.** Send Night Light: `{"msg":{"cmd":"ptReal","data":{"command":["MwUEAgAAAAAAAAAAAAAAAAAAADA="]}}}`. Then try Rainbow 22 and White Light 99.
3. **Small library scene.** Send Study, the three frames in §3.2: a warm amber tone. Then Forest (7 frames).
4. **Datagram size.** Send New Years (13 frames) in one datagram. If it fails, note it and hide the scene.
5. **Speed.** Send Fight at position 0 (stored bytes) and at position 3 (`fe` at offsets 26 and 56). Watch the speed change.
6. **Custom layered effect.** Send Study recoloured to `ff4000` plus `33 05 04 92 01` (§5.3). Expect orange.
7. **Music.**
   - Cloud `musicMode` `{"musicMode":2,"sensitivity":60,"autoColor":1}`: does the lamp react to sound?
   - Then LAN `33 05 0f 04 63 01 00 …` (Rhythm, Dynamic) and the five other modes. Confirm that Strike and Vibrate look like their names in the Govee app.
   - If nothing happens, try `33 05 13` (`lan.md` §4.6.7).
8. **DIY.** Send the breathe example in §7.3, then a cloud `diyScene` from `/device/diy-scenes`, if the user has one.
9. **Cloud scenes.** Call `/device/scenes` for the H8076, compare its ids to `h6076SceneId` / `h6076ParamId`, and play one.
10. **Snapshot.** Send `device/control` `snapshot` with the value from the user's own device list.

---

## 13. TypeScript sketch (reference only)

**Where it belongs.** This is pure logic for `src/lib`, with no React Native imports.

**How it was checked.** `ts_sketch_check.mjs` runs the same logic, minus the types, in Node 22. It reproduces every frame quoted above: Night Light, Study, Forest, the DIY breathe upload, three music frames, and the code-24 and code-402 play frames.

```ts
export type Frame = Uint8Array; // 20 bytes: 19-byte body + XOR

const xor = (b: Uint8Array): number => b.reduce((x, v) => x ^ v, 0);

export function frame(body: ArrayLike<number>): Frame {
  if (body.length > 19) throw new Error('frame body > 19 bytes');
  const f = new Uint8Array(20);
  f.set(body);
  f[19] = xor(f.subarray(0, 19));
  return f;
}

/** A3 upload: the header carries 14 bytes, then 17 per frame; the last frame is indexed 0xFF. */
export function a3Frames(param: Uint8Array, type: number): Frame[] {
  const rest = param.subarray(14);
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < rest.length; i += 17) chunks.push(rest.subarray(i, i + 17));
  if (chunks.length === 0) chunks.push(new Uint8Array(0)); // tiny body: header + empty closing frame
  const n = 1 + chunks.length; // A3 frames, header and closing frame included
  const out: Frame[] = [frame([0xa3, 0x00, 0x01, n, type, ...param.subarray(0, 14)])];
  chunks.forEach((c, i) => out.push(frame([0xa3, i === chunks.length - 1 ? 0xff : i + 1, ...c])));
  return out;
}

export const sceneFrame = (code: number): Frame =>
  frame([0x33, 0x05, 0x04, code & 0xff, (code >> 8) & 0xff, 0x00]);
export const diyFrame = (code: number): Frame =>
  frame([0x33, 0x05, 0x0a, code & 0xff, (code >> 8) & 0xff]);

/** Frames for one scene. Firmware scenes have no parameter. Send them all in one ptReal datagram. */
export function sceneFrames(code: number, param?: Uint8Array, sceneType = 2): Frame[] {
  return param && param.length ? [...a3Frames(param, sceneType), sceneFrame(code)] : [sceneFrame(code)];
}

/** H6076-grammar music selector (likely for the H8076; test first). Modes: 00 04 08 02 06 07. */
export function musicFrame(
  mode: number,
  sensitivity: number,
  opts: { rgb?: [number, number, number]; calm?: boolean } = {},
): Frame {
  const body = [0x33, 0x05, 0x0f, mode, Math.max(0, Math.min(99, Math.round(sensitivity)))];
  if (mode === 0x04) body.push(opts.calm ? 0 : 1); // Rhythm: 1 Dynamic, 0 Calm
  if (opts.rgb) body.push(1, ...opts.rgb);
  else body.push(0);
  return frame(body);
}
```

**Before calling `sceneFrames`:**
1. Resolve `specialEffect` for `"H8076"` (§4.3).
2. Apply the speed position, using `defaultIndex` unless the user chose another (§4.5).
3. Base64-encode each frame into `{"msg":{"cmd":"ptReal","data":{"command":[…]}}}`.

---

## Appendix A: my scripts

All scripts are in `/home/user/scratch-scripts/scenes/`. Each reads the reference files as data and runs with `python3 -I`; the last one runs with `node`.

| Script | Purpose | Result |
|---|---|---|
| `govee_scene_codec.py <ref>` | My encoder, checked against the official-app capture, wez's FOREST vector and Mavrrick's H6076 frames; prints the firmware frames | `ALL CHECKS PASSED`; Mavrrick: 11 single-frame, 52 identical once frames are trimmed to 20 bytes, 2 speed variants, 2 not in the catalogue |
| `dump_library.py`, `dump_tehhippo.py` | Flat dumps of a raw library answer and of a teh-hippo catalogue, with line numbers | |
| `compare_h6076_sources.py <ref>` | teh-hippo vs Beshelmek vs Mavrrick; rebuilds parameters from frames | §2.4, §2.5 |
| `crosscheck_platform_vs_library.py <scenes.json> <library.json>` | Platform API options vs library ids | 65 of 65 matched, names equal |
| `special_effects.py <library.json>…` | Counts `specialEffect` overrides | 0 in the H6076, H6072 and H6078 dumps |
| `decode_scene_params.py <catalogue> [codes]` | My layered-record decoder (§5) | 101 of 101 clean; layer histogram {1: 17, 2: 34, 3: 30, 4: 11, 5: 9} |
| `build_h8076_scenes.py <ref> <out.json>` | Generates `h8076_scenes.json` | 113 entries: 9 firmware, 101 library, 3 legacy; 49 identical to the older dump; 45 byte-identical to Mavrrick, 2 speed variants |
| `check_speed_defaults.py <json>` | Is the stored parameter at `defaultIndex`? | 31 of 32 yes; Fight no |
| `apply_speed.py <json> <mavrrick>` | Applies speed positions and compares with Mavrrick | Fight = position 3; Wave = position 0 |
| `worked_examples.py <json> <mavrrick>` | Every frame quoted in this note | |
| `md_table.py <json>` | Appendix B | |
| `ts_sketch_check.mjs <forest.b64>` | Node check of the §13 sketch | 10 of 10 OK |

---

## Appendix B: the full H8076 scene list

**Column abbreviations:**

| Abbreviation | File |
|---|---|
| `gal` | `Galorhallen_govee-local-api/src/govee_local_api/data/model_scenes.json` |
| `th` | `teh-hippo_ha-govee-led-ble/custom_components/ha_govee_led_ble/scene_catalogues/H6076.json` |
| `bes` | `Beshelmek_govee_ble_lights/custom_components/govee-ble-lights/jsons/H6076.json` |
| `mav` | `Mavrrick_Hubitat-by-Mavrrick/Govee/Lan_Scene_Files/GoveeLanScenes_Basic_Lamp.json` |

**Reading the table:**
- "Frames" counts the `A3` frames plus the one play frame.
- "Speed options" gives the number of positions and the default position.
- The parameters themselves are in `h8076_scenes.json`.

| # | Name | Code | Kind | Category | Param bytes / layers | Frames (A3 + play) | H6076 cloud id / paramId | Speed options | Source line | H8076 |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Night Light | 2 | firmware | Life | - | 0 + 1 | 1245 / 1320 | - | gal:67,352; th:15 | confirmed |
| 2 | Rainbow | 22 | firmware | Natural | - | 0 + 1 | 1256 / 1331 | - | gal:67,352; th:42 | confirmed |
| 3 | Ripple | 35 | firmware | Natural | - | 0 + 1 | 1261 / 1336 | - | gal:67,352; th:48 | confirmed |
| 4 | Stacking | 36 | firmware | Funny | - | 0 + 1 | 1253 / 1328 | - | gal:67,352; th:37 | confirmed |
| 5 | Bouncing Ball | 38 | firmware | Funny | - | 0 + 1 | 1254 / 1329 | - | gal:67,352; th:38 | confirmed |
| 6 | Bubble | 40 | firmware | Funny | - | 0 + 1 | 1255 / 1330 | - | gal:67,352; th:39 | confirmed |
| 7 | Fireworks | 41 | firmware | Life | - | 0 + 1 | 1247 / 1322 | - | gal:67,352; th:17 | confirmed |
| 8 | Meteor | 50 | firmware | Natural | - | 0 + 1 | 1257 / 1332 | - | gal:67,352; th:44 | confirmed |
| 9 | White Light | 99 | firmware | Life | - | 0 + 1 | 17289 / 27444 | - | gal:67,352; th:23 | confirmed |
| 10 | Movie | 2143 | library | Life | 67 / 2 | 5 + 1 | 1242 / 1317 | - | th:13 | likely |
| 11 | Tunnel | 2144 | library | Life | 85 / 2 | 6 + 1 | 1243 / 1318 | 5 (default 3) | th:14 | likely |
| 12 | The Piano | 2145 | library | Life | 103 / 3 | 7 + 1 | 1246 / 1321 | 4 (default 2) | th:16 | likely |
| 13 | Electro Dance | 2146 | library | Funny | 127 / 3 | 8 + 1 | 1248 / 1323 | 4 (default 3) | th:32 | likely |
| 14 | Accumulation | 2147 | library | Funny | 67 / 2 | 5 + 1 | 1249 / 1324 | - | th:33 | likely |
| 15 | Release | 2148 | library | Funny | 127 / 3 | 8 + 1 | 1250 / 1325 | 3 (default 2) | th:34 | likely |
| 16 | Fight | 2149 | library | Funny | 61 / 2 | 4 + 1 | 1251 / 1326 | 4 (default 3) | th:35 | likely |
| 17 | Swing | 2150 | library | Funny | 139 / 4 | 9 + 1 | 1252 / 1327 | 4 (default 2) | th:36 | likely |
| 18 | Fire | 2151 | library | Natural | 112 / 4 | 7 + 1 | 1258 / 1333 | 4 (default 3) | th:45 | likely |
| 19 | Sunrise | 2152 | library | Natural | 100 / 3 | 7 + 1 | 1259 / 1334 | 3 (default 2) | th:46 | likely |
| 20 | Sunset | 2153 | library | Natural | 100 / 3 | 7 + 1 | 1260 / 1335 | - | th:47 | likely |
| 21 | Wave | 2154 | library | Natural | 163 / 5 | 10 + 1 | 1262 / 1337 | 3 (default 1) | th:49 | likely |
| 22 | Cherry blossoms | 2155 | library | Natural | 61 / 2 | 4 + 1 | 1263 / 1338 | 4 (default 3) | th:50 | likely |
| 23 | Forest | 2156 | library | Natural | 88 / 3 | 6 + 1 | 1264 / 1339 | - | th:51 | likely |
| 24 | Dreamland | 2157 | library | Emotion | 127 / 4 | 8 + 1 | 1265 / 1340 | 4 (default 3) | th:82 | likely |
| 25 | Cheerful | 2158 | library | Emotion | 94 / 3 | 6 + 1 | 1266 / 1341 | 4 (default 3) | th:83 | likely |
| 26 | Rush | 2159 | library | Emotion | 82 / 3 | 5 + 1 | 1267 / 1342 | 4 (default 3) | th:84 | likely |
| 27 | Heartbeat | 2160 | library | Emotion | 61 / 2 | 4 + 1 | 1268 / 1343 | 3 (default 2) | th:85 | likely |
| 28 | Romantic | 2161 | library | Emotion | 61 / 2 | 4 + 1 | 1269 / 1344 | - | th:86 | likely |
| 29 | Karst Cave A | 2451 | library | Natural | 73 / 2 | 5 + 1 | 2687 / 2795 | - | th:52 | likely |
| 30 | Glacier | 2452 | library | Natural | 91 / 3 | 6 + 1 | 2688 / 2796 | 3 (default 1) | th:54 | likely |
| 31 | Lake | 2453 | library | Natural | 166 / 5 | 10 + 1 | 2689 / 2797 | - | th:55 | likely |
| 32 | Journey of Flowers | 2454 | library | Natural | 142 / 5 | 9 + 1 | 2690 / 2798 | 3 (default 2) | th:56 | likely |
| 33 | Downpour | 2455 | library | Natural | 91 / 3 | 6 + 1 | 2691 / 2799 | 3 (default 2) | th:57 | likely |
| 34 | Rustling leaves | 2456 | library | Natural | 55 / 2 | 4 + 1 | 2692 / 2800 | 3 (default 1) | th:58 | likely |
| 35 | Morning | 2457 | library | Natural | 37 / 1 | 3 + 1 | 2693 / 2801 | - | th:59 | likely |
| 36 | Night | 2458 | library | Natural | 64 / 2 | 4 + 1 | 2694 / 2802 | - | th:60 | likely |
| 37 | Volcano | 2459 | library | Natural | 100 / 3 | 7 + 1 | 2695 / 2803 | 4 (default 3) | th:61 | likely |
| 38 | Work | 2460 | library | Life | 31 / 1 | 2 + 1 | 2696 / 2804 | - | th:18 | likely |
| 39 | Study | 2461 | library | Life | 28 / 1 | 2 + 1 | 2697 / 2805 | - | th:19 | likely |
| 40 | Technology | 2462 | library | Life | 88 / 3 | 6 + 1 | 2698 / 2806 | 5 (default 3) | th:20 | likely |
| 41 | Candy | 2463 | library | Life | 85 / 2 | 6 + 1 | 2699 / 2807 | 4 (default 2) | th:21 | likely |
| 42 | Game | 2464 | library | Life | 79 / 2 | 5 + 1 | 2700 / 2808 | 4 (default 3) | th:22 | likely |
| 43 | Sweet | 2465 | library | Emotion | 142 / 5 | 9 + 1 | 2701 / 2809 | 3 (default 1) | th:87 | likely |
| 44 | Dreamlike | 2466 | library | Emotion | 40 / 1 | 3 + 1 | 2702 / 2810 | - | th:88 | likely |
| 45 | Light | 2467 | library | Emotion | 88 / 3 | 6 + 1 | 2703 / 2811 | 3 (default 1) | th:89 | likely |
| 46 | Tenderness | 2468 | library | Emotion | 100 / 3 | 7 + 1 | 2704 / 2812 | 4 (default 2) | th:90 | likely |
| 47 | Warm | 2469 | library | Emotion | 94 / 3 | 6 + 1 | 2705 / 2813 | 4 (default 3) | th:91 | likely |
| 48 | Profound | 2470 | library | Emotion | 94 / 3 | 6 + 1 | 2706 / 2814 | - | th:92 | likely |
| 49 | Leisurely | 2471 | library | Emotion | 61 / 2 | 4 + 1 | 2707 / 2815 | - | th:93 | likely |
| 50 | Blossom | 2472 | library | Funny | 169 / 4 | 11 + 1 | 2708 / 2816 | 3 (default 1) | th:40 | likely |
| 51 | Halloween | 2473 | library | Festival | 67 / 2 | 5 + 1 | 2709 / 2817 | 3 (default 1) | th:99 | likely |
| 52 | Christmas | 2474 | library | Festival | 76 / 2 | 5 + 1 | 2710 / 2818 | 3 (default 2) | th:100 | likely |
| 53 | Mother's Day | 2475 | library | Festival | 67 / 2 | 5 + 1 | 2711 / 2819 | - | th:101 | likely |
| 54 | Father's Day | 2476 | library | Festival | 67 / 2 | 5 + 1 | 2712 / 2820 | - | th:102 | likely |
| 55 | Carnival | 2477 | library | Festival | 136 / 5 | 9 + 1 | 2713 / 2821 | 3 (default 1) | th:103 | likely |
| 56 | Party | 2478 | library | Festival | 136 / 3 | 9 + 1 | 2714 / 2822 | 5 (default 0) | th:104 | likely |
| 57 | Birthday | 2479 | library | Festival | 124 / 3 | 8 + 1 | 2715 / 2823 | - | th:105 | likely |
| 58 | Valentine's Day | 2480 | library | Festival | 97 / 3 | 6 + 1 | 2716 / 2824 | 4 (default 2) | th:106 | likely |
| 59 | Rainbow B | 10188 | library | Natural | 43 / 1 | 3 + 1 | 1256 / 11228 | - | th:43 | likely |
| 60 | Desert B | 11057 | library | Natural | 94 / 3 | 6 + 1 | 10093 / 16963 | - | th:62 | likely |
| 61 | Sand Grains | 11058 | library | Natural | 58 / 2 | 4 + 1 | 10094 / 16964 | - | th:63 | likely |
| 62 | Aurora | 11216 | library | Natural | 70 / 2 | 5 + 1 | 10671 / 17876 | - | th:64 | likely |
| 63 | Mountain Forest | 13497 | library | Natural | 106 / 3 | 7 + 1 | 17281 / 27435 | - | th:65 | likely |
| 64 | River | 13498 | library | Natural | 94 / 3 | 6 + 1 | 17282 / 27436 | - | th:66 | likely |
| 65 | Desert | 13499 | library | Natural | 70 / 2 | 5 + 1 | 17283 / 27437 | - | th:67 | likely |
| 66 | Deep sea | 13500 | library | Natural | 88 / 3 | 6 + 1 | 17284 / 27438 | - | th:68 | likely |
| 67 | Karst Cave B | 13501 | library | Natural | 73 / 2 | 5 + 1 | 2687 / 27439 | - | th:53 | likely |
| 68 | Flower Field | 13502 | library | Natural | 151 / 4 | 10 + 1 | 17285 / 27440 | - | th:69 | likely |
| 69 | Sky | 13503 | library | Natural | 103 / 3 | 7 + 1 | 17286 / 27441 | - | th:70 | likely |
| 70 | Twilight | 13504 | library | Natural | 43 / 1 | 3 + 1 | 17287 / 27442 | - | th:71 | likely |
| 71 | Thunderstorm | 13505 | library | Natural | 64 / 2 | 4 + 1 | 17288 / 27443 | - | th:72 | likely |
| 72 | Leisure | 13506 | library | Life | 64 / 2 | 4 + 1 | 17290 / 27445 | - | th:24 | likely |
| 73 | Meditation | 13507 | library | Life | 85 / 2 | 6 + 1 | 17291 / 27446 | - | th:25 | likely |
| 74 | Dance Party | 13508 | library | Life | 79 / 2 | 5 + 1 | 17292 / 27447 | - | th:26 | likely |
| 75 | Quiet | 13509 | library | Emotion | 64 / 2 | 4 + 1 | 17293 / 27448 | - | th:94 | likely |
| 76 | Happy | 13510 | library | Emotion | 124 / 4 | 8 + 1 | 17294 / 27449 | - | th:95 | likely |
| 77 | Tension | 13511 | library | Emotion | 67 / 2 | 5 + 1 | 17295 / 27450 | - | th:96 | likely |
| 78 | Unspoken Love | 13512 | library | Emotion | 73 / 2 | 5 + 1 | 17296 / 27451 | - | th:97 | likely |
| 79 | Enthusiastic | 13513 | library | Emotion | 148 / 5 | 9 + 1 | 17297 / 27452 | - | th:98 | likely |
| 80 | Easter | 13514 | library | Festival | 109 / 3 | 7 + 1 | 17298 / 27453 | - | th:107 | likely |
| 81 | New Years | 13545 | library | Festival | 196 / 5 | 12 + 1 | 17299 / 27454 | - | th:108 | likely |
| 82 | Saint Patrick's Day | 13546 | library | Festival | 31 / 1 | 2 + 1 | 17300 / 27455 | - | th:109 | likely |
| 83 | Thanksgiving | 13547 | library | Festival | 109 / 3 | 7 + 1 | 17301 / 27456 | - | th:110 | likely |
| 84 | Christmas Tree | 13548 | library | Festival | 151 / 5 | 10 + 1 | 17302 / 27457 | - | th:111 | likely |
| 85 | Christmas Gift | 13549 | library | Festival | 130 / 4 | 8 + 1 | 17303 / 27458 | - | th:112 | likely |
| 86 | Warm Sun | 15367 | library | Natural | 97 / 3 | 6 + 1 | 26269 / 36942 | - | th:73 | likely |
| 87 | Star | 15368 | library | Natural | 61 / 2 | 4 + 1 | 26270 / 36943 | - | th:74 | likely |
| 88 | Lakeside | 15369 | library | Natural | 64 / 2 | 4 + 1 | 26271 / 36944 | - | th:75 | likely |
| 89 | Floating Mist | 15370 | library | Natural | 43 / 1 | 3 + 1 | 26272 / 36945 | - | th:76 | likely |
| 90 | Bouquet | 15371 | library | Natural | 121 / 4 | 8 + 1 | 26273 / 36946 | - | th:77 | likely |
| 91 | Lavender | 15372 | library | Natural | 73 / 2 | 5 + 1 | 26274 / 36947 | - | th:78 | likely |
| 92 | Sunflower | 15373 | library | Natural | 34 / 1 | 3 + 1 | 26275 / 36948 | - | th:79 | likely |
| 93 | Carnations | 15374 | library | Natural | 43 / 1 | 3 + 1 | 26276 / 36949 | - | th:80 | likely |
| 94 | Violets | 15375 | library | Natural | 40 / 1 | 3 + 1 | 26277 / 36950 | - | th:81 | likely |
| 95 | Afternoon Tea | 15376 | library | Life | 37 / 1 | 3 + 1 | 26278 / 36951 | - | th:27 | likely |
| 96 | Sleep | 15377 | library | Life | 28 / 1 | 2 + 1 | 26279 / 36952 | - | th:28 | likely |
| 97 | Naps | 15378 | library | Life | 40 / 1 | 3 + 1 | 26280 / 36953 | - | th:29 | likely |
| 98 | Dine Together | 15379 | library | Life | 34 / 1 | 3 + 1 | 26281 / 36954 | - | th:30 | likely |
| 99 | Yoga | 15380 | library | Life | 37 / 1 | 3 + 1 | 26282 / 36955 | - | th:31 | likely |
| 100 | Pixie | 15381 | library | Funny | 67 / 2 | 5 + 1 | 26283 / 36956 | - | th:41 | likely |
| 101 | Halloween B | 15382 | library | Festival | 121 / 4 | 8 + 1 | 26284 / 36957 | - | th:113 | likely |
| 102 | Children's Day | 15383 | library | Festival | 118 / 3 | 8 + 1 | 26285 / 36958 | - | th:114 | likely |
| 103 | Family Day | 15384 | library | Festival | 94 / 3 | 6 + 1 | 26286 / 36959 | - | th:115 | likely |
| 104 | Baroque | 15386 | library | Art Styles | 67 / 2 | 5 + 1 | 26287 / 36961 | - | th:116 | likely |
| 105 | Rococo Style | 15387 | library | Art Styles | 121 / 4 | 8 + 1 | 26288 / 36962 | - | th:117 | likely |
| 106 | Impressionism | 15388 | library | Art Styles | 97 / 3 | 6 + 1 | 26289 / 36963 | - | th:118 | likely |
| 107 | Minimalism | 15389 | library | Art Styles | 43 / 1 | 3 + 1 | 26290 / 36964 | - | th:119 | likely |
| 108 | Pop Art | 15390 | library | Art Styles | 67 / 2 | 5 + 1 | 26291 / 36965 | - | th:120 | likely |
| 109 | Memphis Style | 15391 | library | Art Styles | 151 / 5 | 10 + 1 | 26292 / 36966 | - | th:121 | likely |
| 110 | Cyberpunk | 15392 | library | Art Styles | 157 / 4 | 10 + 1 | 26293 / 36967 | - | th:122 | likely |
| 111 | Leisure | 34 | legacy | Life | - | 0 + 1 | 1244 / 1319 | - | bes:1; mav:60 | unknown |
| 112 | Spring | 10231 | legacy | - | 109 / 3 | 7 + 1 | - | - | mav:44-45 | unknown |
| 113 | Summer | 10232 | legacy | - | 109 / 4 | 7 + 1 | - | - | mav:48-49 | unknown |
