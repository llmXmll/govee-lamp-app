# Final verification pass: PROTOCOL.md and its JSON files

Date: 2026-12-01. Scope: the 43 issues raised by the adversarial verifiers against `PROTOCOL.md`, `test_vectors.json`, `h8076_profile.json` and `h8076_scenes.json`.

**Method.** Every issue was checked against the cited files in `/home/user/ref` before any change was made. No reference-repo code was run. The document is still generated: the templates and generator were copied to `/home/user/scratch-scripts/final/synth/` and edited there. `synth_vectors.py` rebuilds `test_vectors.json` and `h8076_profile.json`, and `render_protocol.py` writes `PROTOCOL.md`. Both were run with `python3 -I`.

- **Vectors:** 269 in total, 12 of them new; 478 of 478 checks pass. None of the 257 existing vectors changed a byte. This was checked by diffing against `/home/user/scratch-scripts/final/orig/test_vectors.json`.
- **Scene file:** `h8076_scenes.json` was edited by `/home/user/scratch-scripts/final/fix_scenes.py`.
- **Uncertain items:** each is marked inline with "UNVERIFIED - test on the real lamp" (15 places) and listed in §10.6.
- **Test list:** §10 now opens with §10.0, a 13-step ordered list for the first session with the lamp.

**Result: 43 accepted (2 of them partly), 0 rejected.**

| # | Section | Issue | Verdict | What changed |
|---|---|---|---|---|
| 1 | §1/§2 | Only the H1250 named as ignoring `ptReal`; the H8076 tag was too confident | Accepted, partly | §2.4.6 and quirk 11 now name the H6008 (every frame, measured) and the H1250. The H8076 is "[likely] supported, unconfirmed on any H6076/H8076 hardware". The §2 intro calls the H6076 evidence driver/library code. New L2a acceptance gate. Instead of deleting `lan:ptReal` routes, there is a new `lanPtReal` profile feature (shipped `unknown`) plus a gate rule (§1.4 rule 3, §8.3), so the routes stay unused until L2a passes. This does what the verifier asked and keeps the routes for afterwards. |
| 2 | §2.4.3 | egold's lock-out recoveries contradict each other; L10 retry too weak; earlier steps contaminated | Accepted | §2.4.3 states both recoveries (104/194 against 176-186). L10 now tries (a) priming, (b) `turn` 0/1 then one frame, (c) both. A general rule runs L2a and L10 before L3. H6022/H61A0 reworded to "no lock-out reported". |
| 3 | §2.4.1, §2.5 | Wake behaviour said to be unsourced; 100 ms wait too short | Accepted | Cites homebridge `light.js:634-637` (both behaviours). Default is now about 1 s, or `onOff` 1, after `turn` 1 from off. Gaps of 20/50 ms apply only to a lamp that is already on. L3 gains a 100/300/600/1000 ms sweep. |
| 4 | §2.3.4 | Broadcast-only scan responders | Accepted | New quirk 17 (H707B). Manual IP may be used write-only. L1/L4 record whether a unicast scan is answered and whether it primes the lamp. "proven" becomes "relied on by implementations". |
| 5 | §2.2 | EPERM/EHOSTUNREACH rule | Accepted | Maps `EHOSTUNREACH` and `ENETUNREACH` (damient `error.rs:159-169`). `EPERM` is marked Android-only. Denial is reported only when the cached-IP probe fails or when every send in a sweep fails. |
| 6 | §2.3.3, §2.7 | homebridge/wez listed as "only works if unicast" | Accepted | homebridge removed (it joins the group, `lan.js:218-220`). wez qualified (its Broadcaster joins, `lan_api.rs:369-376`). SSDP caveat restored. §2.7 cell updated. |
| 7 | §2.2 | Bind-failure fallback was attributed to wez | Accepted | Labelled as this document's own design. wez (aborts) and lasswellt (disables LAN) are cited as the opposite. |
| 8 | §2.4.6, §2.3.2 | Four citations overreached | Accepted | Per-unit split for the H6022 and H61A0. The 11-frame H6022 example is labelled a computed vector. Raw-hex rejection is limited to the H619D. The note that damient requires `ip` is added. |
| 9 | §3.7 | Companion at 2000 K: reason was "firmware stores what it is sent" | Accepted | The reason now cites the H6076 read-back (`ffcda6` sent, `ffd5a1` read) and the Govee app's `ff8912` on the H6053. Tagged [likely] and UNVERIFIED (L5). |
| 10 | §3.5.4 | "Two independent checks" overstated | Accepted | Rewritten: one match (9000 K), one mismatch (2000 K), one unexplained constant (H6199). Write and read values are listed. |
| 11 | §3.5.11 | Read table header did not match its rows | Accepted | Header is now `Read \| Hex \| base64 \| Reply layout; H8076 \| Vector`. The reply-vector table had the same swap and was fixed too. |
| 12 | §3.5.11, §10.3 | "`aa a5 03` data means more than 7 segments" was off by one | Accepted | Page contents are no longer treated as a count. The count comes from `aa 0f`. Fixed in both places. |
| 13 | §3.1 | razer said to use "other checksums" | Accepted | BB uses the same XOR over a variable length; A5 uses SUM. |
| 14 | §3.4 | `33 05 2c` attributed to the H60A6 | Accepted | Now `33 05 2c 01 03 <speed>`, H60B0. |
| 15 | §3.2, §3.5.11 | Off-by-one citations | Accepted | `GPR:1462`/`1463`; `ble.md:349-351`, `352-354`. |
| 16 | §3.5.8 | "hexagon-panel" byte 5 | Accepted | Byte 5 is always `00`; the six SKUs get a tag in byte 6. |
| 17 | §3.5.4 | Kelvin rounding under-specified | Accepted | Clamp, then round ties upward, then use the rounded value in both the Kelvin field and the companion lookup. The generator now uses `normalize_kelvin` (it had used Python's banker's rounding). New vectors `frame.white.k3049/k3050/k3100.all7` and 2 checks. |
| 18 | §4.2 | "32 scenes with speed" came from the wrong source and the count was incomplete | Accepted | Speed data is known for 32 of the 49 scenes in Beshelmek's dump, and unknown for 52 scenes. `h8076_scenes.json` gains `speedMetadata` on all 101 library scenes. |
| 19 | §4.3 | "Always apply defaultIndex" | Accepted | The disagreement between Mavrrick and teh-hippo is now stated. Default is to upload the stored parameter ([unknown], low). Speed is applied only when the user picks it. Fight is tested in L13. |
| 20 | §4.2, §4.4 | A real H6076 Tap-to-Run capture was missed | Accepted | Cites homebridge `ttr-rule.test.js`. The encoder is now [confirmed] on the H6076. Custom layered effects are raised to medium-high (profile `medium`). New vectors `a3.ttr.meditation_h6076_402.*` and `a3.ttr.work_2460_h6076.*`, each reproduced byte for byte (3 checks). Meditation is the captured worked example. |
| 21 | §4.6.4 | Tap-to-Run export incomplete; two logins merged | Accepted | Covers both rule shapes (`iotMsg` and `effectCommand`), `scenesCode`, and the extra headers. The two login routes are listed separately; which one is needed is UNVERIFIED. |
| 22 | §4.4 | 196-byte cap for the AI generator | Accepted | Cap is 175 bytes (12 frames including play). 196 is allowed only after L13 passes with New Years. |
| 23 | §4.7 | LAN snapshot rated [unlikely] | Accepted | Now [unknown], reachable through the Tap-to-Run export. |
| 24 | §4.1, scenes JSON | Night Light cited at Mavrrick :40 | Accepted | Only `:64-65` is cited as identical. The `:40-41` variant with `0x47` is noted (PROTOCOL and JSON). |
| 25 | §5.1 | Scenic DreamView is a virtual device | Accepted | Preflight dismisses `DreamViewScenic` (`powerSwitch` 1), then sends `dreamViewToggle` 0. Adds the H605B note that an HTTP 200 is not proof. The §1.3 row is updated. |
| 26 | §5.3 rule 6 | `status` B2 presented as a dependable arm check | Accepted | Only observed on the H61A0. Notes it may go silent and that damient contradicts itself. Otherwise confirm by eye. |
| 27 | §5.3, L14 | razer candidates were 7 and 14 | Accepted | Expected native resolution is 14 ICs. The 7 segments are not a razer unit. Notes go-dark against regroup behaviour. L14 step 5 reading fixed. |
| 28 | §5.3 rule 1 | "50 ms always worked" | Accepted | Now 1 of 1, not bisected. No H6022 value exists. |
| 29 | §5.3 rule 2 | 60 s timeout presented as measured | Accepted | Marked secondary and UNVERIFIED. L14 step 8 tests inactivity. |
| 30 | §5.6 | 150-250 ms latency unsourced | Accepted | Now unknown, expected 200-500 ms (H6022 lag of about 400 ms). Open question 33 updated. |
| 31 | §5.6, §9.7 | Buffer size assumed | Accepted | The duration is derived from the byte length. Sends are paced by a timer. |
| 32 | §5.4 | No colorwc caveat | Accepted | No `colorwc` before or between `ptReal` animation frames until L10. The `ptReal` gate applies. |
| 33 | §6.1 | H6072/H60B0 used as encryption evidence | Accepted | Removed as evidence. teh-hippo support noted. Confidence drops to low-medium. V1 row reworded. |
| 34 | §6.4 | H6008 flag raise | Accepted | Rewritten: an update *can* raise the bit; the H6008's BLE firmware did change. |
| 35 | §6.2.1, §6.8.4 | MAC+1 citation and carry | Accepted | damient cited for the name suffix only, with its "nothing relates the two". The rule now compares 16-bit values with carry. |
| 36 | §6.4 | ERROR handling attributed to teh-hippo | Accepted | Labelled as the app's choice. teh-hippo aborts. |
| 37 | §7.2 | Control answer shape wrong | Accepted | Separate control (`capability.state.status`) and state (`payload.capabilities[]`) examples. |
| 38 | §7.2 | In-body 401 and offline | Accepted | New rows: in-body 401 maps to `auth`; offline maps to `unreachable`. |
| 39 | §7.3 | Segments 0-6 rule untagged | Accepted, partly | Tagged [likely] and UNVERIFIED. New cloud probe C9. The verifier's premise is partly wrong: the H8076's own cloud fixture declares `size.max` 7 (`disforw/.../h8076_2025-10-16.json:63-71`), not only the H6076 twin. This is now stated. |
| 40 | §7.7 | 2FA on every login | Accepted | "on some logins (status 454)". |
| 41 | §8.3, profile | Route vocabulary broken | Accepted | `lanControl` is `lan:turn/brightness/colorwc/devStatus`; `cloudControl` is `cloud:powerSwitch/state`; `lanUnicastDiscovery` is `lan:scan`. Grammar note added. |
| 42 | §8.3 | `segmentMaskAll` position | Accepted | Gives both positions (bytes 12-13 and 5-6). |
| 43 | §8.2.1 | coordinator.py citation | Accepted | Cites `effect_catalogue.py:192`, `effect_catalogue_models.py:542-544` and `const.py:1411`. |

**Files changed:**

- `docs/research/PROTOCOL.md`: regenerated; now 4019 lines.
- `docs/research/test_vectors.json`: 12 new vectors.
- `docs/research/h8076_profile.json`: new `lanPtReal` feature (41 features); `customLayeredEffects` raised to medium; route vocabulary fixed; `unverifiedOnDevice` now has 11 entries.
- `docs/research/h8076_scenes.json`: `speedMetadata` on the library scenes; Night Light and Work notes.
- Generator: `/home/user/scratch-scripts/final/synth/`.
