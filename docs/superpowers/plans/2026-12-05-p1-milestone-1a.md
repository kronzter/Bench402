# bench402 · P1 Milestone 1A implementation plan

**Goal.** Show that changing the advertising payload on one ESP32-S3 changes what a second ESP32-S3 observes. Deliver two real measurements P2 can consume through the [locked bench v1 schema](../../../schema/bench-v1.schema.json).

**Owner and scope.** P1 owns the firmware, manual bench procedure and hardware evidence. P2 can work on 1B using the existing mock throughout. Milestone 2 turns this proven procedure into the single-job runner. See the [P1 tracker](../../../TRACKER_P1.md) and [P2 tracker](../../../TRACKER_P2.md).

**Proposed run parameters.** Use `ble.adv`, expected name `LabSensor` and a 5,000 ms window, matching the Gate 0 fixtures. Keep the same DUT, scanner, address, window length and scanner settings for both runs. If initial calibration requires another window, record the choice and use it for both.

### 1. Pin the boards and toolchain

- [x] Record the installed ESP-IDF version with `idf.py --version` in an activated ESP-IDF shell. Use its matching official examples and documentation when choosing BLE APIs. Record the ESP32-S3 build target.
- [x] Connect each board through its USB-to-UART bridge. Identify the ports one board at a time. Record each board’s role, bridge serial or USB topology, and current port. Repeat after reconnecting in reverse order. Proceed to flashing only when the same physical boards resolve to the intended roles. Leave A’s native USB disconnected.
- [x] Read and record A’s stable BLE advertiser address independently of the expected name. Check that the address reported by A agrees with the one observed by B and survives a reboot. Use the same address policy across the three DUT images.

### 2. Prove the measurement path with a golden beacon

- [x] Under `firmware/scanner/`, build B’s instrument image. Report the advertiser address, event kind, raw AD payload bytes and an instrument timestamp for each observation. Preserve the distinction between primary advertising and scan responses. Flash B once and record its firmware digest.
- [x] Under `firmware/golden/`, build a reference beacon with a recognizable payload and flash it to A. From B, save a fresh packet with both A’s address and the golden payload. Power A down and start a fresh window to check that buffered golden traffic cannot count as a new observation.
- [x] Record the exact build, flash and capture commands that worked on the bench host in `evidence/p1/1a/README.md`. Save raw instrument and UART logs alongside the measurements so another person can replay the findings.

### 3. Prepare the controlled image pair

- [x] Under `firmware/demo/`, build two variants from the same source. Both configure the GAP name and print the same “advertising started” message after successful startup. The buggy variant omits the local name from primary advertising data. The fixed variant adds the complete local name there. Preserve the source change and build settings.
- [x] Keep the application binary for each variant distinct and record the SHA-256 of the exact binary sent to A. On Windows, use `Get-FileHash -Algorithm SHA256 -LiteralPath <binary>`. Record flash verification output alongside the digest. Use lowercase hex for `flashedSha256`.
- [x] While boards are unavailable, exercise the payload decoder against the [buggy](../../../schema/fixtures/bench-fail.json) and [fixed](../../../schema/fixtures/bench-pass.json) fixtures. Walk length-delimited AD fields. Confirm that flags-only bytes give a missing name, a complete name matches, and a malformed length gives a malformed-payload finding. A name present only in a scan response cannot satisfy the primary-payload check.

### 4. Capture the buggy and fixed runs

Perform this sequence twice, with separate job IDs and evidence files.

1. Confirm B sees the golden control from A. Save the observation, stop that acquisition, flash and verify the selected demo image, then flush old scanner and host buffers.
2. Capture A’s UART and open a new timed acquisition on B. Record the UTC window start and instrument-relative offsets. Save event kinds in the raw log. Include only fresh, primary packets from A in the result’s `capture.primaryPackets`.
3. Decode the raw packet bytes. If B is healthy but the window contains no attributable primary packet, record `INFRA_ERROR / ADV_NOT_SEEN`. If the control or scanner failed, use the corresponding infrastructure finding. Resolve the issue and repeat the affected measurement. A valid missing-name finding requires an actual primary packet.
4. Restore golden on A and confirm B sees it again before the next acquisition or handoff.

| Hardware record | Required observation | Expected result |
|---|---|---|
| `evidence/p1/1a/bench-fail.json` | A logs startup. B captures A’s valid primary payload with neither shortened nor complete local name. | `FAIL / ADV_NAME_MISSING` |
| `evidence/p1/1a/bench-pass.json` | A logs startup. B captures A’s primary payload containing the complete local name `LabSensor`. | `PASS / ADV_NAME_MATCH` |

### 5. Verify and hand off to P2

- [x] Validate both JSON files with a Draft 2020-12 validator against `schema/bench-v1.schema.json`. Set `source` to `hardware`. Record the validation command and result.
- [x] Cross-check what schema validation cannot establish. The two job IDs and flashed digests differ. Both sets of board IDs, DUT address, expected name and window length agree. Each primary packet’s advertiser equals the DUT address and its offset is inside the window. Re-decoding bytes from the saved raw logs reproduces each finding.
- [ ] Give P2 the evidence paths, source revision, commands, digests and measured runtime. P2 can use the real outputs for parser replay as soon as they arrive. If a real observation cannot fit v1, show P2 the specific packet and field before proposing a shared interface change.
- [x] Mark only P1’s 1A row `LIVE_HARDWARE` once both records pass and a human verifies the board mapping and capture pair. Link the evidence there. P2 owns the project-wide tracker update.

**Exit decision.** Two attributable packets, opposite findings and reproducible evidence close 1A. A fixture-only result, UART-only result or empty window leaves 1A open.
