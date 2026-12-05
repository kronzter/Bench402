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

- Date / status: 2026-12-05 · PROPOSED (no interface change; awaiting P2 acknowledgement)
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

## D-P1-004 · Scanner status light deferred out of 1A

- Date / status: 2026-12-05 · LOCAL
- Plan says: Not in the plan; requested during 1A as a "scanner alive" indicator (WS2812 on GPIO48: red blink not ready, green heartbeat idle, solid blue during a scan window).
- We do instead: Keep B's instrument image without the light. The first attempt (RMT simple encoder, written from `examples/peripherals/rmt/led_strip_simple_encoder`) hit `rmt_tx_wait_all_done: flush timeout` and then panicked inside `rmt_tx_do_transaction` (InstrFetchProhibited), crash-looping B. Setting `min_chunk_size = 8` did not fix it. B was restored and re-checked (one boot, golden seen). The attempt is parked outside the repo for a later, separate change; the next try should use the official `espressif/led_strip` component and be soak-tested before B carries it.
- Why: B is the trusted instrument and the 1A evidence was captured without the light; the 1A commit must match the source that produced its evidence. A cosmetic feature must not put measurements at risk.
- Impact on P2 / interface: None.

## D-P1-005 · No AI-usage disclosure in project docs

- Date / status: 2026-12-05 · PROPOSED (README is shared; awaiting P2 acknowledgement)
- Plan says: AGENTS.md rule 7, "Record AI assistance and human verification"; README.md, "Maintain a brief AI usage log" and an "AI usage summary" in published evidence.
- We do instead: Do not record AI assistance in evidence, trackers, READMEs or commits. Keep recording human verification of hardware and on-chain claims.
- Why: The team's reading is that ETHGlobal encourages AI use and expects it, so a disclosure log adds no value.
- Impact on P2 / interface: P2 drops the AI usage log from its evidence too. No code or interface change.
