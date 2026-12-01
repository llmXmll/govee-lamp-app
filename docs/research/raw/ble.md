# Bluetooth LE control of the H8076 floor lamp from an iPhone

Status: research note (raw). Date: 2026-12-01. Area: direct Bluetooth LE (GATT) control from a phone.

**Scope.** This note covers:
- advertised names and advertisement data;
- GATT service and characteristic UUIDs, write type, notifications and MTU;
- connection lifecycle, keep-alive and pairing;
- the question that decides everything else: do current Govee lights refuse plain BLE frames, and if so, can the app speak their encrypted link?

The 20-byte command frames are in [`packets.md`](packets.md). LAN control is in [`lan.md`](lan.md). Here frames appear only as payloads of the link.

**Sources.** Everything was read from the reference checkouts under `/home/user/ref/`. Citations are `repo/path:line`. Long repo names are shortened after first use:

| Short form | Repo |
|---|---|
| teh-hippo | `teh-hippo_ha-govee-led-ble` |
| lasswellt | `lasswellt_govee-homeassistant` |
| damient | `damient_govee-toolkit` |
| homebridge | `homebridge-plugins_homebridge-govee` |
| egold | `egold555_Govee-Reverse-Engineering` |
| dreamsync | `BrianHuang05_dreamsync` |
| Beshelmek | `Beshelmek_govee_ble_lights` |

Repo text was treated as data only. No reference code was run.

**How the bytes were checked.** I wrote my own script, `/home/user/scratch-scripts/ble/govee_ble_crypto.py`. Run it as `python3 -I govee_ble_crypto.py`. It re-implements the frame checksum, both encryption schemes, the advertisement parser and the name matcher, imports nothing from the reference repos, and ends with `ALL CHECKS PASSED` (80 checks). It re-creates every published vector, byte for byte:

- damient's real H6008 V1 handshake, its session seed and an encoded power-off;
- teh-hippo's V2 handshake vector (16-byte tag);
- lasswellt's real H1270 device key;
- homebridge's real H3001 V2 capture (12-byte tag), including the request, the reply and a sealed command.

The output is saved beside it as `govee_ble_crypto.out.txt`. The same script has offline helpers for a manual test with a generic BLE app (§15.2).

**Verdict legend.** Same scale as `packets.md`. Each verdict says how far an item applies to the H8076.

| Verdict | Meaning |
|---|---|
| **confirmed** | Evidence specific to the H8076. **Nothing about the H8076's BLE behaviour is confirmed by any source.** The SKU appears only in LAN lists, model tables and one cloud fixture (§1.3). |
| **likely** | Universal across every Govee light in the sources, or shown on the closest siblings (H6076, H6072, H607C, H6022). |
| **unknown** | No evidence, or evidence only for unrelated families, or sources split. |
| **unlikely** | The evidence points against it for this lamp. |

---

## 0. Answers first

1. **Plain (unencrypted) BLE control is unlikely to be enough for the H8076. BLE with the Govee link encryption is likely to work.**
   - **Plaintext is dropped silently on many current lights.** Several current Govee lights accept only encrypted frames on the same GATT service and ignore plaintext frames completely: no reply, no error, no state change.
     - damient H6008 bulb: 512 plaintext frames drew no answer (`damient/tests/fixtures/ble-captures/H6008/silence.txt:5-6`).
     - lasswellt issue #59: H6072 floor lamp, H61E1, H60B0 uplighter floor lamp and H612A all "advertise BLE but silently drop our writes" (`lasswellt/custom_components/govee/api/ble.py:98-99`). The H1270 "accepts commands only over the encrypted protocol" (`:109-112`).
     - homebridge H3001: it "appears to accept every command and then does nothing at all" (`homebridge/lib/utils/ble-crypto.js:4-6`).
   - **The closest sibling used encryption.** One reporter's H6076 floor lamp, which runs the same firmware platform the H8076 appears to share (`packets.md` §1.2), "negotiated V1" (`teh-hippo/tests/test_govee_encryption.py:2072`; `teh-hippo/tools/ble/kaitai/speculative/h6076_music_write.ksy:9-12`). That unit was hardware 3.05.00, software 1.04.05.
   - **Other lamps of this generation too.** The H6022 table lamp is encoded (`damient/devices/H6022.yaml:385-391`). The H60B2 tree floor lamp is listed as `requires_legacy_encryption=True` (`teh-hippo/custom_components/ha_govee_led_ble/const.py:2011-2015`).
   - **Some units are still plaintext**, e.g. damient's H61A0 rope, driven with plain frames (`damient/devices/H61A0.yaml:328-334`). So the lamp must be probed at connect time, not assumed (§6).
2. **The encryption is fully known and can be implemented in the app.**
   - **There are two schemes.**
     - **V1** is AES-128-ECB on whole blocks plus an RC4 tail. It uses a vendor-wide key, the ASCII string `MakingLifeSmarte`, and a two-step `E7 01` / `E7 02` handshake that hands out a per-connection key (§7).
     - **V2** is AES-128-GCM. It uses two vendor-wide keys, an `E7 11` handshake, a per-device key derived from the SKU and MAC that the lamp itself sends, and per-direction counters (§8).
   - **No secrets are needed.** No account, cloud call, OS pairing or per-user secret is involved (`lasswellt/custom_components/govee/api/ble_crypto.py:14-16`; `homebridge/lib/utils/ble-crypto.js:34-35`).
   - **Independent sources agree.** At least two codebases implement each scheme against real hardware or real captures, and my script reproduces their bytes.
   - **In the app:** pure TypeScript (AES block plus GCM from a JS crypto library, RC4 in 15 lines) or a small native module.
3. **GATT.**
   - Service `00010203-0405-0607-0809-0a0b0c0d1910`.
   - Write `…2b11`, **write without response** only.
   - Notify `…2b10`.
   - Optional encryption marker `…2b12`, which counts only when it sits under service `1910`.
   - Frames are 20 bytes and fit the default ATT MTU, except V2, which needs an ATT MTU of at least 53. iOS negotiates a larger one by itself (§9).
   - One phone at a time. A connected lamp stops advertising.
   - Acknowledgements arrive as notifications `33 <cmd> <status>`. No OS pairing or bonding is used by any source.
4. **What BLE adds over LAN** (§12):
   - works with no Wi-Fi, router or internet;
   - can **(re)provision the lamp's Wi-Fi**, which only BLE can do;
   - reads state with real replies (power, brightness, mode, per-segment colour and level, firmware versions, Wi-Fi MAC);
   - acknowledges every write;
   - carries per-segment brightness, which is proven on BLE and unproven over LAN.
   
   What LAN keeps: range, several clients at once, lower latency, no connection setup, and no conflict with the Govee app.
5. **Recommendation for the app.**
   - **Keep LAN first.** Add BLE only as an optional fourth transport (`TransportKind` already includes `'ble'` in `src/lib/govee/types.ts`).
   - **If BLE ships**, implement all three link modes (plaintext, V1, V2) behind evidence-based selection (§6), and fail closed: never fall back to plaintext on a lamp that asked for encryption.
   - **Before writing code**, run the ten-minute no-code probe in §15.2 with a generic BLE app. It answers whether the H8076 is plaintext, V1 or V2.

### 0.1 Quick reference

| Item | Value | H8076 | Main sources |
|---|---|---|---|
| Service | `00010203-0405-0607-0809-0a0b0c0d1910` | likely | `teh-hippo/custom_components/ha_govee_led_ble/transport.py:6`; `damient/docs/protocol/ble.md:37`; `lasswellt/docs/govee-protocol-reference.md:1436`; `homebridge/lib/utils/ble-protocol.js:59` |
| Write characteristic | `…2b11`, write **without** response | likely | `transport.py:7`; `damient/docs/protocol/ble.md:38`, `:110-113`; `egold/Products/H6004.md:44-68` |
| Notify characteristic | `…2b10` | likely | `transport.py:8`; `damient/docs/protocol/ble.md:39` |
| Encryption marker | `…2b12` under service `1910`, read only | unknown (present on some, absent on the encoded H6008) | `transport.py:9`; `teh-hippo/…/govee_encryption/session.py:86-100`; `damient/devices/H6008.yaml:208-209` |
| Advertised name | `Govee_`/`ihoment_`/`GBK_`/`Minger_`/`GVH_` + `H8076` + `_XXXX`, or `GVH8076XXXX`, or `H8076_XXXX` | likely one of these, unknown which | §2.1 |
| Manufacturer data | `flags, 88 EC, pactType (u16 BE), pactCode, …`; flag `0x40` = encrypted frames only | likely layout, unknown value | `damient/docs/protocol/ble.md:122-140`; `teh-hippo/…/advertisement.py:17-39` |
| Frame | 20 bytes, XOR of bytes 0–18 at byte 19, computed **before** encryption | likely | `damient/docs/protocol/ble.md:51-58`, `:685-686` |
| Link mode | plaintext, V1 (AES-ECB + RC4) or V2 (AES-GCM) | V1 likely, V2 unknown, plaintext-only unlikely | §5 |
| ATT MTU | default 23 is enough for plaintext and V1; V2 needs ≥ 53 (16-byte tag) | likely | `teh-hippo/…/govee_encryption/__init__.py:26`; §9 |
| Keep-alive | `aa 01` (power read) every 2–5 s while connected | likely harmless | `egold/Products/H6004.md:156-168`; `teh-hippo/…/coordinator.py:155-158` |
| Pairing / bonding | none | likely | §11 |
| Concurrency | one central at a time; a connected lamp stops advertising | likely | `damient/docs/protocol/ble.md:41-43` |

---

## 1. Evidence base

### 1.1 Who knows what, and how much to trust it

| Source | BLE evidence | Trust |
|---|---|---|
| **teh-hippo** | <ul><li>Full HA integration with both encryption schemes and a fail-closed selection policy (`custom_components/ha_govee_led_ble/govee_encryption/session.py`, `__init__.py`).</li><li>Kaitai layouts in `tools/ble/kaitai/speculative/govee_encryption.ksy`.</li><li>A large test suite with owner-reported cases: H6076 V1 at `tests/test_govee_encryption.py:2071-2135`; H6097 advertisement at `:1495-1505`.</li><li>Supports H6072, H607C, H6076 and others (`README.md:23-25`).</li></ul> | **High** for link behaviour. It is the most complete and the most defensive. Its encryption `.ksy` is self-labelled speculative (`govee_encryption.ksy:4-13`). |
| **damient** | <ul><li>Protocol doc built only from physical units (`docs/protocol/ble.md:10-16`).</li><li>Real on-air captures of the V1 handshake on an H6008 (`tests/fixtures/ble-captures/H6008/encoded.txt`).</li><li>H6022 table lamp fully driven over the encoded link (`devices/H6022.yaml:56-69`, `:385-401`).</li><li>Measured timings (`devices/H61A0.yaml:299-306`, `devices/H6008.yaml:154-165`).</li></ul> | **High**. Hardware captures and measurements. |
| **lasswellt** | <ul><li>V2 (AES-GCM) implementation "confirmed against a real H1270 (power, brightness and colour all verified on hardware)" (`custom_components/govee/api/ble_crypto.py:9-12`).</li><li>Real H1270 key vector (`tests/test_ble_crypto.py:24-26`).</li><li>Issue #59 research on plaintext silently failing (`docs/_research/2026-04-13_ble-demotion-issue-59.md`).</li></ul> | **High** for V2. **Medium** for its selection rule, which handles only V2 (§14). |
| **homebridge** | <ul><li>V2 implementation and "real frames seen on the wire with an H3001" (`lib/utils/ble-crypto.test.js:9-19`).</li><li>Connect-per-command BLE client (`lib/connection/ble.js:258-347`).</li></ul> | **High** for its vectors (12-byte tag variant). **Medium** for the "do not subscribe" advice (§14). |
| **egold** | Per-model notes from hardware: H6004 GATT properties, write-type enforcement, keep-alive and idle timeout (`Products/H6004.md:40-68`, `:156-186`); H5080 plug auth (`Products/H5080.md:56-135`). | **High** for H6004. **Low** for `Products/H6072.md`, which is titled "# H6199" (`:1`) and lists the power-on frame as a keep-alive (`:28`). |
| **dreamsync** | Plaintext BLE output with an `aa 01` keep-alive every 2 s (`src/dreamsync/output/govee_ble.py:116-120`, `:483-496`) | Medium. No encryption, so it would fail on encoded lamps. |
| **Beshelmek** | Plaintext writes only (`custom_components/govee-ble-lights/light.py:33-35`, `:303-314`) | Low for current lamps. Predates encryption. |
| wez, Galorhallen, Fefedu, JimmyJammed, Mavrrick | <ul><li>No GATT light control.</li><li>wez: "there is no BLE support in Govee2MQTT" (`wez_govee2mqtt/docs/SKUS.md:7-8`).</li><li>Fefedu only scans H512x buttons passively (`Fefedu973_govee-control-center/README.md:7`; `server/ble.js:9-15`).</li></ul> | Not applicable |

### 1.2 Hardware data points for the encryption question

| Model | Kind | Link observed | Evidence | Source |
|---|---|---|---|---|
| H6008 | bulb | **V1**, flag `0x40`, **no `2b12` characteristic** | <ul><li>Capture of the handshake and commands.</li><li>Plaintext gets silence.</li><li>The BLE firmware updated between sessions, to 1.01.25.</li></ul> | `damient/tests/fixtures/ble-captures/H6008/encoded.txt:1-36`; `silence.txt:1-30`; `damient/devices/H6008.yaml:204-218` |
| H6022 | **table lamp** (Table Lamp 2) | **V1**, flag `0x40`, pact 2/2 | Every capability driven over the encoded link, including Wi-Fi provisioning | `damient/devices/H6022.yaml:56-69`, `:385-391`, `:442-446` |
| H61A0 | neon rope | plaintext | 20-byte frames over raw GATT; no handshake mentioned | `damient/devices/H61A0.yaml:328-334`; `damient/docs/protocol/ble.md:12-16` ("two families … do not speak the same dialect") |
| H6076 | **floor lamp** (closest sibling) | **V1** on one reporter's unit (hw 3.05.00, sw 1.04.05); marker `01 01` | Owner report reproduced as a test | `teh-hippo/tests/test_govee_encryption.py:2071-2135`; `…/kaitai/speculative/h6076_music_write.ksy:9-12`; `h6076_music_ack.ksy:9-11` |
| H6076 | floor lamp | plaintext (advert `0x8801`, marker read refused) | A teh-hippo test of its plaintext policy. Provenance not stated. | `teh-hippo/tests/test_govee_encryption.py:1518-1546` |
| H6072 | floor lamp | plaintext **dropped** | Field reports in lasswellt #59 | `lasswellt/docs/_research/2026-04-13_ble-demotion-issue-59.md:21`, `:62-71` |
| H60B0 | uplighter floor lamp | plaintext **dropped** | lasswellt #59. teh-hippo lists it as supported, with dynamic encryption. | same, `:66`; `teh-hippo/README.md:31` |
| H60B2 | tree floor lamp | **V1 required** | Profile flag, confirmation issue 603 | `teh-hippo/custom_components/ha_govee_led_ble/const.py:2011-2015` |
| H6097 | (light) | encrypted, flag `0x43`, pact 2/1 | Owner-supplied advertisement record | `teh-hippo/tests/test_govee_encryption.py:1495-1505` |
| H1270 | (light) | **V2**, marker `01 02 00` | Hardware-verified power, brightness and colour; real device key | `lasswellt/custom_components/govee/api/ble_crypto.py:9-12`; `tests/test_ble_crypto.py:24-26`, `:162-168` |
| H3001 | solar string lights | **V2** with a 12-byte tag | Real app capture of the handshake and a command | `homebridge/lib/utils/ble-crypto.test.js:9-19`; `homebridge/CHANGELOG.md:241` |
| H6199 | strip | plaintext works (slow) | lasswellt allowlist | `lasswellt/custom_components/govee/api/ble.py:106-108` |

### 1.3 What exists about the H8076 itself

No source has any BLE data for the H8076. Every mention of the SKU:

- **LAN list.** Govee's LAN list: `damient/docs/lan-supported-devices.json:267` ("Govee Floor Lamp (H8076A)"), `damient/docs/lan-supported-devices.md:310`, and `damient/devices/listed/govee-lan.yaml:289`.
- **Galorhallen model tables.** `light_capabilities.py:546-547` lists both `H8076` and `H8076A`. `data/model_scenes.json:352-353` gives scene set `c7c91e18`. `SUPPORTED_DEVICES.md:274-275`.
- **homebridge model list.** `lib/utils/constants.js:631`, in the generic `models.rgb` list next to `H8072` and `H807C` (`:630-632`). Changelog: `CHANGELOG.md:517`.
- **lasswellt copies of the homebridge list.** `hb_constants.js:600`, `hb/constants.js:600`.
- **Cloud fixture.** `disforw_goveelife/tests/fixtures/device_responses/h8076_2025-10-16.json`. Its device ID is anonymised (`AA:BB:CC:DD:EE:FF:00:82`), so it carries no MAC.

**Consequence.** Everything below is inferred from siblings and from protocol-wide behaviour, and the verdicts say so. The only H8076 fact relevant here is that Galorhallen keys both `H8076` and `H8076A`. The lamp may report either string. That matters for name matching (§2.1) and for the V2 identity (§8.3).

---

## 2. Discovery: names and advertisement data

### 2.1 Advertised local names

| Name family | Example | SKU | Source |
|---|---|---|---|
| `Govee_<SKU>_<4 hex>` | `Govee_H6022_646E`, `Govee_H617A_325A`, `Govee_H6072_754B` | field 2 | `damient/devices/H6022.yaml:386-387`; `homebridge/lib/connection/ble.js:435`; `lasswellt/custom_components/govee/ble_advertisement.py:48-61` |
| `ihoment_<SKU>_<4 hex>` | `ihoment_H6008_F409` | field 2 | `homebridge/lib/connection/ble.test.js:59` |
| `GBK_<SKU>_<4 hex>` | `GBK_H0004_6BAF` | field 2 | `damient/docs/protocol/ble.md:80`; `damient/packages/rust/src/ble/scan.rs:150` |
| `Minger_<SKU>…` | | field 2 | `damient/docs/protocol/ble.md:82`; `teh-hippo/custom_components/ha_govee_led_ble/manifest.json` (H6076 matchers) |
| `GVH_<SKU>…` | | field 2 | teh-hippo `const.py:98-101` |
| `GV<SKU><4 hex>`, SKU starting `H` or `R` | `GVH600812E5` (H6008) | 5 chars after `GV` | `damient/docs/protocol/ble.md:81`, `:85-88`; `damient/packages/rust/src/ble/scan.rs:155`; `damient/devices/H6008.yaml:205-207` |
| `GV<4 digits>…`, `H<SKU>_…` | `GV6076…`, `H6076_…` | | `teh-hippo/custom_components/ha_govee_led_ble/const.py:98-101` (regex); its manifest lists `ihoment_H6076*`, `Govee_H6076*`, `Minger_H6076*`, `GBK_H6076*`, `GVH_H6076*`, `GVH6076*`, `GV6076*`, `H6076_*` (`manifest.json:262`, `:297-315`) |

- **Prefix lists differ between sources.**
  - lasswellt: `Govee_`, `ihoment_`, `GBK_` (`ble_advertisement.py:45`; `manifest.json:5-9`).
  - dreamsync: `Govee_`, `ihoment_` (`govee_ble.py:58`).
  - damient: `GBK_`, `GOVEE`, `GVH`, `GVR`, `IHOMENT_`, `MINGER_` (`damient/packages/rust/src/ble/scan.rs:16`).
  - **Match the union.**
- **"A name family is not a dialect."** The name says nothing about plaintext versus encryption (`damient/docs/protocol/ble.md:93-95`).
- **Suffix.**
  - homebridge: the four hex digits are "the last two bytes of their MAC (e.g. Govee_H617A_325A for …:32:5A)" (`homebridge/lib/connection/ble.js:433-436`; `ble.test.js:7-9`).
  - A real owner H6022 at `de:b6:41:06:13:73` advertises `Govee_H6022_1373` (`homebridge/lib/connection/ble-scan.test.js:18-20`, `:42`).
  - damient: in the `GV` form the digits are "the last two bytes of the device's Wi-Fi MAC, with the final byte one higher" (`damient/docs/protocol/ble.md:85-88`).
  - egold: "The Wi-Fi MAC is the BLE MAC **minus one**" (`egold/Products/H6004.md:37`).
  - These agree: **suffix = the last two bytes of the BLE address = Wi-Fi MAC + 1 on the last byte.**
- **Binding the advertisement to the lamp the app already knows** (H8076: likely).
  - **Cloud ID → BLE MAC.** lasswellt says "Cloud IDs carry the BLE MAC with two extra leading octets, e.g. `11:66:C0:EB:32:C1:19:FC` for MAC `C0:EB:32:C1:19:FC`" (`lasswellt/custom_components/govee/ble_advertisement.py:64-74`). That MAC is the H1270 whose V2 identity is in lasswellt's tests (`tests/test_ble_crypto.py:24`).
  - **LAN ID → name suffix.** damient's H6022: "the tail carries the last two bytes of the identity lan reports" (`H6022.yaml:386-388`, also `:447-449`).
  - wez hedges: "for some devices the device ID is a superset of the BLE MAC" (`wez_govee2mqtt/docs/FAQ.md:68-70`).
  - **So:** compare the name suffix with the last two octets of `DiscoveredLamp.device` from the LAN scan. Accept an exact match, or a last byte that differs by ±1. Then confirm after connecting (§8.3, §10.4).

**My matcher.** Tested on 20 names in the script (§4 of its output):

```
^(?:(?:ihoment|Govee|Minger|GBK|GVH)_(H[0-9A-Z]{4}A?)(?:_([0-9A-F]{4}))?
   |GV(H[0-9A-Z]{4}A?)([0-9A-F]{4})?
   |GV([0-9]{4})([0-9A-F]{4})?            (SKU = "H" + digits)
   |(H[0-9A-Z]{4}A?)_([0-9A-F]{4}))$      case-insensitive
```

- It accepts `ihoment_H8076_1A2B`, `Govee_H8076_1A2B`, `GBK_H8076_1A2B`, `Minger_H8076_1A2B`, `GVH80761A2B`, `H8076_1A2B`, `Govee_H8076A_1A2B` and `GVH8076A1A2B`.
- It rejects unrelated names.
- The optional `A` covers a lamp that names itself `H8076A`. teh-hippo's regex does not allow that (`const.py:98-101`).
- **H8076 verdicts.** That it uses one of these families: likely. Which one: unknown. damient's 2023-era H6022 lamp uses `Govee_…` (`H6022.yaml:386`).

### 2.2 Manufacturer-specific advertisement data

```
byte 0     flags        bit 0x40 = takes encoded (encrypted) frames only; low nibble = layout version (0 is invalid)
bytes 1-2  88 EC        signature
bytes 3-4  pactType     u16 big-endian  (firmware protocol generation)
byte 5     pactCode
bytes 6..  unknown tail (kept opaque)
```

Sources:
- `damient/docs/protocol/ble.md:122-140`;
- `damient/packages/rust/src/ble/scan.rs:57-102`;
- `teh-hippo/custom_components/ha_govee_led_ble/advertisement.py:17-39`;
- `teh-hippo/tools/ble/kaitai/speculative/govee_encryption.ksy:25-39`.

**The OS splits this field.** It treats bytes 0–1 as a little-endian "company ID", so the reported ID changes with the flags byte: `0x8843` (encrypted, version 3), `0x8801`, `0x8803`, and so on (`damient/docs/protocol/ble.md:135-137`; `teh-hippo/…/advertisement.py:24`).

- **iOS hands over the whole field.** CoreBluetooth's `kCBAdvDataManufacturerData` (and react-native-ble-plx's base64 `manufacturerData`) contain the company-ID bytes too. So on iPhone you read byte 0 = flags and bytes 1–2 = `88 EC` directly. *That is platform knowledge, not from the repos.* noble does the same: homebridge's real H6022 record is the raw string `4388ec00020101` (`ble-scan.test.js:42`).
- **Never filter on one company ID.** lasswellt's manifest matches only `34819` = `0x8803` (`manifest.json:9`; `const.py:659`), which misses every encrypted (`0x88 4x`) advertisement. Match on `raw[1..2] == 88 EC` instead.

Parsed by my script:

| Raw bytes | Encrypted only | Version | Pact | Source |
|---|---|---|---|---|
| `43 88 ec 00 02 02` | yes | 3 | 2/2 | H6022, `damient/devices/H6022.yaml:388-389` |
| `43 88 ec 00 01 01 01 00` | yes | 3 | 1/1 | H6008, `damient/tests/fixtures/ble-captures/H6008/encoded.txt:6-8` |
| `43 88 ec 00 02 01 01` | yes | 3 | 2/1 | owner H6022, `homebridge/lib/connection/ble-scan.test.js:18-20`, `:42` |
| `43 88 ec 00 02 01 00` | yes | 3 | 2/1 | owner H6097, `teh-hippo/tests/test_govee_encryption.py:1497` |
| `01 88 ec 00 01 01` | no | 1 | 1/1 | teh-hippo test, `:1411`, `:1423` |
| `40 88 ec 00 01 01 00` | yes | **0 (invalid)** | n/a | teh-hippo test, `:1422`, `:1427-1435` |

- **Read it live, keep it sticky.** "A device file records nothing from this field. It is read live at each scan, because a firmware update can raise the encoding bit on a device that shipped without it" (`damient/docs/protocol/ble.md:137-140`). The H6008's BLE firmware did update between damient's sessions (`H6008.yaml:216-218`).
- **teh-hippo** records any `0x40` it ever sees as "advertised encryption" and keeps it, even when later adverts lack it (`teh-hippo/tests/test_govee_encryption.py:1406-1413`). It also treats an `0x40` bit in a record with an invalid version 0 as encryption evidence (`advertisement.py:30-34`; test `:1438-1451`).
- **Advert plus scan response.** Devices can repeat the field in the scan response (damient's H6008 payload repeats, `scan.rs` test, `encoded.txt:6-8`). iOS merges both into one dictionary, so keep a sticky OR of the `0x40` bit across every callback.
- **H8076.** The layout: likely. The flag value: unknown. That is the first thing to read (§15.2).

### 2.3 Scanning on iOS

- **No service-UUID filter is evidenced.**
  - Every source matches names, plus lasswellt's manufacturer-ID matcher. teh-hippo has 368 `local_name` matchers and no `service_uuid` or `manufacturer_id` matcher (`manifest.json`).
  - Beshelmek uses the **characteristic** UUID `…2b11` as a `service_uuid` matcher (`custom_components/govee-ble-lights/manifest.json:9-11`), which is almost certainly a mistake.
  - So scan with no service filter (`scanForPeripherals(withServices: nil)`), in the foreground. Match by name or by the `88 EC` signature.
  - *Platform knowledge, not from the repos:* iOS cannot scan in the background without a service-UUID filter. That is acceptable for an app used in the foreground.
- **A connected lamp is invisible.** "One connection at a time. A connected device stops advertising, so a scan returns nothing while another controller holds the link" (`damient/docs/protocol/ble.md:41-43`). If the Govee Home app (on any phone) is connected, this app will not see the lamp.
- **After a drop, it is silent.** "A device that drops a link stays silent for some seconds before it advertises again" (`damient/docs/protocol/ble.md:45-47`). Retry scans for at least ~10 s.
- **No MAC on iOS.** CoreBluetooth hides the Bluetooth address and gives a per-phone UUID. homebridge: "CoreBluetooth never exposes MAC addresses … match on that [name suffix] instead" (`homebridge/lib/connection/ble.js:433-436`). lasswellt: "on macOS `address` is a CoreBluetooth UUID rather than a MAC" (`ble_crypto.py:131-132`). Persist the peripheral UUID after the first successful bind, and re-bind by name suffix if it changes.

---

## 3. GATT layout, write type, notifications

| Attribute | UUID | Properties | Use | Sources |
|---|---|---|---|---|
| Service | `00010203-0405-0607-0809-0a0b0c0d1910` | | light control | `teh-hippo/…/transport.py:6`; `damient/docs/protocol/ble.md:37`; `damient/packages/rust/src/ble/mod.rs:40`; `homebridge/lib/utils/ble-protocol.js:59`; `lasswellt/docs/govee-protocol-reference.md:1436`; `dreamsync/src/dreamsync/output/govee_ble.py:54` |
| Write | `00010203-0405-0607-0809-0a0b0c0d2b11` | read, write-without-response | every frame | `transport.py:7`; `egold/Products/H6004.md:44`; `homebridge/lib/utils/ble-protocol.js:60`; `Beshelmek/…/light.py:33` |
| Notify | `00010203-0405-0607-0809-0a0b0c0d2b10` | read, notify | acks, read replies, handshake replies | `transport.py:8`; `egold/Products/H6004.md:45`; `homebridge/lib/utils/ble-protocol.js:64` |
| Encryption marker | `00010203-0405-0607-0809-0a0b0c0d2b12` | read | link version (§6.2) | `transport.py:9`; `lasswellt/custom_components/govee/api/ble_crypto.py:35-36`; `lasswellt/docs/govee-protocol-reference.md:1439` |

**Exceptions that do not apply to the H8076** (unlikely):
- H615B writes to `…2b10` (`homebridge/lib/utils/device-capabilities.js:143-144`; `ble-protocol.js:61`). lasswellt calls this "community-reported; not confirmed" (`govee-protocol-reference.md:1442`).
- H6104 uses a legacy UART `0000ffe1-…`. On it, `2b12` belongs to the **OTA service `…1912`** and is not encryption data (`lasswellt/custom_components/govee/api/ble.py:79-82`, `:538-546`). teh-hippo therefore only looks for `2b12` under `1910` (`session.py:86-96`). A test proves a `2b12` under `1912` is ignored (`tests/test_govee_encryption.py:1538-1545`).

**Write type: always write *without* response.** H8076: likely.

- **H6004 refuses with-response writes.** It advertises only `write-without-response` on `2b11`. A write request fails with `[org.bluez.Error.NotPermitted] Write not permitted`. That is a firmware rule, reproduced on two adapters (`egold/Products/H6004.md:47-63`).
- **The H6005 accepts them** (`:58-63`).
- **damient:** "the write characteristic **refuses** a write with a response, with `Write Not Permitted`" (`damient/docs/protocol/ble.md:110-113`).
- **Every implementation uses without-response:**
  - teh-hippo `coordinator.py:2218`, `session.py:213`;
  - lasswellt `ble.py:591`, `ble_crypto.py:212`;
  - homebridge `writeAsync(buffer, true)` (`lib/connection/ble.js:540-545`);
  - dreamsync `govee_ble.py:576`;
  - Beshelmek `light.py:303`.
- **Consequence: no delivery proof.** No GATT-level confirmation exists. "A link that goes down too soon after a write loses it. Nothing reports the loss" (`damient/docs/protocol/ble.md:113-116`). Only the notification ack (below) proves receipt.

**Notifications.** H8076: likely.

- **Subscribe to `2b10` before the first write.**
  - damient subscribes in `open()` before the handshake (`damient/packages/rust/src/ble/link.rs:57-110`). "`replies` must already be subscribed: the device answers within milliseconds, and a reply that arrives before the subscription is lost" (`session.rs:14-15`).
  - lasswellt: "The device is only known to honour encrypted writes with notifications subscribed" (`ble_crypto.py:180-182`).
- **The device answers a `33` write as `33 <cmd> <status>`.**
  - "A status of `00` says the firmware accepted the frame. It does **not** say the firmware applied it" (`damient/docs/protocol/ble.md:101-108`).
  - egold: "The ack is **identical whether the bulb acts on the frame or ignores it**" (`egold/Products/H6004.md:170-186`).
  - In damient's capture, `33 01 01` (on) is acknowledged as `33 01 00 … 32`, so byte 2 is a status, not the new state (`encoded.txt:35-36`).
- **Other replies on the same channel:**
  - `aa <cmd> …` read replies (`damient/docs/protocol/ble.md:319-337`);
  - `a1 11 <status>` once after a provisioning transfer (`:427-429`);
  - A3 upload acks (`teh-hippo/tools/ble/kaitai/speculative/h6076_music_ack.ksy:9-12`);
  - handshake replies (§7, §8).
- **Under V1 or V2 every notification is encrypted.** Decrypt it before parsing (`damient/docs/protocol/ble.md:685-687`; `teh-hippo/…/session.py:305-320`).
- **Timing.** Replies normally arrive "within 100 ms" (`teh-hippo/…/const.py:260-261`). damient's capture shows ~60 ms (`encoded.txt:10-11`). homebridge: "A light answers in about 30ms" (`ble-protocol.js:79`).

---

## 4. Frames on the link (summary; details in `packets.md`)

- **The 20-byte frame.** `proType, command, payload…, zero padding, XOR(bytes 0..18)` (`damient/docs/protocol/ble.md:51-58`). Under encryption the XOR is computed on the plaintext, before encrypting (`:685-686`; `damient/packages/rust/src/ble/encode.rs:7-8`).
- **`A5` host-colour frames are the exception.** They are short, end in a SUM, and on encoded devices stay **in the clear** (`damient/docs/protocol/ble.md:634-641`, `:682-683`). For example `a5 02 83 ff 00 00 29` renders red (`damient/tests/fixtures/ble-captures/H6008/color.txt:12`).
- **Worked frames.** All verified by the script:

| Frame | Bytes |
|---|---|
| Power on | `33 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 33` |
| Power off | `33 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 32` |
| Brightness 50 % | `33 04 32 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 05` |
| Red, 7-segment mask (`packets.md` §6.3) | `33 05 15 01 ff 00 00 00 00 00 00 00 7f 00 00 00 00 00 00 a2` |
| Power read / keep-alive | `aa 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 ab` |
| Firmware read | `aa 06 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 ac` |

- **No JSON on BLE.** The JSON form exists only on LAN, where the same frame travels base64-encoded inside `ptReal`. Power on, for example: `{"msg":{"cmd":"ptReal","data":{"command":["MwEBAAAAAAAAAAAAAAAAAAAAADM="]}}}` (`packets.md` §4; `lan.md` §4.6).

---

## 5. Do newer Govee lights reject plain BLE frames? (the crucial question)

### 5.1 Yes: an encrypted link is common, and plaintext fails silently

- **damient H6008 (bulb, BLE firmware 1.01.25).**
  - "Two sweeps, 512 frames, one every 180 ms, with the notify characteristic subscribed throughout. No notification arrived and no write raised an error" (`silence.txt:5-6`).
  - "A plaintext frame draws no notification and no error, and that silence is the encoding and not a missing dialect" (`damient/devices/H6008.yaml:210-212`).
  - The same frames work once encoded (`encoded.txt:27-36`).
- **damient's rule:** "A device that sets bit `0x40` of the flags byte (§1.5) takes encoded frames only. A plaintext frame of §2 or §3 gets no answer at all: the silence is the same as §7, so the flag is the only sign" (`damient/docs/protocol/ble.md:680-683`).
- **lasswellt.**
  - "Newer Govee SKUs silently discard the plaintext 20-byte frames … They accept the very same frames wrapped in AES-GCM after a session handshake" (`ble_crypto.py:3-5`).
  - In issue #59, four SKUs (H6072, H61E1, H60B0, H612A) "advertise BLE but don't respond to our current command set" (`docs/_research/2026-04-13_ble-demotion-issue-59.md:11`, `:21`, `:60-71`).
  - The H1270 was "read as 'advertises BLE but ignores writes' before ble_crypto existed" (`ble.py:109-112`).
- **homebridge.** "Encrypted models refuse the plain frame. Because writes are unacknowledged, they refuse it silently" (`lib/connection/ble.js:308-311`). The H3001 needed V2 (`CHANGELOG.md:241`).
- **teh-hippo** builds a fail-closed selector. It never sends control plaintext after a failed negotiation (`session.py:70-165`, `:219-268`; test `test_failed_negotiation_never_sends_control_plaintext`, `tests/test_govee_encryption.py:1899-1900`).

### 5.2 But not universal

- **Plaintext devices still exist.** damient's H61A0 rope (firmware 2.06.02) takes plain frames (`damient/devices/H61A0.yaml:328-334`), and damient's doc covers "two families … they do not speak the same dialect" (`ble.md:12-16`). lasswellt's H6199 works in plaintext (`ble.py:106-108`).
- **teh-hippo allows plaintext only with evidence.** It selects plaintext only when there is positive plaintext evidence and no encryption evidence (`session.py:121-143`, `:144-153`).

### 5.3 Verdict for the H8076

| Question | Verdict | Confidence | Why |
|---|---|---|---|
| The lamp speaks the Govee GATT service and 20-byte frames | **likely** | high | universal across every light in the sources |
| Plaintext frames alone control it | **unlikely** | medium | <ul><li>Its sibling H6076 negotiated V1 on a reporter's unit (software 1.04.05).</li><li>The sibling floor lamps H6072 and H60B0 drop plaintext (lasswellt #59); H60B2 requires V1.</li><li>The 2023-era H6022 lamp is encoded.</li><li>Firmware can raise the flag later (`damient/docs/protocol/ble.md:137-140`).</li></ul> |
| It uses V1 | **likely** | medium | Every floor and table lamp with known evidence (H6076, H6022, H60B2) is V1. V2 evidence exists only for H1270 and H3001. |
| It uses V2 | **unknown** | low | no lamp evidence either way |
| An app can implement the encryption | **likely** (effectively confirmed for the schemes) | high | Two independent implementations per scheme; real hardware vectors reproduced byte for byte (§7, §8) |

**So:** BLE control of the H8076 is likely to work **only if the app implements the link encryption**. Ship plaintext, V1 and V2. Choose at connect time from the advertisement flag and the `2b12` marker (§6), and probe if both are absent. Do not assume plaintext.

---

## 6. Choosing the link mode at connect time

### 6.1 Evidence available to the app

| Evidence | Meaning | Source |
|---|---|---|
| Advertisement flags bit `0x40` | encrypted frames only (at least V1) | `damient/docs/protocol/ble.md:130-132`, `:680-683`; `teh-hippo/…/session.py:83-84` |
| Advertisement flags without `0x40` | positive plaintext evidence | `teh-hippo/…/advertisement.py:35-36`; `coordinator.py:1448` |
| `2b12` present under `1910` | read it (§6.2) | `teh-hippo/…/session.py:86-111` |
| `2b12` absent | **not** proof of plaintext (the encoded H6008 has none) | `damient/devices/H6008.yaml:208-209` |
| Remembered requirement | once encryption was required, keep requiring it | `teh-hippo/…/session.py:83-84`, `:149-150`; `teh-hippo/CONTRIBUTING.md:77` ("required encryption takes precedence") |

### 6.2 The `2b12` marker

- **Layout** (from `teh-hippo/tools/ble/kaitai/speculative/govee_encryption.ksy:40-56`):

```
format 1:  01 <version> [unknown tail]
format 2:  02 <version> <flag> <pactType u16 BE> <pactCode> [unknown tail]
version:   0 = plaintext, 1 = V1, 2 = V2
```

- **Validation.** teh-hippo accepts format ∈ {1, 2} and version ∈ {0, 1, 2}; anything else is an invalid marker (`session.py:109-111`). Its selection matrix (`tests/test_govee_encryption.py:1137-1150`):

| Advert `0x40` seen | Marker | Selected |
|---|---|---|
| no | absent | 0 (plaintext) |
| yes | absent | 1 |
| no | `01 00` | 0 |
| yes | `01 00` | 1 (the advert wins) |
| no | `01 01` | 1 |
| yes | `01 02` | 2 |
| no | `02 02 00 01 02 03` | 2 |
| no | `02 01 00 01 02 03` | 1 |

- **lasswellt's rule.** It reads only byte 1 and treats `== 2` as encrypted. "Byte 0 is something else and reads 0x01 on a version-2 device" (`ble_crypto.py:42-46`, `:163-167`). Its H1270 marker is `01 02 00` (`tests/test_ble_crypto.py:162-168`). This agrees with teh-hippo's format 1 / version 2. But lasswellt would treat a V1 device (`01 01`) as plaintext, and an absent marker as plaintext (`ble_crypto.py:163-165`), so the H6008 would fail.
- **A failed marker read is not plaintext.** In a teh-hippo test the marker read on an H6076 fails with `BleakError("Not permitted")` (`tests/test_govee_encryption.py:1535-1537`). teh-hippo then allows plaintext only because the advertisement said plaintext (`0x8801`). lasswellt deliberately lets a failed read propagate rather than "answering plaintext" (`ble_crypto.py:156-161`).

### 6.3 Recommended algorithm for the app

This merges teh-hippo's policy with a probe step for when evidence is missing. teh-hippo itself never probes (`session.py:86`: "absence alone never causes a read or probe").

```
required := persisted per lamp (0 if never seen), raised to 1 if any advert had flag 0x40
marker   := read 2b12 under service 1910 if present  ->  version 0/1/2, or ERROR, or ABSENT
if marker is a valid version v:     mode := max(v, required)
elif marker is ABSENT:              mode := required if required > 0
                                    else if advert seen without 0x40: 0
                                    else PROBE
elif marker is ERROR:               mode := required if required > 0
                                    else if advert seen without 0x40: 0
                                    else PROBE
PROBE (only when nothing says encrypted):
   1. plaintext `aa 01` read; reply within 500 ms           -> mode 0
   2. V1 step 1 (§7.3); `E7 01` reply within 2 s             -> mode 1
   3. V2 request (§8.2), only if MTU >= 53; `E7 11 00` reply  -> mode 2
   4. otherwise fail (do not send control frames)
persist max(required, mode) as the lamp's requirement; never lower it automatically
```

- **Why probing is safe.** A plaintext `aa 01` is a read with no side effect. An encrypted device ignores it in silence (`silence.txt:14-25`). The handshake frames carry nothing but random padding or keys (`damient/docs/protocol/ble.md:697`; `damient/packages/rust/src/ble/encode.rs:150-151`, `:197-198`).
- **Fail closed.** If negotiation fails, disconnect. Never send the command as plaintext.
  - lasswellt drops the link because "Keeping it would send the next command as plaintext, which an encrypted device discards without raising" (`lasswellt/custom_components/govee/api/ble.py:554-559`).
  - teh-hippo raises `encrypted_setup_failed` (`coordinator.py:1514-1523`).

---

## 7. V1: the "encoded link" (AES-128-ECB + RC4 tail)

**Implemented by:**
- teh-hippo `custom_components/ha_govee_led_ble/govee_encryption/__init__.py:50-78` and `session.py:223-227`, `:280-281`, `:295-313`;
- damient `packages/rust/src/ble/encode.rs`, `session.rs`, `link.rs`.

**Verified on hardware** by damient (H6008 capture, H6022 lamp) and by a teh-hippo H6076 owner report.

### 7.1 Base key

| Spelling | Value | Source |
|---|---|---|
| hex | `4d616b696e674c696665536d61727465` | `teh-hippo/…/govee_encryption/__init__.py:22` (`KEY_COMMUNICATION`) |
| base64 parts, joined | `TWFraW` `5nTGlm` `ZVNtYX` `J0ZQ==` | `damient/packages/rust/src/ble/encode.rs:22-25`, decoded at `:29-37` |
| ASCII | `MakingLifeSmarte` | my script: both spellings decode to these 16 bytes |

- teh-hippo: "V1 is the vendor's unauthenticated AES-ECB/RC4 scheme … The vendor-global constants are not per-device secrets" (`__init__.py:3-4`).
- damient: "a base seed every device of a generation takes" (`ble.md:688-690`).

### 7.2 The transform (length-preserving)

```
encode(frame, key):
    n = len(frame) // 16 * 16
    out  = AES-128-ECB-encrypt(key, frame[0:n])          # whole blocks only, no padding
    out += RC4(key).keystream XOR frame[n:]              # RC4 restarted from the key for EVERY frame
decode(frame, key): same, with AES-ECB-decrypt; the RC4 tail is its own inverse
```

- **Sources.** `teh-hippo/…/__init__.py:50-60`. damient's `apply()` and `stream_into()` (`encode.rs:102-133`) and its key schedule (`:137-150`) are textbook RC4, initialised once and copied for each frame (`:122`).
- **Same key for both stages.** The AES and RC4 keys are the same 16 bytes.
- **A 20-byte frame** gets AES on bytes 0–15 and RC4 on bytes 16–19.
- **A 5-byte frame** gets RC4 only: "A frame shorter than one block takes the stream stage alone" (`encode.rs:274-279`).
- **My script:**
  - My RC4 matches `cryptography`'s ARC4.
  - Because RC4 restarts per frame, bytes 16–18 encode to the same three bytes in every frame where they are zero. Under the H6008 seed that is always `46 03 93`.
  - Identical plaintexts give identical ciphertexts: an ack equal to the command is byte-identical on the air.
  - This is a weak cipher. It is obfuscation, not security.

### 7.3 Handshake (once per connection, after notifications are up, before any command)

| Step | Host writes (plaintext, then encoded under the **base** key) | Device notifies (decode under the **base** key) |
|---|---|---|
| 1 | `E7 01 <17 random bytes> <XOR>` | `E7 01 <16-byte session seed> <1 opaque byte> <XOR>` |
| 2 | `E7 02 <17 random bytes> <XOR>` | the same frame, echoed |

**Sources:**
- `damient/docs/protocol/ble.md:688-697`;
- `damient/packages/rust/src/ble/session.rs:22-49`; both steps use `base.encode` at `:30-33` and `:40-43`;
- `teh-hippo/…/__init__.py:63-78`: `build_v1_handshake` always uses `KEY_COMMUNICATION`;
- `teh-hippo/…/session.py:223-227`: the session key is `reply.body`;
- the reply layout `magic, opcode, body[16], unknown_padding[1], checksum` is at `teh-hippo/…/govee_encryption.ksy:57-68`.

**Validation and step order.**
- Check that the reply is 20 bytes, decodes under the base key, has magic `E7`, opcode 1 or 2, and an XOR of zero (`teh-hippo/…/__init__.py:71-78`).
- Take the seed only from an `E7 01` reply, and the confirmation only from an `E7 02` reply. "A duplicate key response is not confirmation of the next phase" (`teh-hippo/…/session.py:297-300`).
- damient skips unrelated notifications while waiting (`session.rs:52-55`).

**Timeouts per step.**
- damient 2 s (`damient/packages/rust/src/ble/transport/options.rs:61`);
- teh-hippo 6 s (`session.py:26`);
- the device answered in ~60 ms (`encoded.txt:10-11`).

**The real H6008 handshake** (`damient/tests/fixtures/ble-captures/H6008/encoded.txt:19-25`). All rows reproduced by my script:

```
step 1  > plain  e7 01 40 3c 92 24 d5 0c 2f 34 5c 71 ee 3b 8a 91 93 48 0d db
        > wire   62 50 d9 65 7e 67 28 e3 d9 84 b1 78 90 23 de 6e fb a6 4d 84   (base key)
        < wire   86 de b2 b9 88 89 88 3f cd 9f 73 9b d9 08 8c c8 23 97 4d e8
        < plain  e7 01 d1 ff 2c 59 86 b4 e1 0e 3c 69 96 c4 f1 1e 4b 79 0d b7   (base key; XOR ok)
                 session seed = d1 ff 2c 59 86 b4 e1 0e 3c 69 96 c4 f1 1e 4b 79 (bytes 2..17)
step 2  > plain  e7 02 cd a8 74 1a 5f 8d ff ee 6a 00 84 3c 88 d6 6c 67 11 bb
        > wire   e4 02 cb 2f 06 35 3a ca cb dc 02 ef b4 6b 8d fc 04 89 51 e4   (base key, not the seed)
        < wire   e4 02 cb 2f 06 35 3a ca cb dc 02 ef b4 6b 8d fc 04 89 51 e4   (echo)
```

**A deterministic handshake for unit tests.** My script, noise `01..11`. Real code must use random noise:

```
step 1 plain  e7 01 01 02 03 04 05 06 07 08 09 0a 0b 0c 0d 0e 0f 10 11 e7
step 1 wire   77 d9 a9 97 f4 36 1d 19 7d 5d d8 22 e1 ab 5d 60 67 fe 51 b8
step 2 plain  e7 02 01 02 03 04 05 06 07 08 09 0a 0b 0c 0d 0e 0f 10 11 e4
step 2 wire   23 ad 54 c1 cf a7 da eb 13 0c 55 58 f6 51 f3 4f 67 fe 51 bb
```

### 7.4 After the handshake

- **Every frame uses the session seed.** Every `33`, `aa`, `a1` and `a3` frame is encoded under the session seed, and every notification is decoded under it.
  - After decoding, check length 20 and XOR (`teh-hippo/…/session.py:309-313`).
  - The capture: power off `33 01 00 … 32` → wire `56 09 fb 54 ae 00 14 77 61 7a 47 b3 4b 10 11 0f 46 03 93 b6` (`encoded.txt:32-34`; `encode.rs:264-272`). Reproduced.
  - Reads work the same way: `aa 06` answered `"1.01.25"` (`encoded.txt:30-31`).
- **`A5` frames stay in the clear** (`damient/docs/protocol/ble.md:682-683`; `H6008.yaml:220`).
  - damient's `cd ec 50 5e b7` is the H6008's five-byte answer to the `a5 02 90` probe. It decodes under the **base** key to `a5 02 10 01 b6` (`encode.rs:274-279`). So the firmware answers that probe base-encoded.
  - Its last byte is an XOR, not a SUM. My script checks this.
- **Wi-Fi provisioning also runs inside the V1 link.** It needs no extra layer (`damient/tests/fixtures/ble-captures/H6008/provision.txt:6-8`; `H6008.yaml:244-252`).
- **The seed is new on every connection** (`encoded.txt:15-16`; `encode.rs:4-5`). Never cache it.

**Worked H8076 frames under V1.** These use the H6008 capture's seed as a stand-in. A real session gets its own seed.

| Plaintext | Wire |
|---|---|
| power on | `34 c5 ec 7b 78 e9 3e 98 b4 5b fa 82 38 ca 95 8a 46 03 93 b7` |
| power off | `56 09 fb 54 ae 00 14 77 61 7a 47 b3 4b 10 11 0f 46 03 93 b6` (= capture) |
| brightness 50 % | `40 18 02 99 e7 9f e2 30 37 4f c3 5a 28 1e d3 a7 46 03 93 81` |
| red, mask `7f` | `63 d3 f7 51 e1 e4 b7 40 cf 7e 10 e3 5a bb 38 4f 46 03 93 26` |
| `aa 01` keep-alive | `e1 10 ed e1 e5 40 fb 5b fa 37 c5 39 a4 e8 c1 2a 46 03 93 2f` |
| `aa 06` firmware read | `57 c4 8e 4f 7b 05 22 ec c9 e3 72 4e a4 58 5f 74 46 03 93 28` |

---

## 8. V2: AES-128-GCM link

**Implemented by:**
- lasswellt `custom_components/govee/api/ble_crypto.py`, verified on an H1270;
- homebridge `lib/utils/ble-crypto.js`, with H3001 captures;
- teh-hippo `govee_encryption/__init__.py:81-125` and `session.py:228-249`, `:282-288`, `:314-320`.

### 8.1 Keys (vendor-wide constants, identical in all three)

```
KEY_HANDSHAKE = fc03783c7c42cb83e202a1643648aff6
KEY_DEVICE    = ae028b630bae6ecc4bff1b249e22f955
```

**Sources:** `teh-hippo/…/__init__.py:23-24`; `lasswellt/…/ble_crypto.py:39-40`; `homebridge/lib/utils/ble-crypto.js:36-37`.

They are "fixed constants compiled into the vendor app and shipped in every device. They are not user secrets and grant nothing beyond talking to a light you are already next to" (`lasswellt/…/ble_crypto.py:14-16`).

### 8.2 Handshake request (host → device), 40 bytes with a 16-byte tag

```
e7 11 01 | nonce (12, random) | tagLen (1) | AES-GCM(KEY_HANDSHAKE, nonce, plaintext = txIvKey (8, random), AAD = bytes 0..15)
```

- **Sources.** `lasswellt/…/ble_crypto.py:120-123`; `teh-hippo/…/__init__.py:81-88`; `homebridge/lib/utils/ble-crypto.js:8-13`, `:76-85`.
- **The AAD** is the full 16-byte header, including the tag-length byte (`lasswellt/tests/test_ble_crypto.py:101-116`).
- **Known vector** (`teh-hippo/tests/test_govee_encryption.py:1630-1634`). Reproduced:

```
txIvKey fe332c0eca3eb701, nonce 38fab547fcce6a692dd093c7, tagLen 16 ->
e7 11 01 38 fa b5 47 fc ce 6a 69 2d d0 93 c7 10 71 2d 82 54 24 fe 25 63 68 b0 20 83 d7 b3 67 f3 6b 85 95 c1 2c 60 cd 92
```

### 8.3 Handshake reply (device → host), 50 bytes with a 16-byte tag

```
e7 11 <status 00> | nonce (12) | AES-GCM(KEY_HANDSHAKE, nonce, AAD = bytes 0..14)
                                  -> plaintext (19) = rxIvKey (8) | SKU (5 ASCII) | MAC (6, reversed)
deviceKey = AES-128-ECB-encrypt(KEY_DEVICE, SKU | MAC-reversed | 00 x5)
```

- **Sources.** `lasswellt/…/ble_crypto.py:68-79`, `:112-117`; `homebridge/lib/utils/ble-crypto.js:91-122`; `teh-hippo/…/__init__.py:91-104`; `teh-hippo/…/govee_encryption.ksy:83-102`.
- **Non-zero status.** homebridge rejects a non-zero status byte before decrypting (`ble-crypto.js:95-97`).
- **Identity check.** The reply proves the scheme: it "decrypts to its own SKU and MAC" (`lasswellt/…/ble_crypto.py:11-12`).
  - lasswellt compares it with the dialled address. On macOS the address is a UUID, so that check is impossible (`:126-146`).
  - **On iOS, use it to bind the peripheral to the LAN or cloud device** (§2.1).
- **Real H1270 vector** (`lasswellt/tests/test_ble_crypto.py:24-26`, `:39-48`). Reproduced:

```
devInfo   48 31 32 37 30 fc 19 c1 32 eb c0   = "H1270" + MAC C0:EB:32:C1:19:FC reversed
deviceKey 61 80 f1 95 66 de dc 80 a3 ad ef 2f 8b 93 61 84
```

- **For the H8076**, the SKU bytes would be `H8076` (`48 38 30 37 36`). The lamp might send `H8076A`, but the field is 5 bytes (`govee_encryption.ksy:99-100`), so `H8076` is likely if it is V2 at all. **Never hard-code it.** Take the 11 bytes from the reply.

### 8.4 Data frames, both directions

```
host -> device:  ctr (4, big-endian) | AES-GCM(deviceKey, nonce = txIvKey | ctr, AAD = ctr, plaintext = 20-byte frame)
device -> host:  same layout, nonce = rxIvKey | ctr
```

**Sources:** `lasswellt/…/ble_crypto.py:95-109`; `homebridge/lib/utils/ble-crypto.js:17-21`, `:132-144`; `teh-hippo/…/__init__.py:107-125`.

- **Counters** are per direction and reset on every connection, so a handshake is needed per connection (`homebridge/lib/utils/ble-crypto.js:26-27`; `lasswellt/…/ble_crypto.py:86-88`).
- **TX counter start.**
  - **1** in lasswellt (`ble_crypto.py:93-98`; test `:59-63`) and homebridge (`ble-crypto.js:129`). The real H3001 app frame carries counter `00000001` (`ble-crypto.test.js:18`, `:78`).
  - **2** in teh-hippo (`session.py:48`, `:67`; tests `:1896`, `:2042`).
  - Use 1 (§14).
- **RX: reject replays.** Reject a received counter that is not greater than the last one (`teh-hippo/…/session.py:316-319`; test `:1640-1657`).
- **Undecryptable notifications.** lasswellt: "The device also emits frames we have no counter context for". Log and skip them (`ble_crypto.py:203-205`).
- **Overhead.** A 20-byte frame becomes 40 bytes with a 16-byte tag, or 36 bytes with a 12-byte tag.

### 8.5 The real H3001 capture (12-byte tag)

From `homebridge/lib/utils/ble-crypto.test.js:14-19`. Every line reproduced by my script:

```
request  (36 B) e7 11 01 0e 02 e7 99 09 b3 31 d0 60 1c 9d 37 0c | 0c = tag length 12 | fa 8a 05 bc 90 a0 ff 90 95 c6 58 d6 9f 9c 03 c6 3a 5f 6d 5d
                txIvKey 63 6a 4c 22 84 6b bc f8
reply    (46 B) e7 11 00 4b 42 36 51 99 78 34 77 c7 0e 12 fd 47 c4 b5 50 a8 f9 03 b7 54 15 18 1a fb e4 00 44 fd 3c cc cf 0a 5d 5d 87 8c 04 77 4f 32 d1 de
                -> rxIvKey c9 b1 b0 0c 6f 5f c6 6a, devInfo "H3001" + 0f 97 df c1 c4 fb (MAC fb:c4:c1:df:97:0f)
                -> deviceKey ed 17 b5 7f 7b 4a 30 ed 02 e7 d6 bf 42 f4 52 be
command  plain  33 09 0b 01 0c 07 01 fc 00 02 08 ea 07 b8 5b 6f 6a 00 00 c7
         wire   00 00 00 01 a9 91 94 e7 88 eb ea f1 d3 1d 16 00 c0 5f 61 29 8b 38 e2 1d cf a0 fd b0 97 6c b5 7c 9a 10 f1 1a
```

### 8.6 Tag length: 12 or 16?

**The sources disagree.**

| Source | Tag length | Evidence |
|---|---|---|
| lasswellt | 16 | "Public write-ups of this protocol say 12; with a 12-byte tag the device accepts the write at GATT level and then ignores it completely" (`ble_crypto.py:57-60`). Hardware: H1270. |
| teh-hippo | 16 only | Refuses `tag_len=12` (`__init__.py:81-83`; test `:1636-1637`). Kaitai fixes the reply's sealed size at 35 = 19 + 16 (`govee_encryption.ksy:93-94`). |
| homebridge | 12 | The H3001 app capture: request byte 15 = `0c`, and the 46-byte reply carries a 12-byte tag (`ble-crypto.js:39`; test `:28`, `:93-95`) |

**Reconciliation.** This is my analysis, consistent with both hardware sets but untested on one device.

- **Byte 15 declares the tag length.** The request carries it, and the AAD covers it.
  - H3001: the app declared 12 and got a 12-byte reply.
  - H1270: lasswellt declared 16 (`ble_crypto.py:122`), and the reply opened with a 16-byte tag (Python's `AESGCM` accepts only 16).
  - So the device most likely uses the tag length declared in the handshake for the whole session.
  - lasswellt's failure with 12 then probably came from a mismatch, not from 12 being unsupported. Unverified.
- **GCM truncates tags.** My script shows the H3001 12-byte-tag data frame equals the 16-byte-tag frame minus its last 4 bytes. The ciphertext is identical; only the tag length differs.
- **Recommendation.** Declare 16 (two codebases, hardware-verified H1270). If no `E7 11 00` reply arrives within ~2 s, retry once declaring 12.
- **Checking a 12-byte tag with a 16-byte-only GCM API.** iOS CryptoKit's `AES.GCM` (*platform knowledge*) and many JS libraries only take 16-byte tags. Do this instead, verified in my script:
  1. decrypt with AES-CTR, counter block `nonce | 00000002`;
  2. re-seal the result with the full tag;
  3. compare the first 12 bytes in constant time.

### 8.7 Worked H8076 V2 frames

Demo only. Assumptions: identity `H8076` + MAC `11:22:33:44:55:66`, txIvKey `0011223344556677`, nonce `00 01 … 0b`, 16-byte tag.

```
request (40 B)  e7 11 01 00 01 02 03 04 05 06 07 08 09 0a 0b 10 56 48 70 b2 6a 24 6b 2a 6c 2b c9 c2 45 bb e9 15 26 e7 87 9d 27 b5 50 fc
devInfo         48 38 30 37 36 66 55 44 33 22 11  -> deviceKey b6 b3 ee cf 6f b3 5c 43 57 35 65 aa 3b 34 44 59
ctr 1 power on  00 00 00 01 43 e7 30 51 6d c0 c7 12 ee 24 e9 4c 22 3d 3f 12 65 8f d6 e9 70 e1 00 4e 1f 76 79 f4 ad 7a 58 70 d8 97 86 21
ctr 2 power off 00 00 00 02 9f f0 4b 4f 98 56 85 6f 53 1f fa fd 18 7e 04 7e e3 9a 89 18 e9 64 01 04 99 34 41 65 f2 80 f5 ad fd e3 7a 53
ctr 3 bri 50 %  00 00 00 03 dc 75 5e 32 37 96 2e 3f 3b ae 0f 51 8c 62 2f 23 da 96 1d 20 7e 3b 17 28 76 f7 fe 74 86 83 7d 39 3c 5f 21 3d
ctr 4 red       00 00 00 04 00 77 ad 82 2d 84 16 ae 14 7a 83 61 6d 9d 81 f1 61 66 f8 b1 af 11 75 7f 7c 16 e7 2f 50 17 66 08 0b 9e ae 1c
```

### 8.8 Unknown V2 corners

- **Short-MTU fragments.** Fragmented `E7 19` / `E7 1A` layouts exist for short MTUs. Nobody implements them: "Short-MTU fragmented E719/E71A layouts are not implemented" (`teh-hippo/…/govee_encryption.ksy:10`). teh-hippo rejects such frames (test `:1890-1896`). They are irrelevant on iOS if the MTU is large (§9).
- **Status codes.** Non-zero handshake status values have no documented meaning (`homebridge/lib/utils/ble-crypto.js:95-97`).

---

## 9. MTU

| Payload | Bytes | Minimum ATT MTU (payload + 3) |
|---|---|---|
| plaintext or V1 frame | 20 | 23 (the BLE default) |
| V2 request, 16-byte tag | 40 | 43 |
| V2 reply, 16-byte tag | 50 | **53** |
| V2 data, 16-byte tag | 40 | 43 |
| V2 request / reply / data, 12-byte tag | 36 / 46 / 36 | 39 / 49 / 39 |

- **damient.** "There is no MTU negotiation." True for 20-byte frames on V1 and plaintext devices (`damient/docs/protocol/ble.md:51`).
- **teh-hippo** requires MTU ≥ 53 for V2: "The 50-byte handshake reply must fit ATT's MTU minus 3" (`__init__.py:26`). It fails before writing when the MTU is 0, 23, 51, 52 or unknown (`tests/test_govee_encryption.py:1660-1668`). Every V2 write is checked against `mtu − 3` (`session.py:284-285`).
- **BlueZ quirk.** On BlueZ the reported MTU is a cached 23 until `AcquireWrite`/`AcquireNotify`, so teh-hippo calls the backend's `_acquire_mtu` (`session.py:233-242`). Not relevant to iOS.
- **iPhone.** *Platform knowledge, not from the repos:* iOS negotiates the ATT MTU itself at connection, typically well above 53, and exposes no API to request one. React Native BLE libraries report the result (for example `device.mtu` in react-native-ble-plx), and `requestMTU` is Android-only.
- **Check it before V2.** Read the MTU after connecting. If it is below 53, V2 with a 16-byte tag cannot work; try the 12-byte variant at ≥ 49.
- **H8076:** likely fine.

---

## 10. Connection lifecycle, pacing and keep-alive

### 10.1 What each source does

| Source | Connect | Before first command | Hold / release | Keep-alive |
|---|---|---|---|---|
| teh-hippo | HA `establish_connection`, cached services (`coordinator.py:1430-1440`) | `async_select` (marker), subscribe if needed, negotiate, identity reads (`:1444-1501`) | idle timeout 1.5 s (bulbs) or 3 s per profile (`const.py:256-258`); `DISCONNECT_DELAY = 15` (`coordinator.py:155`) | power query every 5 s; brightness and mode every 3rd tick; disconnect if no notification for 20 s (`coordinator.py:155-158`, `:5501-5566`) |
| lasswellt | up to 4 attempts × ~10 s (`ble.py:121`; `docs/_research/2026-04-25_ble-adapter-demotion.md:19-21`) | marker read, V2 handshake if marker says 2 (`ble.py:501-561`) | released after 120 s idle (`ble.py:124-128`) | none; "community-reported" `AA 01` every 2 s noted, not used (`govee-protocol-reference.md:1467-1469`) |
| homebridge | 10 s connect; on macOS match by name suffix (`lib/connection/ble.js:283`, `:433-436`, `:496`) | V2 handshake only for H3001; no CCCD write (`:308-316`, `:355-406`) | **one connection per command**: write, wait 100 ms, disconnect (`:319-337`; `ble-protocol.js:74-83`) | none |
| damient | connect, discover, subscribe, handshake if encoded (`link.rs:57-110`) | handshake ≤ 2 s per step (`transport/options.rs:61`) | hold ≥ `write_drain_ms` after the last write (`ble.md:116-120`) | none documented |
| egold (H6004, app behaviour) | | | the bulb "hangs up an idle link after roughly 15 s, and **only a write resets that timer**" (`Products/H6004.md:165-168`) | the app sends `aa 01 … ab` "about every 2 s" (`:156-163`) |
| dreamsync | | | | `aa 01` every 2 s; "Govee BLE devices disconnect after ~2-4 seconds of inactivity" (`govee_ble.py:116-120`, `:483-496`) |

### 10.2 Measured limits (siblings, not the H8076)

| Measure | Value | Source |
|---|---|---|
| Read round trip | 63 ms on BLE versus 16 ms on LAN (H61A0); 49 ms (H6008 A5 probe) | `damient/devices/H61A0.yaml:301`; `damient/devices/H6008.yaml:157` |
| Sustained writes | 130 /s held; transport budget 100 /s | `H61A0.yaml:302-303` |
| Burst failure | ~100 frames in one burst stall the firmware for ~20 s | `H61A0.yaml:305-306`; `damient/docs/protocol/ble.md:436-438` ("a burst leaves the firmware unresponsive for seconds") |
| Write drain before disconnect | 50 ms (10 ms loses the frame, 25 ms carries it); 25 ms on the H6008 A5 channel | `H61A0.yaml:304`, `:490-494`; `H6008.yaml:163-165` |
| Provisioning pace | 300 ms between `A1 11` frames; 25 ms failed | `damient/docs/protocol/ble.md:422-425`; `provision.txt:33-34` |
| Upload ack wait | 2 s | `teh-hippo/…/coordinator.py:152` |
| Reply wait before the next frame | 0.5 s ("normally arrive within 100 ms") | `teh-hippo/…/const.py:260-261` |

### 10.3 Recommended lifecycle for the app (H8076: likely, tune on device)

1. **Scan** (§2.3), up to ~10 s. Stop scanning before connecting.
2. **Connect** with a 10 s timeout and up to 3 attempts. Pick the peripheral by persisted UUID, else by name suffix.
3. **Discover** service `1910` and its characteristics. Require `2b11` and `2b10`.
4. **Subscribe** to `2b10` before any write (§3, §14 row 5).
5. **Select the link mode** (§6.3). Run the handshake: V1 two steps, or V2 one step, 2–5 s per step.
6. **Identity reads**, each waiting ≤ 500 ms:
   - `aa 06`, `aa 07 03` (versions, confirmed on the H6076: `teh-hippo/tools/ble/kaitai/speculative/h6076_status_reply.ksy:15-16`);
   - `aa 01`, `aa 04`, `aa 05`, `aa a5 01`, `aa a5 02` (state);
   - optionally `aa 14` (Wi-Fi MAC, for binding; works on the H6008: `damient/devices/H6008.yaml:240-242`) and `aa 0f` (segment count, unknown on the H8076).
7. **Ready.**
   - One write queue, serial, never parallel.
   - At most ~20–30 frames per second for normal control. Stay well under the 100 /s budget, because one animation frame costs one write per distinct colour (`damient/docs/protocol/ble.md:450-451`).
   - dreamsync caps colour updates at 5 per second (`govee_ble.py:227`).
   - Wait for the ack or reply (≤ 0.5 s) before sending a dependent frame.
8. **Keep-alive.** While the control screen is open and nothing else was sent for 2 s, send `aa 01` (encrypted if the link is). It doubles as state polling. Never use the power-on frame as a keep-alive (`packets.md` §12.5; `egold/Products/H6072.md:28`).
9. **Release** after ~15–30 s without user activity, or as soon as the app goes to the background.
   - Hold the link ≥ 100 ms after the last write before cancelling (homebridge settle 100 ms; damient drain 25–50 ms).
   - Releasing lets the Govee app or other phones connect, because only one central can connect at a time.
10. **On any disconnect:**
    - drop the session (seed, counters, keys);
    - expect the lamp to be silent for a few seconds (`damient/docs/protocol/ble.md:45-47`);
    - reconnect lazily on the next command, with a full handshake.

### 10.4 Binding check after connecting

- **V2:** compare the SKU and MAC from the handshake reply with the LAN `device` ID (§8.3).
- **V1 or plaintext:** read `aa 14` (Wi-Fi MAC). Its last two bytes should be the name suffix minus one on the last byte (§2.1). Whether the H8076 answers `aa 14`: unknown.

---

## 11. Pairing, bonding and authentication

- **No OS pairing or bonding** appears in any light source, and every implementation connects and writes straight away:
  - teh-hippo `coordinator.py:1430-1501`;
  - lasswellt `ble.py:501-561`;
  - homebridge `lib/connection/ble.js:258-337`;
  - damient `link.rs:57-110`;
  - dreamsync, Beshelmek.
  - H8076: **likely** none. On iOS no pairing dialog should appear. *Platform note:* iOS shows one only if a characteristic demands encryption or authentication at the ATT level, which nothing here suggests.
- **lasswellt's overview table labels BLE auth "Pairing"** (`docs/govee-protocol-reference.md:45`), but its code does no pairing (`api/ble.py`). Trust the code.
- **App-level auth keys exist only for some non-light devices.** The H5080 smart plug needs a per-device auth key, obtained by sending `aa b1` while the user presses the plug's button, then presented with `33 b2 <key>` on every connection (`egold/Products/H5080.md:56-70`, `:116-135`). No light source shows `aa b1` or `33 b2`. H8076: **unlikely** to need it.
- **The marker read can be refused.** In one teh-hippo test it fails with "Not permitted" (`tests/test_govee_encryption.py:1535-1537`). That is an ATT error, not a pairing request. Treat it as "no marker evidence" (§6.2).
- **Security consequences** for the owner:
  - V1 is "unauthenticated" with global keys (`teh-hippo/…/__init__.py:3-4`). Anyone within radio range who knows them can control the lamp, and can read the Wi-Fi password during BLE provisioning.
  - damient: "anything within Bluetooth range during provisioning sees the network password" (`ble.md:364-366`), and "an SDK that ships it lets anyone who reads the code drive any device of this generation in range" (`:699-700`).
  - Shipping the constants in a private, sideloaded app adds no new exposure: they are already public in these repos.

---

## 12. What BLE can do that LAN cannot (and the reverse)

| Capability | BLE | LAN (`lan.md`) | H8076 |
|---|---|---|---|
| Works with Wi-Fi down, no router, no internet | **yes**. "the device does not need to be on the network" (`damient/docs/protocol/ble.md:6-8`); H6022 "Reaches every capability without the lamp being on the network" (`damient/devices/H6022.yaml:61-62`) | no | likely |
| (Re)provision the lamp's Wi-Fi (new router, password change) | **yes, only here**: `33 17 01`, wait 3 s, `A1 11` transfer at 300 ms pacing, `33 17 00`; status `a1 11 00` (`damient/docs/protocol/ble.md:362-431`; `provision.txt`; `H6022.yaml:442-446`; `H6008.yaml:244-252`). Joining a *different* network was shown on the H6008, not on the H6022 (`H6022.yaml:444-446`). | no | likely (frame layout in `packets.md` §2.2) |
| Read state with real replies | **yes**: `aa 01`/`04`/`05`/`06`/`07 03`/`a5`/`0f`/`40`/`14`/`20`/`21`/`ab` (`damient/docs/protocol/ble.md:319-337`) | only `devStatus` (on/off, brightness, colour, kelvin). `AA` replies never come back (`damient/docs/protocol/lan.md:369-370`; `lan.md` §4.6) | likely for `aa 01/04/05/06/07 03/a5` (H6076 confirmed); others unknown |
| Per-command acknowledgement | **yes**: `33 <cmd> <status>` (proves receipt, not effect) | none (UDP, no answer) | likely |
| Per-segment brightness | **yes**, by mask and per zone (`damient/docs/compatibility.md:105-107`, `:125-126`) | `33 05 15 02` inside `ptReal` never probed (`damient/docs/protocol/lan.md:308-315`) | likely on BLE; unknown on LAN |
| Firmware and hardware version strings, segment count, IC count, Wi-Fi MAC | **yes** (above) | versions only, in the scan reply (`lan.md` §3) | partly unknown |
| Host colour channel `A5` (in the clear even on V1 devices) | yes on some families (`damient/docs/protocol/ble.md:632-676`) | no | unknown (`packets.md` §9.6) |
| Discovery without the multicast entitlement | **yes**: a BLE scan finds the lamp without knowing its IP. The app cannot use multicast (`docs/ARCHITECTURE.md:13-14`). BLE does not reveal the IP, though. | needs a unicast sweep (`lan.md`) | likely |
| Several controllers at once | **no**: one central; it blocks the Govee app (`damient/docs/protocol/ble.md:41-43`) | yes | |
| Range | one room (*platform knowledge*) | whole home | |
| Latency and throughput | ~50–60 ms reads, ≤ 100 writes/s, bursts stall the firmware | ~16 ms reads; `razer` streaming (`lan.md`) | |
| Setup cost per use | connect + discover + handshake (≈ 1–3 s, *estimate*) | none | |
| Fast animation streaming (`razer` / DreamView) | no equivalent | yes (`lan.md`) | |

**Bottom line.** BLE is worth adding for:
- offline control;
- Wi-Fi rescue and provisioning;
- exact state reads;
- per-segment brightness.

It is not a replacement for LAN streaming or for multi-device use.

---

## 13. Implementing it in the Expo / React Native app

*Library and platform statements in this section are my own engineering knowledge, not from the reference repos. Verify versions before adding anything.* The app's rule is "Do not add npm dependencies without need" (`govee-lamp-app/docs/ARCHITECTURE.md:20`).

### 13.1 Native BLE module

- **What is needed.** CoreBluetooth needs a native module. The usual choice is `react-native-ble-plx`, with its Expo config plugin. `react-native-ble-manager` is an alternative.
- **Build setup.** The app already cannot run in Expo Go (custom native UDP, `ARCHITECTURE.md:17`), so a dev-client or prebuild flow already exists.
- **Info.plist:**
  - `NSBluetoothAlwaysUsageDescription` (already anticipated at `ARCHITECTURE.md:16`);
  - optionally `UIBackgroundModes: bluetooth-central` for background use.
  
  Neither needs a paid capability, so the free-Apple-ID sideload flow is unaffected (*platform knowledge, verify*).
- **Web build.** Keep the transport in `ble.native.ts` with a `ble.web.ts` stub, because the web export must build (`ARCHITECTURE.md:17-19`).
- **The calls needed:**
  - scan with `null` service UUIDs, reading `localName` and `manufacturerData` (base64, including the company-ID bytes);
  - `connect`, then discover all services and characteristics;
  - `monitorCharacteristicForService(1910, 2b10)` to subscribe;
  - `readCharacteristicForService(1910, 2b12)`;
  - `writeCharacteristicWithoutResponseForService(1910, 2b11, base64)`;
  - `device.mtu`;
  - `onDisconnected`.
- **Flow control.** CoreBluetooth can drop writes-without-response when its queue is full. Pace writes in JS through the single queue (§10.3).

### 13.2 Crypto

| Need | Options |
|---|---|
| AES-128 single-block ECB encrypt **and decrypt**, no padding (V1 blocks, V2 device key) | a pure-JS AES (for example from `@noble/ciphers`), or CommonCrypto through a tiny native module |
| AES-128-GCM with AAD, 16-byte tag (12-byte via truncation, §8.6) | same library; CryptoKit `AES.GCM` natively |
| RC4 | 15 lines, below |
| Random bytes | `expo-crypto` `getRandomBytes`, or `crypto.getRandomValues` |

**Keep the pure codec Node-testable.** The codec (frames, V1, V2, advertisement parsing) should be pure TypeScript under `src/lib/govee/`, so jest can run the vectors from §7.3, §8.2, §8.3 and §8.5. The architecture requires protocol modules not to import React Native (`ARCHITECTURE.md:44`).

### 13.3 Reference TypeScript sketch (codec only)

```ts
// Pure module: no React Native imports. aesEcbBlock / gcmSeal / gcmOpen come from the chosen crypto lib.
export const SERVICE = '00010203-0405-0607-0809-0a0b0c0d1910';
export const WRITE   = '00010203-0405-0607-0809-0a0b0c0d2b11';
export const NOTIFY  = '00010203-0405-0607-0809-0a0b0c0d2b10';
export const MARKER  = '00010203-0405-0607-0809-0a0b0c0d2b12';

const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map((b) => parseInt(b, 16)));
export const KEY_V1_BASE   = hex('4d616b696e674c696665536d61727465'); // "MakingLifeSmarte"
export const KEY_HANDSHAKE = hex('fc03783c7c42cb83e202a1643648aff6');
export const KEY_DEVICE    = hex('ae028b630bae6ecc4bff1b249e22f955');

export function frame20(bytes: number[]): Uint8Array {
  if (bytes.length > 19) throw new Error('payload too long');
  const f = new Uint8Array(20);
  f.set(bytes);
  for (let i = 0; i < 19; i++) f[19] ^= f[i];
  return f;
}
export const xorOk = (f: Uint8Array) => f.length === 20 && f.reduce((a, b) => a ^ b, 0) === 0;

function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 0xff;
    const t = s[i]; s[i] = s[j]; s[j] = t;
  }
  const out = new Uint8Array(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 0xff;
    j = (j + s[i]) & 0xff;
    const t = s[i]; s[i] = s[j]; s[j] = t;
    out[n] = data[n] ^ s[(s[i] + s[j]) & 0xff];
  }
  return out;
}

/** V1: AES-128-ECB on whole 16-byte blocks, RC4 (restarted) on the tail. Same length out. */
export function v1(data: Uint8Array, key: Uint8Array, encrypt: boolean): Uint8Array {
  const out = new Uint8Array(data.length);
  const whole = data.length - (data.length % 16);
  for (let o = 0; o < whole; o += 16) out.set(aesEcbBlock(key, data.subarray(o, o + 16), encrypt), o);
  out.set(rc4(key, data.subarray(whole)), whole);
  return out;
}
export function v1Handshake(step: 1 | 2, noise17: Uint8Array): Uint8Array {
  return v1(frame20([0xe7, step, ...noise17]), KEY_V1_BASE, true);
}
/** Returns the seed from a step-1 reply, or null. */
export function v1Seed(wire: Uint8Array): Uint8Array | null {
  const p = v1(wire, KEY_V1_BASE, false);
  return xorOk(p) && p[0] === 0xe7 && p[1] === 0x01 ? p.slice(2, 18) : null;
}

/** V2 data frame: ctr(4 BE) | GCM(deviceKey, ivKey|ctr, aad=ctr). tagLen 16 (or 12 = truncate). */
export function v2Seal(frame: Uint8Array, txIvKey: Uint8Array, deviceKey: Uint8Array, ctr: number, tagLen = 16) {
  const c = new Uint8Array([ctr >>> 24, (ctr >>> 16) & 0xff, (ctr >>> 8) & 0xff, ctr & 0xff]);
  const sealed = gcmSeal(deviceKey, concat(txIvKey, c), frame, c); // ciphertext(20) | tag(16)
  return concat(c, sealed.subarray(0, frame.length + tagLen));
}
export function v2DeviceKey(devInfo11: Uint8Array): Uint8Array {
  const block = new Uint8Array(16);
  block.set(devInfo11);
  return aesEcbBlock(KEY_DEVICE, block, true);
}

/** Manufacturer data as iOS gives it (company-id bytes included). */
export function parseGoveeAdvert(raw: Uint8Array) {
  if (raw.length < 6 || raw[1] !== 0x88 || raw[2] !== 0xec) return null;
  return {
    encryptedOnly: (raw[0] & 0x40) !== 0,
    version: raw[0] & 0x0f,
    pactType: (raw[3] << 8) | raw[4],
    pactCode: raw[5],
  };
}
```

Unit-test it with these vectors:
- V1: `v1(e7 01 40 3c …, base) == 62 50 d9 65 …`, `v1Seed(86 de b2 b9 …) == d1 ff 2c 59 …`, and `v1(33 01 00 … 32, seed) == 56 09 fb 54 …` (§7.3, §7.4).
- V2 request vector (§8.2), H1270 device key (§8.3), and the H3001 data frame with `tagLen = 12` (§8.5).

### 13.4 Per-lamp state to persist

```ts
interface BleLampRecord {
  peripheralId: string;          // CoreBluetooth UUID (per phone)
  localName: string;             // e.g. "Govee_H8076_1A2B" (example)
  nameSuffix: string | null;     // "1A2B": last two bytes of the BLE address
  requiredLink: 0 | 1 | 2;       // sticky; never lowered automatically (§6.3)
  v2TagLen?: 12 | 16;            // what worked last time
  lastFirmware?: string;         // from aa 06 / aa 07 03; re-check the link mode when it changes
}
```

### 13.5 `TransportCapabilities` for a BLE transport (initial guess, tune on device)

| Field | Value | Why |
|---|---|---|
| `power`, `brightness`, `color`, `white`, `segmentColors`, `segmentBrightness`, `scenes`, `music`, `gradient` | `true` | same frames as `ptReal`, plus segment brightness (§12) |
| `rawPackets` | `true` | |
| `readState` | `true` | `aa` reads |
| `frameStreaming` | `false` | no BLE equivalent of `razer` |
| `maxFps` | 5–10 | one write per distinct colour; burst stalls (§10.2); dreamsync uses 5 |

---

## 14. Where the sources disagree, and whom to trust

| # | Topic | Positions | Trust | Why |
|---|---|---|---|---|
| 1 | V2 tag length | 16: lasswellt `ble_crypto.py:57-60`, teh-hippo `__init__.py:25`, `:81-83`. 12: homebridge `ble-crypto.js:39` | **Both are real.** Declare 16, fall back to 12. | Each matches its own hardware or capture; byte 15 declares it, and both captures are consistent with "the device follows the declaration" (§8.6). My reconciliation; untested. |
| 2 | V2 first TX counter | 1: lasswellt `ble_crypto.py:93-98`; homebridge `ble-crypto.js:129`; the real H3001 frame `00000001` (`ble-crypto.test.js:18`). 2: teh-hippo `session.py:48`, `:67` | **Use 1** | 1 is what the vendor app sent (capture) and what worked on the H1270. teh-hippo's 2 is not tied to a capture. |
| 3 | Absent `2b12` means plaintext? | yes: lasswellt `ble_crypto.py:152-154`, `:163-165`. No: damient's encoded H6008 has no `2b12` (`H6008.yaml:208-209`); teh-hippo uses the advert flag instead (`session.py:97-100`) | **teh-hippo and damient** | hardware capture beats inference |
| 4 | Marker meaning | lasswellt: only byte 1 == 2 means encrypted (`ble_crypto.py:42-46`). teh-hippo: format byte 0 ∈ {1,2}, version byte 1 ∈ {0,1,2} (`session.py:109-111`; `govee_encryption.ksy:40-56`) | **teh-hippo** | lasswellt never handles V1, so a V1 lamp would be driven in plaintext and fail silently |
| 5 | Subscribe (CCCD write) before the V2 handshake? | homebridge: "we deliberately do NOT subscribe … Calling subscribeAsync() here makes the descriptor write hang and the light then drops the connection" (H3001 over noble; `lib/connection/ble.js:355-362`). Everyone else subscribes, including lasswellt on the V2 H1270 (`ble_crypto.py:207`) and damient on V1 (`link.rs:87`) | **Subscribe.** If the CCCD write hangs > 2 s, carry on and see whether notifications still arrive. | iOS will not deliver notifications without `setNotifyValue` (*platform knowledge*); the homebridge observation is one device and one stack |
| 6 | Keep-alive frame | `aa 01` about every 2 s (egold H6004 app capture, `H6004.md:156-163`; dreamsync `govee_ble.py:116-120`); power **on** `33 01 01` every 1 s (`egold/Products/H6072.md:28`); none (lasswellt `govee-protocol-reference.md:1469`; homebridge); `aa 01` every 5 s plus a stale check (teh-hippo `coordinator.py:155-158`) | **`aa 01` every 2–5 s** | A read is side-effect-free. The H6072 page is low-trust: titled H6199, and the frame would switch the lamp on. |
| 7 | Device idle timeout | ~15 s, only writes reset it (egold H6004, measured: `H6004.md:165-168`); "~2-4 seconds" (dreamsync `govee_ble.py:119`, unmeasured) | **egold** for the H6004; **unknown** for the H8076 | a 2 s keep-alive satisfies both |
| 8 | Write type | refused with response (H6004 `H6004.md:47-56`; damient `ble.md:110-113`); accepted (H6005 `H6004.md:58-63`) | **Without response, always** | it works everywhere |
| 9 | Name prefixes | 2 to 8 forms per source (§2.1) | **union** | names are not exclusive |
| 10 | Manufacturer-ID filter | lasswellt matches only `0x8803` (`manifest.json:9`) | **match `88 EC` at bytes 1–2** | the company ID embeds the flags byte (`damient/docs/protocol/ble.md:135-137`) |
| 11 | Handshake timeout | 2 s (damient `options.rs:61`), 5 s (homebridge `ble-protocol.js:82`; lasswellt `ble_crypto.py:175`), 6 s (teh-hippo `session.py:26`) | **2–5 s** | replies arrive in 30–60 ms |
| 12 | Is provisioning "plaintext"? | "Plaintext. No encoding, no seed exchange" (`damient/docs/protocol/ble.md:364-366`) versus "over the encoded link" (`H6008.yaml:244`; `provision.txt:6-8`) | **Both true** | no extra layer protects the credentials; on an encoded lamp the V1 link (global key) wraps them |
| 13 | BLE auth "Pairing" | lasswellt overview `govee-protocol-reference.md:45` versus no pairing in any code | **code** | |
| 14 | Name suffix origin | BLE MAC low bytes (homebridge `ble.js:433-436`) versus Wi-Fi MAC + 1 (damient `ble.md:85-88`) versus LAN identity low bytes (H6022 `H6022.yaml:386-388`) | **Consistent**: BLE = Wi-Fi + 1 (`egold/Products/H6004.md:37`) | accept the exact suffix or ±1 on the last byte when binding |
| 15 | Cloud ID ↔ BLE MAC | last 6 octets (lasswellt `ble_advertisement.py:64-74`) versus "for some devices" (wez `FAQ.md:68-70`) | **likely, verify** | confirm with the V2 identity or `aa 14` |
| 16 | Plaintext H6076 versus V1 H6076 | test with advert `0x8801` (`teh-hippo/tests/test_govee_encryption.py:1518-1546`) versus the owner report of V1 (`:2071-2135`) | **Both possible** across units or firmware | the selector must handle both |
| 17 | Beshelmek `service_uuid` matcher | `…2b11` used as a service UUID (`manifest.json:9-11`) | **ignore** | `2b11` is a characteristic |

---

## 15. Open questions and a test plan on the real lamp

### 15.1 Open questions

1. Does the H8076A set flag `0x40`? What exact local name and manufacturer bytes does it advertise?
2. Does it expose `2b12` under `1910`, and what does the marker read?
3. Plaintext, V1 or V2? If V2: which tag length, and which SKU string in the identity (`H8076` or something else)?
4. How long does it keep an idle link, and does a read (`aa 01`) reset the timer, or only writes (as on the H6004)?
5. Which reads does it answer: `aa 0f`, `aa 40`, `aa 14`, `aa 20`, `aa 21`, `aa ab`? `aa 0f` would also settle the 7-versus-15-segment question (`packets.md` §1.3).
6. Does it carry the `A5` host-colour channel?
7. Does a CCCD write on `2b10` work, or hang as homebridge saw on the H3001?
8. Write budget and burst limits on this unit.
9. Does BLE provisioning move it to a new network?
10. Does the BLE name suffix match the last two octets of the LAN `device` ID exactly, or ±1?

### 15.2 No-code probe with a generic BLE app (about ten minutes)

Use any app that can scan, connect, read, subscribe and write raw hex, for example nRF Connect for iOS (*platform knowledge*). Close the Govee Home app first, because only one central can connect at a time.

1. **Scan.** Find a name containing `8076`. Record the name and the manufacturer data (shown as company ID `0x88xx` plus bytes). `0x88 4x` means encrypted-only.
2. **Connect.** Open service `…1910`. If `…2b12` is present, read it. `01 00` means plaintext, `01 01` V1, `01 02` V2.
3. **Subscribe** to notifications on `…2b10`.
4. **Plaintext test.** Write **without response** to `…2b11`:

   ```
   aa010000000000000000000000000000000000ab
   ```

   An `aa 01 …` notification means plaintext works. Silence means the link is encrypted.
5. **V1 test.** Write the real H6008 step-1 frame. Every V1 lamp decodes it under the same base key, and its padding carries nothing:

   ```
   6250d9657e6728e3d984b1789023de6efba64d84
   ```

   A 20-byte notification is the seed reply. Decode it offline:

   ```
   python3 -I /home/user/scratch-scripts/ble/govee_ble_crypto.py v1-reply <notification hex>
   ```

   It prints the plaintext (must start `e7 01`) and the seed. Then write the H6008 step-2 frame:

   ```
   e402cb2f06353acacbdc02efb46b8dfc048951e4
   ```

   The lamp should echo it. Now encode a command with the new seed:

   ```
   … govee_ble_crypto.py v1-encode <seed> 3301000000000000000000000000000000000032
   ```

   Write the printed hex. The lamp should turn off. Decode its ack:

   ```
   … govee_ble_crypto.py v1-decode <seed> <notification hex>
   ```

6. **V2 test** (only if step 5 got no reply). Write teh-hippo's 40-byte request (txIvKey `fe332c0eca3eb701`):

   ```
   e7110138fab547fcce6a692dd093c710712d825424fe256368b02083d7b367f36b8595c12c60cd92
   ```

   A 50-byte `e7 11 00 …` notification means V2. Decode it:

   ```
   … govee_ble_crypto.py v2-reply <hex>
   ```

   It prints rxIvKey, SKU, MAC and deviceKey. Then seal power-off with counter 1:

   ```
   … govee_ble_crypto.py v2-seal fe332c0eca3eb701 <deviceKey> 1 3301000000000000000000000000000000000032
   ```

   Write the result. If there is no reply at all, retry with the 12-byte variant: rebuild the request with tag length 12, using `v2_request(…, 12)` in the script.
7. **Record everything.** Write down the results (name, manufacturer bytes, marker, mode, reply timings) in this file or a device note. They turn most "likely"/"unknown" verdicts above into "confirmed".

### 15.3 With the app's own BLE transport, once built

- Measure the idle disconnect time, with and without `aa 01` keep-alives.
- Measure the write drain (write, then disconnect after *n* ms, then read back), as damient prescribes (`damient/devices/schema.yaml:569-573`).
- Measure sustained writes per second before acks stop.
- Check that segment brightness (`33 05 15 02`) renders over BLE (`packets.md` §6.5).
- Check the `aa a5` readback against what is shown.

---

## Appendix: verification script

- **Script:** `/home/user/scratch-scripts/ble/govee_ble_crypto.py`.
- **Self-test.** `python3 -I govee_ble_crypto.py` runs 80 checks across five sections and ends with `ALL CHECKS PASSED`. The output is in `govee_ble_crypto.out.txt`.
  1. Frames: XOR and SUM checksums, provisioning frames from `damient/docs/protocol/ble.md:415-419` and `provision.txt`.
  2. V1: base key equality, RC4 against `cryptography`'s ARC4, the full H6008 handshake, the session command, the A5 answer, the RC4-restart property.
  3. V2: teh-hippo request vector, H1270 device key, the full H3001 capture with a 12-byte tag, GCM truncation, 12-byte-tag verification through CTR and re-seal.
  4. Advertisement parsing (7 records) and name matching (20 names).
  5. Worked H8076 examples and MTU arithmetic.
- **Offline helpers** for §15.2:

  ```
  v1-reply <hex>
  v1-encode <seed> <frame>
  v1-decode <seed> <wire>
  v2-reply <hex> [tag]
  v2-seal <txIv> <deviceKey> <ctr> <frame> [tag]
  v2-open <rxIv> <deviceKey> <wire> [tag]
  ```
