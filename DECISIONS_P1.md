# bench402 · P1 decisions and plan deviations

P1 records here every choice that departs from, or settles an open point in, MVP_ACTION_PLAN.md, HIL402_TWO_PERSON_PLAN.md, BUILD_V1.md or a tracker. Add the entry before or in the same commit as the change. P2 keeps the matching log in [DECISIONS_P2.md](DECISIONS_P2.md). If an entry changes what P2 builds or consumes, mark it `PROPOSED` until P2 acknowledges, then `AGREED`. An entry that touches the locked Gate 0 interface needs agreement before adoption (see [TRACKER.md](TRACKER.md)).

Template:

```md
## D-P1-NNN · Short title
- Date / status: YYYY-MM-DD · PROPOSED | AGREED | LOCAL (P1-only, no P2 impact) | SUPERSEDED by D-…
- Plan says: <quote or paraphrase, with file and milestone>
- We do instead: <the decision>
- Why: <reason>
- Impact on P2 / interface: <none, or what changes>
```

## D-P1-001 · Bench runner in Python, not Go

- Date / status: 2026-12-05 · AGREED (P2 acknowledged during 1B; stable subprocess CLI unchanged)
- Plan says: MVP_ACTION_PLAN.md milestone 2, "In Go, implement free fixture precheck, a single bench lock, control-beacon check, verified flash, bounded capture, deterministic finding, and golden restore."
- We do instead: P1's private bench runner, payload decoder and 1A capture tooling are written in Python 3.11 under `firmware/runner/`, run from the ESP-IDF v5.5.2 Python environment. Python standard library plus `pyserial` and `esptool`, which that environment already ships.
- Why: The P1/P2 boundary is a command that prints one bench v1 JSON object to stdout, so the runner language is invisible to P2. Flashing, verification and serial access are esptool/pyserial, which are Python; Go would shell out to esptool anyway and adds a toolchain not installed on the bench host. The Gate 0 mock already depends on `python3`.
- Impact on P2 / interface: None to the bench v1 CLI or schema. P2's lab daemon may still be Go or TypeScript; it invokes the runner as a subprocess exactly as it invokes `scripts/mock-bench.sh`. The bench host needs the ESP-IDF Python environment.

## D-P1-002 · esptool 4.11 syntax instead of v5

- Date / status: 2026-12-05 · LOCAL
- Plan says: BUILD_V1.md §2.6, drive flashing through esptool v5 (`write-flash`, `image-info`, `read-mac`), relying on v5's automatic verify.
- We do instead: Use the esptool shipped with ESP-IDF v5.5.2 (4.11.dev2) and its underscore syntax (`write_flash`, `image_info`, `read_mac`). esptool 4.x also verifies the written data by hash after each write; the runner treats a failed verify as `INFRA_ERROR / FLASH_FAILED`.
- Why: Keep the flasher matched to the installed ESP-IDF toolchain rather than installing a second esptool.
- Impact on P2 / interface: None.

## D-P1-003 · Scanner commands are plain text; responses are JSON lines

- Date / status: 2026-12-05 · LOCAL
- Plan says: BUILD_V1.md §2.2, a line-delimited JSON protocol over serial with `ping`, `scan`, `gatt_read`, `self_report`.
- We do instead: The host sends plain-text commands (`ping`, `self_report`, `scan <id> <ms> [addr]`, `stop`); every scanner output line is one JSON object. `gatt_read` is deferred with GATT (MVP cut list).
- Why: Avoids a JSON parser on the instrument; inputs are a few validated tokens. Output stays machine-readable, and the host ignores any line not starting with `{`.
- Impact on P2 / interface: None. This is internal to the P1 bench; P2 consumes only bench v1 JSON from the runner.

## D-P1-004 · Scanner status light on Board B

- Date / status: 2026-12-05 · LOCAL
- Plan says: Not in the plan; requested during 1A as a "scanner alive" indicator (red blink not ready, green heartbeat idle, solid blue during a scan window).
- We do instead: Left out of 1A. The first attempt was a hand-written RMT encoder adapted from `examples/peripherals/rmt/led_strip_simple_encoder`. It hit `rmt_tx_wait_all_done: flush timeout`, then panicked in `rmt_tx_do_transaction` (InstrFetchProhibited) and crash-looped B; B was restored. After M2 the light was rebuilt on the official `espressif/led_strip` component (as in the IDF blink example), with the pin in `CONFIG_SCANNER_LED_GPIO`. The default is GPIO38 (DevKitC-1 v1.1) because the owner saw no light on GPIO48 (v1.0). Soak-tested on B: 20/20 windows, no resets, health READY ([evidence](evidence/p1/led/README.md)). The owner confirmed by eye on GPIO38: blue during scans, green blinks while idle.
- Why: B is the trusted instrument. A cosmetic feature must not put measurements at risk, so it uses the maintained driver and only reads state.
- Impact on P2 / interface: None. B's image hash changes; the runner records it but does not pin it.

## D-P1-005 · No AI-usage disclosure in project docs

- Date / status: 2026-12-05 · PROPOSED (README is shared; awaiting P2 acknowledgement)
- Plan says: AGENTS.md rule 7, "Record AI assistance and human verification"; README.md, "Maintain a brief AI usage log" and an "AI usage summary" in published evidence.
- We do instead: Do not record AI assistance in evidence, trackers, READMEs or commits. Keep recording human verification of hardware and on-chain claims.
- Why: The team's reading is that ETHGlobal encourages AI use and expects it, so a disclosure log adds no value.
- Impact on P2 / interface: P2 drops the AI usage log from its evidence too. No code or interface change.

## D-P1-006 · Runner exits 0 for every printed record, including INFRA_ERROR and BUSY

- Date / status: 2026-12-05 · AGREED (P2 acknowledged 2026-12-05 after consumer proof in milestone 2)
- Plan says: TRACKER.md Gate 0, "A valid FAIL exits zero. Invalid arguments exit 2." Exit codes for INFRA_ERROR and BUSY are not specified; the 1A capture tool used 3 for INFRA_ERROR.
- We do instead: `firmware/runner/bench.py` exits 0 whenever it prints a bench v1 record (PASS, FAIL, INFRA_ERROR, BUSY, and every health status). 2 means bad arguments or an image that failed admission (D-P1-007), with nothing on stdout. 1 means a runner bug, with nothing on stdout.
- Why: The consumer's rule becomes "exit 0 means parse stdout and read `outcome`". Money decisions follow `outcome`, never the exit code.
- Impact on P2 / interface: The daemon must not treat INFRA_ERROR or BUSY as a crashed subprocess. It reads `outcome`; non-zero exit means no record was produced.

## D-P1-007 · Admission rejection is exit 2 with no record

- Date / status: 2026-12-05 · AGREED (P2 acknowledged 2026-12-05 after consumer admission and replay proof in milestone 2)
- Plan says: BUILD_V1.md §4.6/A2, a structured `REJECTED` result for a bad image before payment; MVP plan milestone 2, "free fixture precheck". Bench v1 has no `REJECTED` run record.
- We do instead: Before taking the lock, `bench.py run` checks the image: it exists, `esptool image_info` reports an ESP32-S3 app with valid checksum and hash, it fits the 1 MB factory partition, and its SHA-256 is in `firmware/runner/approved.json` (the controlled demo builds, AGENTS.md rule 6). A failure exits 2 with the reason on stderr and nothing on stdout; no job ID is claimed and the bench is not touched.
- Why: Keeps the locked v1 schema unchanged. Rejection happens before any money should move, so P2 can map exit 2 to its own pre-quote rejection.
- Impact on P2 / interface: P2 should run the same admission before quoting (for example by checking the digest against the approved list) and never reserve for an image the runner would reject. A `REJECTED` record would need a schema change, agreed first.

## D-P1-008 · `filelock` added to the bench host Python environment

- Date / status: 2026-12-05 · LOCAL
- Plan says: D-P1-001 listed only the standard library, `pyserial` and `esptool`.
- We do instead: The single-bench lock uses the maintained `filelock` package (`pip install filelock` into the ESP-IDF Python environment; see `firmware/runner/requirements.txt`).
- Why: The OS releases the lock if the runner process dies, so a crash cannot leave the bench locked; a hand-written lock would have to solve stale locks itself.
- Impact on P2 / interface: None beyond the bench host setup.

## D-P1-009 · Empty advertising payload cannot be recorded in bench v1

- Date / status: 2026-12-05 · PROPOSED (schema change needs P2 agreement; not adopted)
- Plan says: bench v1 `primaryPackets[].payloadHex` must match `^(?:[a-fA-F0-9]{2})+$` (at least one byte).
- We do instead: Nothing yet. The decoder classifies a zero-length primary payload as FAIL / ADV_PAYLOAD_MALFORMED, but the resulting record carries `payloadHex: ""` and fails the schema. The approved demo images cannot produce it, so the MVP bench cannot hit this case. Proposal: relax the pattern to `^(?:[a-fA-F0-9]{2})*$` in a v1.1 schema when buyer-built images are admitted (milestone 4).
- Why: Found in code review of milestone 2. A buyer firmware that advertises nothing but an empty PDU is a genuine buyer fault and should be paid as FAIL, not refunded.
- Impact on P2 / interface: If agreed, P2's parser must accept an empty `payloadHex`. Until then, unchanged.
